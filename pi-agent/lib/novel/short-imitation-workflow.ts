import { assertShortProjectContextFingerprintCurrent } from "./short-project-context.ts";
import { normalizeShortTaskEditorReview, type ShortTaskEditorReview } from "./short-task-editor.ts";
import { validateImitationWriterProjection, type ImitationWriterProjection } from "./short-imitation-projection.ts";
import { randomUUID } from "node:crypto";
import { checkShortChapterHeadings, type ShortChapterCheck } from "./short-chapter-check.ts";
import { generationProvenance, type TextProvenance } from "./provenance.ts";
import { recordTextOrigin } from "./provenance-record.ts";
import { readdir } from "node:fs/promises";
import { assertShortProseProfileCurrent } from "./short-prose-profile-store.ts";
import { resolveShortGenerationUnits, type ShortGenerationUnitV1 } from "./short-generation-units.ts";

import { readShortArtifactSource, readShortSourceSnapshot } from "./short-task-source.ts";
import {
  compareShortNarrativeExperience,
  measureShortNarrativeStyle,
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
import { imitationStoryContract, type ShortStoryContract } from "./short-story-contract.ts";
import { reviewShortStorySemantics, type ShortSemanticReview } from "./short-semantic-review.ts";
import { writeShortTaskTraceBundle } from "./short-task-trace.ts";
import { applyShortSceneRevision, shortDraftSha256, type ShortSceneSelection, type ShortRevisionPatch } from "./short-task-revision.ts";
import { assertShortRunFingerprint, type ShortRunSegmentRevision } from "./short-run-state.ts";

export const IMITATION_SINGLE_DRAFT_MAX_CHARS = 10_000;
export const IMITATION_SEGMENT_TARGET_CHARS = 8_000;
export const IMITATION_MAX_TARGET_CHARS = 200_000;
const HIGH_RISK_PHRASE_CHARS = 30;

export type ImitationSourceExtent = "fragment" | "complete-work" | "unknown";
export type ImitationAnalysisSufficiency = "sufficient" | "insufficient";
export type ImitationMode = "same-reader-promise" | "cross-genre";

export interface ImitationSourceSpan {
  start: number;
  end: number;
  quote: string;
}

export interface ImitationReferenceAnalysis {
  schemaVersion: "short-imitation-reference-analysis-v1";
  analysisVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  sourceSha256: string;
  /** What the user actually supplied; never inferred by the model. */
  sourceExtent: ImitationSourceExtent;
  /** Whether the supplied text supports this analysis, independent of extent. */
  analysisSufficiency: ImitationAnalysisSufficiency;
  /** Legacy compatibility field. Prefer analysisSufficiency. */
  completeness: "complete" | "insufficient";
  insufficiencyReasons: string[];
  sourceOverview: string;
  mechanisms: Array<{
    mechanismId: string;
    function: string;
    description: string;
    evidenceSpans: ImitationSourceSpan[];
  }>;
  styleProfile: {
    pointOfView: string;
    tense: string;
    sentenceLength: string;
    paragraphLength: string;
    dialogueRatio: number;
    informationReleaseRhythm: string;
    emotionalDensity: string;
    evidenceSpans: ImitationSourceSpan[];
  };
  doNotCopy: {
    names: string[];
    settings: string[];
    relationships: string[];
    signatureLines: string[];
    eventChains: string[];
    sceneSequences: string[];
    revealDevices: string[];
    endingMachinery: string[];
  };
  model: ShortTaskModelTrace;
  createdAt: string;
}

export interface ImitationInnovationCandidate {
  candidateId: string;
  title: string;
  premise: string;
  changedCausalAxis: string;
  newCarriers: string[];
  centralResistance: string;
  protagonistChoice: string;
  revealMechanism?: string;
  preservedReaderPromise?: string;
  relationshipPattern?: string;
  informationChange?: string;
  endingConsequence: string;
  discardedSourceElements: string[];
}

export interface ImitationInnovationCandidates {
  schemaVersion: "short-imitation-innovation-candidates-v1";
  candidatesVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  sourceSha256: string;
  analysisVersion: string;
  imitationMode: ImitationMode;
  candidates: ImitationInnovationCandidate[];
  model: ShortTaskModelTrace;
  createdAt: string;
}

export interface ImitationStoryContract {
  writerProjection?: ImitationWriterProjection;
  schemaVersion: "short-imitation-story-contract-v1" | "short-imitation-story-contract-v2";
  contractVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  sourceSha256: string;
  analysisVersion: string;
  candidatesVersion: string;
  imitationMode: ImitationMode;
  selectedCandidateId: string;
  targetChars: number;
  generationGranularity: "single-draft" | "segmented";
  storyContract: ShortStoryContract;
  title: string;
  characters: Array<{ name: string; role: string; relationship: string }>;
  setting: string;
  coreConflict: string;
  causalChain: string[];
  endingPromise: string;
  innovationDecisions: Array<
    | {
      mode: "adapt";
      sourceMechanismId: string;
      newCarrier: string;
      changedCausalAxis: string;
      discardedSourceElements: string[];
    }
    | {
      mode: "discard";
      sourceMechanismId: string;
      reason: string;
      discardedSourceElements: string[];
    }
  >;
  chapters: Array<{
    chapterNumber: number;
    title: string;
    readerPromise: string;
    centralScene: string;
    conflictEscalation: string;
    emotionTurns: string[];
    localPayoff: string;
    endingPull: string;
    targetChars: number;
  }>;
  outline: Array<{ objective: string; action: string; response: string; result: string }>;
  model: ShortTaskModelTrace;
  createdAt: string;
}

export interface ImitationPlanConfirmation {
  schemaVersion: "short-imitation-plan-confirmation-v1";
  taskId: string;
  sourceSnapshotId: string;
  contractVersion: string;
  confirmedAt: string;
}

export interface ImitationDraft {
  runRevisionIds?: string[];
  provenance?: TextProvenance;
  schemaVersion: "short-imitation-draft-v1";
  draftVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  contractVersion: string;
  planConfirmedAt: string;
  generationGranularity: "single-draft" | "segmented";
  text: string;
  characterCount: number;
  model: ShortTaskModelTrace;
  revision?: ShortTaskRevisionBinding;
  createdAt: string;
}

export interface ImitationRunSegment {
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

export interface ImitationRun {
  editRevision?: string;
  schemaVersion: "short-imitation-run-v1";
  runId: string;
  taskId: string;
  sourceSnapshotId: string;
  contractVersion: string;
  planConfirmedAt: string;
  targetChars: number;
  segmentTargetChars: number;
  expectedSegments: number;
  generationUnits?: ShortGenerationUnitV1[];
  status: "running" | "completed";
  segments: ImitationRunSegment[];
  createdAt: string;
  updatedAt: string;
}

export type ImitationRiskSeverity = "low" | "medium" | "high";

export interface ImitationRiskSignal {
  signalType: "entity" | "phrase" | "event-chain" | "scene-order";
  severity: ImitationRiskSeverity;
  description: string;
  sourceExcerpt?: string;
  targetExcerpt?: string;
}

export interface ImitationReview {
  editorReview?: ShortTaskEditorReview;
  chapterCheck?: ShortChapterCheck;
  schemaVersion: "short-imitation-review-v1";
  reviewVersion: string;
  taskId: string;
  sourceSnapshotId: string;
  draftVersion: string;
  entitySignals: ImitationRiskSignal[];
  phraseSignals: ImitationRiskSignal[];
  eventChainSignals: ImitationRiskSignal[];
  sceneOrderSignals: ImitationRiskSignal[];
  styleReview: { fitSummary: string; deviations: string[] };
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
  disclaimer: string;
  model: ShortTaskModelTrace;
  createdAt: string;
}

export interface ImitationExport {
  schemaVersion: "short-imitation-export-v1";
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requiredText(value: unknown, label: string, max = 4_000): string {
  if (typeof value !== "string") {
    throw new ShortTaskValidationError("INVALID_IMITATION_DATA", `${label}不能为空`);
  }
  const text = value.trim();
  if (!text || [...text].length > max) {
    throw new ShortTaskValidationError("INVALID_IMITATION_DATA", `${label}不能为空或过长`);
  }
  return text;
}

function listOfText(value: unknown, label: string, maxItems = 100): string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new ShortTaskValidationError("INVALID_IMITATION_DATA", `${label}格式无效`);
  }
  return value.map((item, index) => requiredText(item, `${label}第 ${index + 1} 项`, 2_000));
}

function sourceSpan(value: unknown, source: string, label: string): ImitationSourceSpan {
  if (!isRecord(value) || !Number.isSafeInteger(value.start) || !Number.isSafeInteger(value.end)) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SPAN", `${label}原文范围无效`);
  }
  const start = value.start as number;
  const end = value.end as number;
  const characters = [...source];
  if (start < 0 || end <= start || end > characters.length) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SPAN", `${label}原文范围越界`);
  }
  const quote = requiredText(value.quote, `${label}引文`, 2_000);
  if (characters.slice(start, end).join("") !== quote) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SPAN", `${label}原文范围与引文不匹配`);
  }
  return { start, end, quote };
}

