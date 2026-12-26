import { createHash, randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";

import { readShortSourceSnapshot } from "./short-task-source.ts";
import {
  readShortTaskText,
  resolveShortTask,
  resolveShortTaskRelativePath,
  writeShortTaskFileAtomic,
} from "./short-task-store.ts";
import type { ShortTaskBinding, ShortTaskType } from "./short-task-types.ts";
import type { ShortRetrievalIntent, ShortRetrievalQueryAudit } from "./short-retrieval-intent.ts";
import type { ShortLearningRetrievalCandidate, ShortLearningRetrievalTrace } from "./short-task-learning.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

/**
 * Evidence is intentionally a function-level abstraction. The adapter never
 * persists source excerpts, character names, plots or event chains.
 */
export const SHORT_WRITING_FUNCTIONS = [
  "conflict",
  "emotion",
  "scene",
  "language",
  "rhythm",
  "hook-payoff",
] as const;

export type ShortWritingFunction = (typeof SHORT_WRITING_FUNCTIONS)[number];

const FORBIDDEN_EVIDENCE_KINDS = new Set([
  "character",
  "characters",
  "plot",
  "premise",
  "event-chain",
  "scene-template",
  "dialogue",
  "ending",
]);

export interface ShortEvidenceCandidate {
  evidenceId: string;
  moduleType: "short-fiction";
  scope: "short_only";
  writingFunction: ShortWritingFunction;
  /** A mechanism-level summary, not a quotation or story material. */
  abstractMethod: string;
  sourceKind?: string;
  /** Provenance is retained without copying the learned story material. */
  sourceWorkId?: string;
  sourceLocation?: string;
  analysisUnit?: string;
  /** Stable identity for one source file/range after same-span deduplication. */
  canonicalSpanId?: string;
  /** Retriever aliases merged into the canonical span. */
  sourceEvidenceIds?: string[];
  /** Analysis labels that referred to the same source span. */
  analysisUnits?: string[];
  relevance?: number;
}

export interface ShortWritingDecision {
  evidenceId: string;
  writingFunction: ShortWritingFunction;
  decision: string;
  boundary: string;
  allowedUse?: "local-expression" | "local-scene-action" | "keep-current";
  mustNotChange?: "reader-promise" | "primary-axis";
  addressesNeed?: string;
  expectedReaderEffect?: string;
}

export interface ShortGuidanceContextBinding {
  schemaVersion: "short-guidance-context-v1";
  taskId: string;
  taskType: ShortTaskType;
  domain: "short";
  scope: "short_only";
  sourceSnapshotId: string;
  sourceSha256: string;
  planVersion: string;
  generationUnitId: string;
  proseContextSha256: string;
  retrievalIntentSha256: string;
  proseProfileVersion: string | null;
  proseProfileReferenceSha256: string | null;
  evidenceIndexSha256: string;
  guidancePromptSha256: string;
  guidancePolicyVersion: string;
  requestedProvider: string;
  requestedModelId: string;
  permissionPolicyVersion: string;
  keySha256: string;
}

export interface ShortGuidanceContextBindingInput {
  taskId: string;
  taskType: ShortTaskType;
  sourceSnapshotId: string;
  sourceSha256: string;
  planVersion: string;
  generationUnitId: string;
  proseContext: unknown;
  retrievalIntent: unknown;
  proseProfileVersion: string | null;
  proseProfileReferenceSha256: string | null;
  evidenceIndexSha256: string;
  guidancePromptSha256: string;
  guidancePolicyVersion: string;
  requestedProvider: string;
  requestedModelId: string;
  permissionPolicyVersion: string;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right, "en"))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function requiredSha256(value: string, label: string): string {
  if (!/^[a-f0-9]{64}$/u.test(value)) {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", `${label}不是有效 SHA-256`);
  }
  return value;
}

function contextBindingKey(binding: Omit<ShortGuidanceContextBinding, "keySha256">): string {
  return sha256(stableJson(binding));
}

