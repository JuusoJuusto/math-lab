/**
 * Scoring a real exam.
 *
 * In an exam nothing is checked while it goes on. Every task is answered, and only when the paper is handed in
 * does it get its points, the way a teacher would give them:
 *
 *   a short task (a choice, a typed answer)    2 points, all or nothing
 *   a whole equation, written line by line     6 points: 4 for the working and 2 for the answer
 *
 * The working is judged line by line against the line before it, and against what the learner wrote, not against
 * a model solution. A line that follows from the line above is good even if the line above was wrong (a teacher
 * gives that credit too: it is called following through), and a true line that does several steps at once is
 * good. The working is worth 4 times how much of the necessary steps is shown (an answer with no working is not
 * worth 6), times how clean the lines are: half for the method, half for having no wrong lines. A slip therefore
 * costs the answer and a part of the working, not everything.
 *
 * Nothing in here knows about screens. It takes what was stored while the exam went on and gives back points
 * and the reasons for them, so that it can be tested on its own and the review can show why.
 */

import {
  equals,
  formatEquation,
  isWrittenSimply,
  judgeLine,
  needsWorkingOut,
  readWritten,
  solveEquation,
  solveWithTutor,
  startEquation,
  terminalState,
  type Equation,
  type Lang,
} from "../equations";
import { parseAnswer } from "./grade";
import type { Task } from "./types";

/** What a task is worth. */
export const POINTS = { short: 2, written: 6 } as const;
/** Of the points of a written solution, how many are for the working and how many for the answer. */
export const SPLIT = { working: 4, answer: 2 } as const;

/** What the learner put for one task, as it is stored while the exam goes on. */
export type ExamAnswer =
  | { readonly kind: "choice"; readonly index: number }
  | { readonly kind: "number"; readonly text: string }
  | { readonly kind: "lines"; readonly lines: readonly string[] };

/** What one line of a written solution was found to be. */
export type LineMark = "good" | "several" | "repeat" | "wrong" | "unreadable";

export interface MarkedLine {
  readonly text: string;
  readonly mark: LineMark;
}

export interface ExamTaskResult {
  readonly points: number;
  readonly max: number;
  /** Everything the task is worth was earned. */
  readonly full: boolean;
  /** Nothing was answered. */
  readonly blank: boolean;
  /** What the learner answered, in words. */
  readonly given: string;
  /** For a written solution: each line and what it was found to be. */
  readonly lines: readonly MarkedLine[];
  /** For a written solution: the points for the working and for the answer. */
  readonly working?: number;
  readonly answer?: number;
  /** For a written solution: how the answer was judged. */
  readonly answerState?: "right" | "wrong" | "uncounted" | "none";
  /** For a written solution: how many steps the working would need at least, and how many good lines there were. */
  readonly needed?: number;
  readonly good?: number;
}

export function maxPoints(task: Task): number {
  return task.input.type === "hand" ? POINTS.written : POINTS.short;
}

/** Minutes a task takes: a short one a minute and a half, a whole equation four. */
export function minutesFor(task: Task): number {
  return task.input.type === "hand" ? 4 : 1.5;
}

/** A time for the whole exam, in whole minutes rounded up to five, and never under ten. */
export function suggestedMinutes(tasks: readonly Task[]): number {
  const total = tasks.reduce((sum, task) => sum + minutesFor(task), 0);
  return Math.max(10, Math.ceil(total / 5) * 5);
}

/**
 * A time for an exam of this many tasks, for the exam page, where the tasks are not made yet. An exam is about two
 * thirds whole equations (four minutes each) and a third short tasks (a minute and a half), so a task takes about
 * three minutes and a bit.
 */
export function examMinutesFor(count: number): number {
  const average = (2 / 3) * 4 + (1 / 3) * 1.5;
  return Math.max(10, Math.ceil((count * average) / 5) * 5);
}

/** The most points an exam can give. */
export function examMax(tasks: readonly Task[]): number {
  return tasks.reduce((sum, task) => sum + maxPoints(task), 0);
}

function nothing(task: Task): ExamTaskResult {
  return { points: 0, max: maxPoints(task), full: false, blank: true, given: "", lines: [] };
}

/** The number of steps the tutor itself needs: a solution with fewer good lines than this has shown less than it should. */
function stepsNeeded(start: Equation): number {
  return Math.max(1, solveWithTutor(start).length);
}

