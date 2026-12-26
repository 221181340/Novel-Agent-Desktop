import { assertShortProjectContextFingerprintCurrent } from "./short-project-context.ts";
import { normalizeShortTaskEditorReview, type ShortTaskEditorReview } from "./short-task-editor.ts";
import { randomUUID } from "node:crypto";
import { checkShortChapterHeadings, type ShortChapterCheck } from "./short-chapter-check.ts";
import { generationProvenance, type TextProvenance } from "./provenance.ts";
import { recordTextOrigin } from "./provenance-record.ts";
import { assertShortProseProfileCurrent } from "./short-prose-profile-store.ts";
import { resolveShortGenerationUnits, type ShortGenerationUnitV1 } from "./short-generation-units.ts";
import { readdir } from "node:fs/promises";
import { continuationTargetError } from "./short-continuation-targets.ts";

import { readShortArtifactSource, readShortSourceSnapshot } from "./short-task-source.ts";
import {
  compareShortNarrativeExperience,
  measureShortNarrativeStyle,
  type ShortNarrativeStyleMetrics,
  type ShortReaderExperienceReport,
} from "./short-reader-experience.ts";
import {
  commitShortTaskManifest,
  readShortTaskManifest,
  readShortTaskText,
  resolveShortTask,
  resolveShortTaskRelativePath,
  withShortTaskWriteLock,
  writeShortTaskFileAtomic,
} from "./short-task-store.ts";
import type {
  ShortTaskBinding,
  ShortTaskModelTrace,
  ShortTaskModelTraceInput,
  ShortTaskRevisionBinding,
} from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";
import { continuationStoryContract, normalizeShortThreadPlans, type ShortStoryContract, type ShortThreadPlan } from "./short-story-contract.ts";
import { parseShortConstraintIntent } from "./short-retrieval-intent.ts";
import { reviewShortStorySemantics, type ShortSemanticReview } from "./short-semantic-review.ts";
import { writeShortTaskTraceBundle } from "./short-task-trace.ts";
import { shortDraftSha256, type ShortRevisionPatch } from "./short-task-revision.ts";
import { assertShortRunFingerprint, type ShortRunSegmentRevision } from "./short-run-state.ts";

export const CONTINUATION_SINGLE_DRAFT_MAX_CHARS = 10_000;
export const CONTINUATION_SEGMENT_TARGET_CHARS = 8_000;
export const CONTINUATION_MAX_TARGET_CHARS = 200_000;

export interface SourceSpan {
  start: number;
  end: number;
  quote: string;
}

export interface ContinuationSourceAnalysis {
  schemaVersion: "short-continuation-source-state-v1";
  analysisVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  sourceSha256: string;
  observedFacts: Array<{ fact: string; sourceSpan: SourceSpan; confidence: number }>;
  inferences: Array<{ inference: string; sourceSpans: SourceSpan[]; confidence: number }>;
  entities: Array<{ name: string; role: string; relationships: string[]; sourceSpans: SourceSpan[] }>;
  timeline: Array<{ event: string; sourceSpan: SourceSpan }>;
  pointOfView: { value: string; sourceSpan: SourceSpan; confidence: number };
  tense: { value: string; sourceSpan: SourceSpan; confidence: number };
  unresolvedThreads: string[];
  currentEmotionalState: string;
  lastIrreversibleEvent: string;
  nextPressure: string;
  contradictions: Array<{ description: string; sourceSpans: SourceSpan[]; resolved: boolean }>;
  styleMetrics: ShortNarrativeStyleMetrics;
  model: ShortTaskModelTrace;
  createdAt: string;
}

export interface ShortContinuationUserPlotBrief {
  coreIdea: string;
  desiredDirection?: string;
  endingTendency?: string;
  mustHave: string[];
  mustAvoid: string[];
}

export interface ContinuationDirectionCandidate {
  directionId: string;
  title: string;
  storyPromise: string;
  coreConflict: string;
  relationshipFocus: string;
  emotionalArc: string;
  midpointTurn: string;
  climaxChoice: string;
  endingAftertaste: string;
  estimatedChapters: number;
}

export interface ContinuationDirections {
  schemaVersion: "short-continuation-directions-v1";
  directionsVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  sourceSha256: string;
  analysisVersion: string;
  userSeed: string;
  directions: ContinuationDirectionCandidate[];
  model: ShortTaskModelTrace;
  createdAt: string;
}

export interface ContinuationChapterPlan {
  chapterNumber: number;
  title: string;
  readerPromise: string;
  centralScene: string;
  conflictEscalation: string;
  emotionTurns: string[];
  localPayoff: string;
  endingPull: string;
  targetChars: number;
}

export interface ContinuationPlan {
  schemaVersion: "short-continuation-plan-v1";
  planVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  sourceSha256: string;
  analysisVersion: string;
  userPlotBriefVersion: string;
  userPlotBrief: ShortContinuationUserPlotBrief;
  directionsVersion?: string;
  selectedDirectionId?: string;
  selectedDirection?: ContinuationDirectionCandidate;
  targetChars: number;
  targetChapters?: number;
  generationGranularity: "single-draft" | "segmented";
  storyContract: ShortStoryContract;
  threadPlans?: ShortThreadPlan[];
  title: string;
  summary: string;
  immediateObjective: string;
  resistance: string;
  protagonistChoice: string;
  consequenceStateChange: string;
  unresolvedThread: string;
  nextPressure: string;
  chapters: ContinuationChapterPlan[];
  beats: Array<{ objective: string; action: string; response: string; result: string }>;
  mustHaveCoverage: Array<{ constraint: string; decision: string }>;
  mustAvoidCoverage: Array<{ constraint: string; decision: string }>;
  model: ShortTaskModelTrace;
  createdAt: string;
}

export interface ContinuationPlanConfirmation {
  schemaVersion: "short-continuation-plan-confirmation-v1";
  taskId: string;
  sourceSnapshotId: string;
  planVersion: string;
  confirmedAt: string;
}

export interface ContinuationDraft {
  runRevisionIds?: string[];
  provenance?: TextProvenance;
  schemaVersion: "short-continuation-draft-v1";
  draftVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  planVersion: string;
  planConfirmedAt: string;
  generationGranularity: "single-draft" | "segmented";
  text: string;
  characterCount: number;
  model?: ShortTaskModelTrace;
  revision?: ShortTaskRevisionBinding;
  createdAt: string;
}

export type ContinuityRiskSeverity = "low" | "medium" | "high";

export interface ContinuityRiskSignal {
  severity: ContinuityRiskSeverity;
  description: string;
  evidence?: string;
}

export interface ContinuationReview {
  editorReview?: ShortTaskEditorReview;
  chapterCheck?: ShortChapterCheck;
  schemaVersion: "short-continuation-review-v1";
  reviewVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  planVersion: string;
  draftVersion: string;
  contradictions: ContinuityRiskSignal[];
  povTenseSwitches: ContinuityRiskSignal[];
  segmentCausality: Array<{
    segmentIndex: number;
    cause: string;
    action: string;
    response: string;
    result: string;
    complete: boolean;
  }>;
  seamWarnings: ContinuityRiskSignal[];
  repetitionSignals: ContinuityRiskSignal[];
  constraintCoverage: Array<{
    kind: "must-have" | "must-avoid";
    constraint: string;
    satisfied: boolean;
    evidence: string;
  }>;
  lengthCheck: {
    targetChars: number;
    actualChars: number;
    minimumChars: number;
    maximumChars: number;
    withinTolerance: boolean;
  };
  readerExperience: ShortReaderExperienceReport;
  /** Advisory semantic signals. Shadow mode never changes export eligibility. */
  semanticReview: ShortSemanticReview;
  readyToExport: boolean;
  model: ShortTaskModelTrace;
  createdAt: string;
}

export interface ContinuationExport {
  schemaVersion: "short-continuation-export-v1";
  exportVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  draftVersion: string;
  reviewVersion: string;
  relativePath: string;
  traceRelativePath: string;
  absolutePath: string;
  createdAt: string;
}

export interface ContinuationRunSegment {
  revision?: ShortRunSegmentRevision;
  segmentIndex: number;
  generationUnitId?: string;
  chapterNumber?: number;
  unitIndexWithinChapter?: number;
  targetChars?: number;
  completed?: boolean;
  parentInputFingerprint?: string;
  inputFingerprint?: string;
  relativePath: string;
  characterCount: number;
  model: ShortTaskModelTrace;
  savedAt: string;
}

export interface ContinuationRun {
  editRevision?: string;
  schemaVersion: "short-continuation-run-v1";
  runId: string;
  taskId: string;
  sourceSnapshotId: string;
  planVersion: string;
  planConfirmedAt: string;
  targetChars: number;
  segmentTargetChars: number;
  expectedSegments: number;
  generationUnits?: ShortGenerationUnitV1[];
  status: "running" | "completed";
  segments: ContinuationRunSegment[];
  createdAt: string;
  updatedAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requiredText(value: unknown, label: string, max = 4_000): string {
  if (typeof value !== "string") throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", `${label}不能为空`);
  const text = value.trim();
  if (!text || [...text].length > max) throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", `${label}不能为空或过长`);
  return text;
}

function optionalText(value: unknown, label: string, max = 4_000): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return requiredText(value, label, max);
}