export function createShortGuidanceContextBinding(input: ShortGuidanceContextBindingInput): ShortGuidanceContextBinding {
  const bindingWithoutKey = {
    schemaVersion: "short-guidance-context-v1" as const,
    taskId: requiredText(input.taskId, "指导绑定任务", 200),
    taskType: input.taskType,
    domain: "short" as const,
    scope: "short_only" as const,
    sourceSnapshotId: requiredText(input.sourceSnapshotId, "指导绑定来源版本", 200),
    sourceSha256: requiredSha256(input.sourceSha256, "指导绑定来源哈希"),
    planVersion: requiredText(input.planVersion, "指导绑定计划版本", 200),
    generationUnitId: requiredText(input.generationUnitId, "指导绑定生成单元", 200),
    proseContextSha256: sha256(stableJson(input.proseContext)),
    retrievalIntentSha256: sha256(stableJson(input.retrievalIntent)),
    proseProfileVersion: input.proseProfileVersion?.trim() || null,
    proseProfileReferenceSha256: input.proseProfileReferenceSha256
      ? requiredSha256(input.proseProfileReferenceSha256, "口吻参照哈希")
      : null,
    evidenceIndexSha256: requiredSha256(input.evidenceIndexSha256, "证据索引哈希"),
    guidancePromptSha256: requiredSha256(input.guidancePromptSha256, "指导模板哈希"),
    guidancePolicyVersion: requiredText(input.guidancePolicyVersion, "指导政策版本", 200),
    requestedProvider: requiredText(input.requestedProvider, "请求模型提供方", 200),
    requestedModelId: requiredText(input.requestedModelId, "请求模型", 300),
    permissionPolicyVersion: requiredText(input.permissionPolicyVersion, "来源过滤策略版本", 200),
  };
  return { ...bindingWithoutKey, keySha256: contextBindingKey(bindingWithoutKey) };
}

export interface ShortTaskEvidenceReceipt {
  schemaVersion: "short-task-evidence-receipt-v1" | "short-task-evidence-receipt-v2";
  receiptVersion: string;
  taskId: string;
  taskType: ShortTaskType;
  domain: "short";
  scope: "short_only";
  sourceSnapshotId: string;
  sourceSha256: string;
  planVersion: string;
  learningStage?: "full-outline" | "chapter-outline" | "prose";
  learningQuery?: string;
  candidateCount?: number;
  workCount?: number;
  evidenceCount?: number;
  retrievalIntent?: ShortRetrievalIntent;
  queryAudit?: ShortRetrievalQueryAudit;
  evidenceIndexSha256?: string;
  rejectedEvidence?: Array<{ evidenceId: string; reason: string }>;
  retrievalCandidates?: ShortLearningRetrievalCandidate[];
  sourceExclusion?: ShortLearningRetrievalTrace["sourceExclusion"];
  contextBinding?: ShortGuidanceContextBinding;
  reusedFrom?: string;
  selectedEvidence: Array<{
    evidenceId: string;
    writingFunction: ShortWritingFunction;
    abstractMethod: string;
    sourceWorkId?: string;
    sourceLocation?: string;
    analysisUnit?: string;
    canonicalSpanId?: string;
    sourceEvidenceIds?: string[];
    analysisUnits?: string[];
    relevance?: number;
  }>;
  writingDecisions: ShortWritingDecision[];
  createdAt: string;
}

function requiredText(value: unknown, label: string, max = 1_000): string {
  if (typeof value !== "string") {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", `${label}不能为空`);
  }
  const text = value.trim();
  if (!text || [...text].length > max) {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", `${label}不能为空或过长`);
  }
  return text;
}

function writingFunction(value: unknown, label: string): ShortWritingFunction {
  if (typeof value !== "string" || !(SHORT_WRITING_FUNCTIONS as readonly string[]).includes(value)) {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", `${label}不是允许的短篇写作函数`);
  }
  return value as ShortWritingFunction;
}