function sourceSpans(value: unknown, source: string, label: string): ImitationSourceSpan[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SPAN", `${label}原文范围无效`);
  }
  return value.map((item, index) => sourceSpan(item, source, `${label}第 ${index + 1} 项`));
}

async function modelTrace(value: ShortTaskModelTraceInput, promptVersion: string, workspaceRoot: string, task: ShortTaskBinding): Promise<ShortTaskModelTrace> {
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
    promptVersion: value.promptVersion?.trim() || promptVersion,
    ...(value.usage ? { usage: value.usage } : {}),
    recordedAt: new Date().toISOString(),
  };
}

/** The write lock protects allocation; invalidated pointers never reset history. */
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

function normalizeReferenceAnalysis(raw: unknown, source: string): Pick<ImitationReferenceAnalysis,
  "completeness" | "insufficiencyReasons" | "sourceOverview" | "mechanisms" | "styleProfile" | "doNotCopy"
> {
  if (!isRecord(raw) || (raw.completeness !== "complete" && raw.completeness !== "insufficient")) {
    throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "仿写参考分析格式无效");
  }
  if (!Array.isArray(raw.mechanisms)) {
    throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "参考分析缺少机制列表");
  }
  const insufficiencyReasons = listOfText(raw.insufficiencyReasons, "证据不足原因", 50);
  if (raw.completeness === "complete" && raw.mechanisms.length === 0) {
    throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "完整分析至少需要一个机制");
  }
  if (raw.completeness === "insufficient" && insufficiencyReasons.length === 0) {
    throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "证据不足时必须说明原因");
  }
  const style = raw.styleProfile;
  const doNotCopy = raw.doNotCopy;
  if (!isRecord(style) || !isRecord(doNotCopy)) {
    throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "风格画像或不可复制清单无效");
  }
  const dialogueRatio = style.dialogueRatio;
  if (typeof dialogueRatio !== "number" || !Number.isFinite(dialogueRatio) || dialogueRatio < 0 || dialogueRatio > 1) {
    throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "对白比例须为 0 到 1");
  }
  const mechanismIds = new Set<string>();
  const mechanisms = raw.mechanisms.map((item, index) => {
    if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "机制格式无效");
    const mechanismId = requiredText(item.mechanismId, `第 ${index + 1} 个机制 ID`, 200);
    if (mechanismIds.has(mechanismId)) throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "机制 ID 不可重复");
    mechanismIds.add(mechanismId);
    return {
      mechanismId,
      function: requiredText(item.function, `第 ${index + 1} 个机制功能`),
      description: requiredText(item.description, `第 ${index + 1} 个机制说明`),
      evidenceSpans: sourceSpans(item.evidenceSpans, source, `第 ${index + 1} 个机制证据`),
    };
  });
  return {
    completeness: raw.completeness,
    insufficiencyReasons,
    sourceOverview: requiredText(raw.sourceOverview, "参考文本概览"),
    mechanisms,
    styleProfile: {
      pointOfView: requiredText(style.pointOfView, "叙事视角", 300),
      tense: requiredText(style.tense, "叙事时态", 300),
      sentenceLength: requiredText(style.sentenceLength, "句长特征", 500),
      paragraphLength: requiredText(style.paragraphLength, "段长特征", 500),
      dialogueRatio: measureShortNarrativeStyle(source).dialogueCharRatio,
      informationReleaseRhythm: requiredText(style.informationReleaseRhythm, "信息释放节奏", 1_000),
      emotionalDensity: requiredText(style.emotionalDensity, "情绪密度", 500),
      evidenceSpans: sourceSpans(style.evidenceSpans, source, "风格画像证据"),
    },
    doNotCopy: {
      names: listOfText(doNotCopy.names, "不可复制姓名", 100),
      settings: listOfText(doNotCopy.settings, "不可复制场景", 100),
      relationships: listOfText(doNotCopy.relationships, "不可复制关系", 100),
      signatureLines: listOfText(doNotCopy.signatureLines, "不可复制标志性句子", 100),
      eventChains: listOfText(doNotCopy.eventChains, "不可复制事件链", 100),
      sceneSequences: listOfText(doNotCopy.sceneSequences, "不可复制场景顺序", 100),
      revealDevices: listOfText(doNotCopy.revealDevices, "不可复制揭示装置", 100),
      endingMachinery: listOfText(doNotCopy.endingMachinery, "不可复制结尾机关", 100),
    },
  };
}