function confidence(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", `${label}置信度无效`);
  }
  return value;
}

function listOfText(value: unknown, label: string, maxItems = 100): string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", `${label}格式无效`);
  }
  return value.map((item, index) => requiredText(item, `${label}第 ${index + 1} 项`, 1_000));
}

function sourceSpan(value: unknown, source: string, label: string): SourceSpan {
  if (!isRecord(value) || !Number.isSafeInteger(value.start) || !Number.isSafeInteger(value.end)) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SPAN", `${label}原文范围无效`);
  }
  const start = value.start as number;
  const end = value.end as number;
  const characters = [...source];
  if (start < 0 || end <= start || end > characters.length) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SPAN", `${label}原文范围越界`);
  }
  const actual = characters.slice(start, end).join("");
  const quote = requiredText(value.quote, `${label}引文`, 2_000);
  if (actual !== quote) throw new ShortTaskValidationError("INVALID_SOURCE_SPAN", `${label}原文范围与引文不匹配`);
  return { start, end, quote };
}

function sourceSpans(value: unknown, source: string, label: string): SourceSpan[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SPAN", `${label}原文范围无效`);
  }
  return value.map((item, index) => sourceSpan(item, source, `${label}第 ${index + 1} 项`));
}

async function modelTrace(value: ShortTaskModelTraceInput, defaultPromptVersion: string, workspaceRoot: string, task: ShortTaskBinding): Promise<ShortTaskModelTrace> {
  await assertShortProjectContextFingerprintCurrent({ workspaceRoot, task, fingerprint: value.projectContextFingerprint });
  const provider = requiredText(value.provider, "模型提供方", 200);
  const modelId = requiredText(value.modelId, "模型 ID", 300);
  if (value.usage) {
    for (const [key, amount] of Object.entries(value.usage)) {
      if (amount !== null && (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0)) {
        throw new ShortTaskValidationError("INVALID_MODEL_METADATA", `模型用量 ${key} 无效`);
      }
    }
  }
  return {
    provider,
    modelId,
    ...(value.attemptId ? { attemptId: requiredText(value.attemptId, "模型调用 ID", 200) } : { attemptId: randomUUID() }),
    ...(value.sourceSnapshotId !== undefined ? { sourceSnapshotId: value.sourceSnapshotId } : {}),
    ...(value.projectContextFingerprint !== undefined ? { projectContextFingerprint: value.projectContextFingerprint } : {}),
    ...(value.planVersion !== undefined ? { planVersion: value.planVersion } : {}),
    ...(value.parentDraftVersion !== undefined ? { parentDraftVersion: value.parentDraftVersion } : {}),
    status: value.status ?? "successful",
    ...(value.stage ? { stage: requiredText(value.stage, "模型阶段", 200) } : {}),
    ...(value.requestedProvider ? { requestedProvider: requiredText(value.requestedProvider, "请求模型提供方", 200) } : {}),
    ...(value.requestedModelId ? { requestedModelId: requiredText(value.requestedModelId, "请求模型 ID", 300) } : {}),
    ...(value.resolvedProvider ? { resolvedProvider: requiredText(value.resolvedProvider, "实际模型提供方", 200) } : {}),
    ...(value.resolvedModelId ? { resolvedModelId: requiredText(value.resolvedModelId, "实际模型 ID", 300) } : {}),
    ...(value.promptSha256 ? { promptSha256: requiredText(value.promptSha256, "提示哈希", 128) } : {}),
    ...(value.promptTemplateSha256 ? { promptTemplateSha256: requiredText(value.promptTemplateSha256, "模板哈希", 128) } : {}),
    ...(value.promptRelativePath ? { promptRelativePath: requiredText(value.promptRelativePath, "提示路径", 500) } : {}),
    ...(value.responseSha256 ? { responseSha256: requiredText(value.responseSha256, "响应哈希", 128) } : {}),
    ...(value.responseRelativePath ? { responseRelativePath: requiredText(value.responseRelativePath, "响应路径", 500) } : {}),
    ...(value.stopReason ? { stopReason: requiredText(value.stopReason, "停止原因", 100) } : {}),
    ...(value.usageStatus ? { usageStatus: value.usageStatus } : {}),
    ...(typeof value.partialResponse === "boolean" ? { partialResponse: value.partialResponse } : {}),
    ...(value.generationUnitId ? { generationUnitId: requiredText(value.generationUnitId, "生成单元", 200) } : {}),
    ...(value.inputManifestRelativePath ? { inputManifestRelativePath: requiredText(value.inputManifestRelativePath, "输入清单路径", 500) } : {}),
    ...(value.inputFingerprint ? { inputFingerprint: requiredText(value.inputFingerprint, "输入指纹", 128) } : {}),
    ...(value.cacheRetention ? { cacheRetention: requiredText(value.cacheRetention, "缓存策略", 100) } : {}),
    ...(value.startedAt ? { startedAt: requiredText(value.startedAt, "模型开始时间", 100) } : {}),
    ...(value.completedAt ? { completedAt: requiredText(value.completedAt, "模型完成时间", 100) } : {}),
    ...(value.errorCode ? { errorCode: requiredText(value.errorCode, "模型错误码", 200) } : {}),
    ...(typeof value.maxTokens === "number" ? { maxTokens: value.maxTokens } : {}),
    ...(value.modelBudget ? { modelBudget: value.modelBudget } : {}),
    ...(typeof value.timeoutMs === "number" ? { timeoutMs: value.timeoutMs } : {}),
    ...(typeof value.maxRetries === "number" ? { maxRetries: value.maxRetries } : {}),
    ...(typeof value.toolsExposed === "number" ? { toolsExposed: value.toolsExposed } : {}),
    ...(value.agentPolicyVersion ? { agentPolicyVersion: requiredText(value.agentPolicyVersion, "模块职责版本", 200) } : {}),
    ...(value.agentInstructionsPath ? { agentInstructionsPath: requiredText(value.agentInstructionsPath, "模块职责路径", 500) } : {}),
    ...(value.agentInstructionsSha256 ? { agentInstructionsSha256: requiredText(value.agentInstructionsSha256, "模块职责哈希", 128) } : {}),
    ...(value.toolPolicyFingerprint ? { toolPolicyFingerprint: requiredText(value.toolPolicyFingerprint, "工具权限指纹", 128) } : {}),
    ...(typeof value.modelRounds === "number" ? { modelRounds: value.modelRounds } : {}),
    ...(value.toolCalls ? { toolCalls: value.toolCalls.map(({ toolName, callId, isError, argumentsSha256, resultSha256 }) => ({ toolName, callId, isError, argumentsSha256, resultSha256 })) } : {}),
    ...(value.samplingParameters ? { samplingParameters: value.samplingParameters } : {}),
    ...(value.thinkingLevel ? { thinkingLevel: requiredText(value.thinkingLevel, "思考等级", 100) } : {}),
    promptVersion: value.promptVersion?.trim() || defaultPromptVersion,
    ...(value.usage ? { usage: value.usage } : {}),
    recordedAt: new Date().toISOString(),
  };
}

function nextVersion(pointer: string | null, prefix: string): string {
  const current = pointer?.match(new RegExp(`^${prefix}-v(\\d+)$`, "u"));
  return `${prefix}-v${String(current ? Number(current[1]) + 1 : 1).padStart(4, "0")}`;
}