function evidenceId(value: unknown, label: string): string {
  const id = requiredText(value, label, 160);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u.test(id)) {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", `${label}格式无效`);
  }
  return id;
}

function assertCandidate(candidate: ShortEvidenceCandidate, index: number): ShortEvidenceCandidate {
  if (!candidate || typeof candidate !== "object") {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", `第 ${index + 1} 条证据格式无效`);
  }
  if (candidate.moduleType !== "short-fiction" || candidate.scope !== "short_only") {
    throw new ShortTaskValidationError("SHORT_EVIDENCE_ISOLATION", "证据只能来自 short-fiction / short_only");
  }
  const sourceKind = candidate.sourceKind?.trim().toLocaleLowerCase("en-US");
  if (sourceKind && FORBIDDEN_EVIDENCE_KINDS.has(sourceKind)) {
    throw new ShortTaskValidationError("SHORT_EVIDENCE_CONTENT", "证据不得携带人物、情节、对白或事件链材料");
  }
  return {
    evidenceId: evidenceId(candidate.evidenceId, `第 ${index + 1} 条证据 ID`),
    moduleType: "short-fiction",
    scope: "short_only",
    writingFunction: writingFunction(candidate.writingFunction, `第 ${index + 1} 条证据函数`),
    abstractMethod: requiredText(candidate.abstractMethod, `第 ${index + 1} 条证据方法`, 600),
    ...(sourceKind ? { sourceKind } : {}),
    ...(candidate.sourceWorkId ? { sourceWorkId: requiredText(candidate.sourceWorkId, `第 ${index + 1} 条证据作品`, 160) } : {}),
    ...(candidate.sourceLocation ? { sourceLocation: requiredText(candidate.sourceLocation, `第 ${index + 1} 条证据位置`, 500) } : {}),
    ...(candidate.analysisUnit ? { analysisUnit: requiredText(candidate.analysisUnit, `第 ${index + 1} 条分析单元`, 300) } : {}),
    ...(candidate.canonicalSpanId ? { canonicalSpanId: requiredText(candidate.canonicalSpanId, `第 ${index + 1} 条规范片段 ID`, 160) } : {}),
    ...(candidate.sourceEvidenceIds ? { sourceEvidenceIds: candidate.sourceEvidenceIds.map((id, aliasIndex) => evidenceId(id, `第 ${index + 1} 条证据的第 ${aliasIndex + 1} 个来源 ID`)) } : {}),
    ...(candidate.analysisUnits ? { analysisUnits: candidate.analysisUnits.map((unit, unitIndex) => requiredText(unit, `第 ${index + 1} 条证据的第 ${unitIndex + 1} 个分析单元`, 300)) } : {}),
    ...(typeof candidate.relevance === "number" && Number.isFinite(candidate.relevance) ? { relevance: Math.max(0, Math.min(1, candidate.relevance)) } : {}),
  };
}

function assertDecisions(
  decisions: ShortWritingDecision[],
  candidates: Map<string, ShortEvidenceCandidate>,
): ShortWritingDecision[] {
  if (!Array.isArray(decisions) || decisions.length > 20) {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "写作决策格式无效");
  }
  const seen = new Set<string>();
  return decisions.map((item, index) => {
    const id = evidenceId(item?.evidenceId, `第 ${index + 1} 条决策证据 ID`);
    if (seen.has(id)) throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "同一证据只能落成一条写作决策");
    seen.add(id);
    const candidate = candidates.get(id);
    if (!candidate) throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "写作决策引用了未选择的证据");
    const fn = writingFunction(item?.writingFunction, `第 ${index + 1} 条决策函数`);
    if (fn !== candidate.writingFunction) {
      throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "写作决策函数与证据函数不一致");
    }
    if (item?.allowedUse && !["local-expression", "local-scene-action", "keep-current"].includes(item.allowedUse)) {
      throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "证据卡只能修改局部表达、既有场景动作，或确认现有写法");
    }
    if (item?.mustNotChange && !["reader-promise", "primary-axis"].includes(item.mustNotChange)) {
      throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "证据卡必须保护读者承诺或主因果轴");
    }
    return {
      evidenceId: id,
      writingFunction: fn,
      decision: requiredText(item?.decision, `第 ${index + 1} 条决策`, 1_000),
      boundary: requiredText(item?.boundary, `第 ${index + 1} 条决策边界`, 1_000),
      ...(item?.allowedUse ? { allowedUse: item.allowedUse } : {}),
      ...(item?.mustNotChange ? { mustNotChange: item.mustNotChange } : {}),
      ...(item?.addressesNeed ? { addressesNeed: requiredText(item.addressesNeed, `第 ${index + 1} 条决策对应需要`, 500) } : {}),
      ...(item?.expectedReaderEffect ? { expectedReaderEffect: requiredText(item.expectedReaderEffect, `第 ${index + 1} 条预期读者感受`, 500) } : {}),
    };
  });
}

