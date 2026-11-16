import { describe, expect, it } from "vitest";
import { frac } from "../../equations";
import { POINTS, examGrade, examMax, gradeExamTask, maxPoints, minutesFor, suggestedMinutes, type ExamAnswer } from "../exam";
import type { Task } from "../types";

const base = { topic: "two-step", prompt: "", explanation: [], answerText: "" };
const hand = (source: string): Task => ({ ...base, spec: { kind: "hand", topic: "two-step", seed: 1 }, kind: "hand", input: { type: "hand", source, variant: "full", pick: 0 } });
const choice = (correct = 1): Task => ({ ...base, spec: { kind: "choose", topic: "one-step", seed: 1 }, kind: "choose", input: { type: "choice", options: ["a", "b", "c"], correct } });
const typed = (value = 6, over = 1): Task => ({ ...base, spec: { kind: "solve", topic: "one-step", seed: 1 }, kind: "solve", input: { type: "number" }, answerValue: frac(value, over) });
const lines = (...text: string[]): ExamAnswer => ({ kind: "lines", lines: text });
const grade = (task: Task, answer: ExamAnswer | undefined) => gradeExamTask(task, answer, "en");

describe("what a task is worth, and how long it takes", () => {
  it("is 2 points for a short task and 6 for a whole equation written out", () => {
    expect(maxPoints(choice())).toBe(POINTS.short);
    expect(maxPoints(typed())).toBe(2);
    expect(maxPoints(hand("2x + 5 = 17"))).toBe(6);
    expect(examMax([choice(), typed(), hand("2x + 5 = 17"), hand("3x = 9")])).toBe(2 + 2 + 6 + 6);
  });

  it("takes a minute and a half for a short task and four minutes for a whole equation", () => {
    expect(minutesFor(choice())).toBe(1.5);
    expect(minutesFor(hand("2x = 6"))).toBe(4);
  });

  it("suggests a time in whole minutes, rounded up to five, and never under ten", () => {
    expect(suggestedMinutes([choice()])).toBe(10);
    expect(suggestedMinutes(Array.from({ length: 8 }, () => hand("2x = 6")))).toBe(35);
    expect(suggestedMinutes([...Array.from({ length: 6 }, () => hand("2x = 6")), ...Array.from({ length: 3 }, () => choice())])).toBe(30);
    expect(suggestedMinutes([])).toBe(10);
  });
});

describe("a task with a choice or a typed answer", () => {
  it("is worth all of its points or none", () => {
    expect(grade(choice(1), { kind: "choice", index: 1 })).toMatchObject({ points: 2, max: 2, full: true, blank: false, given: "b" });
    expect(grade(choice(1), { kind: "choice", index: 0 })).toMatchObject({ points: 0, full: false, blank: false, given: "a" });
    expect(grade(typed(6), { kind: "number", text: "6" })).toMatchObject({ points: 2, full: true });
    expect(grade(typed(6), { kind: "number", text: "7" })).toMatchObject({ points: 0, full: false, blank: false });
  });

  it("reads the answer as in every other task: x = 6, 12/2, a decimal comma", () => {
    for (const text of ["x = 6", "12/2", " 6 ", "6,0"]) expect(grade(typed(6), { kind: "number", text }).points, text).toBe(2);
    expect(grade(typed(1, 2), { kind: "number", text: "0,5" }).points).toBe(2);
    expect(grade(typed(1, 2), { kind: "number", text: "1/2" }).points).toBe(2);
  });

  it("is worth nothing when it was not answered, and says so", () => {
    expect(grade(choice(), undefined)).toMatchObject({ points: 0, blank: true });
    expect(grade(typed(), undefined)).toMatchObject({ points: 0, blank: true });
    expect(grade(typed(), { kind: "number", text: "   " })).toMatchObject({ points: 0, blank: true });
  });

  it("is worth nothing for an answer that cannot be read, but it was an answer", () => {
    expect(grade(typed(), { kind: "number", text: "six" })).toMatchObject({ points: 0, blank: false });
  });

  it("does not take the wrong kind of answer for the task", () => {
    expect(grade(choice(), { kind: "number", text: "1" }).blank).toBe(true);
    expect(grade(typed(), { kind: "choice", index: 0 }).blank).toBe(true);
    expect(grade(hand("2x = 6"), { kind: "choice", index: 0 }).blank).toBe(true);
  });
});

