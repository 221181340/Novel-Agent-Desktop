"use client";

import { continuationTargetError, MAX_CONTINUATION_CHAPTERS } from "@/lib/novel/short-continuation-targets";
import styles from "./ShortTaskWorkbench.module.css";

export function ContinuationTargets({ id, chapters, chars, onChapters, onChars }: {
  id: string; chapters: number; chars: number;
  onChapters: (value: number) => void; onChars: (value: number) => void;
}) {
  const error = continuationTargetError(chars, chapters);
  return <fieldset className={styles.targetFields} aria-describedby={`${id}-hint`}>
    <legend className="sr-only">本轮续写目标</legend>
    <label htmlFor={`${id}-chapters`}>续写章数
      <div className={styles.numberField}><input id={`${id}-chapters`} type="number" min={1} max={MAX_CONTINUATION_CHAPTERS} step={1}
        value={Number.isNaN(chapters) ? "" : chapters} onChange={event => onChapters(event.target.valueAsNumber)} aria-invalid={Boolean(error)} /><span>章</span></div>
    </label>
    <label htmlFor={`${id}-chars`}>本轮总字符数
      <div className={styles.numberField}><input id={`${id}-chars`} type="number" min={100} max={200000} step={100}
        value={Number.isNaN(chars) ? "" : chars} onChange={event => onChars(event.target.valueAsNumber)} aria-invalid={Boolean(error)} /><span>字符</span></div>
    </label>
    <p id={`${id}-hint`} className={styles.targetHint} data-error={Boolean(error)} role={error ? "alert" : undefined}>
      {error || `新增 ${chapters} 章 · 平均每章约 ${Math.round(chars / chapters).toLocaleString()} 字符；含标点、空格和换行，不含已有正文。`}
    </p>
  </fieldset>;
}