export async function createShortTaskEvidenceReceipt(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  planVersion: string;
  selectedEvidence: ShortEvidenceCandidate[];
  writingDecisions: ShortWritingDecision[];
  learningReport?: {
    stage: "full-outline" | "chapter-outline" | "prose";
    query: string;
    candidateCount: number;
    workCount: number;
    evidenceCount: number;
    retrievalIntent?: ShortRetrievalIntent;
    queryAudit?: ShortRetrievalQueryAudit;
    evidenceIndexSha256?: string;
    rejectedEvidence?: Array<{ evidenceId: string; reason: string }>;
    retrievalCandidates?: ShortLearningRetrievalCandidate[];
    sourceExclusion?: ShortLearningRetrievalTrace["sourceExclusion"];
  };
  contextBinding?: ShortGuidanceContextBinding;
  reusedFrom?: string;
}): Promise<ShortTaskEvidenceReceipt> {
  const task = await resolveShortTask(options);
  const snapshot = await readShortSourceSnapshot(options);
  if (task.currentSourceSnapshotId !== snapshot.snapshotId) {
    throw new ShortTaskValidationError("SOURCE_BINDING_MISMATCH", "证据来源不是当前任务快照");
  }
  const planVersion = requiredText(options.planVersion, "计划版本", 160);
  const selected = options.selectedEvidence.map(assertCandidate);
  if (selected.length > 20) throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "一次最多选择 20 条证据");
  const byId = new Map<string, ShortEvidenceCandidate>();
  for (const candidate of selected) {
    if (byId.has(candidate.evidenceId)) throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "证据 ID 重复");
    byId.set(candidate.evidenceId, candidate);
  }
  const writingDecisions = assertDecisions(options.writingDecisions, byId);
  const contextBinding = options.contextBinding;
  const contextBindingWithoutKey = contextBinding ? {
    schemaVersion: contextBinding.schemaVersion,
    taskId: contextBinding.taskId,
    taskType: contextBinding.taskType,
    domain: contextBinding.domain,
    scope: contextBinding.scope,
    sourceSnapshotId: contextBinding.sourceSnapshotId,
    sourceSha256: contextBinding.sourceSha256,
    planVersion: contextBinding.planVersion,
    generationUnitId: contextBinding.generationUnitId,
    proseContextSha256: contextBinding.proseContextSha256,
    retrievalIntentSha256: contextBinding.retrievalIntentSha256,
    proseProfileVersion: contextBinding.proseProfileVersion,
    proseProfileReferenceSha256: contextBinding.proseProfileReferenceSha256,
    evidenceIndexSha256: contextBinding.evidenceIndexSha256,
    guidancePromptSha256: contextBinding.guidancePromptSha256,
    guidancePolicyVersion: contextBinding.guidancePolicyVersion,
    requestedProvider: contextBinding.requestedProvider,
    requestedModelId: contextBinding.requestedModelId,
    permissionPolicyVersion: contextBinding.permissionPolicyVersion,
  } : null;
  if (contextBinding && (
    contextBinding.taskId !== task.taskId
    || contextBinding.taskType !== task.taskType
    || contextBinding.sourceSnapshotId !== snapshot.snapshotId
    || contextBinding.sourceSha256 !== snapshot.normalizedSha256
    || contextBinding.planVersion !== planVersion
    || !contextBindingWithoutKey
    || contextBindingKey(contextBindingWithoutKey) !== contextBinding.keySha256
  )) {
    throw new ShortTaskValidationError("SOURCE_BINDING_MISMATCH", "指导上下文绑定与当前任务不匹配");
  }
  const receipt: ShortTaskEvidenceReceipt = {
    schemaVersion: contextBinding ? "short-task-evidence-receipt-v2" : "short-task-evidence-receipt-v1",
    receiptVersion: `evidence-${Date.now()}-${randomUUID().slice(0, 8)}`,
    taskId: task.taskId,
    taskType: task.taskType,
    domain: "short",
    scope: "short_only",
    sourceSnapshotId: snapshot.snapshotId,
    sourceSha256: snapshot.normalizedSha256,
    planVersion,
    ...(options.learningReport ? {
      learningStage: options.learningReport.stage,
      learningQuery: requiredText(options.learningReport.query, "学习检索问题", 1_000),
      candidateCount: options.learningReport.candidateCount,
      workCount: options.learningReport.workCount,
      evidenceCount: options.learningReport.evidenceCount,
      ...(options.learningReport.retrievalIntent ? { retrievalIntent: options.learningReport.retrievalIntent } : {}),
      ...(options.learningReport.queryAudit ? { queryAudit: options.learningReport.queryAudit } : {}),
      ...(options.learningReport.evidenceIndexSha256 && /^[a-f0-9]{64}$/u.test(options.learningReport.evidenceIndexSha256)
        ? { evidenceIndexSha256: options.learningReport.evidenceIndexSha256 }
        : {}),
      ...(options.learningReport.rejectedEvidence ? {
        rejectedEvidence: options.learningReport.rejectedEvidence.map((item, index) => ({
          evidenceId: evidenceId(item.evidenceId, `第 ${index + 1} 条拒绝证据 ID`),
          reason: requiredText(item.reason, `第 ${index + 1} 条拒绝原因`, 500),
        })),
      } : {}),
      ...(options.learningReport.retrievalCandidates ? { retrievalCandidates: options.learningReport.retrievalCandidates } : {}),
      ...(options.learningReport.sourceExclusion ? { sourceExclusion: options.learningReport.sourceExclusion } : {}),
    } : {}),
    ...(contextBinding ? { contextBinding } : {}),
    ...(options.reusedFrom ? { reusedFrom: requiredText(options.reusedFrom, "复用来源回执", 200) } : {}),
    selectedEvidence: selected.map(({ evidenceId, writingFunction, abstractMethod, sourceWorkId, sourceLocation, analysisUnit, canonicalSpanId, sourceEvidenceIds, analysisUnits, relevance }) => ({
      evidenceId,
      writingFunction,
      abstractMethod,
      ...(sourceWorkId ? { sourceWorkId } : {}),
      ...(sourceLocation ? { sourceLocation } : {}),
      ...(analysisUnit ? { analysisUnit } : {}),
      ...(canonicalSpanId ? { canonicalSpanId } : {}),
      ...(sourceEvidenceIds ? { sourceEvidenceIds } : {}),
      ...(analysisUnits ? { analysisUnits } : {}),
      ...(typeof relevance === "number" ? { relevance } : {}),
    })),
    writingDecisions,
    createdAt: new Date().toISOString(),
  };
  await writeShortTaskFileAtomic(task, `evidence/${receipt.receiptVersion}.json`, `${JSON.stringify(receipt, null, 2)}\n`);
  await writeShortTaskFileAtomic(task, "evidence/current.json", `${JSON.stringify({ receiptVersion: receipt.receiptVersion, planVersion: receipt.planVersion }, null, 2)}\n`);
  return receipt;
}