describe("a whole equation, written line by line", () => {
  const task = hand("2x + 5 = 17");

  it("is worth 6 points for a complete and right solution: 4 for the working, 2 for the answer", () => {
    const result = grade(task, lines("2x = 12", "x = 6"));
    expect(result).toMatchObject({ points: 6, full: true, working: 4, answer: 2, answerState: "right", needed: 2, good: 2 });
    expect(result.lines.map((line) => line.mark)).toEqual(["good", "good"]);
  });

  it("takes the working as it is written: the notes beside a line, the other way round, extra spaces", () => {
    expect(grade(task, lines("2x = 12  || − 5", "6 = x")).points).toBe(6);
    expect(grade(task, lines("  2x   =   12 ", "x=6")).points).toBe(6);
  });

  it("is worth less for an answer with no working: a true line with several steps is good, but it shows less", () => {
    const result = grade(task, lines("x = 6"));
    expect(result.lines.map((line) => line.mark)).toEqual(["several"]);
    // One good line of the two steps needed: half of the working, and all of the answer.
    expect(result).toMatchObject({ working: 2, answer: 2, points: 4, full: false, answerState: "right" });
  });

  it("gives credit for the method when there is a slip, and carries on from what was written (following through)", () => {
    // 2x = 13 is wrong, but x = 6.5 follows from it correctly.
    const result = grade(task, lines("2x = 13", "x = 6.5"));
    expect(result.lines.map((line) => line.mark)).toEqual(["wrong", "good"]);
    expect(result.answerState).toBe("wrong");
    expect(result.answer).toBe(0);
    expect(result.working).toBeGreaterThan(0);
    expect(result.points).toBeGreaterThan(0);
    expect(result.points).toBeLessThan(4);
  });

  it("is worth nothing for working where every line is wrong", () => {
    expect(grade(task, lines("2x = 99", "x = 3"))).toMatchObject({ working: 0, answer: 0, points: 0, blank: false });
  });

  it("does not give the answer's points for a right working that stops short of the answer", () => {
    const result = grade(task, lines("2x = 12"));
    expect(result).toMatchObject({ answer: 0, answerState: "wrong" });
    expect(result.working).toBeGreaterThan(0);
  });

  it("does not count a line that only repeats the one above", () => {
    const result = grade(task, lines("2x = 12", "2x = 12", "x = 6"));
    expect(result.lines.map((line) => line.mark)).toEqual(["good", "repeat", "good"]);
    expect(result.points).toBe(6);
  });

  it("does not give the answer's points while the number is still a calculation: x = 12 : 2 is not an answer yet", () => {
    const result = grade(task, lines("2x = 12", "x = 12 : 2"));
    expect(result).toMatchObject({ working: 4, answer: 0, answerState: "uncounted", points: 4 });
  });

  it("marks a line that cannot be read, and counts it as a wrong line", () => {
    const result = grade(task, lines("2x = 12", "x ==", "x = 6"));
    expect(result.lines.map((line) => line.mark)).toEqual(["good", "unreadable", "good"]);
    expect(result.answerState).toBe("right");
    expect(result.points).toBeLessThan(6);
    expect(result.points).toBeGreaterThanOrEqual(4);
  });

  it("is blank when nothing, or only empty lines, was written", () => {
    expect(grade(task, lines())).toMatchObject({ points: 0, blank: true });
    expect(grade(task, lines("", "   "))).toMatchObject({ points: 0, blank: true });
    expect(grade(task, undefined)).toMatchObject({ points: 0, blank: true });
  });

  it("works for an equation that has no solution, where the right end is the statement that is left", () => {
    const none = hand("2x + 3 = 2x + 7");
    expect(grade(none, lines("3 = 7"))).toMatchObject({ points: 6, answerState: "right" });
    // x = 2 is not what this equation comes to.
    expect(grade(none, lines("x = 2")).answerState).toBe("wrong");
  });

  it("works for an equation where every number is a solution", () => {
    expect(grade(hand("2x + 4 = 2(x + 2)"), lines("4 = 4")).answerState).toBe("right");
  });

  it("works for an equation with brackets and a fraction in the answer", () => {
    expect(grade(hand("4x = 6"), lines("x = 6/4")).answerState).toBe("uncounted");
    expect(grade(hand("4x = 6"), lines("x = 3/2")).answerState).toBe("right");
    expect(grade(hand("2(x + 3) = 14"), lines("2x + 6 = 14", "2x = 8", "x = 4")).points).toBe(6);
  });

  it("never gives a negative number of points, or more than the task is worth", () => {
    for (const written of [lines("a", "b", "c"), lines("x = 6", "x = 6", "x = 6"), lines("2x = 12", "x = 6", "x = 6")]) {
      const result = grade(task, written);
      expect(result.points).toBeGreaterThanOrEqual(0);
      expect(result.points).toBeLessThanOrEqual(6);
    }
  });
});

describe("the grade", () => {
  it("is the Finnish school grade the share of the points is worth, from 4 to 10", () => {
    const at = (percent: number) => examGrade(percent, 100);
    expect([100, 93].map(at)).toEqual([10, 10]);
    expect([92, 83].map(at)).toEqual([9, 9]);
    expect([82, 71].map(at)).toEqual([8, 8]);
    expect([70, 59].map(at)).toEqual([7, 7]);
    expect([58, 47].map(at)).toEqual([6, 6]);
    expect([46, 35].map(at)).toEqual([5, 5]);
    expect([34, 0].map(at)).toEqual([4, 4]);
  });

  it("goes up with the points and never goes down", () => {
    let last = 0;
    for (let points = 0; points <= 60; points += 1) {
      const grade = examGrade(points, 60);
      expect(grade).toBeGreaterThanOrEqual(last);
      last = grade;
    }
    expect(last).toBe(10);
  });

  it("is 4 when there was nothing to score", () => {
    expect(examGrade(0, 0)).toBe(4);
  });
});
