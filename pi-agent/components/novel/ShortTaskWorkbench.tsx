"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppIcon } from "@/components/AppIcon";
import { getModuleModelPreferences, type ModelPreferenceCatalog } from "@/lib/model-preference-client";
import { normalizeModelSelection } from "@/lib/model-selection";
import { AppDialog } from "@/components/ui/AppDialog";
import { ShortTaskControls, ShortTaskProgressDisplay, type ShortModelOption } from "./ShortTaskControls";
import { ShortTaskCreateForm, type ShortTaskCreateInput } from "./ShortTaskCreateForm";
import { readShortTaskResponse } from "@/lib/novel/short-task-response";
import { GenerationRequest } from "@/lib/novel/generation-request";
import type { ShortTaskProgress } from "@/lib/novel/short-task-progress";
import { ContinuationTargets } from "./ContinuationTargets";
import { ShortProseProfileEditor } from "./ShortProseProfileEditor";
import { AuthorStudio } from "./AuthorStudio";
import { QuickPreview, libraryNavigation, useLibraryView, type LibraryPreview } from "./LibraryTools";
import { continuationTargetError } from "@/lib/novel/short-continuation-targets";
import { continuationPlanDirection, type ContinuationPlanDirection } from "@/lib/novel/short-plan-direction";
import { createInFlightRequestDeduper } from "@/lib/client-request-deduper";
import { describeShortReviewLengthIssue } from "@/lib/novel/short-review-length-issue";
import { formatShortDialogueRatio } from "@/lib/novel/short-dialogue-ratio";
import { ShortTaskEditorReport } from "./ShortTaskEditorReport";
import { ShortRunRevisionPanel } from "./ShortRunRevisionPanel";
import type { ShortTaskEditorReview } from "@/lib/novel/short-task-editor";
import styles from "./ShortTaskWorkbench.module.css";

import type { ShortTaskType } from "@/lib/novel/short-task-types";

type JsonRecord = Record<string, unknown>;

interface TaskSummary {
  taskId: string;
  title: string;
  status: string;
  updatedAt: string;
  sourceVersion: number;
  currentSourceSnapshotId: string | null;
  currentArtifacts: JsonRecord;
  projectId?: string | null;
  projectContextStatus?: "unbound" | "bound" | "stale";
}

interface WorkspaceState {
  task: TaskSummary;
  projectContext?: JsonRecord | null;
  projectContextIssue?: { code: string; message: string } | null;
  source: JsonRecord | null;
  sourcePreview: JsonRecord | null;
  analysis: JsonRecord | null;
  candidates: JsonRecord | null;
  plan: JsonRecord | null;
  contract: JsonRecord | null;
  confirmation: JsonRecord | null;
  run: JsonRecord | null;
  draft: JsonRecord | null;
  review: JsonRecord | null;
  history?: JsonRecord[];
}

interface ModelSelection {
  provider: string;
  modelId: string;
  thinkingLevel?: string;
}

// React StrictMode replays mount effects in development. Share only
// overlapping reads so entering a short-fiction workbench does not hit the
// same endpoints twice while later refreshes remain live.
const dedupeShortTaskRequest = createInFlightRequestDeduper();

type JsonCacheEntry = {
  value?: JsonRecord;
  expiresAt: number;
  request?: Promise<JsonRecord>;
};

// Module switches remount this workbench. Keep the small catalogs warm for a
// short window so a switch does not re-scan the workspace or reload models.
// Mutating actions still use `force` below when the user explicitly refreshes.
const shortTaskCatalogCache = new Map<string, JsonCacheEntry>();

function readShortTaskCatalog(
  key: string,
  load: () => Promise<JsonRecord>,
  ttlMs: number,
  force = false,
): Promise<JsonRecord> {
  const current = shortTaskCatalogCache.get(key);
  if (!force && current?.value && current.expiresAt > Date.now()) return Promise.resolve(current.value);
  if (!force && current?.request) return current.request;

  const request = load().then((value) => {
    const latest = shortTaskCatalogCache.get(key);
    // A forced refresh may have replaced this request. Never let an older
    // response overwrite the newer catalog.
    if (!latest || latest.request === request) {
      shortTaskCatalogCache.set(key, { value, expiresAt: Date.now() + ttlMs });
    }
    return value;
  });
  shortTaskCatalogCache.set(key, { expiresAt: 0, request });
  void request.catch(() => {
    if (shortTaskCatalogCache.get(key)?.request === request) shortTaskCatalogCache.delete(key);
  });
  return request;
}

const LABELS: Record<ShortTaskType, { title: string; kicker: string; description: string }> = {
  "short-continuation": {
    title: "短篇续写",
    kicker: "承接故事 · 延续情绪",
    description: "从已有开篇出发，让人物的下一步有迹可循。",
  },
  "short-imitation": {
    title: "短篇仿写",
    kicker: "学习写法 · 创造新故事",
    description: "读懂参考作品的吸引力，把写作方法转成自己的故事。",
  },
};

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberValue(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function recordValue(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

function arrayValue(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter((item): item is JsonRecord => Boolean(recordValue(item))) : [];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())) : [];
}

function confidenceLabel(value: unknown): string {
  const confidence = numberValue(value, -1);
  return confidence >= 0 ? `${Math.round(confidence * 100)}%` : "";
}

function ResultSection({ title, eyebrow, children }: { title: string; eyebrow: string; children: ReactNode }) {
  return (
    <section className={styles.resultSection}>
      <div className={styles.eyebrow}>{({ DRAFT: "故事正文", "QUALITY GATE": "审查与修改", "CONFIRMED DIRECTION": "故事蓝图" } as Record<string, string>)[eyebrow] ?? eyebrow}</div>
      <h3 className="mt-1 text-[15px] font-semibold text-text-strong">{title}</h3>
      {children}
    </section>
  );
}

