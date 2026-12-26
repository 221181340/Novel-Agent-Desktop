export const SHORT_TASK_TYPES = ["short-continuation", "short-imitation"] as const;

export type ShortTaskType = (typeof SHORT_TASK_TYPES)[number];
export type ShortTaskDomain = "short";
export type ShortTaskScope = "short_only";
export type ShortTaskProjectContextStatus = "unbound" | "bound" | "stale";

export type ShortTaskStatus =
  | "created"
  | "source_imported"
  | "source_state_ready"
  | "user_plot_ready"
  | "reference_analyzed"
  | "innovation_ready"
  | "plan_ready"
  | "plan_confirmed"
  | "drafting"
  | "draft_ready"
  | "reviewed"
  | "exported";

export interface ShortTaskArtifactPointers {
  analysis: string | null;
  plan: string | null;
  draft: string | null;
  review: string | null;
  export: string | null;
}

export interface ShortTaskInvalidation {
  invalidatedAt: string;
  reason: "source_reimported" | "source_continued";
  previousSourceSnapshotId: string;
  invalidatedArtifacts: ShortTaskArtifactPointers;
}

export interface ShortTaskManifest {
  schemaVersion: "short-task-manifest-v1";
  taskId: string;
  taskType: ShortTaskType;
  domain: ShortTaskDomain;
  scope: ShortTaskScope;
  title: string;
  /** Optional explicit link to a short-fiction project; absent means standalone task. */
  projectId?: string | null;
  taskRelativeRoot: string;
  status: ShortTaskStatus;
  createdAt: string;
  updatedAt: string;
  sourceVersion: number;
  currentSourceSnapshotId: string | null;
  currentArtifacts: ShortTaskArtifactPointers;
  invalidations: ShortTaskInvalidation[];
}

export interface ShortTaskBinding extends ShortTaskManifest {
  /** Canonical absolute root derived and verified by the server. */
  taskRoot: string;
}

export type ShortSourceKind = "paste" | "txt" | "short-project-readonly";
export type ShortSourceEncoding = "utf8" | "gb18030";

export interface ShortSourceSegmentRecord {
  segmentId: string;
  ordinal: number;
  title: string;
  relativePath: string;
  characterCount: number;
  hasReliableHeading: boolean;
}

export interface ShortSourceSnapshot {
  schemaVersion: "short-source-snapshot-v1";
  snapshotId: string;
  version: number;
  taskId: string;
  taskType: ShortTaskType;
  domain: ShortTaskDomain;
  scope: ShortTaskScope;
  sourceKind: ShortSourceKind;
  /** Immutable link to the source and completed draft used for the next round. */
  continuedFrom?: { sourceSnapshotId: string; draftVersion: string };
  originalFileName?: string;
  originalSha256: string;
  normalizedSha256: string;
  encoding: ShortSourceEncoding;
  originalRelativePath: string;
  normalizedTextPath: string;
  segmentIds: string[];
  segments: ShortSourceSegmentRecord[];
  byteCount: number;
  characterCount: number;
  nonWhitespaceCharacterCount: number;
  rightsAcknowledged: boolean;
  /** Direct user save does not claim an explicit rights checkbox was checked. */
  intakeMode?: "direct-save";
  allowLocalStorage: true;
  importedAt: string;
}

export interface ParsedShortSourceSegment {
  segmentId: string;
  ordinal: number;
  title: string;
  text: string;
  hasReliableHeading: boolean;
}

export interface ShortTaskModelTraceInput {
  agentPolicyVersion?: string;
  agentInstructionsPath?: string;
  agentInstructionsSha256?: string;
  toolPolicyFingerprint?: string;
  modelRounds?: number;
  toolCalls?: Array<{ toolName: string; callId: string; isError: boolean; argumentsSha256: string; resultSha256: string }>;
  /** Immutable project material snapshot used by this result; null for standalone tasks. */
  projectContextFingerprint?: string | null;
  candidateBudget?: { maxTokens: number; structuredOutputTokens: number; reasoningReserveTokens: number };
  analysisBudget?: { maxTokens: number; structuredOutputTokens: number; reasoningReserveTokens: number };
  sourceSnapshotId?: string | null;
  planVersion?: string | null;
  parentDraftVersion?: string | null;
  provider: string;
  modelId: string;
  attemptId?: string;
  status?: "started" | "successful" | "failed";
  stage?: string;
  requestedProvider?: string;
  requestedModelId?: string;
  resolvedProvider?: string;
  resolvedModelId?: string;
  promptSha256?: string;
  promptTemplateSha256?: string;
  promptRelativePath?: string;
  responseSha256?: string;
  responseRelativePath?: string;
  stopReason?: string;
  usageStatus?: "recorded" | "unknown";
  partialResponse?: boolean;
  generationUnitId?: string;
  inputManifestRelativePath?: string;
  inputFingerprint?: string;
  cacheRetention?: string;
  startedAt?: string;
  completedAt?: string;
  errorCode?: string;
  maxTokens?: number;
  modelBudget?: {
    contextWindow: number; maxTokens: number; estimatedInputTokens: number;
    reserveTokens: number; maximumUnitChars: number;
  };
  timeoutMs?: number;
  maxRetries?: number;
  toolsExposed?: number;
  samplingParameters?: {
    temperature: number | null;
    topP: number | null;
    seed: number | null;
  };
  thinkingLevel?: string;
  promptVersion?: string;
  usage?: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
    totalTokens?: number | null;
    cost?: number | null;
    elapsedMs?: number;
  };
}

export interface ShortTaskModelCallContext {
  candidateBudget?: { maxTokens: number; structuredOutputTokens: number; reasoningReserveTokens: number };
  analysisBudget?: { maxTokens: number; structuredOutputTokens: number; reasoningReserveTokens: number };
  /** Current prose/chapter target for live output estimates; never a token limit. */
  progressTargetChars?: number;
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  stage: string;
  generationUnitId?: string;
  inputManifestRelativePath?: string;
  inputFingerprint?: string;
}

export interface ShortTaskModelTrace extends ShortTaskModelTraceInput {
  recordedAt: string;
}

export interface ShortTaskRevisionBinding {
  revisionMode?: "local" | "scene";
  scene?: { sceneId: string; expectedText: string; occurrence?: number };
  diff?: { before: string; after: string };
  previousDraftVersion: string;
  reviewVersion?: string;
  previousDraftSha256?: string;
  issues: string[];
  userInstruction?: string;
  patches?: Array<{ spanId: string; expectedText: string; replacement: string; occurrence?: number }>;
  idempotencyKey?: string;
}

export function isShortTaskType(value: unknown): value is ShortTaskType {
  return value === "short-continuation" || value === "short-imitation";
}

export function emptyShortTaskArtifactPointers(): ShortTaskArtifactPointers {
  return { analysis: null, plan: null, draft: null, review: null, export: null };
}