function normalizeCandidates(raw: unknown, imitationMode: ImitationMode): ImitationInnovationCandidate[] {
  if (!Array.isArray(raw) || raw.length !== 3) {
    throw new ShortTaskValidationError("INVALID_INNOVATION_COUNT", "创新方向必须正好 3 个");
  }
  const candidateIds = new Set<string>();
  const fingerprints = new Set<string>();
  return raw.map((item, index) => {
    if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_INNOVATION_DATA", "创新方向格式无效");
    const candidateId = requiredText(item.candidateId, `第 ${index + 1} 个方向 ID`, 200);
    if (candidateIds.has(candidateId)) throw new ShortTaskValidationError("INVALID_INNOVATION_DATA", "创新方向 ID 不可重复");
    candidateIds.add(candidateId);
    const candidate: ImitationInnovationCandidate = {
      candidateId,
      title: requiredText(item.title, `第 ${index + 1} 个方向标题`, 300),
      premise: requiredText(item.premise, `第 ${index + 1} 个方向前提`),
      changedCausalAxis: requiredText(item.changedCausalAxis, `第 ${index + 1} 个方向因果轴`),
      newCarriers: listOfText(item.newCarriers, `第 ${index + 1} 个方向新载体`, 20),
      centralResistance: requiredText(item.centralResistance, `第 ${index + 1} 个方向中心阻力`),
      protagonistChoice: requiredText(item.protagonistChoice, `第 ${index + 1} 个方向主角选择`),
      endingConsequence: requiredText(item.endingConsequence, `第 ${index + 1} 个方向结尾后果`),
      discardedSourceElements: listOfText(item.discardedSourceElements, `第 ${index + 1} 个方向舍弃元素`, 100),
      ...(item.revealMechanism ? { revealMechanism: requiredText(item.revealMechanism, `第 ${index + 1} 个方向揭示机制`) } : {}),
      ...(item.preservedReaderPromise ? { preservedReaderPromise: requiredText(item.preservedReaderPromise, `第 ${index + 1} 个方向保留的阅读期待`) } : {}),
      ...(item.relationshipPattern ? { relationshipPattern: requiredText(item.relationshipPattern, `第 ${index + 1} 个方向关系模式`) } : {}),
      ...(item.informationChange ? { informationChange: requiredText(item.informationChange, `第 ${index + 1} 个方向信息变化`) } : {}),
    };
    if (candidate.newCarriers.length === 0 || candidate.discardedSourceElements.length === 0) {
      throw new ShortTaskValidationError("INVALID_INNOVATION_DATA", "创新方向必须声明新载体与舍弃的原文元素");
    }
    if (imitationMode === "same-reader-promise" && (!candidate.preservedReaderPromise || !candidate.relationshipPattern)) {
      throw new ShortTaskValidationError("INVALID_INNOVATION_DATA", "同阅读期待仿写必须说明保留的阅读期待与关系模式");
    }
    const fingerprint = [candidate.changedCausalAxis, candidate.centralResistance, candidate.protagonistChoice, candidate.endingConsequence]
      .map((value) => value.normalize("NFKC").replace(/\s+/gu, "").toLocaleLowerCase("zh-CN"))
      .join("|");
    if (fingerprints.has(fingerprint)) {
      throw new ShortTaskValidationError("INNOVATION_NOT_DISTINCT", "三个创新方向必须实质不同，不能只换名称");
    }
    fingerprints.add(fingerprint);
    return candidate;
  });
}

function causalAxisIsRenameOnly(value: string): boolean {
  return /(?:只|仅)(?:是)?(?:更换|替换|修改)?(?:角色)?(?:名字|名称)|换名|改名|重命名/u.test(value);
}

function normalizeContract(
  raw: unknown,
  analysis: ImitationReferenceAnalysis,
  candidates: ImitationInnovationCandidates,
  selectedCandidateId: string,
): Pick<ImitationStoryContract,
  "selectedCandidateId" | "title" | "characters" | "setting" | "coreConflict" | "causalChain" | "endingPromise"
  | "innovationDecisions" | "chapters" | "outline" | "writerProjection"
> {
  if (!isRecord(raw) || !Array.isArray(raw.characters) || raw.characters.length === 0
    || !Array.isArray(raw.innovationDecisions) || !Array.isArray(raw.chapters) || raw.chapters.length < 2 || raw.chapters.length > 3) {
    throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "新故事合同格式无效");
  }
  const rawSelected = requiredText(raw.selectedCandidateId, "已选创新方向 ID", 200);
  if (rawSelected !== selectedCandidateId || !candidates.candidates.some((item) => item.candidateId === selectedCandidateId)) {
    throw new ShortTaskValidationError("CANDIDATE_BINDING_MISMATCH", "新故事合同与所选创新方向不一致");
  }
  const characters = raw.characters.map((item, index) => {
    if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "角色格式无效");
    return {
      name: requiredText(item.name, `第 ${index + 1} 个角色姓名`, 200),
      role: requiredText(item.role, `第 ${index + 1} 个角色身份`, 1_000),
      relationship: requiredText(item.relationship, `第 ${index + 1} 个角色关系`, 1_000),
    };
  });
  const sourceNames = new Set(analysis.doNotCopy.names.map((name) => name.normalize("NFKC").toLocaleLowerCase("zh-CN")));
  if (characters.some((character) => sourceNames.has(character.name.normalize("NFKC").toLocaleLowerCase("zh-CN")))) {
    throw new ShortTaskValidationError("DO_NOT_COPY_VIOLATION", "新故事合同使用了不可复制的原文实体姓名");
  }
  const knownMechanisms = new Set(analysis.mechanisms.map((item) => item.mechanismId));
  const coveredMechanisms = new Set<string>();
  const innovationDecisions = raw.innovationDecisions.map((item, index) => {
    if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "创新决策格式无效");
    const sourceMechanismId = requiredText(item.sourceMechanismId, `第 ${index + 1} 个来源机制 ID`, 200);
    if (!knownMechanisms.has(sourceMechanismId)) {
      throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", `未知的来源机制：${sourceMechanismId}`);
    }
    if (coveredMechanisms.has(sourceMechanismId)) {
      throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", `来源机制不能重复决策：${sourceMechanismId}`);
    }
    coveredMechanisms.add(sourceMechanismId);
    const mode = item.mode === "discard" ? "discard" : "adapt";
    const discardedSourceElements = listOfText(item.discardedSourceElements, `第 ${index + 1} 个舍弃元素`, 100);
    if (mode === "discard") {
      return {
        mode: "discard" as const,
        sourceMechanismId,
        reason: requiredText(item.reason, `第 ${index + 1} 个舍弃理由`, 1_000),
        discardedSourceElements,
      };
    }
    const changedCausalAxis = requiredText(item.changedCausalAxis, `第 ${index + 1} 个新因果轴`);
    if (causalAxisIsRenameOnly(changedCausalAxis)) {
      throw new ShortTaskValidationError("RENAME_ONLY_INNOVATION", "创新决策必须改变因果轴，不能只更换名称");
    }
    if (discardedSourceElements.length === 0) {
      throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "创新决策必须明确舍弃哪些原文元素");
    }
    return {
      mode: "adapt" as const,
      sourceMechanismId,
      newCarrier: requiredText(item.newCarrier, `第 ${index + 1} 个新载体`),
      changedCausalAxis,
      discardedSourceElements,
    };
  });
  const chapters = raw.chapters.map((item, index) => {
    if (!isRecord(item) || !Number.isSafeInteger(item.chapterNumber) || !Number.isSafeInteger(item.targetChars)) {
      throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", `第 ${index + 1} 章计划格式无效`);
    }
    return {
      chapterNumber: item.chapterNumber as number,
      title: requiredText(item.title, `第 ${index + 1} 章标题`, 300),
      readerPromise: requiredText(item.readerPromise, `第 ${index + 1} 章读者承诺`, 1_000),
      centralScene: requiredText(item.centralScene, `第 ${index + 1} 章核心场景`, 1_000),
      conflictEscalation: requiredText(item.conflictEscalation, `第 ${index + 1} 章冲突升级`, 1_000),
      emotionTurns: listOfText(item.emotionTurns, `第 ${index + 1} 章情绪转折`, 10),
      localPayoff: requiredText(item.localPayoff, `第 ${index + 1} 章局部兑现`, 1_000),
      endingPull: requiredText(item.endingPull, `第 ${index + 1} 章章末牵引`, 1_000),
      targetChars: item.targetChars as number,
    };
  });
  const outline = Array.isArray(raw.outline) && raw.outline.length > 0 ? raw.outline.map((item, index) => {
    if (!isRecord(item)) throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "故事节拍格式无效");
    return {
      objective: requiredText(item.objective, `第 ${index + 1} 个节拍目标`),
      action: requiredText(item.action, `第 ${index + 1} 个节拍行动`),
      response: requiredText(item.response, `第 ${index + 1} 个节拍反应`),
      result: requiredText(item.result, `第 ${index + 1} 个节拍结果`),
    };
  }) : chapters.map((chapter) => ({ objective: chapter.readerPromise, action: chapter.centralScene, response: chapter.conflictEscalation, result: chapter.localPayoff }));
  const causalChain = listOfText(raw.causalChain, "新故事因果链", 100);
  if (causalChain.length < 2) throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "新故事因果链至少需要两个节点");
  const normalized = {
    selectedCandidateId: rawSelected,
    title: requiredText(raw.title, "新故事标题", 300),
    characters,
    setting: requiredText(raw.setting, "新故事场景"),
    coreConflict: requiredText(raw.coreConflict, "新故事核心冲突"),
    causalChain,
    endingPromise: requiredText(raw.endingPromise, "新故事结尾承诺"),
    innovationDecisions,
    chapters,
    outline,
  };
  return { ...normalized, ...(raw.writerProjection === undefined ? {} : { writerProjection: validateImitationWriterProjection(raw.writerProjection, normalized) }) };
}

