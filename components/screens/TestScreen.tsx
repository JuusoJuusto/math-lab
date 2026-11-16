"use client";

import { useState } from "react";
import { ClipboardCheck, FileCheck, Play, Timer } from "lucide-react";
import { getChapters } from "@/content/chapters";
import { useI18n } from "@/hooks/useLang";
import { useProgress } from "@/hooks/useProgress";
import { finishedTopics } from "@/lib/progress";
import { examMinutesFor } from "@/lib/tasks";
import { freshSeed, startSession } from "@/components/practice/start";

const PRACTICE_COUNTS = [10, 20, 30] as const;
const EXAM_COUNTS = [8, 12, 16] as const;

type Kind = "practice" | "exam";

/**
 * Exam practice: the learner picks the chapters a test covers and then how to practise them.
 *
 * A practice test tells them at once whether each answer is right. An exam is the real thing: nothing is
 * checked until it is handed in, every task has points, there is a time limit if they want one, and at the end
 * there is a grade. The chapters they have already worked on are chosen to begin with.
 */
export function TestScreen() {
  const { lang, t } = useI18n();
  const words = t.testScreen;
  const finished = finishedTopics(useProgress());
  const chapters = getChapters(lang);

  const worked = chapters.filter((chapter) => chapter.lessons.some((lesson) => finished.includes(lesson.id))).map((chapter) => chapter.id);
  const fallback = worked.length > 0 ? worked : chapters.slice(0, 2).map((chapter) => chapter.id);
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const [kind, setKind] = useState<Kind>("practice");
  const [practiceCount, setPracticeCount] = useState<number>(20);
  const [examCount, setExamCount] = useState<number>(12);
  const [timed, setTimed] = useState(true);
  const chosen = picked ?? fallback;

  function toggle(id: string) {
    setPicked(chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id]);
  }

  const topics = chapters.filter((chapter) => chosen.includes(chapter.id)).flatMap((chapter) => chapter.lessons.map((lesson) => lesson.id));
  const minutes = examMinutesFor(examCount);
  const exam = kind === "exam";

  function start() {
    if (exam) startSession("koe", topics.join(","), examCount, freshSeed(), timed ? minutes : undefined);
    else startSession("test", topics.join(","), practiceCount);
  }

  return (
    <div className="panel test-screen">
      <header className="page-head">
        <h1>
          <ClipboardCheck size={30} aria-hidden="true" /> {words.title}
        </h1>
        <p>{words.intro}</p>
      </header>

      <fieldset className="test-mode">
        <legend>{words.modeTitle}</legend>
        <div className="mode-cards">
          <label className={kind === "practice" ? "mode-card mode-card-on" : "mode-card"}>
            <input type="radio" name="test-kind" checked={kind === "practice"} onChange={() => setKind("practice")} />
            <span className="mode-card-icon" aria-hidden="true">
              <ClipboardCheck size={26} />
            </span>
            <span className="mode-card-text">
              <strong>{words.practiceTitle}</strong>
              <span>{words.practiceText}</span>
            </span>
          </label>
          <label className={kind === "exam" ? "mode-card mode-card-on mode-card-exam" : "mode-card mode-card-exam"}>
            <input type="radio" name="test-kind" checked={kind === "exam"} onChange={() => setKind("exam")} />
            <span className="mode-card-icon" aria-hidden="true">
              <FileCheck size={26} />
            </span>
            <span className="mode-card-text">
              <strong>{words.examTitle}</strong>
              <span>{words.examText}</span>
            </span>
          </label>
        </div>
      </fieldset>

      {exam ? (
        <section className="exam-rules" aria-labelledby="exam-rules-title">
          <h2 id="exam-rules-title">{words.examRulesTitle}</h2>
          <ul>
            {words.examRules.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="test-kinds" aria-label={words.kinds}>
          <h2>{words.kinds}</h2>
          <ul>
            {words.kindsList.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}

      <fieldset className="test-chapters">
        <legend>{words.chapters}</legend>
        <div className="test-actions">
          <button type="button" className="chip-button" onClick={() => setPicked(chapters.map((chapter) => chapter.id))}>
            {words.all}
          </button>
          <button type="button" className="chip-button" onClick={() => setPicked([])}>
            {words.clear}
          </button>
        </div>
        {picked === null && worked.length > 0 && <p className="test-note">{words.chosenFor}</p>}
        <ul className="test-list">
          {chapters.map((chapter) => (
            <li key={chapter.id}>
              <label className={chosen.includes(chapter.id) ? `test-chapter test-chapter-on chapter-${chapter.colour}` : `test-chapter chapter-${chapter.colour}`}>
                <input type="checkbox" checked={chosen.includes(chapter.id)} onChange={() => toggle(chapter.id)} />
                <span className="chapter-number" aria-hidden="true">
                  {chapter.number}
                </span>
                <span className="test-chapter-text">
                  <strong>{chapter.title}</strong>
                  <span>{chapter.subtitle}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="chips">
        <legend>{exam ? words.examCounts : words.count}</legend>
        {(exam ? EXAM_COUNTS : PRACTICE_COUNTS).map((value) => (
          <label key={value} className="chip">
            <input
              type="radio"
              name="test-count"
              checked={(exam ? examCount : practiceCount) === value}
              onChange={() => (exam ? setExamCount(value) : setPracticeCount(value))}
            />
            <span>{words.tasks(value)}</span>
          </label>
        ))}
      </fieldset>

      {exam && (
        <fieldset className="chips">
          <legend>
            <Timer size={16} aria-hidden="true" /> {words.time}
          </legend>
          <label className="chip">
            <input type="radio" name="test-time" checked={timed} onChange={() => setTimed(true)} />
            <span>{words.minutes(minutes)}</span>
          </label>
          <label className="chip">
            <input type="radio" name="test-time" checked={!timed} onChange={() => setTimed(false)} />
            <span>{words.noLimit}</span>
          </label>
        </fieldset>
      )}

      {topics.length === 0 && <p className="field-error" role="alert">{words.noneChosen}</p>}
      <button type="button" className="cta cta-inline" disabled={topics.length === 0} onClick={start}>
        <Play size={18} aria-hidden="true" /> {exam ? words.startExam : words.startPractice}
      </button>
    </div>
  );
}
