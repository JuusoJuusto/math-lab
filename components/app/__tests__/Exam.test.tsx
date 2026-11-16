import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatEquation, solveWithTutor, startEquation } from "@/lib/equations";
import { resetProgress } from "@/hooks/useProgress";
import { STORAGE_KEY, type Progress } from "@/lib/progress";
import { parseHash, toPath } from "@/lib/routes";
import { buildSession, examGrade, examMax, generateTask, gradeExamTask, type ExamAnswer, type Task } from "@/lib/tasks";
import { reportProgress } from "@/src/studyHubProgress";
import { App } from "../App";

vi.mock("@/src/studyHubProgress", () => ({ initStudyHub: vi.fn(() => false), reportProgress: vi.fn() }));
const report = vi.mocked(reportProgress);

type User = ReturnType<typeof userEvent.setup>;

const TOPICS = "one-step,two-step,both";
const address = (count: number, seed: number, minutes = 0) => `#/practice/koe?topic=${TOPICS}&n=${count}&seed=${seed}${minutes ? `&min=${minutes}` : ""}`;

function open(hash: string, saved?: Partial<Progress>) {
  if (saved) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  window.history.replaceState(null, "", toPath(parseHash(hash), "en"));
  render(<App />);
  return userEvent.setup();
}

/** The tasks of an exam, exactly as the app builds them from the address. */
function tasksOf(count: number, seed: number): Task[] {
  return buildSession({ mode: "koe", topic: TOPICS, count, seed, missed: [] }).map((spec) => generateTask(spec));
}

/** The lines a learner who needs no help would write: the tutor's own steps. */
function cleanLines(task: Task): string[] {
  if (task.input.type !== "hand") throw new Error("Not a written task");
  return solveWithTutor(startEquation(task.input.source)).map((step) => formatEquation(step.after).replace(/−/g, "-"));
}

async function writeLines(user: User, lines: readonly string[]) {
  for (const line of lines) {
    fireEvent.change(screen.getByLabelText("Write the next line"), { target: { value: line } });
    await user.click(screen.getByRole("button", { name: "Add line" }));
  }
}

/** Answers the task on screen: right, or (for a short task) wrong. */
async function answerOnScreen(user: User, task: Task, correct = true): Promise<ExamAnswer> {
  if (task.input.type === "choice") {
    const index = correct ? task.input.correct : (task.input.correct + 1) % task.input.options.length;
    fireEvent.click(document.querySelectorAll<HTMLButtonElement>(".answer")[index]);
    return { kind: "choice", index };
  }
  if (task.input.type === "number") {
    const text = String(correct ? task.answerValue!.n : task.answerValue!.n + 1);
    fireEvent.change(screen.getByLabelText(/Your answer/), { target: { value: text } });
    return { kind: "number", text };
  }
  const lines = cleanLines(task);
  await writeLines(user, lines);
  return { kind: "lines", lines };
}