function StoryProse({ text }: { text: string }) {
  return <article className={styles.prose} data-reading-surface aria-label="正文成果">{text.split(/\n+/u).filter(line => line.trim()).map((line, index) =>
    <p key={index} className={/^(?:#{1,3}\s|第[零〇一二三四五六七八九十百千万两0-9]+章)/u.test(line.trim()) ? styles.chapterHeading : undefined}>{line}</p>
  )}</article>;
}

function AnalysisDetails({ taskType, analysis }: { taskType: ShortTaskType; analysis: JsonRecord }) {
  if (taskType === "short-continuation") {
    const pointOfView = recordValue(analysis.pointOfView);
    const tense = recordValue(analysis.tense);
    const style = recordValue(analysis.styleMetrics);
    return (
      <details open className={styles.analysisResults}>
        <summary>来源分析详情<span>人物、事实与续写线索</span></summary>
        <div className="grid gap-3 pb-1 text-[12px] leading-5 text-text-muted sm:grid-cols-2">
          <div className="border border-border-subtle bg-bg-elevated p-3"><span className="text-text-dim">视角 / 时态</span><strong className="mt-1 block text-text-strong">{stringValue(pointOfView?.value) || "未识别"} · {stringValue(tense?.value) || "未识别"}</strong></div>
          <div className="border border-border-subtle bg-bg-elevated p-3"><span className="text-text-dim">当前情绪</span><strong className="mt-1 block text-text-strong">{stringValue(analysis.currentEmotionalState) || "未识别"}</strong></div>
          <div className="border border-border-subtle bg-bg-elevated p-3"><span className="text-text-dim">最后不可逆事件</span><p className="mt-1 text-text-strong">{stringValue(analysis.lastIrreversibleEvent) || "未识别"}</p></div>
          <div className="border border-border-subtle bg-bg-elevated p-3"><span className="text-text-dim">下一步压力</span><p className="mt-1 text-text-strong">{stringValue(analysis.nextPressure) || "未识别"}</p></div>
        </div>
        {style ? <div className="mt-3"><h4 className="text-[12px] font-semibold text-text-strong">原文阅读节奏基线</h4><div className="mt-2 grid gap-2 text-[12px] sm:grid-cols-2 lg:grid-cols-4"><div className="border border-border-subtle bg-bg-elevated p-2"><span className="text-text-dim">段落中位数</span><strong className="mt-1 block text-text-strong">{numberValue(style.medianParagraphChars, 0)} 字</strong></div><div className="border border-border-subtle bg-bg-elevated p-2"><span className="text-text-dim">对白占比</span><strong className="mt-1 block text-text-strong">{formatShortDialogueRatio(style.dialogueCharRatio)}</strong></div><div className="border border-border-subtle bg-bg-elevated p-2"><span className="text-text-dim">解释连接词</span><strong className="mt-1 block text-text-strong">{numberValue(style.explanatoryConnectorsPerThousand, 0)} / 千字</strong></div><div className="border border-border-subtle bg-bg-elevated p-2"><span className="text-text-dim">程序词</span><strong className="mt-1 block text-text-strong">{numberValue(style.proceduralTermsPerThousand, 0)} / 千字</strong></div></div></div> : <p className="mt-3 border border-border-subtle bg-bg-elevated px-3 py-2 text-[12px] leading-5 text-text-dim">这是旧版来源分析；重新分析后会补充段落、对白、解释密度与程序词基线。</p>}
        {arrayValue(analysis.entities).length > 0 && <div className={styles.analysisPeople}><h4>人物与关系</h4><ul>{arrayValue(analysis.entities).map((person, index) => <li key={index}><strong>{stringValue(person.name)}</strong><p>{stringValue(person.role)}</p>{stringList(person.relationships).map((relationship, i) => <p key={i}>{relationship}</p>)}</li>)}</ul></div>}
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div><h4 className="text-[12px] font-semibold text-text-strong">原文事实</h4><ol className="mt-2 space-y-2">{arrayValue(analysis.observedFacts).map((item, index) => <li key={`${index}-${stringValue(item.fact)}`} className="border-l-2 border-accent/45 pl-3 text-[12px] leading-5 text-text-muted"><span className="text-text-strong">{stringValue(item.fact)}</span>{confidenceLabel(item.confidence) && <span className="ml-2 text-[12px] text-text-dim">置信 {confidenceLabel(item.confidence)}</span>}<span className="mt-1 block text-[12px] text-text-dim">原文：{stringValue(recordValue(item.sourceSpan)?.quote)}</span></li>)}</ol></div>
          <div><h4 className="text-[12px] font-semibold text-text-strong">推断与未决线</h4><ol className="mt-2 space-y-2">{arrayValue(analysis.inferences).map((item, index) => <li key={`${index}-${stringValue(item.inference)}`} className="border-l-2 border-border pl-3 text-[12px] leading-5 text-text-muted">{stringValue(item.inference)}{confidenceLabel(item.confidence) && <span className="ml-2 text-[12px] text-text-dim">置信 {confidenceLabel(item.confidence)}</span>}</li>)}</ol><ul className="mt-3 space-y-1 text-[12px] leading-5 text-text-muted">{stringList(analysis.unresolvedThreads).map((item) => <li key={item}>· {item}</li>)}</ul></div>
        </div>
      </details>
    );
  }

  const style = recordValue(analysis.styleProfile);
  const doNotCopy = recordValue(analysis.doNotCopy);
  return (
    <details open className={styles.analysisResults}>
      <summary>来源分析详情<span>写作机制与仿写边界</span></summary>
      <p className="text-[12px] leading-5 text-text-muted">{stringValue(analysis.sourceOverview)}</p>
      <dl className={styles.analysisMetrics} aria-label="样文表达特征">
        {[['视角', style?.pointOfView], ['时态', style?.tense], ['句长', style?.sentenceLength], ['段长', style?.paragraphLength], ['对白占比', formatShortDialogueRatio(style?.dialogueRatio)]].map(([label, value]) => <div key={String(label)}><dt>{String(label)}</dt><dd>{stringValue(value) || "未识别"}</dd></div>)}
      </dl>
      <dl className={styles.analysisRhythm} aria-label="样文信息与情绪">
        {[['信息节拍', style?.informationReleaseRhythm], ['情绪密度', style?.emotionalDensity]].map(([label, value]) => <div key={String(label)}><dt>{String(label)}</dt><dd>{stringValue(value) || "未识别"}</dd></div>)}
      </dl>
      <div className={styles.analysisMechanisms}><h4>可迁移机制</h4><ol>{arrayValue(analysis.mechanisms).map((item) => <li key={stringValue(item.mechanismId)}><strong>{stringValue(item.function)}</strong><p>{stringValue(item.description)}</p></li>)}</ol></div>
      <div className="mt-3 border border-danger/20 bg-danger-bg p-3"><h4 className="text-[12px] font-semibold text-text-strong">不可复制清单</h4><p className="mt-1 text-[12px] leading-5 text-text-muted">人物、地点、关系、事件链、场景顺序、揭示装置和结尾机关都只用于拦截相似内容。</p><div className="mt-2 flex flex-wrap gap-1.5">{doNotCopy && Object.values(doNotCopy).flatMap((value) => stringList(value)).map((item, index) => <span key={`${index}-${item}`} className="border border-danger/20 bg-bg px-2 py-1 text-[12px] text-text-muted">{item}</span>)}</div></div>
    </details>
  );
}

function PlanDetails({ taskType, plan, directionBasis }: { taskType: ShortTaskType; plan: JsonRecord; directionBasis?: ContinuationPlanDirection | null }) {
  const chapters = arrayValue(plan.chapters);
  const outline = chapters.length ? chapters : taskType === "short-continuation" ? arrayValue(plan.beats) : arrayValue(plan.outline);
  return (
    <ResultSection title={taskType === "short-continuation" ? "续写计划详情" : "新故事合同详情"} eyebrow="CONFIRMED DIRECTION">
      {directionBasis && <div className={styles.planBasis} aria-label="章节计划采用的走向" data-changed={directionBasis.changed}>
        <span>本计划基于</span><strong>{directionBasis.planLabel}</strong>
        {directionBasis.changed ? <p role="status">当前选中：{directionBasis.selectedLabel}。下方仍是原走向的章节计划，尚未按当前选择更新。请重新生成计划，或切回本计划采用的走向。</p> : <p>以下章节按这个走向生成；切换上方走向不会自动改写已有计划。</p>}
      </div>}
      <div className="mt-3 grid gap-3 text-[12px] sm:grid-cols-2">
        <div className="border border-border-subtle bg-bg-elevated p-3"><span className="text-text-dim">标题</span><strong className="mt-1 block text-text-strong">{stringValue(plan.title)}</strong></div>
        <div className="border border-border-subtle bg-bg-elevated p-3"><span className="text-text-dim">计划规模{taskType === "short-continuation" ? ` · ${chapters.length || 1} 章` : ""}</span><strong className="mt-1 block tabular-nums text-text-strong">{numberValue(plan.targetChars, 0).toLocaleString()} 字符</strong></div>
        <div className="border border-border-subtle bg-bg-elevated p-3 sm:col-span-2"><span className="text-text-dim">{taskType === "short-continuation" ? "承接概要" : "核心冲突"}</span><p className="mt-1 leading-5 text-text-strong">{stringValue(taskType === "short-continuation" ? plan.summary : plan.coreConflict)}</p></div>
      </div>
      {taskType === "short-continuation" ? <div className="mt-3 grid gap-2 text-[12px] sm:grid-cols-2"><p><span className="text-text-dim">即时目标：</span>{stringValue(plan.immediateObjective)}</p><p><span className="text-text-dim">主要阻力：</span>{stringValue(plan.resistance)}</p><p><span className="text-text-dim">主角选择：</span>{stringValue(plan.protagonistChoice)}</p><p><span className="text-text-dim">状态变化：</span>{stringValue(plan.consequenceStateChange)}</p></div> : <div className="mt-3 grid gap-2 text-[12px] sm:grid-cols-2"><p><span className="text-text-dim">新场景：</span>{stringValue(plan.setting)}</p><p><span className="text-text-dim">结尾承诺：</span>{stringValue(plan.endingPromise)}</p><p className="sm:col-span-2"><span className="text-text-dim">新因果链：</span>{stringList(plan.causalChain).join(" → ")}</p></div>}
      {taskType === "short-continuation" && arrayValue(plan.threadPlans).length > 0 && <div className="mt-3"><h4>线索安排</h4><ul>{arrayValue(plan.threadPlans).map((thread, index) => <li className="mt-2 border-l-2 border-border pl-3 text-sm" key={index}><strong>{stringValue(thread.thread)}</strong><p>{thread.state === "must-payoff" ? `本轮兑现 · 第 ${numberValue(thread.chapterNumber, 0)} 章` : "本轮保留悬念"}：{stringValue(thread.resolution)}</p></li>)}</ul></div>}
      <div className="mt-4"><h4 className="text-[12px] font-semibold text-text-strong">{chapters.length ? `章节计划 · ${chapters.length} 章` : "兼容旧版行动节拍"}</h4><ol className="mt-2 grid gap-3">{outline.map((item, index) => chapters.length ? <li key={`${index}-${stringValue(item.title)}`} className="border border-border-subtle bg-bg-elevated p-3"><div className="flex items-start justify-between gap-3"><div><span className="text-[12px] font-semibold tracking-wide text-text-dim">第 {numberValue(item.chapterNumber, index + 2)} 章</span><strong className="mt-1 block text-[12px] text-text-strong">{stringValue(item.title)}</strong></div><span className="shrink-0 text-[12px] tabular-nums text-text-dim">{numberValue(item.targetChars, 0).toLocaleString()} 字符</span></div><p className="mt-2 text-[12px] leading-5 text-text-strong">读者期待：{stringValue(item.readerPromise)}</p><div className="mt-2 grid gap-1 text-[12px] leading-5 text-text-muted sm:grid-cols-2"><p>核心场景：{stringValue(item.centralScene)}</p><p>冲突升级：{stringValue(item.conflictEscalation)}</p><p>情绪转折：{stringList(item.emotionTurns).join(" → ")}</p><p>局部兑现：{stringValue(item.localPayoff)}</p></div><p className="mt-2 border-l-2 border-accent/45 pl-2 text-[12px] leading-5 text-text-muted">章末牵引：{stringValue(item.endingPull)}</p></li> : <li key={`${index}-${stringValue(item.objective)}`} className="grid gap-1 border-l-2 border-accent/45 pl-3 text-[12px] leading-5 text-text-muted sm:grid-cols-[22px_1fr]"><span className="font-mono text-text-dim">{String(index + 1).padStart(2, "0")}</span><span><strong className="text-text-strong">{stringValue(item.objective)}</strong> → {stringValue(item.action)} → {stringValue(item.response)} → {stringValue(item.result)}</span></li>)}</ol></div>
    </ResultSection>
  );
}

function ReviewDetails({ taskType, review }: { taskType: ShortTaskType; review: JsonRecord }) {
  const groups = taskType === "short-continuation"
    ? [["事实矛盾", review.contradictions], ["视角 / 时态", review.povTenseSwitches], ["接缝", review.seamWarnings], ["重复", review.repetitionSignals]] as const
    : [["人物实体", review.entitySignals], ["连续短语", review.phraseSignals], ["事件链", review.eventChainSignals], ["场景顺序", review.sceneOrderSignals]] as const;
  const lengthCheck = recordValue(review.lengthCheck);
  const lengthIssue = describeShortReviewLengthIssue(lengthCheck);
  const chapterCheck = recordValue(review.chapterCheck);
  const styleReview = recordValue(review.styleReview);
  const readerExperience = recordValue(review.readerExperience);
  const sourceStyle = recordValue(readerExperience?.source);
  const draftStyle = recordValue(readerExperience?.draft);
  const readerSignals = arrayValue(readerExperience?.signals);
  return (
    <ResultSection title="质量审查报告" eyebrow="QUALITY GATE">
      <ShortTaskEditorReport review={review.editorReview as ShortTaskEditorReview | undefined} />
      <div className={`mt-3 border px-3 py-3 text-[12px] ${review.readyToExport ? "border-accent/25 bg-accent/8" : "border-danger/35 bg-danger-bg"}`}><strong className="text-text-strong">{review.readyToExport ? "自动门禁通过" : "自动门禁未通过"}</strong><span className="ml-2 text-text-muted">{lengthCheck ? `实际 ${numberValue(lengthCheck.actualChars, 0).toLocaleString()} / 目标 ${numberValue(lengthCheck.targetChars, 0).toLocaleString()} 字符` : "请检查下列信号"}</span>{taskType === "short-imitation" && stringValue(styleReview?.fitSummary) && <p className="mt-2 leading-5 text-text-muted">{stringValue(styleReview?.fitSummary)}</p>}</div>
      {lengthIssue && <p className="mt-3 text-[12px] leading-5 text-danger" role="status">篇幅未达导出要求：{lengthIssue}</p>}
      {taskType === "short-imitation" && chapterCheck && <p className="mt-3 text-[12px] leading-5 text-text-muted" role="status">章节核对：{chapterCheck.status === "matched" ? "与约定一致" : chapterCheck.status === "unverified" ? "未验证：尚不能确认已包含约定章节，请核对章名与完整正文。" : "与约定不一致，请核对缺章、重复、顺序或空章。"} 自动检查不代表文学效果已获认可。</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">{groups.map(([label, value]) => { const signals = arrayValue(value); return <div key={label} className="border border-border-subtle bg-bg-elevated p-3"><div className="flex items-center justify-between gap-2"><h4 className="text-[12px] font-semibold text-text-strong">{label}</h4><span className="text-[12px] tabular-nums text-text-dim">{signals.length} 项</span></div>{signals.length ? <ul className="mt-2 space-y-2 text-[12px] leading-5 text-text-muted">{signals.map((item, index) => <li key={`${index}-${stringValue(item.description)}`}><span className="mr-2 font-mono uppercase text-danger">{stringValue(item.severity)}</span>{stringValue(item.description)}</li>)}</ul> : <p className="mt-2 text-[12px] text-text-dim">未发现该类风险</p>}</div>; })}</div>
      {readerExperience ? <div className="mt-3 border border-border-subtle bg-bg-elevated p-3"><div className="flex items-center justify-between gap-2"><h4 className="text-[12px] font-semibold text-text-strong">阅读体验偏差</h4><span className={`text-[12px] ${readerExperience.hasBlockingRisk ? "text-danger" : "text-accent"}`}>{readerExperience.hasBlockingRisk ? "存在阻断" : readerSignals.length ? "有阅读建议" : "未发现明显偏差"}</span></div><div className="mt-2 grid gap-2 text-[12px] sm:grid-cols-3"><p><span className="text-text-dim">段落中位数：</span>{numberValue(sourceStyle?.medianParagraphChars, 0)} → {numberValue(draftStyle?.medianParagraphChars, 0)} 字</p><p><span className="text-text-dim">对白：</span>{formatShortDialogueRatio(sourceStyle?.dialogueCharRatio)} → {formatShortDialogueRatio(draftStyle?.dialogueCharRatio)}</p><p><span className="text-text-dim">解释词/千字：</span>{numberValue(sourceStyle?.explanatoryConnectorsPerThousand, 0)} → {numberValue(draftStyle?.explanatoryConnectorsPerThousand, 0)}</p></div>{readerSignals.length > 0 && <ul className="mt-2 space-y-1 text-[12px] leading-5 text-text-muted">{readerSignals.map((signal, index) => <li key={`${index}-${stringValue(signal.code)}`}><span className={`mr-2 font-mono ${stringValue(signal.severity) === "high" ? "text-danger" : "text-text-dim"}`}>{stringValue(signal.severity).toUpperCase()}</span>{stringValue(signal.description)} <span className="text-text-dim">{stringValue(signal.evidence)}</span></li>)}</ul>}</div> : <p className="mt-3 border border-border-subtle bg-bg-elevated px-3 py-2 text-[12px] leading-5 text-text-dim">这是旧版审查；重新审查后会显示原文与正文的阅读体验偏差。</p>}
      {taskType === "short-continuation" && <div className="mt-3"><h4 className="text-[12px] font-semibold text-text-strong">用户约束覆盖</h4><ul className="mt-2 space-y-2">{arrayValue(review.constraintCoverage).map((item, index) => <li key={`${index}-${stringValue(item.constraint)}`} className="text-[12px] leading-5 text-text-muted"><strong className={item.satisfied ? "text-accent" : "text-danger"}>{item.satisfied ? "已满足" : "未满足"}</strong> · {stringValue(item.constraint)} · {stringValue(item.evidence)}</li>)}</ul></div>}
      {taskType === "short-imitation" && <p className="mt-3 text-[12px] leading-5 text-text-dim">{stringValue(review.disclaimer)}</p>}
    </ResultSection>
  );
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    created: "待导入",
    source_imported: "已导入",
    source_state_ready: "来源已分析",
    user_plot_ready: "剧情想法已保存",
    reference_analyzed: "参考已分析",
    innovation_ready: "方向已生成",
    plan_ready: "待确认",
    plan_confirmed: "已确认",
    drafting: "生成中",
    draft_ready: "正文待审",
    reviewed: "审查完成",
    exported: "已导出",
  };
  return labels[status] ?? status;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间未知" : new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

export function ShortTaskWorkbench({ taskType }: { taskType: ShortTaskType }) {
  const modelPreferences = getModuleModelPreferences(taskType);
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedProjectId = searchParams.get("projectId")?.trim() ?? "";
  const { view: taskView, update: updateTaskView } = useLibraryView(taskType);
  const [taskQuery, setTaskQuery] = useState("");
  const [taskPreview, setTaskPreview] = useState<LibraryPreview | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TaskSummary | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const deleteInFlight = useRef(false);
  const deletedTaskIds = useRef(new Set<string>());
  const copy = LABELS[taskType];
  const base = `/api/novel/${taskType}`;
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [creating, setCreating] = useState(true);
  const [creationKey, setCreationKey] = useState(0);
  const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);
  const createdSource = useRef<{ text: string; file: File | null } | null>(null);
  const createInFlight = useRef(false);
  const [listOpen, setListOpen] = useState(false);
  const [sourceText, setSourceText] = useState("");
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [showSourceImporter, setShowSourceImporter] = useState(false);
  const [plot, setPlot] = useState("");
  const [direction] = useState("");
  const [ending] = useState("");
  const [targetChars, setTargetChars] = useState(taskType === "short-continuation" ? 4000 : 6000);
  const [targetChapters, setTargetChapters] = useState(3);
  const [selectedCandidateId, setSelectedCandidateId] = useState("");
  const [sourceExtent, setSourceExtent] = useState<"fragment" | "complete-work" | "unknown">("unknown");
  const [imitationMode, setImitationMode] = useState<"same-reader-promise" | "cross-genre">("same-reader-promise");
  const [expressionNeedsText, setExpressionNeedsText] = useState("");
  const [revisionInstruction, setRevisionInstruction] = useState("");
  const [revisionTargetText, setRevisionTargetText] = useState("");
  const [revisionMode, setRevisionMode] = useState<"local" | "scene">("local");
  const [sceneConfirmed, setSceneConfirmed] = useState(false);
  const [model, setModel] = useState<ModelSelection>({ provider: "", modelId: "" });
  const [models, setModels] = useState<ShortModelOption[]>([]);
  const [modelCatalog, setModelCatalog] = useState<ModelPreferenceCatalog>({});
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState("");
  const [progress, setProgress] = useState<ShortTaskProgress | null>(null);
  const [progressOperation, setProgressOperation] = useState("");
  const [busy, setBusy] = useState("");
  const generationRef = useRef<GenerationRequest | null>(null);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeStage, setActiveStage] = useState("source");
  const [loadingTask, setLoadingTask] = useState(false);
  const stageBodyRef = useRef<HTMLDivElement>(null);
  const analysisRef = useRef<HTMLElement>(null);
  const workspaceRequestRef = useRef(0);
  const manualNavigationRef = useRef(0);
  const workspaceAbortRef = useRef<AbortController | null>(null);
  const taskListRequestRef = useRef(0);
  const draftOptionsRef = useRef<HTMLDetailsElement>(null);
  const revisionRef = useRef<HTMLDetailsElement>(null);
  const reviewRef = useRef<HTMLDetailsElement>(null);
  const revealDraftSection = (section: HTMLDetailsElement | null) => {
    if (!section) return;
    section.open = true;
    section.querySelector("summary")?.focus({ preventScroll: true });
    section.scrollIntoView({ block: "start" });
  };

  function navigateStage(stage: string) {
    setActiveStage(stage);
    requestAnimationFrame(() => stageBodyRef.current?.scrollIntoView({ block: "start" }));
  }

  const loadTasks = useCallback(async () => {
    const requestSequence = ++taskListRequestRef.current;
    const query = new URLSearchParams({ pageSize: "100" });
    if (requestedProjectId) query.set("projectId", requestedProjectId);
    const requestUrl = `${base}?${query.toString()}`;
    const body = await dedupeShortTaskRequest(requestUrl, async () => {
      const response = await fetch(requestUrl, { cache: "no-store" });
      const result = await response.json() as JsonRecord;
      if (!response.ok) throw new Error(stringValue(recordValue(result.error)?.message) || "无法读取短篇任务");
      return result;
    });
    if (requestSequence === taskListRequestRef.current) setTasks(Array.isArray(body.tasks) ? (body.tasks as TaskSummary[]).filter(task => !deletedTaskIds.current.has(task.taskId)) : []);
  }, [base, requestedProjectId]);

  const loadWorkspace = useCallback(async (taskId: string, navigate = false) => {
    const requestSequence = ++workspaceRequestRef.current;
    workspaceAbortRef.current?.abort();
    const controller = new AbortController();
    workspaceAbortRef.current = controller;
    const response = await fetch(`${base}/${encodeURIComponent(taskId)}`, { cache: "no-store", signal: controller.signal });
    const body = await response.json() as JsonRecord;
    if (!response.ok) throw new Error(stringValue(recordValue(body.error)?.message) || "无法读取任务工作区");
    const sourcePreview = body.source
      ? await fetch(`${base}/${encodeURIComponent(taskId)}/source`, { cache: "no-store", signal: controller.signal })
        .then(async (sourceResponse) => sourceResponse.ok ? await sourceResponse.json() as JsonRecord : null)
        .catch(() => null)
      : null;
    if (workspaceAbortRef.current === controller) workspaceAbortRef.current = null;
    if (workspaceRequestRef.current !== requestSequence || deletedTaskIds.current.has(taskId)) return;
    setWorkspace({ ...(body as unknown as WorkspaceState), sourcePreview });
    if (navigate) { setCreating(false); setListOpen(false); }
    if (navigate) { try { localStorage.setItem(`novel-last-${taskType}`, taskId); } catch { /* Optional view preference. */ } }
    if (navigate) {
      setProgress(null); setProgressOperation("");
      setSourceText(""); setSourceFile(null); setExpressionNeedsText("");
      setRevisionInstruction(""); setRevisionTargetText(""); setRevisionMode("local"); setSceneConfirmed(false);
    }
    if (navigate) setActiveStage(body.draft || body.confirmation || arrayValue(body.history).length ? "draft" : body.analysis ? "plan" : "source");
    setShowSourceImporter(false);
    if (navigate && taskType === "short-continuation") {
      const plan = recordValue(body.plan);
      setTargetChars(numberValue(plan?.targetChars, 4000));
      setTargetChapters(numberValue(plan?.targetChapters, arrayValue(plan?.chapters).length || 3));
      setPlot(stringValue(recordValue(plan?.userPlotBrief)?.coreIdea) || stringValue(recordValue(body.candidates)?.userSeed));
    }
    if (navigate && taskType === "short-imitation") {
      setTargetChars(numberValue(recordValue(body.contract)?.targetChars, 6000));
      const extent = recordValue(body.analysis)?.sourceExtent;
      if (extent === "unknown" || extent === "fragment" || extent === "complete-work") setSourceExtent(extent);
      const mode = recordValue(body.candidates)?.imitationMode;
      setImitationMode(mode === "cross-genre" ? "cross-genre" : "same-reader-promise");
    }
    const candidates = recordValue(body.candidates);
    const list = arrayValue(candidates?.directions ?? candidates?.candidates);
    const persistedSelection = stringValue(recordValue(body.contract)?.selectedCandidateId) || stringValue(recordValue(body.plan)?.selectedDirectionId);
    setSelectedCandidateId((current) => !navigate && list.some((candidate) => (stringValue(candidate.candidateId) || stringValue(candidate.directionId)) === current)
      ? current
      : list.some((candidate) => (stringValue(candidate.candidateId) || stringValue(candidate.directionId)) === persistedSelection) ? persistedSelection : "");
  }, [base, taskType]);

  useEffect(() => () => { workspaceAbortRef.current?.abort(); }, []);

  const requestedTaskId = searchParams.get("task");
  useEffect(() => {
    let active = true;
    const navigationSequence = manualNavigationRef.current;
    let last = requestedTaskId;
    if (!last && !requestedProjectId) { try { last = localStorage.getItem(`novel-last-${taskType}`); } catch { /* No stored preference. */ } }
    if (requestedProjectId) {
      if (!last) { workspaceRequestRef.current += 1; setWorkspace(null); setCreating(true); }
    }
    if (!last) return () => { active = false; };

    // Let the module paint its shell and task list before restoring a large
    // workspace. Explicit deep links remain immediate; only the remembered
    // task opened on module entry is deferred to idle time.
    const restore = () => {
      if (!active || manualNavigationRef.current !== navigationSequence) return;
      setLoadingTask(true);
      void loadWorkspace(last!, true).catch(() => { if (active && manualNavigationRef.current === navigationSequence) setNotice("上次任务暂时无法打开，请从列表重新选择。"); })
        .finally(() => { if (active && manualNavigationRef.current === navigationSequence) setLoadingTask(false); });
    };
    let idleId: number | undefined;
    let timeoutId: number | undefined;
    if (requestedTaskId) {
      restore();
    } else if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(restore, { timeout: 300 });
    } else {
      timeoutId = window.setTimeout(restore, 80);
    }
    return () => {
      active = false;
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [requestedTaskId, requestedProjectId, taskType, loadWorkspace]);

  const loadModels = useCallback(async (force = false) => {
    setModelsLoading(true); setModelsError("");
    try {
      const body = await readShortTaskCatalog(modelPreferences.url, () => dedupeShortTaskRequest(modelPreferences.url, async () => {
        const response = await fetch(modelPreferences.url, { cache: "no-store" });
        if (!response.ok) throw new Error("模型列表读取失败，请重试");
        return await response.json() as JsonRecord;
      }), 60_000, force);
      const catalog = arrayValue(body.modelList).filter(item => stringValue(item.provider) && stringValue(item.id)).map(item => ({
        provider: stringValue(item.provider), id: stringValue(item.id), name: stringValue(item.name),
      }));
      setModels(catalog);
      const preferences: ModelPreferenceCatalog = {
        defaultModel: normalizeModelSelection(body.defaultModel), savedModel: normalizeModelSelection(body.savedModel),
        thinkingLevels: recordValue(body.thinkingLevels) as Record<string, string[]> | undefined,
        modelThinkingLevels: recordValue(body.modelThinkingLevels) as Record<string, string> | undefined,
        defaultThinkingLevel: stringValue(body.defaultThinkingLevel),
      };
      setModelCatalog(preferences);
      const preferred = modelPreferences.preferredModel(preferences);
      const fallback = catalog.find(item => item.provider === preferred?.provider && item.id === preferred?.modelId) ?? catalog[0];
      setModel(current => {
        if (current.modelId) return current;
        const selected = preferred ?? { provider: fallback?.provider ?? "", modelId: fallback?.id ?? "" };
        return { ...selected, thinkingLevel: modelPreferences.preferredThinkingLevel(preferences, selected, "auto") };
      });
    } catch (cause) { setModelsError(cause instanceof Error ? cause.message : "无法读取模型列表"); }
    finally { setModelsLoading(false); }
  }, [modelPreferences]);

  useEffect(() => {
    void loadTasks().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "无法读取短篇任务"));
  }, [loadTasks]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const projectWriteBlocked = workspace?.task.projectContextStatus === "stale" || Boolean(workspace?.projectContextIssue);
  const projectIssueMessage = workspace?.projectContextIssue?.message || "关联的短篇项目已失效，请恢复该项目后再继续创作。";

  const run = useCallback(async (label: string, endpoint: string, body: JsonRecord = {}) => {
    if (!workspace || generationRef.current) return;
    if (projectWriteBlocked && endpoint !== "/export") { setError(`${projectIssueMessage} 已有正文仍可查看。`); return; }
    setBusy(label);
    const showProgress = ["/analysis", "/directions", "/candidates", "/plan", "/contract", "/draft", "/review", "/revise"].includes(endpoint);
    const generation = new GenerationRequest();
    if (showProgress) generationRef.current = generation;
    setStopping(false);
    setProgressOperation(label);
    setProgress(showProgress ? { percent: null, message: "正在提交任务", status: "running", basis: "output", startedAt: Date.now() } : null);
    if (endpoint === "/analysis") {
      setActiveStage("source");
      requestAnimationFrame(() => analysisRef.current?.scrollIntoView({ block: "start" }));
    } else if (showProgress) {
      setActiveStage(["/draft", "/review", "/revise"].includes(endpoint) ? "draft" : "plan");
      requestAnimationFrame(() => stageBodyRef.current?.scrollIntoView({ block: "start" }));
    }
    setError("");
    setNotice("");
    let draftSavedBeforeReview = false;
    try {
      const response = await generation.fetch(`${base}/${encodeURIComponent(workspace.task.taskId)}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(showProgress ? { Accept: "application/x-ndjson" } : {}) },
        body: JSON.stringify({ ...body, ...model }),
      });
      const { status, body: result } = await readShortTaskResponse(response, setProgress);
      if (result.cancelled || generation.stopped) throw new DOMException("已停止", "AbortError");
      if (status < 200 || status >= 300) throw new Error(stringValue(recordValue(result.error)?.message) || `操作失败（${status}）`);
      let completedResult = result;
      if (taskType === "short-imitation" && endpoint === "/draft" && result.kind === "draft") {
        draftSavedBeforeReview = true;
        const draftVersion = stringValue(recordValue(result.draft)?.draftVersion);
        if (!draftVersion) throw new Error("正文已保存，但未收到版本号，无法自动审查");
        setBusy("审查");
        setProgressOperation("审查");
        setProgress({ percent: null, message: "正文已保存，正在审查", status: "running", basis: "output", startedAt: Date.now() });
        const reviewResponse = await generation.fetch(`${base}/${encodeURIComponent(workspace.task.taskId)}/review`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
          body: JSON.stringify({ draftVersion, ...model }),
        });
        const reviewed = await readShortTaskResponse(reviewResponse, setProgress);
        if (reviewed.body.cancelled || generation.stopped) throw new DOMException("已停止", "AbortError");
        if (reviewed.status < 200 || reviewed.status >= 300) throw new Error(stringValue(recordValue(reviewed.body.error)?.message) || `自动审查失败（${reviewed.status}）`);
        completedResult = reviewed.body;
      }
      await loadWorkspace(workspace.task.taskId);
      await loadTasks();
      // JSON responses also need a terminal state; only the streaming path emits one itself.
      setProgress(current => current?.status === "running" ? {
        ...current, status: result.kind === "segment" ? "paused" : "completed",
        percent: result.kind === "segment" ? null : 100,
        outputChars: undefined,
        message: result.kind === "segment" ? "本次生成片段已保存，可继续完成剩余正文" : "结果已校验并保存",
      } : current);
      if (["/directions", "/candidates", "/plan", "/contract", "/draft"].includes(endpoint)) {
        setActiveStage(endpoint === "/draft" ? "draft" : "plan");
        requestAnimationFrame(() => stageBodyRef.current?.scrollIntoView({ block: "start" }));
      }
      if (label === "分析") {
        setActiveStage("source");
        requestAnimationFrame(() => { analysisRef.current?.focus({ preventScroll: true }); analysisRef.current?.scrollIntoView({ block: "start" }); });
      }
      if (endpoint === "/continue") { setActiveStage("draft"); setPlot(""); setSelectedCandidateId(""); }
      if (label === "确认计划" || label === "确认合同") setActiveStage("draft");
      const revisionNoOp = endpoint === "/revise" && stringValue(recordValue(result.draft)?.draftVersion) === stringValue(workspace.draft?.draftVersion);
      if (endpoint === "/revise" && !revisionNoOp) { setRevisionInstruction(""); setRevisionTargetText(""); }
      const reviewResult = recordValue(completedResult.review);
      const reviewNotice = endpoint === "/plan" || endpoint === "/contract"
        ? "章节计划已保存，请查看并确认计划，再开始生成正文。"
        : endpoint === "/review" || draftSavedBeforeReview
        ? reviewResult?.readyToExport
          ? numberValue(completedResult.repairAttempts, 0) > 0 ? "已自动修订并复审通过，可以导出。" : "审查通过，可以导出。"
          : completedResult.stopReason === "plan-required" ? "问题涉及已确认计划，请先调整并确认计划；正文与审稿结果已保留。"
          : completedResult.stopReason === "no-progress" || completedResult.stopReason === "unchanged" ? "局部修订未能继续解决问题，已停止自动修改；请查看剩余问题与正文。"
          : numberValue(completedResult.repairAttempts, 0) > 0 ? "自动修订后仍有阻断项，请查看审查报告；旧稿已保留。" : "审查未通过，请查看审查报告。"
        : null;
      setNotice(label === "导出" ? `已写入任务自己的 exports 目录：${stringValue(recordValue(result.export)?.relativePath)}` : reviewNotice ?? (endpoint === "/continue" ? "已保留本轮正文。填写下一轮走向、确认新计划后继续写。" : endpoint === "/revise" ? revisionNoOp ? "本次正文未改动，保留当前版本和修订要求；原问题是否解决仍需核对。" : "修订已保存为新版本；请重新运行审查。" : result.kind === "segment" ? "本次生成片段已保存，可继续完成剩余正文。" : `${label}完成`));
    } catch (cause) {
      if (generation.stopped || (cause instanceof DOMException && cause.name === "AbortError")) {
        await loadWorkspace(workspace.task.taskId).catch(() => undefined);
        await loadTasks().catch(() => undefined);
        setNotice("已停止，已保存的内容保留，可以重新生成。");
        setProgress(current => current ? { ...current, status: "cancelled", percent: null, message: "已停止，已保存的内容保留" } : null);
        return;
      }
      if ((endpoint === "/review" || draftSavedBeforeReview) && taskType === "short-imitation") await loadWorkspace(workspace.task.taskId).catch(() => undefined);
      setError(draftSavedBeforeReview ? `正文已保存，自动审查未完成：${cause instanceof Error ? cause.message : "操作失败"}` : cause instanceof Error ? cause.message : "操作失败");
      setProgress(current => current ? { ...current, status: "error", message: cause instanceof Error ? cause.message : "操作失败" } : null);
    } finally {
      if (generationRef.current === generation) generationRef.current = null;
      setStopping(false);
      setBusy("");
    }
  }, [base, loadTasks, loadWorkspace, model, workspace, projectWriteBlocked, projectIssueMessage, taskType]);

  const stopGeneration = async () => {
    const generation = generationRef.current;
    if (!generation || stopping) return;
    setStopping(true);
    try { await generation.stop(); }
    catch (cause) { setStopping(false); setError(cause instanceof Error ? cause.message : "停止失败，请重试"); }
  };

  const saveSource = async (taskId: string, text: string, file: File | null) => {
    const requestBody = file ? new FormData() : null;
    if (requestBody && file) { requestBody.set("file", file); requestBody.set("saveMode", "direct"); }
    const response = await fetch(`${base}/${encodeURIComponent(taskId)}/source`, requestBody ? {
      method: "POST", body: requestBody,
    } : {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceKind: "paste", text, saveMode: "direct" }),
    });
    const body = await response.json() as JsonRecord;
    if (!response.ok) throw new Error(stringValue(recordValue(body.error)?.message) || "来源导入失败");
  };

  const createTask = async ({ title, text, file }: ShortTaskCreateInput) => {
    if (createInFlight.current || busy || loadingTask) return;
    createInFlight.current = true;
    setBusy("创建"); setError("");
    try {
      let taskId = createdTaskId;
      if (!taskId) {
        const response = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, ...(requestedProjectId ? { projectId: requestedProjectId } : {}) }) });
        const body = await response.json() as JsonRecord;
        if (!response.ok) throw new Error(stringValue(recordValue(body.error)?.message) || "任务创建失败");
        taskId = stringValue(recordValue(body.task)?.taskId);
        if (!taskId) throw new Error("未收到新故事编号，请刷新故事列表核对。");
        setCreatedTaskId(taskId);
      }
      if ((text.trim() || file) && (createdSource.current?.text !== text || createdSource.current?.file !== file)) {
        await saveSource(taskId, text, file);
        createdSource.current = { text, file };
      }
      await loadTasks();
      await loadWorkspace(taskId, true);
      setCreatedTaskId(null); setCreationKey(key => key + 1);
      createdSource.current = null;
      setSourceText(""); setSourceFile(null);
      setNotice(text.trim() || file ? "故事和素材已保存，可以开始分析。" : "故事已创建，导入素材后即可开始分析。");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "任务创建失败"); }
    finally { createInFlight.current = false; setBusy(""); }
  };

  const deleteTask = async () => {
    if (!deleteTarget || busy || loadingTask || deleteInFlight.current) return;
    const target = deleteTarget;
    deleteInFlight.current = true;
    setBusy("删除"); setDeleteError("");
    try {
      const response = await fetch(`${base}/${encodeURIComponent(target.taskId)}`, { method: "DELETE" });
      const body = await response.json() as JsonRecord;
      if (!response.ok) throw new Error(stringValue(recordValue(body.error)?.message) || "删除失败，请稍后重试");
      deletedTaskIds.current.add(target.taskId);
      if (createdTaskId === target.taskId) { setCreatedTaskId(null); createdSource.current = null; setCreationKey(key => key + 1); }
      setTasks(current => current.filter(task => task.taskId !== target.taskId));
      if (workspace?.task.taskId === target.taskId) {
        workspaceRequestRef.current += 1;
        setWorkspace(null); setProgress(null); setSourceText(""); setSourceFile(null);
        setSelectedCandidateId(""); setShowSourceImporter(false); setActiveStage("source");
        setRevisionInstruction(""); setRevisionTargetText("");
      }
      try {
        if (localStorage.getItem(`novel-last-${taskType}`) === target.taskId) localStorage.removeItem(`novel-last-${taskType}`);
      } catch { /* Optional view preference. */ }
      if (requestedTaskId === target.taskId) router.replace(`/novels?section=${taskType}`, { scroll: false });
      setDeleteTarget(null); setError(""); setNotice(`已删除《${target.title}》`);
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : "删除失败，请稍后重试");
    } finally { deleteInFlight.current = false; setBusy(""); }
  };

  const importSource = async () => {
    if (!workspace || projectWriteBlocked) return;
    setBusy("导入"); setError(""); setProgress(null);
    try {
      await saveSource(workspace.task.taskId, sourceText, sourceFile);
      setSourceText(""); setSourceFile(null); setShowSourceImporter(false); await loadWorkspace(workspace.task.taskId); await loadTasks(); setNotice("来源已保存；原始字节与规范化文本分别留在此任务内");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "来源导入失败"); }
    finally { setBusy(""); }
  };

  const selected = creating ? null : workspace;
  const reviewLengthIssue = describeShortReviewLengthIssue(recordValue(selected?.review?.lengthCheck));
  const visibleTasks = tasks.filter(task => (!taskQuery.trim() || task.title.toLocaleLowerCase("zh-CN").includes(taskQuery.trim().toLocaleLowerCase("zh-CN"))) && (taskView.status === "all" || task.status === taskView.status))
    .toSorted((a, b) => taskView.sort === "title" ? a.title.localeCompare(b.title, "zh-CN") : Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const previewTask = (task: TaskSummary) => setTaskPreview({ id: task.taskId, title: task.title, detail: statusLabel(task.status), open: () => void openTask(task.taskId), load: async () => {
    const response = await fetch(base + "/" + encodeURIComponent(task.taskId), { cache: "no-store" }); const body = await response.json(); if (!response.ok) throw Error();
    return { text: stringValue(body.draft?.text) || "目前还没有保存的正文。", version: stringValue(body.draft?.draftVersion) || "任务目录快照" };
  } });
  const candidates = arrayValue(selected?.candidates?.directions ?? selected?.candidates?.candidates);
  const sourceReady = Boolean(selected?.source);
  const canModel = !projectWriteBlocked && !modelsLoading && !modelsError && models.some(item => item.provider === model.provider && item.id === model.modelId);
  const projectRoles: Record<string, string> = { creation_brief: "创作要求", premise: "故事设定", story_lead: "人物与故事梗概", full_outline: "全篇大纲", continuity: "前文状态" };
  const availableProjectRoles = [...new Set(arrayValue(selected?.projectContext?.artifacts).map(artifact => projectRoles[stringValue(artifact.role)]).filter(Boolean))];
  const unconfirmedProjectRoles = Object.entries(recordValue(selected?.projectContext?.roleStatuses) ?? {}).filter(([, status]) => status === "unconfirmed").map(([role]) => projectRoles[role]).filter(Boolean);
  const targetError = continuationTargetError(targetChars, targetChapters);
  const planDirection = taskType === "short-continuation" ? continuationPlanDirection(selected?.plan ?? null, selected?.candidates ?? null, selectedCandidateId) : null;
  const planDirectionChanged = Boolean(planDirection?.changed);
  const planTargetsChanged = Boolean(selected?.plan && (
    targetChars !== numberValue(selected.plan.targetChars, 0)
    || targetChapters !== numberValue(selected.plan.targetChapters, arrayValue(selected.plan.chapters).length)
  ));
  const imitationModeChanged = taskType === "short-imitation" && Boolean(selected?.candidates && imitationMode !== (selected.candidates.imitationMode ?? "cross-genre"));
  const imitationContractChanged = taskType === "short-imitation" && Boolean(selected?.contract && (
    targetChars !== selected.contract.targetChars || selectedCandidateId !== selected.contract.selectedCandidateId
    || selected.candidates?.candidatesVersion !== selected.contract.candidatesVersion || imitationModeChanged
  ));
  const planInputsChanged = planTargetsChanged || planDirectionChanged || imitationContractChanged;
  const stages = [
    { id: "source", title: "素材与分析", hint: taskType === "short-imitation" ? "读懂参考样文" : "理解已有开篇", complete: Boolean(selected?.analysis) },
    { id: "plan", title: "目标与计划", hint: "确认后再动笔", complete: Boolean(selected?.confirmation) },
    { id: "draft", title: "正文与审查", hint: "阅读、检查与导出", complete: Boolean(selected?.review?.readyToExport) },
  ];
  const openTask = async (taskId: string) => {
    manualNavigationRef.current += 1;
    setLoadingTask(true); setError(""); setNotice("");
    try { await loadWorkspace(taskId, true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "无法读取任务工作区"); }
    finally { setLoadingTask(false); }
  };

  const beginCreate = () => {
    manualNavigationRef.current += 1;
    workspaceRequestRef.current += 1;
    workspaceAbortRef.current?.abort();
    setLoadingTask(false);
    setCreating(true); setListOpen(false); setError(""); setNotice("");
    requestAnimationFrame(() => document.getElementById(`${taskType}-title`)?.focus());
  };

  return (
    <main className={styles.workbench} data-short-task-type={taskType}>
      {taskPreview && <QuickPreview item={taskPreview} onClose={() => setTaskPreview(null)} />}
      {deleteTarget && <AppDialog title="删除故事" closeBlocked={busy === "删除"} onClose={() => setDeleteTarget(null)}
        returnFocusSelector={`#${taskType}-search`} style={{ maxWidth: 440 }}>
        <div className={styles.deleteDialog}>
          <h2>删除这个故事？</h2>
          <strong className={styles.deleteTitle}>{deleteTarget.title}</strong>
          <p>这个故事的导入素材、分析、计划、正文及导出记录将一并删除，无法恢复。</p>
          {deleteError && <p role="alert" className={styles.deleteError}>{deleteError}</p>}
          <div className={styles.deleteActions}>
            <button type="button" disabled={busy === "删除"} onClick={() => setDeleteTarget(null)}>取消</button>
            <button type="button" data-danger="true" disabled={busy === "删除"} onClick={() => void deleteTask()}>{busy === "删除" ? "正在删除…" : "确认删除"}</button>
          </div>
        </div>
      </AppDialog>}
      <header className={styles.pageHeader}>
        <div className={styles.pageIdentity}>
          <span className={styles.pageIcon}><AppIcon name={taskType === "short-imitation" ? "sparkles" : "quill"} size={24} aria-hidden="true" /></span>
          <div><h1>{copy.title}</h1><p className={styles.description}>{taskType === "short-continuation" ? "导入原文 → 设定章数与剧情 → 确认计划后续写" : "导入样文 → 选择新故事方向 → 确认计划后仿写"}</p></div>
        </div>
      </header>
      {(error || notice) && <div className={styles.feedback} data-error={Boolean(error)} role={error ? "alert" : "status"}>{error || notice}</div>}
      {busy && generationRef.current && <div className="sticky top-0 z-20 flex items-center justify-between gap-3 rounded-lg border border-border bg-bg-panel px-4 py-3" role="status">
        <span className="text-sm text-text-muted">{stopping ? "正在停止，请稍候…" : `${busy}中`}</span>
        <button type="button" disabled={stopping} onClick={() => void stopGeneration()} className="rounded-md border border-border px-4 py-2 text-sm text-text hover:bg-bg-hover disabled:opacity-50">{stopping ? "正在停止…" : "停止"}</button>
      </div>}
      <button type="button" className={styles.listToggle} aria-expanded={listOpen} aria-controls={`${taskType}-list`} onClick={() => setListOpen(open => !open)}>{listOpen ? "收起故事列表" : "我的故事"}<span>{tasks.length}</span></button>
      <div className={styles.workspaceLayout}>
        <aside id={`${taskType}-list`} className={styles.taskRail} data-list-open={listOpen} aria-label={`${copy.title}任务列表`}>
          <div className={styles.railHeading}><h2>我的故事</h2><span>{tasks.length} 篇</span></div>
          <button type="button" className={styles.newStoryButton} disabled={Boolean(busy) || loadingTask} onClick={beginCreate}><AppIcon name="plus" size={16} aria-hidden="true" />新建故事</button>
          <div className={styles.taskFilters}>
            <label className={styles.taskSearch}><AppIcon name="search" size={16} aria-hidden="true" /><input id={`${taskType}-search`} aria-label="查找已有故事" value={taskQuery} onChange={event => setTaskQuery(event.target.value)} placeholder="搜索故事名称" /></label>
            <div className={styles.filterRow}>
              <select aria-label="故事状态" value={taskView.status} onChange={event => updateTaskView({ ...taskView, status: event.target.value })}>
                <option value="all">全部状态</option>
                {[...new Set([...tasks.map(task => task.status), ...(taskView.status !== "all" ? [taskView.status] : [])])].map(status => <option key={status} value={status}>{statusLabel(status)}</option>)}
              </select>
              <select aria-label="故事排序" value={taskView.sort === "title" ? "title" : "updated"} onChange={event => updateTaskView({ ...taskView, sort: event.target.value as "updated" | "title" })}>
                <option value="updated">最近更新</option><option value="title">按名称</option>
              </select>
            </div>
          </div>
          <div className={styles.taskList} data-library-scope={taskType} data-preview-list aria-label="已有任务">
            {visibleTasks.length === 0 ? <div className={styles.railEmpty}><p>{tasks.length ? "没有找到符合条件的故事" : "还没有故事，在主工作区开始创建吧"}</p>{tasks.length > 0 && <button type="button" onClick={() => { setTaskQuery(""); updateTaskView({ ...taskView, status: "all" }); }}>清除筛选</button>}</div> : visibleTasks.map((task) => (
              <div key={task.taskId} className={styles.taskRow} data-selected={selected?.task.taskId === task.taskId}>
                <button type="button" data-preview-target onKeyDown={event => libraryNavigation(event, () => previewTask(task))} disabled={Boolean(busy) || loadingTask} aria-label={`打开故事 ${task.title}`} aria-pressed={selected?.task.taskId === task.taskId} onClick={() => void openTask(task.taskId)} className={styles.taskItem} title={task.title}>
                  <span className={styles.taskItemTitle}><strong>{task.title}</strong></span>
                  <span className={styles.taskMeta}><span>{statusLabel(task.status)}</span><time dateTime={task.updatedAt}>{formatTime(task.updatedAt)}</time></span>
                </button>
                <button type="button" className={styles.taskDelete} aria-label={`删除故事 ${task.title}`} disabled={Boolean(busy) || loadingTask} onClick={() => { setDeleteError(""); setDeleteTarget(task); }}><AppIcon name="trash" size={14} aria-hidden="true" />删除</button>
              </div>
            ))}
          </div>
          <p className={styles.railFootnote}>素材、计划与正文随故事保存</p>
        </aside>

        <section className={styles.editor} aria-busy={loadingTask || Boolean(busy)}>
          <ShortTaskCreateForm key={creationKey} taskType={taskType} hidden={Boolean(selected)} disabled={Boolean(busy) || loadingTask} created={Boolean(createdTaskId)} canCancel={Boolean(workspace)} onCancel={() => setCreating(false)} onCreate={createTask}>
            <ShortTaskControls id={`${taskType}-new-model`} scope={taskType} models={models} selected={model} catalog={modelCatalog} loading={modelsLoading} error={modelsError} disabled={Boolean(busy) || loadingTask} onChange={setModel} onReload={() => void loadModels(true)} progress={null} operation="" />
            {taskType === "short-imitation" && <label className={styles.creationExtent}>材料范围<select value={sourceExtent} disabled={Boolean(busy)} onChange={event => setSourceExtent(event.target.value as typeof sourceExtent)}><option value="unknown">不确定</option><option value="fragment">片段 / 单章</option><option value="complete-work">完整作品</option></select></label>}
          </ShortTaskCreateForm>
          {selected && (
            <div>
              <header className={styles.storyHeader}>
                <div><h2>{selected.task.title}</h2><p className={styles.storyMeta}>{taskType === "short-continuation" ? `第 ${arrayValue(selected.history).length + 1} 轮续写` : "独立新故事"} · {formatTime(selected.task.updatedAt)} 更新</p></div>
                <div className={styles.storyHeaderBadges}>
                  <span className={styles.statusBadge} role="status">{loadingTask ? "正在打开故事…" : busy ? `${busy}中…` : statusLabel(selected.task.status)}</span>
                  {selected.task.projectContextStatus === "bound" && <span className={styles.projectStatusBadge}>项目已绑定</span>}
                  {selected.task.projectContextStatus === "stale" && <span className={styles.projectStatusBadge} data-stale="true">项目已失效</span>}
                </div>
              </header>
              {projectWriteBlocked ? <div className={styles.projectContextNotice} data-warning="true" role="status"><strong>{projectIssueMessage}</strong><p>已有正文仍可查看；恢复项目资料后才能继续生成或修改。也可以新建独立任务。</p><button type="button" disabled={Boolean(busy) || loadingTask} onClick={() => void openTask(selected.task.taskId)}>重新检查项目</button></div> : selected.task.projectId && <div className={styles.projectContextNotice} role="status"><p>{availableProjectRoles.length ? `创作时将参考：${availableProjectRoles.join("、")}。` : "暂无已确认项目资料；将先按本任务的素材与计划创作。"}</p>{unconfirmedProjectRoles.length > 0 && <p>尚未确认的{unconfirmedProjectRoles.join("、")}暂不使用。</p>}</div>}
              <nav className={styles.stageNav} aria-label="创作步骤">{stages.map((stage, index) => <button type="button" key={stage.id} aria-pressed={activeStage === stage.id} aria-controls={`${taskType}-${stage.id}-panel`} onClick={() => navigateStage(stage.id)}><span className={styles.stageNumber} data-complete={stage.complete}>{stage.complete ? "✓" : `0${index + 1}`}</span><span><strong>{stage.title}</strong><small>{stage.hint}</small></span></button>)}</nav>
              <div ref={stageBodyRef} className={styles.controlsAnchor}><ShortTaskControls id={`${taskType}-model`} scope={taskType} models={models} selected={model} catalog={modelCatalog} loading={modelsLoading} error={modelsError}
                disabled={Boolean(busy) || loadingTask} onChange={setModel} onReload={() => void loadModels(true)} progress={progressOperation === "分析" ? null : progress} operation={progressOperation} />
              </div>
              <div className={styles.stageBody} inert={loadingTask}>
                <div id={`${taskType}-source-panel`} hidden={activeStage !== "source"} data-active={activeStage === "source" ? "true" : "false"} className={styles.stagePanel} role="region" aria-label="素材与分析">
                <section className="border border-border-subtle bg-bg p-4 lg:col-span-2" aria-labelledby="short-source-title">
                  <div className="flex flex-wrap items-center justify-between gap-2"><h3 id="short-source-title" className="text-[13px] font-semibold text-text-strong">{taskType === "short-imitation" ? "导入参考样文" : "导入故事开篇"}</h3><span className="text-[12px] text-text-dim">粘贴文字或上传 TXT</span></div>
                  {sourceReady && !showSourceImporter ? <div className="mt-3 flex flex-wrap items-center gap-3 text-[12px] text-text-muted"><span className="border border-accent/25 bg-accent/8 px-2 py-1 text-text-strong">已导入第 {selected.task.sourceVersion} 版</span><span>字符数 {numberValue(selected.source?.characterCount, 0).toLocaleString()}</span><span>分段 {Array.isArray(selected.source?.segments) ? selected.source?.segments.length : 0}</span><button type="button" disabled={projectWriteBlocked || Boolean(busy)} onClick={() => setShowSourceImporter(true)} className="ml-auto min-h-10 border border-border bg-bg-elevated px-3 text-[12px] text-text hover:border-accent">替换来源</button></div> : <div className="mt-3 grid gap-3">{taskType === "short-imitation" && <label className="text-[12px] text-text-muted">材料范围<select value={sourceExtent} onChange={(event) => setSourceExtent(event.target.value as typeof sourceExtent)} className="ml-2 min-h-10 border border-border bg-bg-elevated px-3 text-[12px] text-text"><option value="unknown">不确定</option><option value="fragment">片段 / 单章</option><option value="complete-work">完整作品</option></select></label>}<label htmlFor={`${taskType}-source`} className="sr-only">来源文本</label><textarea id={`${taskType}-source`} value={sourceText} onChange={(event) => { setSourceText(event.target.value); if (event.target.value) setSourceFile(null); }} rows={7} placeholder={taskType === "short-imitation" ? "粘贴参考样文（可为片段、单章或完整作品）…" : "粘贴需要续写的开篇…"} className="w-full resize-y border border-border bg-bg-elevated px-3 py-3 text-[12px] leading-6 text-text outline-none placeholder:text-text-dim focus:border-accent" /><div className="flex flex-wrap items-center gap-3 text-[12px] text-text-muted"><span>或选择 TXT：</span><input type="file" accept=".txt,text/plain" onChange={(event) => { const file = event.target.files?.[0] ?? null; setSourceFile(file); if (file) setSourceText(""); }} className="max-w-full text-[12px] file:mr-3 file:min-h-10 file:border file:border-border file:bg-bg-elevated file:px-3 file:text-text" />{sourceFile && <span className="text-text-strong">{sourceFile.name}</span>}</div><div className="flex flex-wrap gap-4 text-[12px] text-text-muted"><button type="button" disabled={projectWriteBlocked || (!sourceText.trim() && !sourceFile) || Boolean(busy)} onClick={() => void importSource()} className="min-h-10 border border-accent bg-accent px-4 text-[12px] font-medium text-accent-contrast hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">{busy === "导入" ? "正在保存…" : sourceReady ? "保存并使旧分析失效" : "保存来源"}</button>{sourceReady && <button type="button" onClick={() => setShowSourceImporter(false)} className="min-h-10 border border-border bg-bg-elevated px-4 text-[12px] text-text">取消</button>}</div></div>}
                  {sourceReady && stringValue(selected.sourcePreview?.normalizedText) && <details className="mt-3 border-t border-divider pt-2"><summary className="flex min-h-11 cursor-pointer items-center text-[12px] font-medium text-text-strong">{taskType === "short-imitation" ? "展开参考样文" : "展开开篇原文"}</summary><article className="max-w-[76ch] whitespace-pre-wrap break-words py-3 text-[12px] leading-7 text-text-muted">{stringValue(selected.sourcePreview?.normalizedText)}</article></details>}
                </section>

                <section ref={analysisRef} tabIndex={-1} className={styles.analysisSection} aria-labelledby="short-analysis-title">
                  <div className={styles.analysisHeader}>
                    <div><div className={styles.analysisHeading}><h3 id="short-analysis-title">{taskType === "short-imitation" ? "参考机制与不可复制清单" : "开篇分析与人物状态"}</h3><span>{busy === "分析" ? "分析中" : selected.analysis ? "已分析" : "待分析"}</span></div>
                      <p>{taskType === "short-imitation" ? "读懂样文的吸引力，区分可借鉴的写法与不可照搬的内容。" : "梳理人物处境、已发生的事实和未解线索，为后续剧情做准备。"}</p></div>
                    <button type="button" disabled={!sourceReady || !canModel || Boolean(busy)} onClick={() => void run("分析", "/analysis", taskType === "short-imitation" ? { sourceExtent } : {})} className={styles.analysisAction} data-primary={!selected.analysis}>{busy === "分析" ? "正在分析…" : selected.analysis ? "重新分析当前来源" : "开始分析"}</button>
                  </div>
                  {progressOperation === "分析" && progress && <ShortTaskProgressDisplay progress={progress} operation="分析" />}
                  {selected.analysis ? <AnalysisDetails key={stringValue(selected.analysis.analysisVersion)} taskType={taskType} analysis={selected.analysis} /> : <p className={styles.analysisEmpty}>{busy === "分析" ? "分析完成后，结果会在这里自动展开。" : sourceReady ? "点击开始分析，结果会直接展示在下方。" : "先在上方保存原文，再开始分析。"}</p>}
                </section>

                {selected.analysis && <div className={styles.stageFooter}><span>素材已分析，可以开始构思故事走向。</span><button type="button" onClick={() => navigateStage("plan")}>选择方向与计划<AppIcon name="arrow-right" size={16} aria-hidden="true" /></button></div>}
                </div>
                <div id={`${taskType}-plan-panel`} hidden={activeStage !== "plan"} data-active={activeStage === "plan" ? "true" : "false"} className={styles.stagePanel} role="region" aria-label="方向与计划">
                {!selected.analysis && <div className={styles.prerequisite}><AppIcon name="document" size={20} aria-hidden="true" /><div><strong>先读懂素材，再决定故事走向</strong><p>导入文字并完成分析后，就可以在这里构思和确认计划。</p></div><button type="button" onClick={() => navigateStage("source")}>前往素材与分析</button></div>}
                {taskType === "short-continuation" ? (
                  <section className="border border-border-subtle bg-bg p-4 lg:col-span-2" aria-labelledby="short-plan-title">
                    <h3 id="short-plan-title" className="text-[13px] font-semibold text-text-strong">续写目标与剧情安排</h3>
                    <p className="mt-2 text-[12px] leading-5 text-text-muted">写下你想接的剧情。系统先给三个冲突、关系与情绪体验不同的方向；你选定后，再生成这一轮的章节计划。</p>
                    <div className={styles.planFields}>
                      <label className="text-[12px] text-text-dim" htmlFor={`${taskType}-plot`}>你希望后面发生什么<textarea id={`${taskType}-plot`} value={plot} onChange={(event) => setPlot(event.target.value)} rows={4} className="mt-1 block w-full border border-border bg-bg-elevated px-3 py-2 text-[12px] leading-5 text-text outline-none focus:border-accent" /></label>
                      <ContinuationTargets id="continuation-goal" chapters={targetChapters} chars={targetChars} onChapters={setTargetChapters} onChars={setTargetChars} />
                    </div>
                    <button type="button" disabled={!selected.analysis || !plot.trim() || !canModel || Boolean(busy)} onClick={() => void run("生成方向", "/directions", { userSeed: plot })} className="mt-3 min-h-10 border border-border bg-bg-elevated px-4 text-[12px] text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-40">{busy === "生成方向" ? "正在构思三种阅读体验…" : candidates.length ? "重新生成三个走向" : "生成三个剧情走向"}</button>
                    {candidates.length > 0 && <div className="mt-4 grid gap-3 lg:grid-cols-3">{candidates.map((candidate, index) => <button type="button" key={stringValue(candidate.directionId)} onClick={() => setSelectedCandidateId(stringValue(candidate.directionId))} aria-pressed={selectedCandidateId === stringValue(candidate.directionId)} className={`border p-3 text-left transition-colors ${selectedCandidateId === stringValue(candidate.directionId) ? "border-accent bg-accent/8" : "border-border-subtle bg-bg-elevated hover:border-border"}`}><span className="text-[12px] font-semibold tracking-wide text-text-dim">走向 {index + 1}</span>{planDirection?.adoptedDirectionId === stringValue(candidate.directionId) && <span className={styles.directionBasisTag}>本计划走向</span>}<strong className="mt-1 block text-[13px] text-text-strong">{stringValue(candidate.title)}</strong><span className="mt-2 block text-[12px] leading-5 text-text-strong">{stringValue(candidate.storyPromise)}</span></button>)}</div>}
                    {selectedCandidateId && <details key={selectedCandidateId} open className={styles.directionDetails}><summary>查看所选走向的冲突、情绪与结尾</summary>{candidates.filter(candidate => stringValue(candidate.directionId) === selectedCandidateId).map(candidate => <div key={stringValue(candidate.directionId)}><p><strong>核心冲突：</strong>{stringValue(candidate.coreConflict)}</p><p><strong>情绪变化：</strong>{stringValue(candidate.emotionalArc)}</p><p><strong>结尾余味：</strong>{stringValue(candidate.endingAftertaste)}</p></div>)}</details>}
                    {selectedCandidateId && <div className="mt-4 border-t border-divider pt-3"><button type="button" disabled={!canModel || Boolean(busy) || Boolean(targetError)} onClick={() => void run("生成计划", "/plan", { directionsVersion: stringValue(selected.candidates?.directionsVersion), selectedDirectionId: selectedCandidateId, targetChars, targetChapters, userPlotBrief: { coreIdea: plot, desiredDirection: stringValue(candidates.find((candidate) => stringValue(candidate.directionId) === selectedCandidateId)?.title) || direction, ...(ending ? { endingTendency: ending } : {}), mustHave: [], mustAvoid: [] } })} className="min-h-10 border border-border bg-bg-elevated px-4 text-[12px] text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-40">{busy === "生成计划" ? "正在生成计划…" : selected.plan ? "按当前目标重新生成计划" : `生成 ${targetChapters} 章续写计划`}</button>{selected.plan && <button type="button" disabled={projectWriteBlocked || Boolean(busy) || planInputsChanged || Boolean(targetError)} onClick={() => void run("确认计划", "/plan/confirmation", { planVersion: stringValue(selected.plan?.planVersion) })} className="ml-2 min-h-10 border border-accent bg-accent px-4 text-[12px] text-accent-contrast hover:opacity-90 disabled:opacity-40">{selected.confirmation ? "计划已确认" : "确认这份计划"}</button>}</div>}
                  </section>
                ) : <section className="border border-border-subtle bg-bg p-4" aria-labelledby="short-innovation-title"><h3 id="short-innovation-title" className="text-[13px] font-semibold text-text-strong">三个创新方向</h3><p className="mt-2 text-[12px] leading-5 text-text-muted">默认保留原作阅读期待；也可明确选择跨类型改造。两种模式都必须记录主动舍弃的参考元素。</p><label className="mt-3 block text-[12px] text-text-muted">仿写模式<select value={imitationMode} onChange={(event) => { setImitationMode(event.target.value as typeof imitationMode); setSelectedCandidateId(""); }} className="ml-2 min-h-10 border border-border bg-bg-elevated px-3 text-[12px] text-text"><option value="same-reader-promise">同阅读期待</option><option value="cross-genre">跨类型改造</option></select></label><button type="button" disabled={!selected.analysis || !canModel || Boolean(busy)} onClick={() => void run("生成方向", "/candidates", { analysisVersion: stringValue(selected.analysis?.analysisVersion), imitationMode })} className="mt-4 min-h-10 border border-border bg-bg-elevated px-4 text-[12px] text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-40">{busy === "生成方向" ? "正在生成…" : candidates.length ? "重新生成三个方向" : "生成三个方向"}</button>{candidates.length > 0 && <div className="mt-3 grid gap-2">{candidates.map((candidate, index) => <button type="button" key={stringValue(candidate.candidateId)} onClick={() => setSelectedCandidateId(stringValue(candidate.candidateId))} aria-pressed={selectedCandidateId === stringValue(candidate.candidateId)} className={`border px-3 py-3 text-left ${selectedCandidateId === stringValue(candidate.candidateId) ? "border-accent bg-accent/8" : "border-border-subtle bg-bg-elevated"}`}><span className="text-[12px] font-semibold tracking-wide text-text-dim">方向 {index + 1}</span><strong className="mt-1 block text-[12px] text-text-strong">{stringValue(candidate.title)}</strong><span className="mt-1 block text-[12px] leading-5 text-text-muted">{stringValue(candidate.preservedReaderPromise) || stringValue(candidate.changedCausalAxis)}</span></button>)}</div>}</section>}

                {taskType === "short-imitation" && <section className="border border-border-subtle bg-bg p-4" aria-labelledby="short-contract-title"><h3 id="short-contract-title" className="text-[13px] font-semibold text-text-strong">独立新故事合同</h3><p className="mt-2 text-[12px] leading-5 text-text-muted">模型会基于所选方向生成新人物、新场景、因果链与结尾承诺；合同确认前不会生成正文。</p><div className="mt-3 flex items-center gap-2"><label className="text-[12px] text-text-dim" htmlFor={`${taskType}-target`}>目标总字符数（含标点、空格和换行）</label><input id={`${taskType}-target`} type="number" min={100} max={200000} value={targetChars} onChange={(event) => setTargetChars(Number(event.target.value))} className="min-h-10 w-32 border border-border bg-bg-elevated px-3 py-2 text-[12px] text-text outline-none focus:border-accent" /></div><button type="button" disabled={!selectedCandidateId || !canModel || Boolean(busy) || imitationModeChanged} onClick={() => void run("生成合同", "/contract", { candidatesVersion: stringValue(selected.candidates?.candidatesVersion), selectedCandidateId, targetChars })} className="mt-3 min-h-10 border border-border bg-bg-elevated px-4 text-[12px] text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-40">{busy === "生成合同" ? "正在构造…" : selected.contract ? "重新生成合同" : "生成新故事合同"}</button>{selected.contract && <button type="button" disabled={projectWriteBlocked || Boolean(busy) || planInputsChanged} onClick={() => void run("确认合同", "/contract/confirmation", { contractVersion: stringValue(selected.contract?.contractVersion) })} className="ml-2 min-h-10 border border-accent bg-accent px-4 text-[12px] text-accent-contrast hover:opacity-90 disabled:opacity-40">{selected.confirmation ? "合同已确认" : "确认新故事合同"}</button>}</section>}

                {imitationModeChanged && <p className={styles.targetNotice} role="status">仿写模式已修改，请先重新生成三个方向，再选择方向生成新合同。</p>}
                {imitationContractChanged && <p className={styles.targetNotice} role="status">仿写方向或目标已修改。下方仍是已保存合同，请重新生成合同，或恢复原方向、模式和目标后再确认、生成正文。</p>}
                {taskType === "short-continuation" && planTargetsChanged && <p className={styles.targetNotice} role="status">续写目标已修改。下方仍是旧计划，请重新生成计划后确认。</p>}
                {(selected.plan || selected.contract) && <PlanDetails taskType={taskType} plan={(selected.plan ?? selected.contract)!} directionBasis={planDirection} />}

                {selected.confirmation && !planInputsChanged && <div className={styles.stageFooter}><span>这份计划已确认，接下来开始正文创作。</span><button type="button" onClick={() => navigateStage("draft")}>前往正文<AppIcon name="arrow-right" size={16} aria-hidden="true" /></button></div>}
                </div>
                <div id={`${taskType}-draft-panel`} hidden={activeStage !== "draft"} data-active={activeStage === "draft" ? "true" : "false"} className={`${styles.stagePanel} ${styles.draftPanel}`} role="region" aria-label="正文与审查">
                {!selected.draft && selected.run?.status === "running" && arrayValue(selected.run.segments).length > 0 && <ShortRunRevisionPanel
                  key={`${taskType}:${selected.task.taskId}`} taskType={taskType} taskId={selected.task.taskId}
                  revision={stringValue(selected.run.updatedAt)} model={model} disabled={projectWriteBlocked || Boolean(busy) || !canModel}
                  onBusyChange={setBusy} onChanged={async () => { await loadWorkspace(selected.task.taskId); await loadTasks(); }} />}
                {selected.draft && <>
                  <nav className={styles.draftQuickActions} aria-label="正文操作">
                    <span>第 {arrayValue(selected.history).length + 1} 轮 · {numberValue(selected.draft.characterCount, [...stringValue(selected.draft.text)].length).toLocaleString()} 字符</span>
                    <button type="button" onClick={() => revealDraftSection(draftOptionsRef.current)}>续写与生成选项</button>
                    <button type="button" onClick={() => revealDraftSection(revisionRef.current)}>局部修订</button>
                    {selected.review && <button type="button" data-warning={!selected.review.readyToExport} onClick={() => revealDraftSection(reviewRef.current)}>{selected.review.readyToExport ? "查看审查报告" : "查看审查问题"}</button>}
                  </nav>
                  {selected.review && !selected.review.readyToExport && <p className={styles.reviewNotice} role="status">{reviewLengthIssue ? `当前稿件暂不可导出：${reviewLengthIssue}` : "当前稿件有待处理的审查问题，暂不可导出。"}<button type="button" onClick={() => revealDraftSection(reviewRef.current)}>查看原因</button></p>}
                </>}
                {selected.draft && <ResultSection title="正文成果" eyebrow="DRAFT"><AuthorStudio
                  key={taskType + ":" + selected.task.taskId}
                  scope={{ kind: taskType, id: selected.task.taskId }} documentId="draft" title={selected.task.title}
                  text={stringValue(selected.draft.text)} version={stringValue(selected.draft.draftVersion)} provenance={selected.draft.provenance}
                  onRevision={selection => { setRevisionTargetText(selection); revealDraftSection(revisionRef.current); }}
                  disabled={projectWriteBlocked || Boolean(busy)} onRestored={async () => { await loadWorkspace(selected.task.taskId); await loadTasks(); }}
                  cards={[
                    ...(stringValue(selected.sourcePreview?.normalizedText) ? [{ id: "source", title: taskType === "short-continuation" ? "开篇原文" : "参考样文", text: stringValue(selected.sourcePreview?.normalizedText), version: selected.task.currentSourceSnapshotId ?? "未标注来源版本" }] : []),
                    ...arrayValue(selected.analysis?.entities ?? selected.contract?.characters).map((person, index) => ({ id: "person-" + index, title: stringValue(person.name) || "未命名人物", text: [stringValue(person.role), ...stringList(person.relationships), stringValue(person.relationship), "当前状态：未记录", "最后出场：未记录"].filter(Boolean).join("\n"), version: stringValue(selected.analysis?.analysisVersion ?? selected.contract?.contractVersion) || "未标注版本" })),
                    ...arrayValue(selected.plan?.chapters ?? selected.contract?.chapters ?? selected.contract?.outline).map((chapter, index) => ({ id: "chapter-" + index, title: stringValue(chapter.title) || "第 " + (index + 1) + " 章", text: [stringValue(chapter.readerPromise), stringValue(chapter.centralScene), stringValue(chapter.objective), stringValue(chapter.action), stringValue(chapter.endingPull)].filter(Boolean).join("\n"), version: stringValue(selected.plan?.planVersion ?? selected.contract?.contractVersion) || "已有计划" })),
                  ]}><StoryProse text={stringValue(selected.draft.text)} /></AuthorStudio></ResultSection>}

                {!selected.confirmation && !selected.draft && !arrayValue(selected.history).length && <div className={styles.prerequisite}><AppIcon name="chapter" size={20} aria-hidden="true" /><div><strong>{selected.plan || selected.contract ? "计划已生成，确认后才能开始正文" : "先生成并确认计划，再开始正文"}</strong><p>{busy === "生成计划" || busy === "生成合同" ? "当前正在生成计划，尚未开始正文。完成后会自动展示计划。" : "请查看已保存的章节安排，确认方向、人物与结尾后，再生成正文。"}</p></div><button type="button" onClick={() => navigateStage("plan")}>查看并确认计划</button></div>}

                <details key={`draft-options:${selected.task.taskId}:${Boolean(selected.draft)}:${Boolean(selected.confirmation)}`} ref={draftOptionsRef} open={!selected.draft && Boolean(selected.confirmation)} className={styles.draftOptions}>
                <summary>继续创作与生成选项<span>写作要求、重新生成与导出</span></summary>
                {projectWriteBlocked && <p className={styles.targetNotice} role="status">项目资料暂不可用，恢复后才能继续生成或修改；已有正文仍可查看。</p>}
                <ShortProseProfileEditor key={`${taskType}:${selected.task.taskId}`} taskType={taskType} taskId={selected.task.taskId} disabled={projectWriteBlocked || Boolean(busy)} />
                {imitationModeChanged && <p className={styles.targetNotice} role="status">仿写模式已修改，请先重新生成三个方向，再选择方向生成新合同。</p>}
                {imitationContractChanged && <p className={styles.targetNotice} role="status">仿写方向或目标已修改。下方仍是已保存合同，请重新生成合同，或恢复原方向、模式和目标后再确认、生成正文。</p>}
                {taskType === "short-continuation" && planTargetsChanged && <p className={styles.targetNotice} role="status">续写目标已修改，请到“目标与计划”重新生成并确认计划，再生成正文。</p>}
                {planDirectionChanged && <p className={styles.targetNotice} role="status">所选走向与已保存计划不一致。请回到“目标与计划”，重新生成计划或切回原走向，再生成正文。</p>}

                <section className={styles.draftToolbar} aria-labelledby="short-draft-title"><h3 id="short-draft-title" className="text-[13px] font-semibold text-text-strong">本轮正文</h3><p className="mt-2 text-[12px] leading-5 text-text-muted">{selected.confirmation ? "计划已确认，可以开始生成正文。完成后可检查衔接、节奏与故事质量。" : "请先到“方向与计划”确认这次创作的安排。"}</p><label className="mt-3 block text-[12px] text-text-muted" htmlFor={`${taskType}-expression-needs`}>本轮表达需要（可选，每行一项）</label><textarea id={`${taskType}-expression-needs`} value={expressionNeedsText} onChange={(event) => setExpressionNeedsText(event.target.value)} rows={2} placeholder="例如：人物的委屈没有进入叙述判断" className="mt-1 block w-full border border-border bg-bg-elevated px-3 py-2 text-[12px] leading-5 text-text outline-none focus:border-accent" /><div className="mt-3 flex flex-wrap gap-2">{taskType === "short-continuation" && selected.draft && <button className={styles.primaryContinue} type="button" disabled={projectWriteBlocked || Boolean(busy) || selected.task.status === "drafting"} onClick={() => void run("准备下一轮", "/continue", { draftVersion: stringValue(selected.draft?.draftVersion), sourceSnapshotId: selected.task.currentSourceSnapshotId })}>接着这段往下写<AppIcon name="arrow-right" size={16} aria-hidden="true" /></button>}{selected.confirmation && <button type="button" disabled={!canModel || Boolean(busy) || (planInputsChanged || (taskType === "short-continuation" && Boolean(targetError)))} onClick={() => void run("生成正文", "/draft", taskType === "short-imitation" ? { contractVersion: stringValue(selected.contract?.contractVersion), planConfirmedAt: stringValue(selected.confirmation?.confirmedAt), expressionNeeds: expressionNeedsText.split(/\r?\n/u).map((item) => item.trim()).filter(Boolean) } : { planVersion: stringValue(selected.plan?.planVersion), planConfirmedAt: stringValue(selected.confirmation?.confirmedAt), expressionNeeds: expressionNeedsText.split(/\r?\n/u).map((item) => item.trim()).filter(Boolean) })} className="min-h-10 border border-accent bg-accent px-4 text-[12px] text-accent-contrast hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">{busy === "生成正文" ? "正文生成中…" : selected.draft ? "重新生成整稿" : selected.run?.status === "running" ? "继续生成剩余正文" : "生成正文"}</button>}{selected.draft && <button type="button" disabled={!canModel || Boolean(busy)} onClick={() => void run("审查", "/review", { draftVersion: stringValue(selected.draft?.draftVersion) })} className="min-h-10 border border-border bg-bg-elevated px-4 text-[12px] text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-40">{busy === "审查" ? taskType === "short-imitation" ? "正在审查并自动修订…" : "正在审查…" : selected.review ? "重新审查" : "运行审查"}</button>}{selected.review && <button type="button" disabled={Boolean(busy) || !selected.review.readyToExport} onClick={() => void run("导出", "/export", { draftVersion: stringValue(selected.draft?.draftVersion) })} className="min-h-10 border border-text-strong bg-text-strong px-4 text-[12px] text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">{selected.review.readyToExport ? "导出独立故事" : "检查未通过，暂不可导出"}</button>}</div>{selected.review && <div className={`mt-4 border px-3 py-3 text-[12px] leading-5 ${selected.review.readyToExport ? "border-accent/25 bg-accent/8 text-text-muted" : "border-danger/35 bg-danger-bg text-danger"}`} role="status"><strong className="block text-text-strong">{selected.review.readyToExport ? "审查通过导出门" : "审查发现阻断项"}</strong><span>{selected.review.readyToExport ? "当前版本满足自动门禁，仍请进行编辑者复核。" : taskType === "short-imitation" ? "自动修订后仍有阻断项，请查看具体审查报告。" : "请根据审查报告修订，再重新审查。"}</span></div>}</section>

                </details>
                {selected.draft && <details ref={revisionRef} className={styles.draftOptions}>
                  <summary>局部修订<span>只在需要修改时展开</span></summary>
                  <section className="mt-3 border border-border-subtle bg-bg p-4" aria-labelledby={`${taskType}-revision-title`} aria-busy={busy === "定点修订"}>
                  <h3 id={`${taskType}-revision-title`} className="text-[13px] font-semibold text-text-strong">局部修订</h3>
                  {taskType === "short-imitation" && recordValue(selected.draft?.revision)?.revisionMode === "scene" && <details className="mt-3 text-[12px]"><summary>查看本次场景修改前后</summary><p className="mt-2 font-semibold">修改前</p><pre className="whitespace-pre-wrap">{stringValue(recordValue(recordValue(selected.draft?.revision)?.diff)?.before)}</pre><p className="mt-2 font-semibold">修改后</p><pre className="whitespace-pre-wrap">{stringValue(recordValue(recordValue(selected.draft?.revision)?.diff)?.after)}</pre></details>}
                  {taskType === "short-imitation" && <label className="mt-3 block text-[12px] text-text-muted">修改范围<select aria-label="修改范围" value={revisionMode} onChange={(event) => { setRevisionMode(event.target.value as "local" | "scene"); setSceneConfirmed(false); }} className="ml-2 border border-border bg-bg px-2 py-1"><option value="local">句段修订</option><option value="scene">确认范围内的场景重写</option></select></label>}
                  <p id={`${taskType}-revision-help`} className="mt-2 text-[12px] leading-5 text-text-muted">局部修订会保存为新版本，保留旧稿；可以直接按你的要求修，不强制先做付费审查。若提供精确原文，只允许修改该范围；没有必要修改时保留当前版本。</p>
                  <label className="mt-3 block text-[12px] text-text-muted" htmlFor={`${taskType}-revision-target`}>要修改的原文（可选，逐字粘贴）</label>
                  <textarea id={`${taskType}-revision-target`} value={revisionTargetText} onChange={(event) => { setRevisionTargetText(event.target.value); setSceneConfirmed(false); }} rows={3} placeholder="粘贴需要修改的一小段；留空时只给模型最后一段及相邻上下文。" className="mt-1 block w-full border border-border bg-bg-elevated px-3 py-2 text-[12px] leading-5 text-text outline-none focus:border-accent" />
                  <label className="mt-3 block text-[12px] text-text-muted" htmlFor={`${taskType}-revision-instruction`}>修订要求{selected.review ? "（可选）" : ""}</label>
                  <textarea id={`${taskType}-revision-instruction`} value={revisionInstruction} onChange={(event) => { setRevisionInstruction(event.target.value); setSceneConfirmed(false); }} rows={3} aria-describedby={`${taskType}-revision-help`} placeholder="例如：只补足营救结果，保留其他段落原文。" className="mt-1 block w-full border border-border bg-bg-elevated px-3 py-2 text-[12px] leading-5 text-text outline-none focus:border-accent" />
                  {taskType === "short-imitation" && revisionMode === "scene" && <label className="mt-3 flex items-start gap-2 text-[12px] leading-5 text-text-muted"><input type="checkbox" checked={sceneConfirmed} onChange={(event) => setSceneConfirmed(event.target.checked)} />我确认以上原文是本次要重写的一个场景（最多 12000 字），按填写的要求重写；保留关键事件与结果、范围外原文及旧版本。</label>}
                  <button type="button" disabled={!canModel || Boolean(busy) || (!selected.review && !revisionInstruction.trim()) || (taskType === "short-imitation" && revisionMode === "scene" && (!sceneConfirmed || !revisionTargetText.trim() || !revisionInstruction.trim())) || (Boolean(selected.review?.readyToExport) && !revisionInstruction.trim())} onClick={() => void run("定点修订", "/revise", { draftVersion: stringValue(selected.draft?.draftVersion), ...(selected.review ? { reviewVersion: stringValue(selected.review.reviewVersion) } : {}), userInstruction: revisionInstruction, ...(taskType === "short-imitation" && revisionMode === "scene" ? { revisionMode: "scene", scene: { sceneId: "user-scene", expectedText: revisionTargetText }, sceneConfirmed } : revisionTargetText ? { selectedSpans: [{ spanId: "user-selection", expectedText: revisionTargetText }] } : {}), idempotencyKey: crypto.randomUUID() })} className="mt-3 min-h-10 border border-accent bg-accent px-4 text-[12px] text-accent-contrast hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">{busy === "定点修订" ? "正在定点修订…" : taskType === "short-imitation" && revisionMode === "scene" ? "生成场景修订版本" : "生成局部修订版本"}</button>
                </section></details>}

                {arrayValue(selected.history).length > 0 && <div className={styles.history} aria-label="已完成的续写"><h3>之前写好的内容</h3>{arrayValue(selected.history).map((draft, index) => <details key={stringValue(draft.draftVersion)}><summary>第 {index + 1} 轮 · {numberValue(draft.characterCount, 0).toLocaleString()} 字符 <span>展开阅读</span></summary><StoryProse text={stringValue(draft.text)} /></details>)}</div>}

                {taskType === "short-continuation" && !selected.draft && arrayValue(selected.history).length > 0 && <section className={styles.nextRound}>
                  <p className={styles.eyebrow}>第 {arrayValue(selected.history).length + 1} 轮续写</p>
                  <h3>接下来，你想让故事怎么走？</h3>
                  <p>已带入原文和前 {arrayValue(selected.history).length} 轮正文，无需重新粘贴。新计划确认后再出稿。</p>
                  <label htmlFor="next-round-plot">下一轮剧情想法</label>
                  <textarea id="next-round-plot" value={plot} onChange={(event) => setPlot(event.target.value)} placeholder="例如：让她发现上一段信件的真正来历，但先不要揭晓幕后的人…" />
                  <ContinuationTargets id="next-round-goal" chapters={targetChapters} chars={targetChars} onChapters={setTargetChapters} onChars={setTargetChars} />
                  {!selected.analysis ? <button type="button" disabled={!canModel || Boolean(busy) || !plot.trim() || Boolean(targetError)} onClick={() => void run("分析", "/analysis")}>{busy === "分析" ? "正在分析已有正文…" : "分析前文，安排下一轮"}</button> : <button type="button" onClick={() => navigateStage(selected.confirmation ? "draft" : "plan")} disabled={Boolean(selected.confirmation)}>{selected.confirmation ? "本轮计划已确认，可在上方生成正文" : "继续制定本轮计划"}</button>}
                </section>}
                {selected.review && <details ref={reviewRef} className={styles.reviewDetails}><summary>查看质量审查报告</summary><ReviewDetails taskType={taskType} review={selected.review} /></details>}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
