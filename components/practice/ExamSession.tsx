"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ArrowRight, Flag, Send, Timer } from "lucide-react";
import { getTopic } from "@/content/topics";
import { useI18n } from "@/hooks/useLang";
import { updateProgress, useProgress } from "@/hooks/useProgress";
import { XP, recordTask } from "@/lib/progress";
import type { Route } from "@/lib/routes";
import {
  buildSession,
  examMax,
  generateTask,
  getMode,
  gradeExamTask,
  maxPoints,
  type ExamAnswer,
  type ExamTaskResult,
} from "@/lib/tasks";
import { reportProgress } from "@/src/studyHubProgress";
import { AppLink } from "@/components/ui/AppLink";
import { MathLine } from "@/components/ui/MathLine";
import { ExamResults } from "./ExamResults";
import { ExamWriting } from "./ExamWriting";
import { freshSeed, startSession } from "./start";
import { TaskDisplayView } from "./TaskCard";

type SessionRoute = Extract<Route, { name: "session" }>;
type Phase = "writing" | "checking" | "done";

/** Under this many seconds left, the clock warns. */
const LOW_SECONDS = 300;

/** What is kept while an exam goes on, so that a reload does not lose it. */
interface Saved {
  answers: Record<number, ExamAnswer>;
  flagged: number[];
  current: number;
  startedAt: number;
  endedAt: number | null;
  timeUp: boolean;
  xp: number;
}

/** What was kept of this exam, if anything. Only read in the browser. */
function loadSaved(key: string): Saved | null {
  if (typeof window === "undefined") return null;
  try {
    const text = window.sessionStorage.getItem(key);
    return text ? (JSON.parse(text) as Saved) : null;
  } catch {
    return null;
  }
}