function gradeWritten(task: Task, lines: readonly string[], lang: Lang): ExamTaskResult {
  if (task.input.type !== "hand") throw new Error("This task is not a written solution");
  const written = lines.map((line) => line.trim()).filter((line) => line !== "");
  if (written.length === 0) return nothing(task);

  const start = startEquation(task.input.source);
  const solution = solveEquation(start);
  const needed = stepsNeeded(start);

  const marked: MarkedLine[] = [];
  let previous: Equation = start;
  let previousText = task.input.source;
  let lastEquation: Equation | null = null;
  let lastText = "";

  for (const text of written) {
    const verdict = judgeLine(previous, text, isWrittenSimply(previousText, previous), lang);
    if (verdict.kind === "ok" || verdict.kind === "tidy") marked.push({ text, mark: "good" });
    else if (verdict.kind === "skips") marked.push({ text, mark: "several" });
    else if (verdict.kind === "same") marked.push({ text, mark: "repeat" });
    else marked.push({ text, mark: verdict.kind === "wrong" ? "wrong" : "unreadable" });

    // The next line is judged against what was written, even if it was wrong: that is following through.
    const read = verdict.kind === "ok" || verdict.kind === "tidy" || verdict.kind === "skips" ? verdict.equation : verdict.kind === "same" ? previous : null;
    const fallback = read ?? (verdict.kind === "wrong" ? readEquation(text) : null);
    if (fallback) {
      previous = fallback;
      previousText = text;
      lastEquation = fallback;
      lastText = text;
    }
  }

  const goodLines = marked.filter((line) => line.mark === "good" || line.mark === "several").length;
  const wrongLines = marked.filter((line) => line.mark === "wrong" || line.mark === "unreadable").length;
  // How much of the necessary work is there, and how clean it is. A line that only repeats the one above counts for neither.
  const coverage = Math.min(1, goodLines / needed);
  const quality = goodLines + wrongLines === 0 ? 0 : goodLines / (goodLines + wrongLines);
  const working = clamp(Math.round(SPLIT.working * coverage * (0.5 + 0.5 * quality)), 0, SPLIT.working);

  // The answer is the end of the working: x alone with the right number, or the right statement when x cancels out.
  let answerState: ExamTaskResult["answerState"] = "none";
  if (lastEquation !== null) {
    const end = terminalState(lastEquation);
    const wanted = solution.kind === "one" ? "solved" : solution.kind === "none" ? "no-solution" : "infinite-solutions";
    if (end === null || end !== wanted) answerState = "wrong";
    else if (solution.kind === "one") {
      const value = solveEquation(lastEquation);
      answerState = value.kind !== "one" || !equals(value.value, solution.value) ? "wrong" : needsWorkingOut(lastText) ? "uncounted" : "right";
    } else answerState = "right";
  }
  const answer = answerState === "right" ? SPLIT.answer : 0;

  const points = working + answer;
  return {
    points,
    max: POINTS.written,
    full: points === POINTS.written,
    blank: false,
    given: written.join("   "),
    lines: marked,
    working,
    answer,
    answerState,
    needed,
    good: goodLines,
  };
}

function readEquation(text: string): Equation | null {
  const read = readWritten(text.includes("||") ? text.slice(0, text.indexOf("||")) : text);
  return read.ok ? read.equation : null;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Gives a task its points from what was answered. A task that was not answered is worth nothing. */
export function gradeExamTask(task: Task, answer: ExamAnswer | undefined, lang: Lang = "en"): ExamTaskResult {
  const max = maxPoints(task);
  if (!answer) return nothing(task);

  if (task.input.type === "hand") {
    return answer.kind === "lines" ? gradeWritten(task, answer.lines, lang) : nothing(task);
  }

  if (task.input.type === "choice") {
    if (answer.kind !== "choice") return nothing(task);
    const full = answer.index === task.input.correct;
    return { points: full ? max : 0, max, full, blank: false, given: task.input.options[answer.index] ?? "", lines: [] };
  }

  if (answer.kind !== "number" || answer.text.trim() === "") return nothing(task);
  const parsed = parseAnswer(answer.text, lang);
  const full = parsed.ok && task.answerValue !== undefined && equals(parsed.value, task.answerValue);
  return { points: full ? max : 0, max, full, blank: false, given: answer.text.trim(), lines: [] };
}

/** The Finnish school grade a percentage of the points is worth. Only a guide: every teacher draws the lines a little differently. */
export function examGrade(points: number, max: number): number {
  if (max <= 0) return 4;
  const percent = (points / max) * 100;
  if (percent >= 93) return 10;
  if (percent >= 83) return 9;
  if (percent >= 71) return 8;
  if (percent >= 59) return 7;
  if (percent >= 47) return 6;
  if (percent >= 35) return 5;
  return 4;
}

/** The text of a solution as a teacher would see it: one line after another. */
export function writtenSolution(source: string, lines: readonly string[]): string[] {
  return [formatEquation(startEquation(source)), ...lines.map((line) => line.trim()).filter((line) => line !== "")];
}