/** Called under the task write lock. Invalidated pointers must never reset saved versions. */
async function nextStoredVersion(task: ShortTaskBinding, directory: string, prefix: string): Promise<string> {
  const root = await resolveShortTaskRelativePath(task, directory, { mustExist: true });
  const pattern = new RegExp(`^${prefix}-v(\\d+)\\.`, "u");
  let highest = 0;
  for (const file of await readdir(root)) {
    const match = file.match(pattern);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${prefix}-v${String(highest + 1).padStart(4, "0")}`;
}

function normalizeAnalysis(raw: unknown, source: string): Omit<ContinuationSourceAnalysis,
  "schemaVersion" | "analysisVersion" | "taskId" | "sourceSnapshotId" | "sourceSha256" | "styleMetrics" | "model" | "createdAt"
> {
  if (!isRecord(raw)) throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "来源分析格式无效");
  if (!Array.isArray(raw.observedFacts) || raw.observedFacts.length === 0) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "来源分析缺少已观察事实");
  }
  if (!Array.isArray(raw.inferences)) throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "来源分析缺少推断列表");
  if (!Array.isArray(raw.entities) || !Array.isArray(raw.timeline) || !Array.isArray(raw.contradictions)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "来源分析结构无效");
  }
  const pointOfView = raw.pointOfView;
  const tense = raw.tense;
  if (!isRecord(pointOfView) || !isRecord(tense)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "视角或时态分析无效");
  }
  return {
    observedFacts: raw.observedFacts.map((item, index) => {
      if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "已观察事实格式无效");
      return {
        fact: requiredText(item.fact, `第 ${index + 1} 条事实`),
        sourceSpan: sourceSpan(item.sourceSpan, source, `第 ${index + 1} 条事实`),
        confidence: confidence(item.confidence, `第 ${index + 1} 条事实`),
      };
    }),
    inferences: raw.inferences.map((item, index) => {
      if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "推断格式无效");
      return {
        inference: requiredText(item.inference, `第 ${index + 1} 条推断`),
        sourceSpans: sourceSpans(item.sourceSpans, source, `第 ${index + 1} 条推断`),
        confidence: confidence(item.confidence, `第 ${index + 1} 条推断`),
      };
    }),
    entities: raw.entities.map((item, index) => {
      if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "实体格式无效");
      return {
        name: requiredText(item.name, `第 ${index + 1} 个实体名称`, 300),
        role: requiredText(item.role, `第 ${index + 1} 个实体作用`, 1_000),
        relationships: listOfText(item.relationships, `第 ${index + 1} 个实体关系`, 50),
        sourceSpans: sourceSpans(item.sourceSpans, source, `第 ${index + 1} 个实体`),
      };
    }),
    timeline: raw.timeline.map((item, index) => {
      if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "时间线格式无效");
      return {
        event: requiredText(item.event, `第 ${index + 1} 个时间线事件`),
        sourceSpan: sourceSpan(item.sourceSpan, source, `第 ${index + 1} 个时间线事件`),
      };
    }),
    pointOfView: {
      value: requiredText(pointOfView.value, "叙事视角", 300),
      sourceSpan: sourceSpan(pointOfView.sourceSpan, source, "叙事视角"),
      confidence: confidence(pointOfView.confidence, "叙事视角"),
    },
    tense: {
      value: requiredText(tense.value, "叙事时态", 300),
      sourceSpan: sourceSpan(tense.sourceSpan, source, "叙事时态"),
      confidence: confidence(tense.confidence, "叙事时态"),
    },
    unresolvedThreads: listOfText(raw.unresolvedThreads, "未解线索"),
    currentEmotionalState: requiredText(raw.currentEmotionalState, "当前情绪状态"),
    lastIrreversibleEvent: requiredText(raw.lastIrreversibleEvent, "最后不可逆事件"),
    nextPressure: requiredText(raw.nextPressure, "下一步压力"),
    contradictions: raw.contradictions.map((item, index) => {
      if (!isRecord(item) || typeof item.resolved !== "boolean") {
        throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "矛盾记录格式无效");
      }
      return {
        description: requiredText(item.description, `第 ${index + 1} 条矛盾`),
        sourceSpans: sourceSpans(item.sourceSpans, source, `第 ${index + 1} 条矛盾`),
        resolved: item.resolved,
      };
    }),
  };
}

function normalizeUserPlotBrief(raw: ShortContinuationUserPlotBrief): ShortContinuationUserPlotBrief {
  if (!isRecord(raw)) throw new ShortTaskValidationError("INVALID_USER_PLOT", "请填写用户剧情设想");
  const desiredDirection = optionalText(raw.desiredDirection, "发展方向");
  const endingTendency = optionalText(raw.endingTendency, "结局倾向");
  if (!desiredDirection && !endingTendency) {
    throw new ShortTaskValidationError("INVALID_USER_PLOT", "请至少填写发展方向或结局倾向");
  }
  return {
    coreIdea: requiredText(raw.coreIdea, "核心剧情", 4_000),
    ...(desiredDirection ? { desiredDirection } : {}),
    ...(endingTendency ? { endingTendency } : {}),
    mustHave: listOfText(raw.mustHave, "必须出现约束", 50),
    mustAvoid: listOfText(raw.mustAvoid, "必须避免约束", 50),
  };
}

function normalizeDirections(raw: unknown): ContinuationDirectionCandidate[] {
  if (isRecord(raw)) raw = raw.directions;
  if (!Array.isArray(raw) || raw.length !== 3) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DIRECTIONS", "必须提供三个不同的剧情走向");
  }
  const directions = raw.map((item, index) => {
    if (!isRecord(item) || !Number.isSafeInteger(item.estimatedChapters)) {
      throw new ShortTaskValidationError("INVALID_CONTINUATION_DIRECTIONS", `第 ${index + 1} 个剧情走向格式无效`);
    }
    const estimatedChapters = item.estimatedChapters as number;
    if (estimatedChapters < 2 || estimatedChapters > 12) {
      throw new ShortTaskValidationError("INVALID_CONTINUATION_DIRECTIONS", "续写走向预计章节数须为 2 至 12 章");
    }
    return {
      directionId: requiredText(item.directionId, `第 ${index + 1} 个走向 ID`, 100),
      title: requiredText(item.title, `第 ${index + 1} 个走向标题`, 300),
      storyPromise: requiredText(item.storyPromise, `第 ${index + 1} 个读者承诺`, 1_000),
      coreConflict: requiredText(item.coreConflict, `第 ${index + 1} 个核心冲突`, 1_000),
      relationshipFocus: requiredText(item.relationshipFocus, `第 ${index + 1} 个关系焦点`, 1_000),
      emotionalArc: requiredText(item.emotionalArc, `第 ${index + 1} 个情绪曲线`, 1_000),
      midpointTurn: requiredText(item.midpointTurn, `第 ${index + 1} 个中段转折`, 1_000),
      climaxChoice: requiredText(item.climaxChoice, `第 ${index + 1} 个高潮选择`, 1_000),
      endingAftertaste: requiredText(item.endingAftertaste, `第 ${index + 1} 个结尾余味`, 1_000),
      estimatedChapters,
    };
  });
  if (new Set(directions.map((item) => item.directionId)).size !== 3
    || new Set(directions.map((item) => item.storyPromise)).size !== 3
    || new Set(directions.map((item) => item.coreConflict)).size !== 3) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DIRECTIONS", "三个剧情走向必须有不同的读者承诺与核心冲突");
  }
  return directions;
}

function normalizePlan(raw: unknown, brief: ShortContinuationUserPlotBrief, targetChars: number, requireMultipleChapters: boolean, targetChapters?: number): Pick<ContinuationPlan,
  "title" | "summary" | "immediateObjective" | "resistance" | "protagonistChoice" | "consequenceStateChange"
  | "unresolvedThread" | "nextPressure" | "chapters" | "beats" | "mustHaveCoverage" | "mustAvoidCoverage"
> {
  if (!isRecord(raw)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", "续写计划格式无效");
  }
  const coverage = (value: unknown, label: string) => {
    if (!Array.isArray(value)) throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", `${label}覆盖无效`);
    return value.map((item, index) => {
      if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", `${label}覆盖无效`);
      return {
        constraint: requiredText(item.constraint, `${label}第 ${index + 1} 项约束`, 1_000),
        decision: requiredText(item.decision, `${label}第 ${index + 1} 项安排`, 2_000),
      };
    });
  };
  const mustHaveCoverage = coverage(raw.mustHaveCoverage, "必须出现");
  const mustAvoidCoverage = coverage(raw.mustAvoidCoverage, "必须避免");
  for (const item of brief.mustHave) {
    if (!mustHaveCoverage.some((entry) => entry.constraint === item)) {
      throw new ShortTaskValidationError("CONSTRAINT_NOT_COVERED", `续写计划没有说明“必须出现”约束：${item}`);
    }
  }
  for (const item of brief.mustAvoid) {
    if (!mustAvoidCoverage.some((entry) => entry.constraint === item)) {
      throw new ShortTaskValidationError("CONSTRAINT_NOT_COVERED", `续写计划没有说明“必须避免”约束：${item}`);
    }
  }
  const title = requiredText(raw.title, "计划标题", 300);
  const summary = requiredText(raw.summary, "计划摘要");
  const immediateObjective = requiredText(raw.immediateObjective, "即时目标");
  const resistance = requiredText(raw.resistance, "阻力");
  const protagonistChoice = requiredText(raw.protagonistChoice, "主角选择");
  const consequenceStateChange = requiredText(raw.consequenceStateChange, "后果与状态变化");
  const unresolvedThread = requiredText(raw.unresolvedThread, "保留线索");
  const nextPressure = requiredText(raw.nextPressure, "下一步压力");
  const chapters: ContinuationChapterPlan[] = Array.isArray(raw.chapters)
    ? raw.chapters.map((item, index) => {
      if (!isRecord(item) || !Number.isSafeInteger(item.chapterNumber) || !Number.isSafeInteger(item.targetChars)) {
        throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", `第 ${index + 1} 章计划格式无效`);
      }
      const chapterTargetChars = item.targetChars as number;
      if (chapterTargetChars < 100 || chapterTargetChars > CONTINUATION_SINGLE_DRAFT_MAX_CHARS) {
        throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", `第 ${index + 1} 章目标字数无效`);
      }
      return {
        chapterNumber: item.chapterNumber as number,
        title: requiredText(item.title, `第 ${index + 1} 章标题`, 300),
        readerPromise: requiredText(item.readerPromise, `第 ${index + 1} 章读者承诺`, 1_000),
        // A chapter scene can contain several linked events. Preserve the full
        // normal planning text budget rather than treating it as a short label.
        centralScene: requiredText(item.centralScene, `第 ${index + 1} 章核心场景`),
        conflictEscalation: requiredText(item.conflictEscalation, `第 ${index + 1} 章冲突升级`, 1_000),
        emotionTurns: listOfText(item.emotionTurns, `第 ${index + 1} 章情绪转折`, 10),
        localPayoff: requiredText(item.localPayoff, `第 ${index + 1} 章局部兑现`, 1_000),
        endingPull: requiredText(item.endingPull, `第 ${index + 1} 章章末牵引`, 1_000),
        targetChars: chapterTargetChars,
      };
    })
    : [{
      chapterNumber: 2,
      title,
      readerPromise: summary,
      centralScene: immediateObjective,
      conflictEscalation: resistance,
      emotionTurns: [protagonistChoice, consequenceStateChange],
      localPayoff: consequenceStateChange,
      endingPull: nextPressure,
      targetChars,
    }];
  if (targetChapters !== undefined && (!Array.isArray(raw.chapters) || chapters.length !== targetChapters)) {
    throw new ShortTaskValidationError("CHAPTER_COUNT_MISMATCH", `本轮目标为 ${targetChapters} 章，模型返回的章节数不符，请重新生成计划`);
  }
  if (targetChapters === undefined && requireMultipleChapters && chapters.length < 2) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", "选定剧情走向后必须生成至少两章的完整续写计划");
  }
  const allocatedChars = chapters.reduce((total, chapter) => total + chapter.targetChars, 0);
  if (allocatedChars < Math.floor(targetChars * 0.9) || allocatedChars > Math.ceil(targetChars * 1.1)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", "各章节目标字数之和必须接近用户设定的总字数");
  }
  const beats = Array.isArray(raw.beats) && raw.beats.length > 0
    ? raw.beats.map((item, index) => {
      if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", "节拍格式无效");
      return {
        objective: requiredText(item.objective, `第 ${index + 1} 个节拍目标`),
        action: requiredText(item.action, `第 ${index + 1} 个节拍行动`),
        response: requiredText(item.response, `第 ${index + 1} 个节拍反应`),
        result: requiredText(item.result, `第 ${index + 1} 个节拍结果`),
      };
    })
    : chapters.map((chapter) => ({
      objective: chapter.readerPromise,
      action: chapter.centralScene,
      response: chapter.conflictEscalation,
      result: chapter.localPayoff,
    }));
  return {
    title,
    summary,
    immediateObjective,
    resistance,
    protagonistChoice,
    consequenceStateChange,
    unresolvedThread,
    nextPressure,
    chapters,
    beats,
    mustHaveCoverage,
    mustAvoidCoverage,
  };
}

async function readDirections(task: ShortTaskBinding, directionsVersion: string): Promise<ContinuationDirections> {
  if (!/^continuation-directions-v\d{4,}$/u.test(directionsVersion)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DIRECTIONS", "剧情走向版本无效");
  }
  const value = JSON.parse(await readShortTaskText(task, `planning/${directionsVersion}.json`)) as ContinuationDirections;
  if (value.schemaVersion !== "short-continuation-directions-v1" || value.taskId !== task.taskId || value.directionsVersion !== directionsVersion) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DIRECTIONS", "剧情走向版本无效");
  }
  return value;
}

export async function readCurrentContinuationDirections(options: {
  workspaceRoot: string;
  taskId: string;
  allowStaleProjectBinding?: boolean;
}): Promise<ContinuationDirections | null> {
  const task = await resolveShortTask({
    workspaceRoot: options.workspaceRoot,
    taskType: "short-continuation",
    taskId: options.taskId,
    validateProjectBinding: !options.allowStaleProjectBinding,
  });
  const pointer = await readShortTaskText(task, "planning/continuation-directions-current.json")
    .then((text) => JSON.parse(text) as { directionsVersion?: string })
    .catch(() => null);
  if (!pointer?.directionsVersion) return null;
  const directions = await readDirections(task, pointer.directionsVersion).catch(() => null);
  return directions?.sourceSnapshotId === task.currentSourceSnapshotId && directions.analysisVersion === task.currentArtifacts.analysis
    ? directions
    : null;
}

export async function saveContinuationDirections(options: {
  workspaceRoot: string;
  taskId: string;
  analysisVersion: string;
  userSeed?: string;
  rawDirections: unknown;
  model: ShortTaskModelTraceInput;
}): Promise<ContinuationDirections> {
  const directions = normalizeDirections(options.rawDirections);
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    const analysis = await readAnalysis(task, options.analysisVersion);
    if (task.currentArtifacts.analysis !== analysis.analysisVersion || task.currentSourceSnapshotId !== analysis.sourceSnapshotId) {
      throw new ShortTaskValidationError("SOURCE_CHANGED", "来源已经变化，请重新分析并生成剧情走向");
    }
    const pointer = await readShortTaskText(task, "planning/continuation-directions-current.json")
      .then((text) => JSON.parse(text) as { directionsVersion?: string })
      .catch(() => null);
    const directionsVersion = nextVersion(pointer?.directionsVersion ?? null, "continuation-directions");
    const createdAt = new Date().toISOString();
    const artifact: ContinuationDirections = {
      schemaVersion: "short-continuation-directions-v1",
      directionsVersion,
      taskId: task.taskId,
      sourceSnapshotId: analysis.sourceSnapshotId,
      sourceSha256: analysis.sourceSha256,
      analysisVersion: analysis.analysisVersion,
      userSeed: options.userSeed?.trim() || "由原文状态生成",
      directions,
      model: await modelTrace(options.model, "short-continuation-directions-v1", options.workspaceRoot, task),
      createdAt,
    };
    await writeShortTaskFileAtomic(task, `planning/${directionsVersion}.json`, `${JSON.stringify(artifact, null, 2)}\n`);
    await writeShortTaskFileAtomic(task, "planning/continuation-directions-current.json", `${JSON.stringify({ directionsVersion }, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    await commitShortTaskManifest(task, {
      ...manifest,
      status: "user_plot_ready",
      updatedAt: createdAt,
      currentArtifacts: { ...manifest.currentArtifacts, plan: null, draft: null, review: null, export: null },
    });
    return artifact;
  });
}

async function readAnalysis(task: ShortTaskBinding, analysisVersion: string): Promise<ContinuationSourceAnalysis> {
  const value = JSON.parse(await readShortTaskText(task, `analysis/${analysisVersion}.json`)) as ContinuationSourceAnalysis;
  if (value.schemaVersion !== "short-continuation-source-state-v1" || value.taskId !== task.taskId) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DATA", "续写来源分析无效");
  }
  const source = await readShortArtifactSource(task, value.sourceSnapshotId, value.sourceSha256);
  // Refresh deterministic measurements without rewriting the saved model analysis.
  return { ...value, styleMetrics: measureShortNarrativeStyle(source) };
}

