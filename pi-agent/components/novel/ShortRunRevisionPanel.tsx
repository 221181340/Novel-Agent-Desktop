"use client";

import { useEffect, useRef, useState } from "react";
import type { ShortTaskType } from "@/lib/novel/short-task-types";
import type { ShortTaskProgress } from "@/lib/novel/short-task-progress";
import type { ShortTaskEditorReview } from "@/lib/novel/short-task-editor";
import { GenerationRequest } from "@/lib/novel/generation-request";
import { readShortTaskResponse } from "@/lib/novel/short-task-response";
import { ShortTaskProgressDisplay } from "./ShortTaskControls";
import { ShortTaskEditorReport } from "./ShortTaskEditorReport";
import styles from "./ShortTaskWorkbench.module.css";

interface Preview {
  runId: string; fingerprint: string; status: string; expectedSegments: number;
  segments: Array<{ segmentIndex: number; chapterNumber?: number; text: string; characterCount: number }>;
}

export function ShortRunRevisionPanel({ taskType, taskId, revision, model, disabled, onBusyChange, onChanged }: {
  taskType: ShortTaskType; taskId: string; revision: string;
  model: { provider: string; modelId: string; thinkingLevel?: string };
  disabled: boolean; onBusyChange: (label: string) => void; onChanged: () => Promise<void>;
}) {
  const endpoint = `/api/novel/${taskType}/${encodeURIComponent(taskId)}/run`;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [index, setIndex] = useState(0);
  const [selection, setSelection] = useState("");
  const [instruction, setInstruction] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [review, setReview] = useState<ShortTaskEditorReview>();
  const [progress, setProgress] = useState<ShortTaskProgress | null>(null);
  const [working, setWorking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const request = useRef<GenerationRequest | null>(null);
  const pendingEdit = useRef<{ signature: string; id: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || "无法读取暂停稿");
      if (!controller.signal.aborted) { setPreview(body.run); setIndex(current => Math.min(current, Math.max(0, (body.run?.segments.length ?? 1) - 1))); }
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "无法读取暂停稿"); });
    return () => controller.abort();
  }, [endpoint, revision]);
  const segment = preview?.segments[index];
  const hasFollowing = Boolean(preview && index < preview.segments.length - 1);
  const revise = async () => {
    if (!preview || !segment || request.current || disabled) return;
    const generation = new GenerationRequest();
    const signature = JSON.stringify({ model, run: preview.fingerprint, index, selection, instruction, confirmed });
    if (pendingEdit.current?.signature !== signature) pendingEdit.current = { signature, id: crypto.randomUUID() };
    request.current = generation; setWorking(true); onBusyChange("暂停稿修订"); setError(""); setMessage(""); setReview(undefined);
    try {
      const response = await generation.fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({ ...model, runId: preview.runId, expectedFingerprint: preview.fingerprint, segmentIndex: segment.segmentIndex,
          userInstruction: instruction, invalidateFollowingConfirmed: confirmed, idempotencyKey: pendingEdit.current.id,
          ...(selection ? { selectedSpans: [{ spanId: "user-selection", expectedText: selection }] } : {}) }) });
      const result = await readShortTaskResponse(response, setProgress);
      if (result.body.cancelled || generation.stopped) throw new DOMException("已停止", "AbortError");
      if (result.status < 200 || result.status >= 300) {
        const failure = result.body.error as { message?: string } | undefined;
        throw new Error(failure?.message || "暂停稿修订失败");
      }
      setReview(result.body.review as ShortTaskEditorReview | undefined);
      setMessage(result.body.status === "adopted" ? "局部修改已通过独立复核并保存。旧稿保留，可以继续生成剩余正文。"
        : result.body.status === "blocked" ? "独立复核发现阻断问题，修订提案已保留，原稿未替换。请查看报告后调整修改要求。" : "本次未改动，仍使用原稿。请核对修改范围和要求。");
      if (result.body.status === "adopted") { pendingEdit.current = null; setSelection(""); setInstruction(""); setConfirmed(false); }
      await onChanged();
    } catch (cause) {
      if (generation.stopped || (cause instanceof DOMException && cause.name === "AbortError")) { setMessage("已停止修订，原稿保留。请刷新核对已保存结果。"); await onChanged(); }
      else setError(cause instanceof Error ? cause.message : "暂停稿修订失败");
    } finally { request.current = null; setWorking(false); setStopping(false); onBusyChange(""); }
  };
  const stop = async () => {
    setStopping(true);
    try { await request.current?.stop(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "停止失败"); setStopping(false); }
  };
  if (!segment) return error ? <p role="alert">{error}</p> : null;
  return <section className={styles.resultSection} aria-label="暂停稿局部修订">
    <h3 className="font-semibold">已保存正文 · 暂停后局部修订</h3>
    <p className="my-2 text-sm text-text-muted">先停止生成，再修改已保存的文字。修改经过独立复核后采用，继续生成会读取修改后的正文。</p>
    <label>已保存段落<select aria-label="暂停稿段落" value={index} disabled={disabled || working} onChange={event => { setIndex(Number(event.target.value)); setSelection(""); setConfirmed(false); }}>
      {preview!.segments.map((value, offset) => <option key={value.segmentIndex} value={offset}>第 {value.chapterNumber ?? offset + 1} 章 · 第 {offset + 1} 段 · {value.characterCount} 字符</option>)}
    </select></label>
    <pre className="my-3 max-h-96 overflow-auto whitespace-pre-wrap leading-7" aria-label="暂停稿已保存正文">{segment.text}</pre>
    <label className="block" htmlFor={`${taskType}-run-selection`}>要修改的原文（可选，逐字粘贴；留空使用末尾局部范围）</label>
    <textarea className="my-2 w-full border border-border bg-bg-elevated p-3" id={`${taskType}-run-selection`} rows={3} value={selection} disabled={disabled || working} onChange={event => setSelection(event.target.value)} />
    <label className="block" htmlFor={`${taskType}-run-instruction`}>暂停稿修改要求</label>
    <textarea className="my-2 w-full border border-border bg-bg-elevated p-3" id={`${taskType}-run-instruction`} rows={3} value={instruction} disabled={disabled || working} onChange={event => setInstruction(event.target.value)} />
    {hasFollowing && <label className="my-2 block"><input type="checkbox" checked={confirmed} disabled={disabled || working} onChange={event => setConfirmed(event.target.checked)} /> 我确认本段之后已保存的段落需要重新生成，旧文件保留。</label>}
    <button className="border border-accent px-4 py-2 disabled:opacity-40" type="button" disabled={disabled || working || !instruction.trim() || !model.modelId || (hasFollowing && !confirmed)} onClick={() => void revise()}>修订暂停稿并独立复核</button>
    {working && <button className="ml-3 border border-border px-4 py-2" type="button" disabled={stopping} onClick={() => void stop()}>{stopping ? "正在停止…" : "停止修订"}</button>}
    {progress && <ShortTaskProgressDisplay progress={progress} operation="暂停稿修订与复核" />}
    {error && <p role="alert" className="my-3 text-danger">{error}</p>}
    {message && <p role="status" className="my-3">{message}</p>}
    {review && <ShortTaskEditorReport review={review} />}
  </section>;
}
