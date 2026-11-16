"use client";

import { useEffect, useRef } from "react";
import { Check, Equal, FileCheck, RotateCcw, X } from "lucide-react";
import { chapterOf } from "@/content/chapters";
import { getTopic } from "@/content/topics";
import { useI18n } from "@/hooks/useLang";
import { examGrade, type ExamTaskResult, type LineMark, type Task } from "@/lib/tasks";
import { AppLink } from "@/components/ui/AppLink";
import { TaskDisplayView } from "./TaskCard";

interface ExamResultsProps {
  tasks: readonly Task[];
  results: readonly ExamTaskResult[];
  /** Milliseconds from the start to the hand-in. */
  elapsed: number;
  /** The exam was handed in by the clock, not by the learner. */
  timeUp: boolean;
  xp: number;
  /** How many tasks are waiting in the queue of mistakes. */
  queued: number;
  onAgain: () => void;
  onFix: () => void;
}

const MARK_ICONS: Record<LineMark, typeof Check> = { good: Check, several: Check, repeat: Equal, wrong: X, unreadable: X };

/**
 * What an exam gave: the points, a grade as a guide, the points by chapter, and every task explained.
 *
 * The tasks that were not worth everything are open, the others closed, so the page starts with what there is to learn.
 */
export function ExamResults({ tasks, results, elapsed, timeUp, xp, queued, onAgain, onFix }: ExamResultsProps) {
  const { lang, t } = useI18n();
  const words = t.exam;
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const points = results.reduce((sum, result) => sum + result.points, 0);
  const max = results.reduce((sum, result) => sum + result.max, 0);
  const grade = examGrade(points, max);
  const seconds = Math.max(0, Math.round(elapsed / 1000));

  // Points by chapter, in the order the chapters come in the book.
  const chapters = new Map<string, { title: string; number: number; points: number; max: number }>();
  tasks.forEach((task, index) => {
    const place = chapterOf(task.topic, lang);
    if (!place) return;
    const entry = chapters.get(place.chapter.id) ?? { title: place.chapter.title, number: place.chapter.number, points: 0, max: 0 };
    entry.points += results[index].points;
    entry.max += results[index].max;
    chapters.set(place.chapter.id, entry);
  });

  return (
    <section className="results-card exam-results" aria-labelledby="exam-done">
      <div className="results-medal">
        <FileCheck size={34} aria-hidden="true" />
      </div>
      <h1 id="exam-done" className="complete-heading" tabIndex={-1} ref={heading}>
        {words.doneTitle}
      </h1>
      {timeUp && (
        <p className="exam-timeup" role="status">
          {words.timeUp}
        </p>
      )}

      <p className="exam-score">{words.pointsOf(points, max)}</p>
      <div className="exam-grade">
        <span className="exam-grade-label">{words.gradeLabel}</span>
        <strong className="exam-grade-number">{grade}</strong>
      </div>
      <p className="exam-grade-note">{words.gradeNote}</p>
      <ul className="round-stats" aria-label={words.doneTitle}>
        <li className="stat">{words.timeUsed(Math.floor(seconds / 60), seconds % 60)}</li>
        {xp > 0 && <li className="stat stat-good">{words.xp(xp)}</li>}
      </ul>

      {chapters.size > 0 && (
        <>
          <h2 className="exam-subhead">{words.byChapter}</h2>
          <ul className="exam-chapters">
            {[...chapters.values()]
              .sort((a, b) => a.number - b.number)
              .map((chapter) => (
                <li key={chapter.number}>
                  <span>
                    {chapter.number}. {chapter.title}
                  </span>
                  <strong>
                    {chapter.points} / {chapter.max}
                  </strong>
                </li>
              ))}
          </ul>
        </>
      )}

      <h2 className="exam-subhead">{words.byTask}</h2>
      <ol className="exam-items">
        {tasks.map((task, index) => {
          const result = results[index];
          const written = task.input.type === "hand";
          return (
            <li key={`${task.spec.seed}-${index}`}>
              <details open={!result.full} className={result.full ? "exam-item exam-item-full" : result.points > 0 ? "exam-item exam-item-part" : "exam-item exam-item-none"}>
                <summary>
                  <span className="exam-item-no">{index + 1}</span>
                  <span className="exam-item-title">{getTopic(task.topic, lang)?.title}</span>
                  <span className="exam-item-points">{result.points} / {result.max}</span>
                </summary>
                <div className="exam-item-body">
                  <p className="exam-item-prompt">{written ? words.solvePrompt : task.prompt}</p>
                  {task.display && <TaskDisplayView display={task.display} />}

                  {result.blank ? (
                    <p className="exam-item-blank">{words.notAnswered}</p>
                  ) : written ? (
                    <div className="exam-item-work">
                      <h3>{words.yourWork}</h3>
                      <ol className="exam-item-lines">
                        {result.lines.map((line, i) => {
                          const Icon = MARK_ICONS[line.mark];
                          return (
                            <li key={`${i}-${line.text}`} className={`exam-mark exam-mark-${line.mark}`}>
                              <Icon size={16} aria-hidden="true" />
                              <span className="exam-line-text">{line.text.replace(/-/g, "−")}</span>
                              <span className="exam-mark-label">{words.lineMarks[line.mark]}</span>
                            </li>
                          );
                        })}
                      </ol>
                      <p className="exam-item-sum">
                        {words.working(result.working ?? 0, 4)} · {words.answerPoints(result.answer ?? 0, 2)}
                      </p>
                      {result.answerState && <p className="exam-item-sum">{words.answerStates[result.answerState]}</p>}
                      {result.needed !== undefined && (result.good ?? 0) < result.needed && <p className="exam-item-sum">{words.stepsNeeded(result.needed)}</p>}
                    </div>
                  ) : (
                    <p className="exam-item-given">
                      <strong>{words.yourAnswer}:</strong> {result.given}
                    </p>
                  )}

                  {!result.full && (
                    <div className="exam-item-answer">
                      <h3>{written ? words.modelSolution : words.correctAnswer}</h3>
                      {!written && <p className="exam-item-correct">{task.answerText}</p>}
                      <ul>
                        {task.explanation.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </details>
            </li>
          );
        })}
      </ol>

      <div className="action-row action-center">
        {queued > 0 && (
          <button type="button" className="button-primary" onClick={onFix}>
            {words.fix(queued)}
          </button>
        )}
        <button type="button" className={queued > 0 ? "button-secondary" : "button-primary"} onClick={onAgain}>
          <RotateCcw size={16} aria-hidden="true" /> {words.again}
        </button>
        <AppLink className="text-link" route={{ name: "test" }}>
          {words.toPage}
        </AppLink>
      </div>
    </section>
  );
}