async function readReferenceAnalysis(task: ShortTaskBinding, version: string): Promise<ImitationReferenceAnalysis> {
  if (!/^imitation-analysis-v\d{4,}$/u.test(version)) {
    throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "仿写参考分析版本无效");
  }
  const value = JSON.parse(await readShortTaskText(task, `analysis/${version}.json`)) as ImitationReferenceAnalysis;
  if (value.schemaVersion !== "short-imitation-reference-analysis-v1" || value.taskId !== task.taskId || value.analysisVersion !== version) {
    throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "仿写参考分析版本无效");
  }
  const source = await readShortArtifactSource(task, value.sourceSnapshotId, value.sourceSha256);
  return { ...value, styleProfile: { ...value.styleProfile, dialogueRatio: measureShortNarrativeStyle(source).dialogueCharRatio } };
}

async function readCandidates(task: ShortTaskBinding, version: string): Promise<ImitationInnovationCandidates> {
  if (!/^imitation-candidates-v\d{4,}$/u.test(version)) {
    throw new ShortTaskValidationError("INVALID_INNOVATION_DATA", "创新方向版本无效");
  }
  const value = JSON.parse(await readShortTaskText(task, `planning/${version}.json`)) as ImitationInnovationCandidates;
  if (value.schemaVersion !== "short-imitation-innovation-candidates-v1" || value.taskId !== task.taskId || value.candidatesVersion !== version) {
    throw new ShortTaskValidationError("INVALID_INNOVATION_DATA", "创新方向版本无效");
  }
  return value;
}

async function readContract(task: ShortTaskBinding, version: string): Promise<ImitationStoryContract> {
  if (!/^imitation-contract-v\d{4,}$/u.test(version)) {
    throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "新故事合同版本无效");
  }
  const value = JSON.parse(await readShortTaskText(task, `planning/${version}.json`)) as ImitationStoryContract;
  if ((value.schemaVersion !== "short-imitation-story-contract-v1" && value.schemaVersion !== "short-imitation-story-contract-v2") || value.taskId !== task.taskId || value.contractVersion !== version) {
    throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "新故事合同版本无效");
  }
  return value;
}

async function readDraft(task: ShortTaskBinding, version: string): Promise<ImitationDraft> {
  if (!/^imitation-draft-v\d{4,}$/u.test(version)) {
    throw new ShortTaskValidationError("INVALID_IMITATION_DRAFT", "仿写正文版本无效");
  }
  const metadata = JSON.parse(await readShortTaskText(task, `drafts/${version}.json`)) as Omit<ImitationDraft, "text">;
  if (metadata.schemaVersion !== "short-imitation-draft-v1" || metadata.taskId !== task.taskId || metadata.draftVersion !== version) {
    throw new ShortTaskValidationError("INVALID_IMITATION_DRAFT", "仿写正文版本无效");
  }
  return { ...metadata, text: await readShortTaskText(task, `drafts/${version}.md`) };
}

async function readReview(task: ShortTaskBinding, version: string): Promise<ImitationReview> {
  if (!/^imitation-review-v\d{4,}$/u.test(version)) {
    throw new ShortTaskValidationError("INVALID_IMITATION_REVIEW", "原创性审查版本无效");
  }
  const value = JSON.parse(await readShortTaskText(task, `reviews/${version}.json`)) as ImitationReview;
  if (value.schemaVersion !== "short-imitation-review-v1" || value.taskId !== task.taskId || value.reviewVersion !== version) {
    throw new ShortTaskValidationError("INVALID_IMITATION_REVIEW", "原创性审查版本无效");
  }
  const draft = await readDraft(task, value.draftVersion);
  if (draft.sourceSnapshotId !== value.sourceSnapshotId) {
    throw new ShortTaskValidationError("REVIEW_BINDING_MISMATCH", "原创性审查不属于当前正文");
  }
  const source = await readShortArtifactSource(task, value.sourceSnapshotId);
  return { ...value, readerExperience: compareShortNarrativeExperience(source, draft.text) };
}

export async function readImitationReferenceArtifact(task: ShortTaskBinding, version: string): Promise<ImitationReferenceAnalysis> {
  return readReferenceAnalysis(task, version);
}

export async function readImitationCandidatesArtifact(task: ShortTaskBinding, version: string): Promise<ImitationInnovationCandidates> {
  return readCandidates(task, version);
}

export async function readImitationContractArtifact(task: ShortTaskBinding, version: string): Promise<ImitationStoryContract> {
  return readContract(task, version);
}

export async function readImitationDraftArtifact(task: ShortTaskBinding, version: string): Promise<ImitationDraft> {
  return readDraft(task, version);
}

export async function readImitationReviewArtifact(task: ShortTaskBinding, version: string): Promise<ImitationReview> {
  return readReview(task, version);
}

