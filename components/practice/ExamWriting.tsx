"use client";

import { useId, useState, type FormEvent } from "react";
import { Undo2 } from "lucide-react";
import { useI18n } from "@/hooks/useLang";
import { engineText, readWritten } from "@/lib/equations";
import { MathPad } from "@/components/solver/MathPad";

interface ExamWritingProps {
  lines: readonly string[];
  onChange: (lines: string[]) => void;
}

/**
 * Where a solution is written in an exam: line after line, like exam paper.
 *
 * Nothing is checked here. A line is only turned away when it cannot be read as an equation at all, because a
 * teacher could not mark it either; a wrong line is accepted like any other, and found out when the exam is
 * handed in. The same key pad as everywhere else is there for phones.
 */
export function ExamWriting({ lines, onChange }: ExamWritingProps) {
  const { lang, t } = useI18n();
  const words = t.exam;
  const written = engineText(lang);
  const id = useId();
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  function add(event?: FormEvent) {
    event?.preventDefault();
    const text = value.trim();
    if (text === "") return;
    const read = readWritten(text.includes("||") ? text.slice(0, text.indexOf("||")) : text);
    if (!read.ok) {
      const reason = written.written[read.problem];
      setProblem(`${reason.title}. ${reason.body}`);
      return;
    }
    onChange([...lines, text]);
    setValue("");
    setProblem(null);
  }

  function removeLast() {
    onChange(lines.slice(0, -1));
    setProblem(null);
  }

  return (
    <section className="exam-writing" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="exam-writing-title">
        {words.yourLines}
      </h3>
      {lines.length === 0 ? (
        <p className="exam-lines-empty">{words.noLines}</p>
      ) : (
        <ol className="exam-lines">
          {lines.map((line, index) => (
            <li key={`${index}-${line}`}>
              <span className="exam-line-no" aria-hidden="true">
                {index + 1}
              </span>
              <span className="exam-line-text">{line.replace(/-/g, "−")}</span>
            </li>
          ))}
        </ol>
      )}

      <form className="hand-form exam-form" onSubmit={add} noValidate>
        <label className="build-label" htmlFor={`${id}-field`}>
          {words.lineLabel}
        </label>
        <MathPad
          inputId={`${id}-field`}
          value={value}
          onChange={(next) => {
            setValue(next);
            setProblem(null);
          }}
          bar={{ name: t.solver.hand.barKey }}
        />
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        <div className="action-buttons">
          <button type="submit" className="button-primary" disabled={value.trim() === ""}>
            {words.addLine}
          </button>
          <button type="button" className="button-secondary" onClick={removeLast} disabled={lines.length === 0}>
            <Undo2 size={16} aria-hidden="true" /> {words.deleteLine}
          </button>
        </div>
      </form>
    </section>
  );
}