async function readPlan(task: ShortTaskBinding, planVersion: string): Promise<ContinuationPlan> {
  if (!/^continuation-plan-v\d{4,}$/u.test(planVersion)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", "续写计划版本无效");
  }
  const value = JSON.parse(await readShortTaskText(task, `planning/${planVersion}.json`)) as ContinuationPlan;
  if (value.schemaVersion !== "short-continuation-plan-v1" || value.taskId !== task.taskId || value.planVersion !== planVersion) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", "续写计划版本无效");
  }
  // Early v1 plans contain the same causal fields but predate chapter arrays.
  // Use the existing single-chapter interpretation in memory only; persisted
  // plans and their confirmation timestamps remain untouched.
  if (value.chapters === undefined) {
    return { ...value, ...normalizePlan(value, value.userPlotBrief, value.targetChars, false) };
  }
  return value;
}

export async function readContinuationAnalysisArtifact(
  task: ShortTaskBinding,
  analysisVersion: string,
): Promise<ContinuationSourceAnalysis> {
  return readAnalysis(task, analysisVersion);
}

export async function readContinuationPlanArtifact(
  task: ShortTaskBinding,
  planVersion: string,
): Promise<ContinuationPlan> {
  return readPlan(task, planVersion);
}

export async function analyzeContinuationSource(options: {
  workspaceRoot: string;
  taskId: string;
  rawAnalysis: unknown;
  model: ShortTaskModelTraceInput;
}): Promise<ContinuationSourceAnalysis> {
  const initialTask = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
  return withShortTaskWriteLock(initialTask, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    const snapshot = await readShortSourceSnapshot({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    const source = await readShortTaskText(task, snapshot.normalizedTextPath);
    const normalized = normalizeAnalysis(options.rawAnalysis, source);
    const analysisVersion = await nextStoredVersion(task, "analysis", "continuation-analysis");
    const createdAt = new Date().toISOString();
    const analysis: ContinuationSourceAnalysis = {
      schemaVersion: "short-continuation-source-state-v1",
      analysisVersion,
      taskId: task.taskId,
      sourceSnapshotId: snapshot.snapshotId,
      sourceSha256: snapshot.normalizedSha256,
      ...normalized,
      styleMetrics: measureShortNarrativeStyle(source),
      model: await modelTrace(options.model, "short-continuation-analysis-v1", options.workspaceRoot, task),
      createdAt,
    };
    await writeShortTaskFileAtomic(task, `analysis/${analysisVersion}.json`, `${JSON.stringify(analysis, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    await commitShortTaskManifest(task, {
      ...manifest,
      status: "source_state_ready",
      updatedAt: createdAt,
      currentArtifacts: { ...manifest.currentArtifacts, analysis: analysisVersion, plan: null, draft: null, review: null, export: null },
    });
    return analysis;
  });
}

export async function prepareContinuationPlan(options: {
  workspaceRoot: string;
  taskId: string;
  directionsVersion?: string;
  selectedDirectionId?: string;
  userPlotBrief: ShortContinuationUserPlotBrief;
  targetChars: number;
  targetChapters?: number;
  rawPlan: unknown;
  requireThreadPlans?: boolean;
  model: ShortTaskModelTraceInput;
}): Promise<ContinuationPlan> {
  const brief = normalizeUserPlotBrief(options.userPlotBrief);
  const targetError = continuationTargetError(options.targetChars, options.targetChapters);
  if (targetError) throw new ShortTaskValidationError("INVALID_TARGET_LENGTH", targetError);
  if (Boolean(options.directionsVersion) !== Boolean(options.selectedDirectionId)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DIRECTIONS", "请从当前三个剧情走向中选择一个");
  }
  const normalizedPlan = normalizePlan(options.rawPlan, brief, options.targetChars, Boolean(options.directionsVersion), options.targetChapters);
  const initialTask = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
  return withShortTaskWriteLock(initialTask, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    const analysisVersion = task.currentArtifacts.analysis;
    if (!analysisVersion || !task.currentSourceSnapshotId) {
      throw new ShortTaskValidationError("ANALYSIS_REQUIRED", "请先完成来源状态分析");
    }
    const analysis = await readAnalysis(task, analysisVersion);
    const threadPlans = normalizeShortThreadPlans(isRecord(options.rawPlan) ? options.rawPlan.threadPlans : undefined,
      analysis.unresolvedThreads, normalizedPlan.chapters.map(chapter => chapter.chapterNumber), options.requireThreadPlans);
    if (analysis.sourceSnapshotId !== task.currentSourceSnapshotId) {
      throw new ShortTaskValidationError("SOURCE_CHANGED", "来源已经变化，请重新分析");
    }
    if (analysis.contradictions.some((item) => !item.resolved)) {
      throw new ShortTaskValidationError("UNRESOLVED_SOURCE_CONTRADICTION", "来源分析仍有未解决矛盾，请先确认事实");
    }
    const directions = options.directionsVersion ? await readDirections(task, options.directionsVersion) : null;
    const selectedDirection = directions?.directions.find((item) => item.directionId === options.selectedDirectionId);
    if (directions && (directions.analysisVersion !== analysis.analysisVersion || directions.sourceSnapshotId !== analysis.sourceSnapshotId)) {
      throw new ShortTaskValidationError("SOURCE_CHANGED", "剧情走向不属于当前来源分析，请重新生成");
    }
    if (directions && !selectedDirection) {
      throw new ShortTaskValidationError("INVALID_CONTINUATION_DIRECTIONS", "请选择当前版本中的剧情走向");
    }
    const planVersion = await nextStoredVersion(task, "planning", "continuation-plan");
    const briefVersion = planVersion.replace("continuation-plan", "user-plot-brief");
    const createdAt = new Date().toISOString();
    const parsedConstraints = parseShortConstraintIntent(brief.mustAvoid);
    const plan: ContinuationPlan = {
      schemaVersion: "short-continuation-plan-v1",
      planVersion,
      taskId: task.taskId,
      sourceSnapshotId: analysis.sourceSnapshotId,
      sourceSha256: analysis.sourceSha256,
      analysisVersion,
      userPlotBriefVersion: briefVersion,
      userPlotBrief: brief,
      ...(directions && selectedDirection ? {
        directionsVersion: directions.directionsVersion,
        selectedDirectionId: selectedDirection.directionId,
        selectedDirection,
      } : {}),
      targetChars: options.targetChars,
      ...(options.targetChapters !== undefined ? { targetChapters: options.targetChapters } : {}),
      generationGranularity: options.targetChars <= CONTINUATION_SINGLE_DRAFT_MAX_CHARS ? "single-draft" : "segmented",
      storyContract: continuationStoryContract({
        readerPromise: selectedDirection?.storyPromise ?? normalizedPlan.summary,
        primaryAxis: selectedDirection?.relationshipFocus ?? selectedDirection?.coreConflict ?? normalizedPlan.resistance,
        immutableFacts: analysis.observedFacts.map((item) => item.fact),
        unresolvedThreads: analysis.unresolvedThreads,
        threadPlans,
        relationshipStates: analysis.entities.flatMap((entity) => entity.relationships.map((relationship) => `${entity.name}：${relationship}`)),
        endingObligations: [brief.endingTendency, ...normalizedPlan.chapters.map((chapter) => chapter.localPayoff)],
        excludedMainPlots: parsedConstraints.excludedMainPlots,
        explicitOverrides: [brief.desiredDirection, ...brief.mustHave, ...parsedConstraints.positiveNeeds],
      }),
      ...normalizedPlan,
      ...(threadPlans ? { threadPlans } : {}),
      model: await modelTrace(options.model, "short-continuation-plan-v1", options.workspaceRoot, task),
      createdAt,
    };
    await writeShortTaskFileAtomic(task, `planning/${briefVersion}.json`, `${JSON.stringify({
      schemaVersion: "short-continuation-user-plot-v1",
      taskId: task.taskId,
      sourceSnapshotId: analysis.sourceSnapshotId,
      userPlotBriefVersion: briefVersion,
      userPlotBrief: brief,
      targetChars: options.targetChars,
      ...(options.targetChapters !== undefined ? { targetChapters: options.targetChapters } : {}),
      createdAt,
    }, null, 2)}\n`);
    await writeShortTaskFileAtomic(task, `planning/${planVersion}.json`, `${JSON.stringify(plan, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    await commitShortTaskManifest(task, {
      ...manifest,
      status: "plan_ready",
      updatedAt: createdAt,
      currentArtifacts: { ...manifest.currentArtifacts, plan: planVersion, draft: null, review: null, export: null },
    });
    return plan;
  });
}

export async function confirmContinuationPlan(options: {
  workspaceRoot: string;
  taskId: string;
  planVersion: string;
}): Promise<ContinuationPlanConfirmation> {
  const initialTask = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
  return withShortTaskWriteLock(initialTask, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    const plan = await readPlan(task, options.planVersion);
    if (plan.sourceSnapshotId !== task.currentSourceSnapshotId || task.currentArtifacts.plan !== plan.planVersion) {
      throw new ShortTaskValidationError("SOURCE_CHANGED", "续写计划不属于当前来源，请重新制定");
    }
    const confirmationPath = `planning/${plan.planVersion}.confirmation.json`;
    const existing = await readShortTaskText(task, confirmationPath).then((text) => JSON.parse(text) as ContinuationPlanConfirmation).catch(() => null);
    if (existing?.schemaVersion === "short-continuation-plan-confirmation-v1"
      && existing.taskId === task.taskId
      && existing.sourceSnapshotId === plan.sourceSnapshotId
      && existing.planVersion === plan.planVersion) {
      return existing;
    }
    const confirmedAt = new Date().toISOString();
    const confirmation: ContinuationPlanConfirmation = {
      schemaVersion: "short-continuation-plan-confirmation-v1",
      taskId: task.taskId,
      sourceSnapshotId: plan.sourceSnapshotId,
      planVersion: plan.planVersion,
      confirmedAt,
    };
    await writeShortTaskFileAtomic(task, confirmationPath, `${JSON.stringify(confirmation, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    await commitShortTaskManifest(task, { ...manifest, status: "plan_confirmed", updatedAt: confirmedAt });
    return confirmation;
  });
}

async function confirmedPlan(options: {
  workspaceRoot: string;
  taskId: string;
  planVersion: string;
  planConfirmedAt?: string;
}): Promise<{ task: ShortTaskBinding; plan: ContinuationPlan; confirmation: ContinuationPlanConfirmation }> {
  const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
  const plan = await readPlan(task, options.planVersion);
  if (plan.sourceSnapshotId !== task.currentSourceSnapshotId) {
    throw new ShortTaskValidationError("SOURCE_CHANGED", "续写计划不属于当前来源，请重新制定");
  }
  if (task.currentArtifacts.plan !== plan.planVersion) {
    throw new ShortTaskValidationError("PLAN_CONFIRMATION_REQUIRED", "该确认不属于当前计划，请确认最新计划版本");
  }
  const confirmation = await readShortTaskText(task, `planning/${plan.planVersion}.confirmation.json`)
    .then((text) => JSON.parse(text) as ContinuationPlanConfirmation)
    .catch(() => null);
  if (!confirmation
    || confirmation.schemaVersion !== "short-continuation-plan-confirmation-v1"
    || confirmation.taskId !== task.taskId
    || confirmation.sourceSnapshotId !== plan.sourceSnapshotId
    || confirmation.planVersion !== plan.planVersion
    || (options.planConfirmedAt && confirmation.confirmedAt !== options.planConfirmedAt)) {
    throw new ShortTaskValidationError("PLAN_CONFIRMATION_REQUIRED", "请先确认计划，再生成或保存正式正文");
  }
  return { task, plan, confirmation };
}

export async function assertContinuationPlanConfirmed(options: {
  workspaceRoot: string;
  taskId: string;
  planVersion: string;
  planConfirmedAt?: string;
}): Promise<{ task: ShortTaskBinding; plan: ContinuationPlan; confirmation: ContinuationPlanConfirmation }> {
  return confirmedPlan(options);
}

async function saveDraftUnlocked(options: {
  runRevisionIds?: string[];
  workspaceRoot: string;
  task: ShortTaskBinding;
  plan: ContinuationPlan;
  confirmation: ContinuationPlanConfirmation;
  text: string;
  model?: ShortTaskModelTraceInput;
  revision?: ShortTaskRevisionBinding;
}): Promise<ContinuationDraft> {
  const text = requiredText(options.text, "正式正文", 2_000_000);
  const manifest = await readShortTaskManifest({
    workspaceRoot: options.workspaceRoot,
    taskType: "short-continuation",
    taskId: options.task.taskId,
  });
  const draftVersion = await nextStoredVersion(options.task, "drafts", "continuation-draft");
  const createdAt = new Date().toISOString();
  const draft: ContinuationDraft = {
    schemaVersion: "short-continuation-draft-v1",
    draftVersion,
    provenance: recordTextOrigin(text, generationProvenance(options.model?.provider, Boolean(options.revision || options.runRevisionIds?.length), createdAt).kind, createdAt),
    ...(options.runRevisionIds?.length ? { runRevisionIds: options.runRevisionIds } : {}),
    taskId: options.task.taskId,
    sourceSnapshotId: options.plan.sourceSnapshotId,
    planVersion: options.plan.planVersion,
    planConfirmedAt: options.confirmation.confirmedAt,
    generationGranularity: options.plan.generationGranularity,
    text,
    characterCount: [...text].length,
    ...(options.model ? { model: await modelTrace(options.model, "short-continuation-draft-v1", options.workspaceRoot, options.task) } : {}),
    ...(options.revision ? { revision: options.revision } : {}),
    createdAt,
  };
  await writeShortTaskFileAtomic(options.task, `drafts/${draftVersion}.md`, text);
  await writeShortTaskFileAtomic(options.task, `drafts/${draftVersion}.json`, `${JSON.stringify({ ...draft, text: undefined }, null, 2)}\n`);
  await commitShortTaskManifest(options.task, {
    ...manifest,
    status: "draft_ready",
    updatedAt: createdAt,
    currentArtifacts: { ...manifest.currentArtifacts, draft: draftVersion, review: null, export: null },
  });
  return draft;
}

export async function saveContinuationDraft(options: {
  workspaceRoot: string;
  taskId: string;
  planVersion: string;
  planConfirmedAt?: string;
  text: string;
  model: ShortTaskModelTraceInput;
  expectedProseProfileRevision?: string | null;
}): Promise<ContinuationDraft> {
  const initial = await confirmedPlan(options);
  return withShortTaskWriteLock(initial.task, async () => {
    const current = await confirmedPlan(options);
    if (options.expectedProseProfileRevision !== undefined) await assertShortProseProfileCurrent(current.task, options.expectedProseProfileRevision);
    if (current.plan.generationGranularity !== "single-draft") {
      throw new ShortTaskValidationError("SEGMENTED_RUN_REQUIRED", "该目标字数需要使用可恢复的分段生成");
    }
    return saveDraftUnlocked({ ...options, ...current });
  });
}

export async function saveContinuationRevision(options: {
  workspaceRoot: string;
  taskId: string;
  draftVersion: string;
  reviewVersion?: string;
  expectedDraftSha256: string;
  expectedProseProfileRevision?: string | null;
  text: string;
  issues: string[];
  patches: ShortRevisionPatch[];
  idempotencyKey?: string;
  userInstruction?: string;
  model: ShortTaskModelTraceInput;
}): Promise<ContinuationDraft> {
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    if (task.currentArtifacts.draft !== options.draftVersion
      || (options.reviewVersion && task.currentArtifacts.review !== options.reviewVersion)) {
      throw new ShortTaskValidationError("REVISION_BINDING_MISMATCH", "请基于当前正文及其匹配的审查创建修订");
    }
    if (options.expectedProseProfileRevision !== undefined) await assertShortProseProfileCurrent(task, options.expectedProseProfileRevision);
    const previousDraft = await readDraft(task, options.draftVersion);
    if (shortDraftSha256(previousDraft.text) !== options.expectedDraftSha256) {
      throw new ShortTaskValidationError("REVISION_BINDING_MISMATCH", "模型调用期间正文已变化，未提交修订结果");
    }
    const review = options.reviewVersion ? await readReview(task, options.reviewVersion) : null;
    if (review && review.draftVersion !== previousDraft.draftVersion) {
      throw new ShortTaskValidationError("REVISION_BINDING_MISMATCH", "当前审查不属于当前正文版本");
    }
    const current = await confirmedPlan({
      workspaceRoot: options.workspaceRoot,
      taskId: options.taskId,
      planVersion: previousDraft.planVersion,
      planConfirmedAt: previousDraft.planConfirmedAt,
    });
    return saveDraftUnlocked({
      workspaceRoot: options.workspaceRoot,
      ...current,
      text: options.text,
      model: options.model,
      revision: {
        previousDraftVersion: previousDraft.draftVersion,
        ...(review ? { reviewVersion: review.reviewVersion } : {}),
        previousDraftSha256: options.expectedDraftSha256,
        issues: options.issues,
        patches: options.patches,
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        ...(options.userInstruction ? { userInstruction: options.userInstruction } : {}),
      },
    });
  });
}

function parseRun(value: unknown, task: ShortTaskBinding): ContinuationRun {
  if (!isRecord(value)
    || value.schemaVersion !== "short-continuation-run-v1"
    || value.taskId !== task.taskId
    || !Array.isArray(value.segments)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_RUN", "续写运行状态无效");
  }
  return value as unknown as ContinuationRun;
}

export async function readContinuationRun(options: {
  workspaceRoot: string;
  taskId: string;
  allowStaleProjectBinding?: boolean;
}): Promise<ContinuationRun | null> {
  const task = await resolveShortTask({
    workspaceRoot: options.workspaceRoot,
    taskType: "short-continuation",
    taskId: options.taskId,
    validateProjectBinding: !options.allowStaleProjectBinding,
  });
  const text = await readShortTaskText(task, "run/continuation-current.json").catch(() => null);
  if (!text) return null;
  const run = parseRun(JSON.parse(text) as unknown, task);
  return run.sourceSnapshotId === task.currentSourceSnapshotId ? run : null;
}

export async function appendContinuationSegment(options: {
  expectedRunFingerprint?: string;
  workspaceRoot: string;
  taskId: string;
  planVersion: string;
  planConfirmedAt: string;
  segmentIndex: number;
  text: string;
  model: ShortTaskModelTraceInput;
  expectedProseProfileRevision?: string | null;
  generationUnits?: ShortGenerationUnitV1[];
}): Promise<ContinuationRun> {
  const initial = await confirmedPlan(options);
  return withShortTaskWriteLock(initial.task, async () => {
    const current = await confirmedPlan(options);
    if (options.expectedProseProfileRevision !== undefined) await assertShortProseProfileCurrent(current.task, options.expectedProseProfileRevision);
    if (current.plan.generationGranularity !== "segmented" && !options.generationUnits) {
      throw new ShortTaskValidationError("SINGLE_DRAFT_REQUIRED", "该目标字数应使用单稿生成");
    }
    const existingText = await readShortTaskText(current.task, "run/continuation-current.json").catch(() => null);
    if (options.expectedRunFingerprint) await assertShortRunFingerprint(current.task, options.expectedRunFingerprint);
    const now = new Date().toISOString();
    const newUnits = resolveShortGenerationUnits(current.plan.chapters, options.generationUnits
      ? { expectedSegments: options.generationUnits.length, generationUnits: options.generationUnits } : null);
    const run = existingText
      ? parseRun(JSON.parse(existingText) as unknown, current.task)
      : {
        schemaVersion: "short-continuation-run-v1" as const,
        runId: randomUUID(),
        taskId: current.task.taskId,
        sourceSnapshotId: current.plan.sourceSnapshotId,
        planVersion: current.plan.planVersion,
        planConfirmedAt: current.confirmation.confirmedAt,
        targetChars: current.plan.targetChars,
        segmentTargetChars: CONTINUATION_SEGMENT_TARGET_CHARS,
        expectedSegments: newUnits.length,
        generationUnits: newUnits,
        status: "running" as const,
        segments: [],
        createdAt: now,
        updatedAt: now,
      };
    if (run.sourceSnapshotId !== current.plan.sourceSnapshotId || run.planVersion !== current.plan.planVersion || run.status !== "running") {
      throw new ShortTaskValidationError("RUN_BINDING_MISMATCH", "现有分段运行不属于当前来源与计划");
    }
    if (!Number.isSafeInteger(options.segmentIndex) || options.segmentIndex !== run.segments.length || options.segmentIndex >= run.expectedSegments) {
      throw new ShortTaskValidationError("INVALID_SEGMENT_ORDER", `请从下一段 ${run.segments.length + 1} 继续生成`);
    }
    const unit = resolveShortGenerationUnits(current.plan.chapters, run)[options.segmentIndex]!;
    if (options.generationUnits && JSON.stringify(resolveShortGenerationUnits(current.plan.chapters, run)) !== JSON.stringify(newUnits)) {
      throw new ShortTaskValidationError("RUN_BINDING_MISMATCH", "生成单元划分已改变，不能接入现有运行");
    }
    const text = requiredText(options.text, `第 ${options.segmentIndex + 1} 段正文`, 200_000);
    const relativePath = `drafts/${run.runId}-segment-${String(options.segmentIndex + 1).padStart(4, "0")}${run.editRevision ? `-after-${run.editRevision}` : ""}.md`;
    await assertShortProjectContextFingerprintCurrent({ workspaceRoot: options.workspaceRoot, task: current.task, fingerprint: options.model.projectContextFingerprint });
    await writeShortTaskFileAtomic(current.task, relativePath, text);
    const next: ContinuationRun = {
      ...run,
      updatedAt: now,
      segments: [...run.segments, {
        segmentIndex: options.segmentIndex,
        generationUnitId: unit.generationUnitId,
        chapterNumber: unit.chapterNumber,
        unitIndexWithinChapter: unit.unitIndexWithinChapter,
        targetChars: unit.targetChars,
        completed: true,
        ...(run.segments.at(-1)?.inputFingerprint ? { parentInputFingerprint: run.segments.at(-1)!.inputFingerprint } : {}),
        ...(options.model.inputFingerprint ? { inputFingerprint: options.model.inputFingerprint } : {}),
        relativePath,
        characterCount: [...text].length,
        model: await modelTrace(options.model, "short-continuation-segment-v1", options.workspaceRoot, current.task),
        savedAt: now,
      }],
    };
    await writeShortTaskFileAtomic(current.task, "run/continuation-current.json", `${JSON.stringify(next, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    await commitShortTaskManifest(current.task, { ...manifest, status: "drafting", updatedAt: now });
    return next;
  });
}

export async function finalizeContinuationSegments(options: {
  workspaceRoot: string;
  taskId: string;
  planVersion: string;
  planConfirmedAt: string;
}): Promise<ContinuationDraft> {
  const initial = await confirmedPlan(options);
  return withShortTaskWriteLock(initial.task, async () => {
    const current = await confirmedPlan(options);
    const runText = await readShortTaskText(current.task, "run/continuation-current.json").catch(() => null);
    if (!runText) throw new ShortTaskValidationError("RUN_NOT_FOUND", "没有可完成的分段续写");
    const run = parseRun(JSON.parse(runText) as unknown, current.task);
    if (run.sourceSnapshotId !== current.plan.sourceSnapshotId || run.planVersion !== current.plan.planVersion) {
      throw new ShortTaskValidationError("RUN_BINDING_MISMATCH", "分段运行不属于当前来源与计划");
    }
    if (run.segments.length !== run.expectedSegments) {
      throw new ShortTaskValidationError("RUN_INCOMPLETE", `仍有 ${run.expectedSegments - run.segments.length} 段未完成`);
    }
    const text = (await Promise.all(run.segments.map((segment) => readShortTaskText(current.task, segment.relativePath)))).join("\n\n");
    const lastModel = run.segments.at(-1)?.model;
    if (!lastModel) throw new ShortTaskValidationError("RUN_INCOMPLETE", "分段运行缺少模型记录");
    const draft = await saveDraftUnlocked({ workspaceRoot: options.workspaceRoot, ...current, text, model: lastModel,
      runRevisionIds: run.segments.flatMap(segment => segment.revision ? [segment.revision.revisionId] : []) });
    const completedAt = new Date().toISOString();
    await writeShortTaskFileAtomic(current.task, "run/continuation-current.json", `${JSON.stringify({
      ...run,
      status: "completed",
      updatedAt: completedAt,
    }, null, 2)}\n`);
    return draft;
  });
}

async function readDraft(task: ShortTaskBinding, version: string): Promise<ContinuationDraft> {
  if (!/^continuation-draft-v\d{4,}$/u.test(version)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DRAFT", "续写正文版本无效");
  }
  const metadata = JSON.parse(await readShortTaskText(task, `drafts/${version}.json`)) as Omit<ContinuationDraft, "text">;
  if (metadata.schemaVersion !== "short-continuation-draft-v1"
    || metadata.taskId !== task.taskId
    || metadata.draftVersion !== version) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DRAFT", "续写正文版本无效");
  }
  return { ...metadata, text: await readShortTaskText(task, `drafts/${version}.md`) };
}

async function readReview(task: ShortTaskBinding, version: string): Promise<ContinuationReview> {
  if (!/^continuation-review-v\d{4,}$/u.test(version)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_REVIEW", "续写审查版本无效");
  }
  const review = JSON.parse(await readShortTaskText(task, `reviews/${version}.json`)) as ContinuationReview;
  if (review.schemaVersion !== "short-continuation-review-v1"
    || review.taskId !== task.taskId
    || review.reviewVersion !== version) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_REVIEW", "续写审查版本无效");
  }
  const draft = await readDraft(task, review.draftVersion);
  if (draft.sourceSnapshotId !== review.sourceSnapshotId) {
    throw new ShortTaskValidationError("REVIEW_BINDING_MISMATCH", "连续性审查不属于当前正文");
  }
  const source = await readShortArtifactSource(task, review.sourceSnapshotId);
  return { ...review, readerExperience: compareShortNarrativeExperience(source, draft.text) };
}

export async function readContinuationDraftArtifact(task: ShortTaskBinding, version: string): Promise<ContinuationDraft> {
  return readDraft(task, version);
}

export async function readContinuationReviewArtifact(task: ShortTaskBinding, version: string): Promise<ContinuationReview> {
  return readReview(task, version);
}

function riskSignals(value: unknown, label: string): ContinuityRiskSignal[] {
  if (!Array.isArray(value) || value.length > 100) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_REVIEW", `${label}格式无效`);
  }
  return value.map((item, index) => {
    if (!isRecord(item) || (item.severity !== "low" && item.severity !== "medium" && item.severity !== "high")) {
      throw new ShortTaskValidationError("INVALID_CONTINUATION_REVIEW", `${label}第 ${index + 1} 项格式无效`);
    }
    const evidence = optionalText(item.evidence, `${label}第 ${index + 1} 项证据`, 2_000);
    return {
      severity: item.severity,
      description: requiredText(item.description, `${label}第 ${index + 1} 项说明`, 2_000),
      ...(evidence ? { evidence } : {}),
    };
  });
}

function repetitionSignals(source: string, draft: string): ContinuityRiskSignal[] {
  const sourceCharacters = [...source].filter((character) => !/\s/u.test(character));
  const draftCompact = [...draft].filter((character) => !/\s/u.test(character)).join("");
  const overlapLength = 30;
  if (sourceCharacters.length < overlapLength) return [];
  for (let start = 0; start <= sourceCharacters.length - overlapLength; start += 1) {
    const phrase = sourceCharacters.slice(start, start + overlapLength).join("");
    if (draftCompact.includes(phrase)) {
      return [{ severity: "high", description: `正文与来源出现连续 ${overlapLength} 字重合`, evidence: phrase }];
    }
  }
  return [];
}

function normalizeContinuationReview(raw: unknown, plan: ContinuationPlan, source: string, draft: ContinuationDraft): Pick<ContinuationReview,
  "contradictions" | "povTenseSwitches" | "segmentCausality" | "seamWarnings" | "repetitionSignals" | "constraintCoverage" | "lengthCheck" | "readerExperience" | "semanticReview" | "readyToExport" | "chapterCheck" | "editorReview"
> {
  if (!isRecord(raw) || !Array.isArray(raw.segmentCausality) || !Array.isArray(raw.constraintCoverage)) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_REVIEW", "续写审查格式无效");
  }
  const contradictions = riskSignals(raw.contradictions, "事实矛盾");
  const editorReview = normalizeShortTaskEditorReview(raw.editorReview, draft.text);
  const povTenseSwitches = riskSignals(raw.povTenseSwitches, "视角时态切换");
  const seamWarnings = riskSignals(raw.seamWarnings, "衔接警告");
  const segmentCausality = raw.segmentCausality.map((item, index) => {
    if (!isRecord(item) || !Number.isSafeInteger(item.segmentIndex) || typeof item.complete !== "boolean") {
      throw new ShortTaskValidationError("INVALID_CONTINUATION_REVIEW", "因果链审查格式无效");
    }
    return {
      segmentIndex: item.segmentIndex as number,
      cause: requiredText(item.cause, `第 ${index + 1} 个单元原因`, 2_000),
      action: requiredText(item.action, `第 ${index + 1} 个单元行动`, 2_000),
      response: requiredText(item.response, `第 ${index + 1} 个单元反应`, 2_000),
      result: requiredText(item.result, `第 ${index + 1} 个单元结果`, 2_000),
      complete: item.complete,
    };
  });
  if (segmentCausality.length === 0) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_REVIEW", "续写审查缺少因果链检查");
  }
  const constraintCoverage = raw.constraintCoverage.map((item, index) => {
    if (!isRecord(item) || (item.kind !== "must-have" && item.kind !== "must-avoid") || typeof item.satisfied !== "boolean") {
      throw new ShortTaskValidationError("INVALID_CONTINUATION_REVIEW", "约束审查格式无效");
    }
    return {
      kind: item.kind as "must-have" | "must-avoid",
      constraint: requiredText(item.constraint, `第 ${index + 1} 个约束`, 1_000),
      satisfied: item.satisfied,
      evidence: requiredText(item.evidence, `第 ${index + 1} 个约束证据`, 2_000),
    };
  });
  for (const constraint of plan.userPlotBrief.mustHave) {
    if (!constraintCoverage.some((item) => item.kind === "must-have" && item.constraint === constraint)) {
      throw new ShortTaskValidationError("CONSTRAINT_NOT_REVIEWED", `审查没有覆盖“必须出现”约束：${constraint}`);
    }
  }
  for (const constraint of plan.userPlotBrief.mustAvoid) {
    if (!constraintCoverage.some((item) => item.kind === "must-avoid" && item.constraint === constraint)) {
      throw new ShortTaskValidationError("CONSTRAINT_NOT_REVIEWED", `审查没有覆盖“必须避免”约束：${constraint}`);
    }
  }
  const minimumChars = Math.floor(plan.targetChars * 0.9);
  const maximumChars = Math.ceil(plan.targetChars * 1.1);
  const lengthCheck = {
    targetChars: plan.targetChars,
    actualChars: draft.characterCount,
    minimumChars,
    maximumChars,
    withinTolerance: draft.characterCount >= minimumChars && draft.characterCount <= maximumChars,
  };
  const overlaps = repetitionSignals(source, draft.text);
  const readerExperience = compareShortNarrativeExperience(source, draft.text);
  const semanticReview = reviewShortStorySemantics({ contract: plan.storyContract, draftText: draft.text });
  const allRisk = [...contradictions, ...povTenseSwitches, ...seamWarnings, ...overlaps];
  const chapterCheck = checkShortChapterHeadings(draft.text, plan.chapters);
  const readyToExport = !editorReview?.blockingRisks.length && !allRisk.some((signal) => signal.severity === "high")
    && segmentCausality.every((item) => item.complete)
    && constraintCoverage.every((item) => item.satisfied)
    && lengthCheck.withinTolerance && chapterCheck.status !== "mismatch";
  return {
    chapterCheck,
    ...(editorReview ? { editorReview } : {}),
    contradictions,
    povTenseSwitches,
    segmentCausality,
    seamWarnings,
    repetitionSignals: overlaps,
    constraintCoverage,
    lengthCheck,
    readerExperience,
    semanticReview,
    readyToExport,
  };
}

export async function reviewContinuationDraft(options: {
  workspaceRoot: string;
  taskId: string;
  draftVersion: string;
  rawReview: unknown;
  model: ShortTaskModelTraceInput;
}): Promise<ContinuationReview> {
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    if (task.currentArtifacts.draft !== options.draftVersion || !task.currentSourceSnapshotId) {
      throw new ShortTaskValidationError("DRAFT_BINDING_MISMATCH", "请审查当前续写正文版本");
    }
    const draft = await readDraft(task, options.draftVersion);
    const plan = await readPlan(task, draft.planVersion);
    if (draft.sourceSnapshotId !== task.currentSourceSnapshotId || plan.sourceSnapshotId !== task.currentSourceSnapshotId) {
      throw new ShortTaskValidationError("SOURCE_CHANGED", "正文不属于当前来源与计划");
    }
    const snapshot = await readShortSourceSnapshot({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    const source = await readShortTaskText(task, snapshot.normalizedTextPath);
    const normalized = normalizeContinuationReview(options.rawReview, plan, source, draft);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    const reviewVersion = await nextStoredVersion(task, "reviews", "continuation-review");
    const createdAt = new Date().toISOString();
    const review: ContinuationReview = {
      schemaVersion: "short-continuation-review-v1",
      reviewVersion,
      taskId: task.taskId,
      sourceSnapshotId: draft.sourceSnapshotId,
      planVersion: draft.planVersion,
      draftVersion: draft.draftVersion,
      ...normalized,
      model: await modelTrace(options.model, "short-continuation-review-v1", options.workspaceRoot, task),
      createdAt,
    };
    await writeShortTaskFileAtomic(task, `reviews/${reviewVersion}.json`, `${JSON.stringify(review, null, 2)}\n`);
    await commitShortTaskManifest(task, {
      ...manifest,
      status: "reviewed",
      updatedAt: createdAt,
      currentArtifacts: { ...manifest.currentArtifacts, review: reviewVersion, export: null },
    });
    return review;
  });
}

export async function exportContinuationStory(options: {
  workspaceRoot: string;
  taskId: string;
  draftVersion: string;
}): Promise<ContinuationExport> {
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-continuation", taskId: options.taskId });
    if (manifest.currentArtifacts.draft !== options.draftVersion || !manifest.currentArtifacts.review) {
      throw new ShortTaskValidationError("REVIEW_REQUIRED", "请先完成当前续写正文的连续性审查");
    }
    const draft = await readDraft(task, options.draftVersion);
    const review = await readReview(task, manifest.currentArtifacts.review);
    if (review.draftVersion !== draft.draftVersion || review.sourceSnapshotId !== draft.sourceSnapshotId) {
      throw new ShortTaskValidationError("REVIEW_BINDING_MISMATCH", "连续性审查不属于当前正文");
    }
    const plan = await readPlan(task, draft.planVersion);
    if (checkShortChapterHeadings(draft.text, plan.chapters).status === "mismatch") {
      throw new ShortTaskValidationError("CHAPTER_SCOPE_MISMATCH", "正文章节与已确认计划不一致，可能缺章、重复、乱序或有空章；原稿已保留，请核对后重新审查");
    }
    if (!review.readyToExport) {
      throw new ShortTaskValidationError("HIGH_RISK_CONTINUITY", "连续性审查存在高风险或未通过质量门禁，修订并重新审查后才能导出");
    }
    const exportVersion = await nextStoredVersion(task, "exports", "continuation-export");
    const relativePath = `exports/${exportVersion}.md`;
    await writeShortTaskFileAtomic(task, relativePath, draft.text);
    const absolutePath = await resolveShortTaskRelativePath(task, relativePath, { mustExist: true });
    const createdAt = new Date().toISOString();
    const traceRelativePath = (await writeShortTaskTraceBundle(task, exportVersion, options.workspaceRoot)).relativePath;
    const exported: ContinuationExport = {
      schemaVersion: "short-continuation-export-v1",
      exportVersion,
      taskId: task.taskId,
      sourceSnapshotId: draft.sourceSnapshotId,
      draftVersion: draft.draftVersion,
      reviewVersion: review.reviewVersion,
      relativePath,
      traceRelativePath,
      absolutePath,
      createdAt,
    };
    const { absolutePath: _absolutePath, ...persisted } = exported;
    void _absolutePath;
    await writeShortTaskFileAtomic(task, `exports/${exportVersion}.json`, `${JSON.stringify(persisted, null, 2)}\n`);
    await commitShortTaskManifest(task, {
      ...manifest,
      status: "exported",
      updatedAt: createdAt,
      currentArtifacts: { ...manifest.currentArtifacts, export: exportVersion },
    });
    return exported;
  });
}