export async function analyzeImitationReference(options: {
  workspaceRoot: string;
  taskId: string;
  rawAnalysis: unknown;
  model: ShortTaskModelTraceInput;
  sourceExtent?: ImitationSourceExtent;
}): Promise<ImitationReferenceAnalysis> {
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    const snapshot = await readShortSourceSnapshot({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    const source = await readShortTaskText(task, snapshot.normalizedTextPath);
    const normalized = normalizeReferenceAnalysis(options.rawAnalysis, source);
    const analysisVersion = await nextStoredVersion(task, "analysis", "imitation-analysis");
    const createdAt = new Date().toISOString();
    const analysis: ImitationReferenceAnalysis = {
      schemaVersion: "short-imitation-reference-analysis-v1",
      analysisVersion,
      taskId: task.taskId,
      sourceSnapshotId: snapshot.snapshotId,
      sourceSha256: snapshot.normalizedSha256,
      sourceExtent: options.sourceExtent ?? "unknown",
      analysisSufficiency: isRecord(options.rawAnalysis) && options.rawAnalysis.analysisSufficiency === "insufficient"
        ? "insufficient"
        : normalized.completeness === "insufficient" ? "insufficient" : "sufficient",
      ...normalized,
      model: await modelTrace(options.model, "short-imitation-analysis-v1", options.workspaceRoot, task),
      createdAt,
    };
    await writeShortTaskFileAtomic(task, `analysis/${analysisVersion}.json`, `${JSON.stringify(analysis, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    await commitShortTaskManifest(task, {
      ...manifest,
      status: "reference_analyzed",
      updatedAt: createdAt,
      currentArtifacts: { ...manifest.currentArtifacts, analysis: analysisVersion, plan: null, draft: null, review: null, export: null },
    });
    return analysis;
  });
}

export async function saveInnovationCandidates(options: {
  workspaceRoot: string;
  taskId: string;
  analysisVersion: string;
  rawCandidates: unknown;
  model: ShortTaskModelTraceInput;
  imitationMode?: ImitationMode;
}): Promise<ImitationInnovationCandidates> {
  const imitationMode = options.imitationMode ?? "cross-genre";
  const normalized = normalizeCandidates(options.rawCandidates, imitationMode);
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    const analysis = await readReferenceAnalysis(task, options.analysisVersion);
    if (task.currentArtifacts.analysis !== analysis.analysisVersion || task.currentSourceSnapshotId !== analysis.sourceSnapshotId) {
      throw new ShortTaskValidationError("SOURCE_CHANGED", "参考文本已经变化，请重新分析");
    }
    const candidatesVersion = await nextStoredVersion(task, "planning", "imitation-candidates");
    const createdAt = new Date().toISOString();
    const candidates: ImitationInnovationCandidates = {
      schemaVersion: "short-imitation-innovation-candidates-v1",
      candidatesVersion,
      taskId: task.taskId,
      sourceSnapshotId: analysis.sourceSnapshotId,
      sourceSha256: analysis.sourceSha256,
      analysisVersion: analysis.analysisVersion,
      imitationMode,
      candidates: normalized,
      model: await modelTrace(options.model, "short-imitation-candidates-v1", options.workspaceRoot, task),
      createdAt,
    };
    await writeShortTaskFileAtomic(task, `planning/${candidatesVersion}.json`, `${JSON.stringify(candidates, null, 2)}\n`);
    await writeShortTaskFileAtomic(task, "planning/imitation-candidates-current.json", `${JSON.stringify({ candidatesVersion }, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    await commitShortTaskManifest(task, {
      ...manifest,
      status: "innovation_ready",
      updatedAt: createdAt,
      currentArtifacts: { ...manifest.currentArtifacts, plan: null, draft: null, review: null, export: null },
    });
    return candidates;
  });
}

export async function createImitationStoryContract(options: {
  workspaceRoot: string;
  taskId: string;
  candidatesVersion: string;
  selectedCandidateId: string;
  targetChars: number;
  rawContract: unknown;
  model: ShortTaskModelTraceInput;
}): Promise<ImitationStoryContract> {
  if (!Number.isSafeInteger(options.targetChars) || options.targetChars < 100 || options.targetChars > IMITATION_MAX_TARGET_CHARS) {
    throw new ShortTaskValidationError("INVALID_TARGET_LENGTH", `目标字数须为 100 到 ${IMITATION_MAX_TARGET_CHARS}`);
  }
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    const candidates = await readCandidates(task, options.candidatesVersion);
    const analysis = await readReferenceAnalysis(task, candidates.analysisVersion);
    if (task.currentSourceSnapshotId !== candidates.sourceSnapshotId || task.currentArtifacts.analysis !== analysis.analysisVersion) {
      throw new ShortTaskValidationError("SOURCE_CHANGED", "参考文本已经变化，请重新生成新故事方向");
    }
    const normalized = normalizeContract(options.rawContract, analysis, candidates, options.selectedCandidateId);
    const selectedCandidate = candidates.candidates.find((item) => item.candidateId === options.selectedCandidateId);
    if (!selectedCandidate) throw new ShortTaskValidationError("CANDIDATE_BINDING_MISMATCH", "找不到已选创新方向");
    const contractVersion = await nextStoredVersion(task, "planning", "imitation-contract");
    const createdAt = new Date().toISOString();
    const contract: ImitationStoryContract = {
      schemaVersion: "short-imitation-story-contract-v2",
      contractVersion,
      taskId: task.taskId,
      sourceSnapshotId: analysis.sourceSnapshotId,
      sourceSha256: analysis.sourceSha256,
      analysisVersion: analysis.analysisVersion,
      candidatesVersion: candidates.candidatesVersion,
      imitationMode: candidates.imitationMode ?? "cross-genre",
      targetChars: options.targetChars,
      generationGranularity: options.targetChars <= IMITATION_SINGLE_DRAFT_MAX_CHARS ? "single-draft" : "segmented",
      storyContract: imitationStoryContract({
        readerPromise: selectedCandidate.preservedReaderPromise ?? normalized.endingPromise,
        primaryAxis: selectedCandidate.relationshipPattern ?? normalized.coreConflict,
        relationshipStates: normalized.characters.map((character) => `${character.name}：${character.relationship}`),
        endingObligations: [normalized.endingPromise, ...normalized.chapters.map((chapter) => chapter.localPayoff)],
        excludedMainPlots: selectedCandidate.discardedSourceElements,
        explicitOverrides: [selectedCandidate.changedCausalAxis, selectedCandidate.informationChange],
      }),
      ...normalized,
      model: await modelTrace(options.model, "short-imitation-contract-v1", options.workspaceRoot, task),
      createdAt,
    };
    await writeShortTaskFileAtomic(task, `planning/${contractVersion}.json`, `${JSON.stringify(contract, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    await commitShortTaskManifest(task, {
      ...manifest,
      status: "plan_ready",
      updatedAt: createdAt,
      currentArtifacts: { ...manifest.currentArtifacts, plan: contractVersion, draft: null, review: null, export: null },
    });
    return contract;
  });
}

export async function confirmImitationPlan(options: {
  workspaceRoot: string;
  taskId: string;
  contractVersion: string;
}): Promise<ImitationPlanConfirmation> {
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    const contract = await readContract(task, options.contractVersion);
    if (task.currentArtifacts.plan !== contract.contractVersion || task.currentSourceSnapshotId !== contract.sourceSnapshotId) {
      throw new ShortTaskValidationError("SOURCE_CHANGED", "新故事合同不属于当前参考文本");
    }
    const relativePath = `planning/${contract.contractVersion}.confirmation.json`;
    const existing = await readShortTaskText(task, relativePath)
      .then((text) => JSON.parse(text) as ImitationPlanConfirmation)
      .catch(() => null);
    if (existing?.schemaVersion === "short-imitation-plan-confirmation-v1"
      && existing.taskId === task.taskId
      && existing.sourceSnapshotId === contract.sourceSnapshotId
      && existing.contractVersion === contract.contractVersion) return existing;
    const confirmedAt = new Date().toISOString();
    const confirmation: ImitationPlanConfirmation = {
      schemaVersion: "short-imitation-plan-confirmation-v1",
      taskId: task.taskId,
      sourceSnapshotId: contract.sourceSnapshotId,
      contractVersion: contract.contractVersion,
      confirmedAt,
    };
    await writeShortTaskFileAtomic(task, relativePath, `${JSON.stringify(confirmation, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    await commitShortTaskManifest(task, { ...manifest, status: "plan_confirmed", updatedAt: confirmedAt });
    return confirmation;
  });
}

async function confirmedContract(options: {
  workspaceRoot: string;
  taskId: string;
  contractVersion: string;
  confirmedAt?: string;
}): Promise<{ task: ShortTaskBinding; contract: ImitationStoryContract; confirmation: ImitationPlanConfirmation }> {
  const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
  const contract = await readContract(task, options.contractVersion);
  if (task.currentArtifacts.plan !== contract.contractVersion || task.currentSourceSnapshotId !== contract.sourceSnapshotId) {
    throw new ShortTaskValidationError("SOURCE_CHANGED", "新故事合同不属于当前参考文本");
  }
  const confirmation = await readShortTaskText(task, `planning/${contract.contractVersion}.confirmation.json`)
    .then((text) => JSON.parse(text) as ImitationPlanConfirmation)
    .catch(() => null);
  if (!confirmation
    || confirmation.schemaVersion !== "short-imitation-plan-confirmation-v1"
    || confirmation.taskId !== task.taskId
    || confirmation.sourceSnapshotId !== contract.sourceSnapshotId
    || confirmation.contractVersion !== contract.contractVersion
    || (options.confirmedAt && confirmation.confirmedAt !== options.confirmedAt)) {
    throw new ShortTaskValidationError("PLAN_CONFIRMATION_REQUIRED", "请先确认新故事合同，再生成或保存正式正文");
  }
  return { task, contract, confirmation };
}

export async function assertImitationPlanConfirmed(options: {
  workspaceRoot: string;
  taskId: string;
  contractVersion: string;
  confirmedAt?: string;
}): Promise<{ task: ShortTaskBinding; contract: ImitationStoryContract; confirmation: ImitationPlanConfirmation }> {
  return confirmedContract(options);
}

export async function saveImitationDraft(options: {
  workspaceRoot: string;
  taskId: string;
  contractVersion: string;
  confirmedAt?: string;
  text: string;
  model: ShortTaskModelTraceInput;
  expectedProseProfileRevision?: string | null;
}): Promise<ImitationDraft> {
  const initial = await confirmedContract(options);
  return withShortTaskWriteLock(initial.task, async () => {
    const current = await confirmedContract(options);
    if (options.expectedProseProfileRevision !== undefined) await assertShortProseProfileCurrent(current.task, options.expectedProseProfileRevision);
    if (current.contract.generationGranularity !== "single-draft") {
      throw new ShortTaskValidationError("SEGMENTED_RUN_REQUIRED", "该目标字数需要使用可恢复的分段生成");
    }
    return saveDraftUnlocked({ workspaceRoot: options.workspaceRoot, ...current, text: options.text, model: options.model });
  });
}

export async function saveImitationRevision(options: {
  workspaceRoot: string;
  taskId: string;
  draftVersion: string;
  reviewVersion?: string;
  expectedDraftSha256: string;
  expectedProseProfileRevision?: string | null;
  text: string;
  issues: string[];
  patches: ShortRevisionPatch[];
  revisionMode?: "scene";
  scene?: ShortSceneSelection;
  diff?: { before: string; after: string };
  idempotencyKey?: string;
  userInstruction?: string;
  model: ShortTaskModelTraceInput;
}): Promise<ImitationDraft> {
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    if (task.currentArtifacts.draft !== options.draftVersion
      || (options.reviewVersion && task.currentArtifacts.review !== options.reviewVersion)) {
      throw new ShortTaskValidationError("REVISION_BINDING_MISMATCH", "请基于当前正文及其匹配的审查创建修订");
    }
    if (options.expectedProseProfileRevision !== undefined) await assertShortProseProfileCurrent(task, options.expectedProseProfileRevision);
    const previousDraft = await readDraft(task, options.draftVersion);
    if (shortDraftSha256(previousDraft.text) !== options.expectedDraftSha256) {
      throw new ShortTaskValidationError("REVISION_BINDING_MISMATCH", "模型调用期间正文已变化，未提交修订结果");
    }
    if (options.revisionMode === "scene") {
      if (!options.scene || !options.diff || options.diff.before !== options.scene.expectedText
        || applyShortSceneRevision(previousDraft.text, options.scene, options.diff.after).text !== options.text) {
        throw new ShortTaskValidationError("REVISION_BINDING_MISMATCH", "场景修订与确认范围或差异不匹配");
      }
    }
    const review = options.reviewVersion ? await readReview(task, options.reviewVersion) : null;
    if (review && review.draftVersion !== previousDraft.draftVersion) {
      throw new ShortTaskValidationError("REVISION_BINDING_MISMATCH", "当前审查不属于当前正文版本");
    }
    const current = await confirmedContract({
      workspaceRoot: options.workspaceRoot,
      taskId: options.taskId,
      contractVersion: previousDraft.contractVersion,
      confirmedAt: previousDraft.planConfirmedAt,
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
        ...(options.revisionMode === "scene" ? { revisionMode: options.revisionMode, scene: options.scene, diff: options.diff } : {}),
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        ...(options.userInstruction ? { userInstruction: options.userInstruction } : {}),
      },
    });
  });
}

async function saveDraftUnlocked(options: {
  runRevisionIds?: string[];
  workspaceRoot: string;
  task: ShortTaskBinding;
  contract: ImitationStoryContract;
  confirmation: ImitationPlanConfirmation;
  text: string;
  model: ShortTaskModelTraceInput;
  revision?: ShortTaskRevisionBinding;
}): Promise<ImitationDraft> {
  const text = requiredText(options.text, "仿写正文", 2_000_000);
  const manifest = await readShortTaskManifest({
    workspaceRoot: options.workspaceRoot,
    taskType: "short-imitation",
    taskId: options.task.taskId,
  });
  const draftVersion = await nextStoredVersion(options.task, "drafts", "imitation-draft");
  const createdAt = new Date().toISOString();
  const draft: ImitationDraft = {
    schemaVersion: "short-imitation-draft-v1",
    draftVersion,
    provenance: recordTextOrigin(text, generationProvenance(options.model.provider, Boolean(options.revision || options.runRevisionIds?.length), createdAt).kind, createdAt),
    ...(options.runRevisionIds?.length ? { runRevisionIds: options.runRevisionIds } : {}),
    taskId: options.task.taskId,
    sourceSnapshotId: options.contract.sourceSnapshotId,
    contractVersion: options.contract.contractVersion,
    planConfirmedAt: options.confirmation.confirmedAt,
    generationGranularity: options.contract.generationGranularity,
    text,
    characterCount: [...text].length,
    model: await modelTrace(options.model, "short-imitation-draft-v1", options.workspaceRoot, options.task),
    ...(options.revision ? { revision: options.revision } : {}),
    createdAt,
  };
  await writeShortTaskFileAtomic(options.task, `drafts/${draftVersion}.md`, text);
  const { text: _text, ...metadata } = draft;
  void _text;
  await writeShortTaskFileAtomic(options.task, `drafts/${draftVersion}.json`, `${JSON.stringify(metadata, null, 2)}\n`);
  await commitShortTaskManifest(options.task, {
    ...manifest,
    status: "draft_ready",
    updatedAt: createdAt,
    currentArtifacts: { ...manifest.currentArtifacts, draft: draftVersion, review: null, export: null },
  });
  return draft;
}

function parseRun(value: unknown, task: ShortTaskBinding): ImitationRun {
  if (!isRecord(value)
    || value.schemaVersion !== "short-imitation-run-v1"
    || value.taskId !== task.taskId
    || !Array.isArray(value.segments)
    || (value.status !== "running" && value.status !== "completed")) {
    throw new ShortTaskValidationError("INVALID_IMITATION_RUN", "仿写分段运行状态无效");
  }
  return value as unknown as ImitationRun;
}

export async function readImitationRun(options: {
  workspaceRoot: string;
  taskId: string;
  allowStaleProjectBinding?: boolean;
}): Promise<ImitationRun | null> {
  const task = await resolveShortTask({
    workspaceRoot: options.workspaceRoot,
    taskType: "short-imitation",
    taskId: options.taskId,
    validateProjectBinding: !options.allowStaleProjectBinding,
  });
  const text = await readShortTaskText(task, "run/imitation-current.json").catch(() => null);
  if (!text) return null;
  const run = parseRun(JSON.parse(text) as unknown, task);
  return run.sourceSnapshotId === task.currentSourceSnapshotId ? run : null;
}

export async function appendImitationSegment(options: {
  expectedRunFingerprint?: string;
  workspaceRoot: string;
  taskId: string;
  contractVersion: string;
  planConfirmedAt: string;
  segmentIndex: number;
  text: string;
  model: ShortTaskModelTraceInput;
  expectedProseProfileRevision?: string | null;
  generationUnits?: ShortGenerationUnitV1[];
}): Promise<ImitationRun> {
  const initial = await confirmedContract({ ...options, confirmedAt: options.planConfirmedAt });
  return withShortTaskWriteLock(initial.task, async () => {
    const current = await confirmedContract({ ...options, confirmedAt: options.planConfirmedAt });
    if (options.expectedProseProfileRevision !== undefined) await assertShortProseProfileCurrent(current.task, options.expectedProseProfileRevision);
    if (current.contract.generationGranularity !== "segmented" && !options.generationUnits) {
      throw new ShortTaskValidationError("SINGLE_DRAFT_REQUIRED", "该目标字数应使用单稿生成");
    }
    const existingText = await readShortTaskText(current.task, "run/imitation-current.json").catch(() => null);
    if (options.expectedRunFingerprint) await assertShortRunFingerprint(current.task, options.expectedRunFingerprint);
    const now = new Date().toISOString();
    const newUnits = resolveShortGenerationUnits(current.contract.chapters, options.generationUnits
      ? { expectedSegments: options.generationUnits.length, generationUnits: options.generationUnits } : null);
    const run: ImitationRun = existingText
      ? parseRun(JSON.parse(existingText) as unknown, current.task)
      : {
        schemaVersion: "short-imitation-run-v1",
        runId: randomUUID(),
        taskId: current.task.taskId,
        sourceSnapshotId: current.contract.sourceSnapshotId,
        contractVersion: current.contract.contractVersion,
        planConfirmedAt: current.confirmation.confirmedAt,
        targetChars: current.contract.targetChars,
        segmentTargetChars: IMITATION_SEGMENT_TARGET_CHARS,
        expectedSegments: newUnits.length,
        generationUnits: newUnits,
        status: "running",
        segments: [],
        createdAt: now,
        updatedAt: now,
      };
    if (run.sourceSnapshotId !== current.contract.sourceSnapshotId
      || run.contractVersion !== current.contract.contractVersion
      || run.status !== "running") {
      throw new ShortTaskValidationError("RUN_BINDING_MISMATCH", "现有分段运行不属于当前参考文本与合同");
    }
    if (!Number.isSafeInteger(options.segmentIndex)
      || options.segmentIndex !== run.segments.length
      || options.segmentIndex >= run.expectedSegments) {
      throw new ShortTaskValidationError("INVALID_SEGMENT_ORDER", `请从下一段 ${run.segments.length + 1} 继续生成`);
    }
    const text = requiredText(options.text, `第 ${options.segmentIndex + 1} 段正文`, 200_000);
    const unit = resolveShortGenerationUnits(current.contract.chapters, run)[options.segmentIndex]!;
    if (options.generationUnits && JSON.stringify(resolveShortGenerationUnits(current.contract.chapters, run)) !== JSON.stringify(newUnits)) {
      throw new ShortTaskValidationError("RUN_BINDING_MISMATCH", "生成单元划分已改变，不能接入现有运行");
    }
    const relativePath = `drafts/${run.runId}-segment-${String(options.segmentIndex + 1).padStart(4, "0")}${run.editRevision ? `-after-${run.editRevision}` : ""}.md`;
    await assertShortProjectContextFingerprintCurrent({ workspaceRoot: options.workspaceRoot, task: current.task, fingerprint: options.model.projectContextFingerprint });
    await writeShortTaskFileAtomic(current.task, relativePath, text);
    const next: ImitationRun = {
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
        model: await modelTrace(options.model, "short-imitation-segment-v1", options.workspaceRoot, current.task),
        savedAt: now,
      }],
    };
    await writeShortTaskFileAtomic(current.task, "run/imitation-current.json", `${JSON.stringify(next, null, 2)}\n`);
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    await commitShortTaskManifest(current.task, { ...manifest, status: "drafting", updatedAt: now });
    return next;
  });
}

