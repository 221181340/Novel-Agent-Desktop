"use client";

import { useEffect, useState } from "react";
import type { ShortTaskProgress } from "@/lib/novel/short-task-progress";
import { getModuleModelPreferences, type ModelPreferenceCatalog } from "@/lib/model-preference-client";
import type { ModelPreferenceScope } from "@/lib/model-preference-scope";
import styles from "./ShortTaskWorkbench.module.css";

export interface ShortModelOption { provider: string; id: string; name: string }
export interface ShortModelSelection { provider: string; modelId: string; thinkingLevel?: string }
export function ShortTaskProgressDisplay({ progress, operation }: { progress: ShortTaskProgress; operation: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (progress.status !== "running") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [progress.status, progress.startedAt]);
  const elapsed = Math.max(0, Math.floor((now - (progress.startedAt ?? now)) / 1000));
  const output = progress.outputChars?.toLocaleString();
  const estimated = (progress.basis === "characters" || progress.basis === "chapters") && progress.status === "running";
  return <div className={styles.generationProgress} data-status={progress.status} role="status" aria-live="polite">
    <div><strong>{operation}{progress.status === "cancelled" ? " · 已停止" : progress.status === "paused" ? " · 已暂停" : progress.status === "error" ? " · 未完成" : ""}</strong><span>{progress.status === "cancelled" ? "已停止" : progress.percent === null ? progress.outputChars ? `已输出 ${output} 字符` : "等待输出" : `${estimated ? "约 " : ""}${progress.percent}%`}</span></div>
    <progress max={100} value={progress.status === "cancelled" ? 0 : progress.percent ?? undefined} aria-label={`${operation}进度`} />
    <p>{progress.message}{progress.startedAt && progress.status === "running" && <span aria-live="off"> · 已等待 {elapsed} 秒</span>}</p>
    {(operation === "生成计划" || operation === "生成合同") && (progress.status === "running" || progress.status === "completed") && <p>{progress.status === "completed" ? "计划已保存，请在“目标与计划”确认后生成正文。" : "当前正在生成章节计划，尚未开始正文；计划完成后需先确认。"}</p>}
    {output !== undefined && <p>{progress.targetChars ? `${progress.basis === "chapters" ? "本章" : ""}已输出 ${output} / 目标 ${progress.targetChars.toLocaleString()} 字符${progress.status === "running" ? ` · ${progress.basis === "chapters" ? "按已保存章节与本章字符数估算" : "按字符数估算"}，保存前最多 99%` : ""}` : `已接收 ${output} 个输出字符${progress.status === "running" ? " · 总量未知，不估算百分比" : ""}`}</p>}
  </div>;
}
export function ShortTaskControls({ id, scope, models, selected, catalog, loading, error, disabled, onChange, onReload, progress, operation }: {
  id: string; models: ShortModelOption[]; selected: ShortModelSelection;
  scope: ModelPreferenceScope;
  catalog: ModelPreferenceCatalog;
  loading: boolean; error: string; disabled: boolean;
  onChange: (model: ShortModelSelection) => void; onReload: () => void;
  progress: ShortTaskProgress | null; operation: string;
}) {
  const [saveError, setSaveError] = useState("");
  const modelPreferences = getModuleModelPreferences(scope);
  const selectedIndex = models.findIndex(model => model.provider === selected.provider && model.id === selected.modelId);
  return <div className={styles.operationControls}>
    <div className={styles.modelRow}>
      <label htmlFor={id}>调用模型</label>
      <select id={id} disabled={disabled || loading || !models.length} value={selectedIndex < 0 ? "" : String(selectedIndex)}
        onChange={event => {
          const model = models[Number(event.target.value)];
          if (!model) return;
          const target = { provider: model.provider, modelId: model.id };
          const selection = { ...target, thinkingLevel: modelPreferences.preferredThinkingLevel(catalog, target, "auto") };
          onChange(selection);
          setSaveError("");
          void modelPreferences.save(selection, selection.thinkingLevel).catch(cause => setSaveError(cause.message));
        }}>
        {selectedIndex < 0 && <option value="">{loading ? "正在读取模型…" : selected.modelId ? "已选模型暂不可用，请手动更换" : "暂无可用模型"}</option>}
        {models.map((model, index) => <option key={JSON.stringify([model.provider, model.id])} value={index}>{model.name || model.id} · {model.provider}</option>)}
      </select>
      <button type="button" disabled={disabled || loading} onClick={onReload}>刷新模型</button>
    </div>
    <div className={styles.modelRow}>
      <label htmlFor={`${id}-thinking`}>推理强度</label>
      <select id={`${id}-thinking`} disabled={disabled || loading || selectedIndex < 0} value={selected.thinkingLevel ?? "auto"}
        onChange={event => {
          const thinkingLevel = event.target.value;
          onChange({ ...selected, thinkingLevel });
          setSaveError("");
          void modelPreferences.save(selected, thinkingLevel).catch(cause => setSaveError(cause.message));
        }}>
        <option value="auto">自动</option>
        {(catalog.thinkingLevels?.[`${selected.provider}:${selected.modelId}`] ?? []).map(level => <option key={level} value={level}>{({ off: "关闭", minimal: "最低", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高" } as Record<string, string>)[level] ?? level}</option>)}
      </select>
    </div>
    {(error || saveError || (!loading && !models.length)) && <p role="status" className={styles.modelHint}>{error || saveError || "请先在客户端设置中添加可用模型，再刷新列表。"}</p>}
    <p className={styles.modelHint}>模型与推理强度用于分析、计划、正文和审查；手动选择后保存，下次打开继续使用。</p>
    {progress && <ShortTaskProgressDisplay progress={progress} operation={operation} />}
  </div>;
}