function isAnswered(answer: ExamAnswer | undefined): boolean {
  if (!answer) return false;
  if (answer.kind === "choice") return true;
  if (answer.kind === "number") return answer.text.trim() !== "";
  return answer.lines.length > 0;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * An exam, sat under the conditions of a real one.
 *
 * Every task can be answered in any order and changed until the paper is handed in. Nothing is checked on the way:
 * no hints, no "right" or "wrong". There may be a time limit, and when it runs out the paper is handed in as it is.
 * Only at the hand-in does every task get its points, and the results explain each one.
 *
 * The answers are kept for the visit, so that a reload or a slip of the finger does not lose an exam.
 */
function ExamPaper({ route }: { route: SessionRoute }) {
  const mode = getMode(route.mode)!;
  const { lang, t } = useI18n();
  const words = t.exam;
  const modeText = t.modes[mode.id];
  const progress = useProgress();
  const id = useId();

  const [specs] = useState(() => buildSession({ mode: route.mode, topic: route.topic, count: route.count, seed: route.seed, missed: [] }));
  const tasks = useMemo(() => specs.map((spec) => generateTask(spec, lang)), [specs, lang]);
  const total = examMax(tasks);
  const limit = (route.minutes ?? 0) * 60;
  const storeKey = `mathlab:exam:${route.mode}:${route.topic}:${route.count}:${route.seed}:${route.minutes ?? 0}`;

  // What was kept of this exam is read when it opens. This part only ever renders in the browser (see ExamSession),
  // so reading the browser's storage here can never differ from what the server built.
  const [saved] = useState(() => loadSaved(storeKey));
  const [answers, setAnswers] = useState<Record<number, ExamAnswer>>(() => saved?.answers ?? {});
  const [flagged, setFlagged] = useState<readonly number[]>(() => saved?.flagged ?? []);
  const [current, setCurrent] = useState(() => Math.min(Math.max(0, saved?.current ?? 0), Math.max(0, tasks.length - 1)));
  const [phase, setPhase] = useState<Phase>(() => (saved?.endedAt ? "done" : "writing"));
  const [startedAt] = useState(() => saved?.startedAt ?? Date.now());
  const [endedAt, setEndedAt] = useState<number | null>(() => saved?.endedAt ?? null);
  const [timeUp, setTimeUp] = useState(() => Boolean(saved?.timeUp));
  const [xp, setXp] = useState(() => saved?.xp ?? 0);
  const [secondsLeft, setSecondsLeft] = useState(() => (limit > 0 ? Math.max(0, limit - Math.floor((Date.now() - (saved?.startedAt ?? Date.now())) / 1000)) : 0));

  const answersRef = useRef(answers);
  const handedIn = useRef(saved?.endedAt != null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  // A new exam has started; one that was kept carries on and is not announced again.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (!saved) reportProgress("started", { label: modeText.title, ref: `practice-${mode.id}` });
  }, [saved, modeText.title, mode.id]);

  // Keep what has been answered.
  useEffect(() => {
    const kept: Saved = { answers, flagged: [...flagged], current, startedAt, endedAt, timeUp, xp };
    try {
      window.sessionStorage.setItem(storeKey, JSON.stringify(kept));
    } catch {
      // Private mode: the exam still works, it is only not kept over a reload.
    }
  }, [answers, flagged, current, startedAt, endedAt, timeUp, xp, storeKey]);

  const handIn = useCallback(
    (byClock = false) => {
      if (handedIn.current) return;
      handedIn.current = true;
      const results = tasks.map((task, index) => gradeExamTask(task, answersRef.current[index], lang));
      let earned = 0;
      results.forEach((result, index) => {
        // A task that was left blank was not attempted, so it is not counted as a wrong answer.
        if (result.blank) return;
        const gain = result.full ? XP.correctTask : 0;
        earned += gain;
        updateProgress((old) => recordTask(old, { spec: tasks[index].spec, correct: result.full, xp: gain }));
      });
      reportProgress("score", { label: modeText.title, ref: `practice-${mode.id}`, value: results.reduce((sum, result) => sum + result.points, 0), max: total });
      setXp(earned);
      setTimeUp(byClock);
      setEndedAt(Date.now());
      setPhase("done");
    },
    [tasks, lang, modeText.title, mode.id, total],
  );

  // The clock. When it runs out, the paper is handed in as it is.
  useEffect(() => {
    if (limit === 0 || phase === "done") return;
    const timer = window.setInterval(() => {
      const left = Math.max(0, limit - Math.floor((Date.now() - startedAt) / 1000));
      setSecondsLeft(left);
      if (left === 0) handIn(true);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [limit, phase, startedAt, handIn]);

  // A new task, or the hand-in page, starts at the top.
  useEffect(() => {
    if (phase === "checking") heading.current?.focus();
    document.documentElement.scrollTop = 0;
  }, [current, phase]);

  const results: readonly ExamTaskResult[] = useMemo(
    () => (phase === "done" ? tasks.map((task, index) => gradeExamTask(task, answers[index], lang)) : []),
    [phase, tasks, answers, lang],
  );

  if (tasks.length === 0) return null;

  if (phase === "done") {
    return (
      <div className="panel exam">
        <ExamResults
          tasks={tasks}
          results={results}
          elapsed={(endedAt ?? startedAt) - startedAt}
          timeUp={timeUp}
          xp={xp}
          queued={progress.missed.length}
          onAgain={() => startSession("koe", route.topic, route.count, freshSeed(), route.minutes)}
          onFix={() => startSession("mistakes")}
        />
      </div>
    );
  }

  const task = tasks[current];
  const answer = answers[current];
  const isFlagged = flagged.includes(current);

  function setAnswer(index: number, next: ExamAnswer | undefined) {
    setAnswers((old) => {
      const copy = { ...old };
      if (next === undefined) delete copy[index];
      else copy[index] = next;
      return copy;
    });
  }

  function toggleFlag() {
    setFlagged((old) => (old.includes(current) ? old.filter((item) => item !== current) : [...old, current]));
  }

  const answeredCount = tasks.filter((_, index) => isAnswered(answers[index])).length;
  const missing = tasks.map((_, index) => index).filter((index) => !isAnswered(answers[index]));
  const names = (list: readonly number[]) => list.map((index) => index + 1).join(", ");

  const bar = (
    <div className="exam-bar">
      <AppLink className="back-link" route={{ name: "test" }}>
        <ArrowLeft size={16} aria-hidden="true" /> {t.testScreen.title}
      </AppLink>
      <div className="exam-meta">
        <span className="exam-pill">{words.total(total)}</span>
        {limit > 0 ? (
          <span className={secondsLeft <= LOW_SECONDS ? "exam-pill exam-timer exam-timer-low" : "exam-pill exam-timer"} role="timer" aria-label={`${words.timeLeft}: ${clock(secondsLeft)}`}>
            <Timer size={15} aria-hidden="true" /> {clock(secondsLeft)}
          </span>
        ) : (
          <span className="exam-pill">{words.noLimit}</span>
        )}
      </div>
    </div>
  );

  if (phase === "checking") {
    return (
      <div className="panel exam">
        {bar}
        <section className="exam-check" aria-labelledby={`${id}-check`}>
          <h1 id={`${id}-check`} tabIndex={-1} ref={heading}>
            {words.checkTitle}
          </h1>
          <p className="exam-check-count">{words.checkText(answeredCount, tasks.length)}</p>
          {missing.length > 0 ? (
            <p className="exam-check-missing">
              {words.unanswered(names(missing))}
            </p>
          ) : (
            <p className="exam-check-ok">{words.allAnswered}</p>
          )}
          {flagged.length > 0 && <p className="exam-check-flagged">{words.markedList(names([...flagged].sort((a, b) => a - b)))}</p>}
          <ol className="exam-nav exam-nav-check" aria-label={words.tasks}>
            {tasks.map((_, index) => (
              <li key={index}>
                <button
                  type="button"
                  className={navClass(index, -1, answers, flagged)}
                  aria-label={words.taskState(index + 1, isAnswered(answers[index]), flagged.includes(index))}
                  onClick={() => {
                    setCurrent(index);
                    setPhase("writing");
                  }}
                >
                  {index + 1}
                </button>
              </li>
            ))}
          </ol>
          <p className="exam-final-note">{words.finalNote}</p>
          <div className="action-buttons">
            <button type="button" className="button-primary" onClick={() => handIn(false)}>
              <Send size={17} aria-hidden="true" /> {words.confirm}
            </button>
            <button type="button" className="button-secondary" onClick={() => setPhase("writing")}>
              {words.back}
            </button>
          </div>
        </section>
      </div>
    );
  }

  const written = task.input.type === "hand";
  const lines = answer?.kind === "lines" ? answer.lines : [];

  return (
    <div className="panel exam">
      {bar}
      <h1 className="exam-title">
        {modeText.title} <span>{words.task(current + 1, tasks.length)}</span>
      </h1>

      <nav aria-label={words.tasks}>
        <ol className="exam-nav">
          {tasks.map((_, index) => (
            <li key={index}>
              <button
                type="button"
                className={navClass(index, current, answers, flagged)}
                aria-current={index === current ? "step" : undefined}
                aria-label={words.taskState(index + 1, isAnswered(answers[index]), flagged.includes(index))}
                onClick={() => setCurrent(index)}
              >
                {index + 1}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <article className="task exam-task" key={current} aria-labelledby={`${id}-prompt`}>
        <div className="task-tags">
          <span className="tag tag-kind">{words.points(maxPoints(task))}</span>
          <span className="tag">{getTopic(task.topic, lang)?.title}</span>
          <button type="button" className={isFlagged ? "flag-button flag-on" : "flag-button"} aria-pressed={isFlagged} onClick={toggleFlag}>
            <Flag size={15} aria-hidden="true" /> {isFlagged ? words.flagged : words.flag}
          </button>
        </div>

        <h2 className="task-prompt" id={`${id}-prompt`}>
          {written ? words.solvePrompt : task.prompt}
        </h2>
        {task.display && <TaskDisplayView display={task.display} />}

        {task.input.type === "choice" && (
          <>
            <p className="exam-hint">{words.chooseHint}</p>
            <ul className={task.input.options.length === 2 ? "answers answers-two" : "answers"}>
              {task.input.options.map((option, index) => {
                const selected = answer?.kind === "choice" && answer.index === index;
                return (
                  <li key={option}>
                    <button
                      type="button"
                      className={selected ? "answer selected" : "answer"}
                      aria-pressed={selected}
                      onClick={() => setAnswer(current, selected ? undefined : { kind: "choice", index })}
                    >
                      <span className="answer-number" aria-hidden="true">
                        {index + 1}
                      </span>
                      <span className="answer-text">
                        <MathLine text={option} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {task.input.type === "number" && (
          <div className="exam-number">
            <label className="build-label" htmlFor={`${id}-number`}>
              {words.yourAnswer}
              {task.input.unit ? ` (${task.input.unit})` : ""}
            </label>
            <input
              id={`${id}-number`}
              className="write-input"
              inputMode="decimal"
              autoComplete="off"
              value={answer?.kind === "number" ? answer.text : ""}
              onChange={(event) => setAnswer(current, event.target.value.trim() === "" ? undefined : { kind: "number", text: event.target.value })}
            />
          </div>
        )}

        {written && (
          <>
            <p className="exam-hint">{words.writeHint}</p>
            <ExamWriting key={current} lines={lines} onChange={(next) => setAnswer(current, next.length === 0 ? undefined : { kind: "lines", lines: next })} />
          </>
        )}
      </article>

      <div className="exam-footer">
        <button type="button" className="button-secondary" disabled={current === 0} onClick={() => setCurrent(current - 1)}>
          <ArrowLeft size={16} aria-hidden="true" /> {words.previous}
        </button>
        {current + 1 < tasks.length ? (
          <button type="button" className="button-primary" onClick={() => setCurrent(current + 1)}>
            {words.next} <ArrowRight size={17} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className="button-primary" onClick={() => setPhase("checking")}>
            {words.review} <ArrowRight size={17} aria-hidden="true" />
          </button>
        )}
      </div>
      {current + 1 < tasks.length && (
        <button type="button" className="text-link exam-review-link" onClick={() => setPhase("checking")}>
          {words.review}
        </button>
      )}
    </div>
  );
}

/** The look of a task's number in the list: where the learner is, what has an answer, what is marked. */
function navClass(index: number, current: number, answers: Record<number, ExamAnswer>, flagged: readonly number[]): string {
  const parts = ["exam-nav-item"];
  if (index === current) parts.push("exam-nav-current");
  if (isAnswered(answers[index])) parts.push("exam-nav-answered");
  if (flagged.includes(index)) parts.push("exam-nav-flagged");
  return parts.join(" ");
}

const noSubscription = () => () => {};

/** False for the page the server builds and for the first render in the browser, true after that. */
function useInBrowser(): boolean {
  return useSyncExternalStore(noSubscription, () => true, () => false);
}

/**
 * The exam screen. An exam is made from a seed and kept in the browser while it goes on, so there is nothing for the
 * server to build: it gives a short loading text, and the exam itself opens as soon as the page is running.
 */
export function ExamSession({ route }: { route: SessionRoute }) {
  const inBrowser = useInBrowser();
  const { t } = useI18n();
  if (!inBrowser) {
    return (
      <section className="panel exam-loading" aria-busy="true">
        <p className="lead" role="status">
          {t.exam.loading}
        </p>
      </section>
    );
  }
  return <ExamPaper route={route} />;
}