export async function finalizeImitationSegments(options: {
  workspaceRoot: string;
  taskId: string;
  contractVersion: string;
  planConfirmedAt: string;
}): Promise<ImitationDraft> {
  const initial = await confirmedContract({ ...options, confirmedAt: options.planConfirmedAt });
  return withShortTaskWriteLock(initial.task, async () => {
    const current = await confirmedContract({ ...options, confirmedAt: options.planConfirmedAt });
    const runText = await readShortTaskText(current.task, "run/imitation-current.json").catch(() => null);
    if (!runText) throw new ShortTaskValidationError("RUN_NOT_FOUND", "没有可完成的仿写分段运行");
    const run = parseRun(JSON.parse(runText) as unknown, current.task);
    if (run.sourceSnapshotId !== current.contract.sourceSnapshotId || run.contractVersion !== current.contract.contractVersion) {
      throw new ShortTaskValidationError("RUN_BINDING_MISMATCH", "分段运行不属于当前参考文本与合同");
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
    await writeShortTaskFileAtomic(current.task, "run/imitation-current.json", `${JSON.stringify({
      ...run,
      status: "completed",
      updatedAt: completedAt,
    }, null, 2)}\n`);
    return draft;
  });
}

function normalizeRiskSignals(value: unknown, type: ImitationRiskSignal["signalType"], label: string): ImitationRiskSignal[] {
  if (!Array.isArray(value) || value.length > 100) {
    throw new ShortTaskValidationError("INVALID_IMITATION_REVIEW", `${label}格式无效`);
  }
  return value.map((item, index) => {
    if (!isRecord(item) || (item.severity !== "low" && item.severity !== "medium" && item.severity !== "high")) {
      throw new ShortTaskValidationError("INVALID_IMITATION_REVIEW", `${label}第 ${index + 1} 项格式无效`);
    }
    return {
      signalType: type,
      severity: item.severity,
      description: requiredText(item.description, `${label}第 ${index + 1} 项说明`, 2_000),
      ...(typeof item.sourceExcerpt === "string" && item.sourceExcerpt.trim()
        ? { sourceExcerpt: requiredText(item.sourceExcerpt, `${label}第 ${index + 1} 项来源摘录`, 2_000) } : {}),
      ...(typeof item.targetExcerpt === "string" && item.targetExcerpt.trim()
        ? { targetExcerpt: requiredText(item.targetExcerpt, `${label}第 ${index + 1} 项正文摘录`, 2_000) } : {}),
    };
  });
}

function compactWithMap(value: string): { compact: string; characters: string[] } {
  const characters = [...value].filter((character) => !/\s/u.test(character));
  return { compact: characters.join(""), characters };
}

function deterministicEntitySignals(analysis: ImitationReferenceAnalysis, draftText: string): ImitationRiskSignal[] {
  const signals: ImitationRiskSignal[] = [];
  for (const name of analysis.doNotCopy.names) {
    if (draftText.includes(name)) {
      signals.push({
        signalType: "entity",
        severity: "high",
        description: `正文复用了不可复制的原文实体姓名“${name}”`,
        sourceExcerpt: name,
        targetExcerpt: name,
      });
    }
  }
  for (const setting of analysis.doNotCopy.settings) {
    if ([...setting].length >= 4 && draftText.includes(setting)) {
      signals.push({
        signalType: "entity",
        severity: "medium",
        description: `正文复用了参考文本的特定场景“${setting}”`,
        sourceExcerpt: setting,
        targetExcerpt: setting,
      });
    }
  }
  return signals;
}

function deterministicPhraseSignals(source: string, draftText: string): ImitationRiskSignal[] {
  const sourceCompact = compactWithMap(source).characters;
  const targetCompact = compactWithMap(draftText).compact;
  if (sourceCompact.length < HIGH_RISK_PHRASE_CHARS) return [];
  for (let start = 0; start <= sourceCompact.length - HIGH_RISK_PHRASE_CHARS; start += 1) {
    const phrase = sourceCompact.slice(start, start + HIGH_RISK_PHRASE_CHARS).join("");
    if (targetCompact.includes(phrase)) {
      return [{
        signalType: "phrase",
        severity: "high",
        description: `正文与参考文本出现连续 ${HIGH_RISK_PHRASE_CHARS} 字重合`,
        sourceExcerpt: phrase,
        targetExcerpt: phrase,
      }];
    }
  }
  return [];
}

export async function reviewImitationDraft(options: {
  workspaceRoot: string;
  taskId: string;
  draftVersion: string;
  rawReview: unknown;
  model: ShortTaskModelTraceInput;
}): Promise<ImitationReview> {
  if (!isRecord(options.rawReview) || !isRecord(options.rawReview.styleReview)) {
    throw new ShortTaskValidationError("INVALID_IMITATION_REVIEW", "原创性审查格式无效");
  }
  const rawReview = options.rawReview;
  const rawStyleReview = rawReview.styleReview as Record<string, unknown>;
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    const draft = await readDraft(task, options.draftVersion);
    if (task.currentArtifacts.draft !== draft.draftVersion || task.currentSourceSnapshotId !== draft.sourceSnapshotId) {
      throw new ShortTaskValidationError("DRAFT_BINDING_MISMATCH", "正文不属于当前参考文本与合同");
    }
    const contract = await readContract(task, draft.contractVersion);
    const analysis = await readReferenceAnalysis(task, contract.analysisVersion);
    const source = await readShortTaskText(task, (await readShortSourceSnapshot({
      workspaceRoot: options.workspaceRoot,
      taskType: "short-imitation",
      taskId: options.taskId,
    })).normalizedTextPath);
    const entitySignals = deterministicEntitySignals(analysis, draft.text);
    const editorReview = normalizeShortTaskEditorReview(rawReview.editorReview, draft.text);
    const phraseSignals = deterministicPhraseSignals(source, draft.text);
    const eventChainSignals = normalizeRiskSignals(rawReview.eventChainSignals, "event-chain", "事件链信号");
    const sceneOrderSignals = normalizeRiskSignals(rawReview.sceneOrderSignals, "scene-order", "场景顺序信号");
    const styleReview = {
      fitSummary: requiredText(rawStyleReview.fitSummary, "风格适配总结", 2_000),
      deviations: listOfText(rawStyleReview.deviations, "风格偏差", 100),
    };
    const minimumChars = Math.floor(contract.targetChars * 0.9);
    const maximumChars = Math.ceil(contract.targetChars * 1.1);
    const lengthCheck = {
      targetChars: contract.targetChars,
      actualChars: draft.characterCount,
      minimumChars,
      maximumChars,
      withinTolerance: draft.characterCount >= minimumChars && draft.characterCount <= maximumChars,
    };
    const readerExperience = compareShortNarrativeExperience(source, draft.text);
    const semanticReview = reviewShortStorySemantics({ contract: contract.storyContract, draftText: draft.text });
    const allSignals = [...entitySignals, ...phraseSignals, ...eventChainSignals, ...sceneOrderSignals];
    const chapterCheck = checkShortChapterHeadings(draft.text, contract.chapters);
    const readyToExport = !editorReview?.blockingRisks.length && !allSignals.some((signal) => signal.severity === "high")
      && lengthCheck.withinTolerance && chapterCheck.status === "matched";
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    const reviewVersion = await nextStoredVersion(task, "reviews", "imitation-review");
    const createdAt = new Date().toISOString();
    const review: ImitationReview = {
      chapterCheck,
      ...(editorReview ? { editorReview } : {}),
      schemaVersion: "short-imitation-review-v1",
      reviewVersion,
      taskId: task.taskId,
      sourceSnapshotId: draft.sourceSnapshotId,
      draftVersion: draft.draftVersion,
      entitySignals,
      phraseSignals,
      eventChainSignals,
      sceneOrderSignals,
      styleReview,
      lengthCheck,
      readerExperience,
      semanticReview,
      readyToExport,
      disclaimer: "该审查仅提供工程风险信号，不构成法律上的独创性或不侵权结论。",
      model: await modelTrace(options.model, "short-imitation-review-v1", options.workspaceRoot, task),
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

export async function exportImitationStory(options: {
  workspaceRoot: string;
  taskId: string;
  draftVersion: string;
}): Promise<ImitationExport> {
  const initial = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
  return withShortTaskWriteLock(initial, async () => {
    const task = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    const manifest = await readShortTaskManifest({ workspaceRoot: options.workspaceRoot, taskType: "short-imitation", taskId: options.taskId });
    if (manifest.currentArtifacts.draft !== options.draftVersion || !manifest.currentArtifacts.review) {
      throw new ShortTaskValidationError("REVIEW_REQUIRED", "请先对当前正文完成原创性审查");
    }
    const draft = await readDraft(task, options.draftVersion);
    const review = await readReview(task, manifest.currentArtifacts.review);
    if (review.draftVersion !== draft.draftVersion || review.sourceSnapshotId !== draft.sourceSnapshotId) {
      throw new ShortTaskValidationError("REVIEW_BINDING_MISMATCH", "原创性审查不属于当前正文");
    }
    const contract = await readContract(task, draft.contractVersion);
    if (checkShortChapterHeadings(draft.text, contract.chapters).status !== "matched") {
      throw new ShortTaskValidationError("CHAPTER_SCOPE_MISMATCH", "正文章节未验证或与已确认合同不一致，可能缺章、重复、乱序或有空章；原稿已保留，请核对后重新审查");
    }
    if (!review.readyToExport) {
      if (review.editorReview?.blockingRisks.length) throw new ShortTaskValidationError("SHORT_EDITOR_BLOCKED", "独立审稿发现阻断项，修订并重新审查后才能导出");
      const hasHighSimilarityRisk = [...review.entitySignals, ...review.phraseSignals,
        ...review.eventChainSignals, ...review.sceneOrderSignals].some((signal) => signal.severity === "high");
      if (!hasHighSimilarityRisk && !review.lengthCheck.withinTolerance) {
        const { actualChars, minimumChars, maximumChars } = review.lengthCheck;
        throw new ShortTaskValidationError("LENGTH_OUT_OF_RANGE", `正文篇幅为 ${actualChars} 字，未满足已确认范围 ${minimumChars}—${maximumChars} 字，修订并重新审查后才能导出`);
      }
      throw new ShortTaskValidationError("HIGH_RISK_SIMILARITY", "原创性审查存在高风险信号，修订并重新审查后才能导出");
    }
    const exportVersion = await nextStoredVersion(task, "exports", "imitation-export");
    const relativePath = `exports/${exportVersion}.md`;
    await writeShortTaskFileAtomic(task, relativePath, draft.text);
    const absolutePath = await resolveShortTaskRelativePath(task, relativePath, { mustExist: true });
    const createdAt = new Date().toISOString();
    const traceRelativePath = (await writeShortTaskTraceBundle(task, exportVersion, options.workspaceRoot)).relativePath;
    const exported: ImitationExport = {
      schemaVersion: "short-imitation-export-v1",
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