export async function adaptContinuationEvidence(options: Omit<Parameters<typeof createShortTaskEvidenceReceipt>[0], "taskType">): Promise<ShortTaskEvidenceReceipt> {
  return createShortTaskEvidenceReceipt({ ...options, taskType: "short-continuation" });
}

export async function adaptImitationEvidence(options: Omit<Parameters<typeof createShortTaskEvidenceReceipt>[0], "taskType">): Promise<ShortTaskEvidenceReceipt> {
  return createShortTaskEvidenceReceipt({ ...options, taskType: "short-imitation" });
}

export async function readShortTaskEvidenceReceipt(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  receiptVersion: string;
}): Promise<ShortTaskEvidenceReceipt> {
  const task: ShortTaskBinding = await resolveShortTask(options);
  const version = requiredText(options.receiptVersion, "收据版本", 160);
  if (!/^evidence-[A-Za-z0-9-]+$/u.test(version)) {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "收据版本格式无效");
  }
  const raw = await readShortTaskText(task, `evidence/${version}.json`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ShortTaskValidationError("INVALID_SHORT_EVIDENCE", "证据收据不是有效 JSON");
  }
  if (!parsed || typeof parsed !== "object" || (parsed as { taskId?: unknown }).taskId !== task.taskId || (parsed as { taskType?: unknown }).taskType !== task.taskType) {
    throw new ShortTaskValidationError("SOURCE_BINDING_MISMATCH", "证据收据与任务不匹配");
  }
  const snapshot = await readShortSourceSnapshot(options);
  if ((parsed as { sourceSnapshotId?: unknown }).sourceSnapshotId !== snapshot.snapshotId || (parsed as { sourceSha256?: unknown }).sourceSha256 !== snapshot.normalizedSha256) {
    throw new ShortTaskValidationError("SOURCE_BINDING_MISMATCH", "证据收据与当前来源不匹配");
  }
  return parsed as ShortTaskEvidenceReceipt;
}

