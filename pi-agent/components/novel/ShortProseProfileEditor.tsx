"use client";

import { useCallback, useEffect, useId, useState } from "react";
import type { ShortProseProfileDocument } from "@/lib/novel/short-prose-profile-store";
import type { ShortTaskType } from "@/lib/novel/short-task-types";

export function ShortProseProfileEditor({ taskType, taskId, disabled }: { taskType: ShortTaskType; taskId: string; disabled: boolean }) {
  const id = useId();
  const endpoint = `/api/novel/${taskType}/${encodeURIComponent(taskId)}/prose-profile`;
  const [document, setDocument] = useState<ShortProseProfileDocument | null>(null);
  const [voice, setVoice] = useState("");
  const [reference, setReference] = useState("");
  const [approved, setApproved] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const accept = useCallback((value: ShortProseProfileDocument | null) => {
    setDocument(value);
    setVoice(value?.profile?.voicePreference ?? "");
    setReference(value?.profile?.referenceExcerpt ?? "");
    setApproved(value?.referenceApproved ?? false);
    setLoaded(true);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok) throw new Error(value.error?.message ?? "无法读取口吻配置");
        if (!controller.signal.aborted) accept(value.document);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "无法读取口吻配置");
      });
    return () => controller.abort();
  }, [endpoint, accept, reload]);

  const voiceCount = [...voice.trim()].length;
  const referenceCount = [...reference.trim()].length;
  const validation = voiceCount > 200 ? "口吻偏好超过 200 字，请自行缩短。" : referenceCount > 200 ? "参照超过 200 字，请重新选择完整片段；不会自动截断。" : referenceCount && !approved ? "使用短参照前，请明确确认使用权和认可。" : "";
  const changed = voice !== (document?.profile?.voicePreference ?? "") || reference !== (document?.profile?.referenceExcerpt ?? "") || approved !== (document?.referenceApproved ?? false);
  async function save(useDefault: boolean) {
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: document?.revision ?? null, ...(useDefault ? { useDefault: true } : { voicePreference: voice, referenceExcerpt: reference, referenceApproved: approved }) }),
      });
      const value = await response.json();
      if (!response.ok) {
        if (response.status === 409) setLoaded(false);
        throw new Error(value.error?.message ?? "无法保存口吻配置");
      }
      accept(value.document);
      setMessage(useDefault ? "已恢复默认口吻，不使用短参照。" : "已保存，将用于下一次正文生成；已有正文不会被改写。");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "无法保存口吻配置"); }
    finally { setSaving(false); }
  }
  const fieldClass = "mt-1 block w-full border border-border bg-bg-elevated px-3 py-2 text-sm text-text focus:outline-2 focus:outline-accent";
  const buttonClass = "min-h-10 border border-border px-3 text-sm hover:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40";
  return <details className="mb-3 border border-border-subtle bg-bg p-4 text-sm text-text" aria-busy={saving}>
    <summary className="cursor-pointer py-1 font-semibold focus-visible:outline-2 focus-visible:outline-accent">作品口吻与短参照（可选）</summary>
    <p id={`${id}-help`} className="mt-2 text-text-muted">不设置则沿用现有来源口吻。只影响后续正文表达，不改变人物事实、计划、视角或时态；保存不调用模型。</p>
    <fieldset disabled={disabled || saving || !loaded} className="mt-3 space-y-3 disabled:opacity-60" aria-describedby={`${id}-help`}>
      <label className="block" htmlFor={`${id}-voice`}>口吻偏好（启用时填写，{voiceCount}/200 字）
        <textarea id={`${id}-voice`} className={fieldClass} rows={2} value={voice} onChange={(event) => { setVoice(event.target.value); setMessage(""); }} />
      </label>
      <label className="block" htmlFor={`${id}-reference`}>短参照（可留空，{referenceCount}/200 字）
        <textarea id={`${id}-reference`} className={fieldClass} rows={3} value={reference} onChange={(event) => { setReference(event.target.value); setApproved(false); setMessage(""); }} aria-describedby={`${id}-reference-help`} />
      </label>
      <p id={`${id}-reference-help`} className="text-text-muted">仅粘贴你有权使用的原文，或本作品中你已认可的完整片段。只参考口吻，不搬用事实、人物或原句；修改片段后需重新确认。</p>
      {referenceCount > 0 && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={approved} onChange={(event) => { setApproved(event.target.checked); setMessage(""); }} />我确认有权使用，并认可此段作为口吻参照。</label>}
      {validation && <p role="alert" className="text-danger">{validation}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} disabled={!voiceCount || Boolean(validation) || !changed} onClick={() => void save(false)}>{saving ? "保存中…" : "保存口吻配置"}</button>
        <button type="button" className={buttonClass} disabled={!document?.profile && !changed} onClick={() => void save(true)}>恢复默认口吻</button>
      </div>
      {changed && <p className="text-text-muted">尚未保存；正文生成仍使用上次保存的配置。</p>}
    </fieldset>
    {error && <p role="alert" className="mt-3 text-danger">{error}</p>}
    {error && !loaded && <button type="button" className={`${buttonClass} mt-2`} disabled={disabled || saving} onClick={() => { setError(""); setReload((value) => value + 1); }}>重新读取已保存配置</button>}
    {message && <p role="status" className="mt-3 text-text-muted">{message}</p>}
  </details>;
}