const goTo = (n: number) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Task ${n},`) }));

beforeEach(() => {
  report.mockClear();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  act(() => resetProgress());
  vi.restoreAllMocks();
});

describe("the exam page", () => {
  it("starts as practice, and shows what an exam is when it is chosen", async () => {
    const user = open("#/test");
    expect(screen.getByRole("radio", { name: /Practice test/ })).toHaveProperty("checked", true);
    expect(screen.queryByText("How the exam works")).toBeNull();
    expect(screen.getByRole("button", { name: "Start the practice test" })).toBeTruthy();

    await user.click(screen.getByRole("radio", { name: /Exam/ }));
    expect(screen.getByRole("heading", { level: 2, name: "How the exam works" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "12 tasks" })).toHaveProperty("checked", true);
    expect(screen.getByRole("radio", { name: "No time limit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start the exam" })).toBeTruthy();
  });

  it("starts an exam on the chosen chapters, with a time limit that fits its length", async () => {
    const user = open("#/test");
    await user.click(screen.getByRole("radio", { name: /Exam/ }));
    await user.click(screen.getByRole("radio", { name: "8 tasks" }));
    const minutes = Number(/(\d+) minutes/.exec(screen.getByRole("radio", { name: /minutes/ }).nextSibling!.textContent!)![1]);
    expect(minutes).toBeGreaterThanOrEqual(10);
    await user.click(screen.getByRole("button", { name: "Start the exam" }));

    expect(window.location.pathname).toBe("/en/practice/koe/");
    expect(window.location.search).toContain("n=8");
    expect(window.location.search).toContain(`min=${minutes}`);
    expect(await screen.findByText("Task 1 of 8")).toBeTruthy();
    expect(screen.getByRole("timer").textContent).toContain(`${minutes}:00`);
  });

  it("starts an exam with no clock when there is no time limit", async () => {
    const user = open("#/test");
    await user.click(screen.getByRole("radio", { name: /Exam/ }));
    await user.click(screen.getByRole("radio", { name: "No time limit" }));
    await user.click(screen.getByRole("button", { name: "Start the exam" }));

    expect(window.location.search).not.toContain("min=");
    expect(await screen.findByText("Task 1 of 12")).toBeTruthy();
    expect(screen.queryByRole("timer")).toBeNull();
    expect(screen.getAllByText("No time limit").length).toBeGreaterThan(0);
  });

  it("is not one of the ways to practise in the hub: it has its own place on the exam page", () => {
    open("#/practice");
    expect(screen.queryByText("Exam", { selector: ".game-band" })).toBeNull();
  });
});

describe("sitting an exam", () => {
  it("shows the points and the tasks, and gives no feedback while it goes on", async () => {
    const tasks = tasksOf(8, 21);
    const user = open(address(8, 21));
    expect(await screen.findByText("Task 1 of 8")).toBeTruthy();
    expect(screen.getByText(`${examMax(tasks)} points in total`)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Task \d+, not answered$/ })).toHaveLength(8);

    // Answer every task wrongly: nothing on the screen says so.
    for (const [index, task] of tasks.entries()) {
      if (task.input.type === "hand") {
        await writeLines(user, ["x = 99"]);
      } else {
        await answerOnScreen(user, task, false);
      }
      expect(document.querySelector(".answer.wrong, .answer.right, .feedback, .field-error")).toBeNull();
      expect(screen.queryByText(/Correct|Not quite|Wrong|Hint/)).toBeNull();
      if (index + 1 < tasks.length) await user.click(screen.getByRole("button", { name: /Next task/ }));
    }
    expect(screen.getAllByRole("button", { name: /^Task \d+, answered$/ })).toHaveLength(8);
  });

  it("lets the learner go to any task, change an answer, and mark a task for review", async () => {
    const tasks = tasksOf(8, 21);
    const user = open(address(8, 21));
    await screen.findByText("Task 1 of 8");

    goTo(5);
    expect(screen.getByText("Task 5 of 8")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Previous task" }));
    expect(screen.getByText("Task 4 of 8")).toBeTruthy();

    // A short task can be answered, changed and cleared again.
    const short = tasks.findIndex((task) => task.input.type === "choice");
    expect(short).toBeGreaterThanOrEqual(0);
    goTo(short + 1);
    const options = () => document.querySelectorAll<HTMLButtonElement>(".answer");
    fireEvent.click(options()[0]);
    expect(options()[0].getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(options()[1]);
    expect(options()[0].getAttribute("aria-pressed")).toBe("false");
    expect(options()[1].getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(options()[1]);
    expect(screen.getByRole("button", { name: new RegExp(`^Task ${short + 1}, not answered$`) })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Mark for review" }));
    expect(screen.getByRole("button", { name: new RegExp(`^Task ${short + 1}, not answered, marked for review$`) })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Marked for review" }));
    expect(screen.getByRole("button", { name: new RegExp(`^Task ${short + 1}, not answered$`) })).toBeTruthy();
  });

  it("refuses a line that is not an equation, as a teacher could not mark it, but accepts a wrong one", async () => {
    const tasks = tasksOf(8, 21);
    const user = open(address(8, 21));
    await screen.findByText("Task 1 of 8");
    const written = tasks.findIndex((task) => task.input.type === "hand");
    goTo(written + 1);

    fireEvent.change(screen.getByLabelText("Write the next line"), { target: { value: "2x + + 5" } });
    await user.click(screen.getByRole("button", { name: "Add line" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Nothing written yet.")).toBeTruthy();

    await writeLines(user, ["x = 123456"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(document.querySelector(".exam-lines") as HTMLElement).getAllByRole("listitem")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Delete the last line" }));
    expect(screen.getByText("Nothing written yet.")).toBeTruthy();
  });

  it("keeps the exam over a reload", async () => {
    const tasks = tasksOf(8, 21);
    const short = tasks.findIndex((task) => task.input.type === "choice");
    const user = open(address(8, 21));
    await screen.findByText("Task 1 of 8");
    goTo(short + 1);
    await answerOnScreen(user, tasks[short]);
    cleanup();

    render(<App />);
    expect(await screen.findByText(`Task ${short + 1} of 8`)).toBeTruthy();
    expect(screen.getByRole("button", { name: new RegExp(`^Task ${short + 1}, answered$`) })).toBeTruthy();
    // Opening it is not "starting" it again.
    expect(report.mock.calls.filter(([kind]) => kind === "started")).toHaveLength(1);
  });

  it("a different exam does not get another exam's answers", async () => {
    const tasks = tasksOf(8, 21);
    const short = tasks.findIndex((task) => task.input.type === "choice");
    const user = open(address(8, 21));
    await screen.findByText("Task 1 of 8");
    goTo(short + 1);
    await answerOnScreen(user, tasks[short]);
    cleanup();

    open(address(8, 22));
    await screen.findByText("Task 1 of 8");
    expect(screen.queryAllByRole("button", { name: /^Task \d+, answered$/ })).toHaveLength(0);
  });
});

describe("handing in", () => {
  it("asks first, and says which tasks have no answer", async () => {
    const tasks = tasksOf(8, 21);
    const user = open(address(8, 21));
    await screen.findByText("Task 1 of 8");
    await answerOnScreen(user, tasks[0]);

    await user.click(screen.getAllByRole("button", { name: "Check and hand in" })[0]);
    expect(screen.getByRole("heading", { level: 1, name: "Ready to hand in?" })).toBeTruthy();
    expect(screen.getByText("You have answered 1 of 8 tasks.")).toBeTruthy();
    expect(screen.getByText("No answer yet: 2, 3, 4, 5, 6, 7, 8")).toBeTruthy();
    expect(screen.getByText("After you hand in, you cannot change your answers.")).toBeTruthy();

    // Going back to a task from the list keeps everything.
    await user.click(screen.getByRole("button", { name: /^Task 4,/ }));
    expect(screen.getByText("Task 4 of 8")).toBeTruthy();
    expect(report.mock.calls.filter(([kind]) => kind === "score")).toHaveLength(0);
  });

  it("gives every task its points, a grade, the chapters and the explanations, and reports the score", async () => {
    const tasks = tasksOf(8, 21);
    const user = open(address(8, 21));
    await screen.findByText("Task 1 of 8");
    const given: (ExamAnswer | undefined)[] = [];
    for (const [index, task] of tasks.entries()) {
      // The first task is answered wrongly, the third is left blank, and the rest are right.
      if (index === 2) given.push(undefined);
      else given.push(await answerOnScreen(user, task, index !== 0));
      if (index + 1 < tasks.length) await user.click(screen.getByRole("button", { name: /Next task/ }));
    }
    await user.click(screen.getByRole("button", { name: "Check and hand in" }));
    await user.click(screen.getByRole("button", { name: "Hand in now" }));

    const results = tasks.map((task, index) => gradeExamTask(task, given[index], "en"));
    const points = results.reduce((sum, result) => sum + result.points, 0);
    const max = examMax(tasks);
    expect(await screen.findByRole("heading", { level: 1, name: "Exam handed in" })).toBeTruthy();
    expect(screen.getByText(`${points} / ${max} points`)).toBeTruthy();
    expect(document.querySelector(".exam-grade-number")!.textContent).toBe(String(examGrade(points, max)));
    expect(points).toBeLessThan(max);
    expect(points).toBeGreaterThan(0);

    // Every task is there with what it gave; the blank one says so.
    const items = [...document.querySelectorAll<HTMLElement>(".exam-items > li")];
    expect(items).toHaveLength(8);
    results.forEach((result, index) => expect(items[index].querySelector(".exam-item-points")!.textContent).toBe(`${result.points} / ${result.max}`));
    expect(items[2].textContent).toContain("Not answered");
    // A task that lost points is open and explains itself; a full one is closed.
    expect(items[0].querySelector("details")!.hasAttribute("open")).toBe(!results[0].full);
    expect(items[0].textContent).toContain(results[0].full ? "" : tasks[0].explanation[0]);
    const chapters = [...document.querySelectorAll<HTMLElement>(".exam-chapters > li")];
    expect(chapters.length).toBeGreaterThan(0);
    expect(chapters.map((chapter) => Number(/(\d+) \/ (\d+)$/.exec(chapter.textContent!)![1])).reduce((a, b) => a + b, 0)).toBe(points);

    // The score goes to Study Hub, once.
    const scores = report.mock.calls.filter(([kind]) => kind === "score");
    expect(scores).toHaveLength(1);
    expect(scores[0][1]).toMatchObject({ ref: "practice-koe", value: points, max });
  });

  it("gives full points for a perfect exam, and a 10", async () => {
    const tasks = tasksOf(8, 21);
    const user = open(address(8, 21));
    await screen.findByText("Task 1 of 8");
    for (const [index, task] of tasks.entries()) {
      await answerOnScreen(user, task);
      if (index + 1 < tasks.length) await user.click(screen.getByRole("button", { name: /Next task/ }));
    }
    await user.click(screen.getByRole("button", { name: "Check and hand in" }));
    expect(screen.getByText("Every task has an answer.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hand in now" }));

    const max = examMax(tasks);
    expect(await screen.findByText(`${max} / ${max} points`)).toBeTruthy();
    expect(document.querySelector(".exam-grade-number")!.textContent).toBe("10");
    expect(screen.queryByText(/Fix \d+ mistake/)).toBeNull();
  });

  it("puts the wrong answers in the queue of mistakes, and offers to fix them", async () => {
    const tasks = tasksOf(8, 21);
    const user = open(address(8, 21));
    await screen.findByText("Task 1 of 8");
    const short = tasks.findIndex((task) => task.input.type !== "hand");
    goTo(short + 1);
    await answerOnScreen(user, tasks[short], false);
    await user.click(screen.getByRole("button", { name: "Check and hand in" }));
    await user.click(screen.getByRole("button", { name: "Hand in now" }));

    await screen.findByRole("heading", { level: 1, name: "Exam handed in" });
    expect(screen.getByRole("button", { name: "Fix 1 mistake" })).toBeTruthy();
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Progress;
    expect(saved.missed).toHaveLength(1);
  });

  it("starts another exam with the same chapters and time", async () => {
    const tasks = tasksOf(8, 21);
    const user = open(address(8, 21, 30));
    await screen.findByText("Task 1 of 8");
    await answerOnScreen(user, tasks[0]);
    await user.click(screen.getByRole("button", { name: "Check and hand in" }));
    await user.click(screen.getByRole("button", { name: "Hand in now" }));
    await user.click(await screen.findByRole("button", { name: "Another exam" }));

    expect(window.location.pathname).toBe("/en/practice/koe/");
    expect(window.location.search).toContain(`topic=${TOPICS}`);
    expect(window.location.search).toContain("n=8");
    expect(window.location.search).toContain("min=30");
    expect(window.location.search).not.toContain("seed=21");
    expect(await screen.findByText("Task 1 of 8")).toBeTruthy();
  });
});

describe("the clock", () => {
  it("counts down, warns near the end, and hands the paper in when time is up", async () => {
    vi.useFakeTimers();
    const tasks = tasksOf(8, 21);
    open(address(8, 21, 10));
    expect(screen.getByText("Task 1 of 8")).toBeTruthy();
    expect(screen.getByRole("timer").textContent).toContain("10:00");

    // The first task is answered, and then the time runs out.
    const first = tasks[0];
    if (first.input.type === "choice") fireEvent.click(document.querySelectorAll<HTMLButtonElement>(".answer")[first.input.correct]);
    await act(async () => {
      vi.advanceTimersByTime(5 * 60 * 1000 + 1500);
    });
    expect(screen.getByRole("timer").textContent).toContain("4:5");
    expect(screen.getByRole("timer").className).toContain("exam-timer-low");

    await act(async () => {
      vi.advanceTimersByTime(5 * 60 * 1000);
    });
    expect(screen.getByRole("heading", { level: 1, name: "Exam handed in" })).toBeTruthy();
    expect(screen.getByText("Time is up, and your exam was handed in.")).toBeTruthy();
    expect(report.mock.calls.filter(([kind]) => kind === "score")).toHaveLength(1);
  });

  it("keeps counting from the start over a reload, so a reload gives no extra time", async () => {
    vi.useFakeTimers();
    open(address(8, 21, 10));
    expect(screen.getByText("Task 1 of 8")).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(3 * 60 * 1000);
    });
    cleanup();

    render(<App />);
    expect(screen.getByText("Task 1 of 8")).toBeTruthy();
    expect(screen.getByRole("timer").textContent).toContain("7:0");
  });
});