export async function readCurrentShortTaskEvidenceReceipt(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  planVersion?: string;
}): Promise<ShortTaskEvidenceReceipt | null> {
  const task = await resolveShortTask(options);
  const pointer = await readShortTaskText(task, "evidence/current.json")
    .then((raw) => JSON.parse(raw) as { receiptVersion?: unknown; planVersion?: unknown })
    .catch(() => null);
  if (!pointer || typeof pointer.receiptVersion !== "string" || typeof pointer.planVersion !== "string") return null;
  if (options.planVersion && pointer.planVersion !== options.planVersion) return null;
  return readShortTaskEvidenceReceipt({
    workspaceRoot: options.workspaceRoot,
    taskType: options.taskType,
    taskId: options.taskId,
    receiptVersion: pointer.receiptVersion,
  });
}

export async function readReusableShortTaskEvidenceReceipt(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  contextBinding: ShortGuidanceContextBinding;
}): Promise<ShortTaskEvidenceReceipt | null> {
  const task = await resolveShortTask(options);
  if (options.contextBinding.taskId !== task.taskId || options.contextBinding.taskType !== task.taskType) return null;
  const evidenceDirectory = await resolveShortTaskRelativePath(task, "evidence", { mustExist: true });
  const versions = (await readdir(evidenceDirectory).catch(() => []))
    .filter((name) => /^evidence-[A-Za-z0-9-]+\.json$/u.test(name))
    .sort()
    .reverse();
  for (const file of versions) {
    const receiptVersion = file.slice(0, -5);
    const receipt = await readShortTaskEvidenceReceipt({
      workspaceRoot: options.workspaceRoot,
      taskType: options.taskType,
      taskId: options.taskId,
      receiptVersion,
    }).catch(() => null);
    if (receipt?.contextBinding?.keySha256 === options.contextBinding.keySha256) return receipt;
  }
  return null;
}
