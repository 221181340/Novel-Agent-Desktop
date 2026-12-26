import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { readShortSourceSnapshot } from "./short-task-source.ts";
import { readShortTaskText, writeShortTaskFileAtomic } from "./short-task-store.ts";
import type { ShortTaskBinding, ShortTaskModelTraceInput } from "./short-task-types.ts";

export interface ShortTaskTraceEntry extends ShortTaskModelTraceInput {
  artifactPath: string;
}

export interface ShortTaskTraceBundle {
  schemaVersion: "short-task-trace-bundle-v1";
  taskId: string;
  taskType: ShortTaskBinding["taskType"];
  exportVersion: string;
  bindings: {
    sourceSnapshotId: string | null;
    sourceSha256: string | null;
    planVersion: string | null;
    draftVersion: string | null;
    reviewVersion: string | null;
  };
  artifacts: Array<{ path: string; sha256: string }>;
  traces: ShortTaskTraceEntry[];
  costSummary: ShortTaskCostSummary;
  versionCosts?: ReturnType<typeof buildShortVersionCosts>;
  generatedAt: string;
}

interface CostVersion {
  draftVersion: string; parentDraftVersion?: string; sourceSnapshotId: string;
  planVersion: string; attemptIds: string[];
}

/** Attribution is explicit; legacy missing bindings are reported, never guessed. */
export function buildShortVersionCosts(traces: ShortTaskTraceEntry[], versions: CostVersion[], acceptedVersion: string | null) {
  const lineage: string[] = [];
  const selected = new Set<string>();
  const scopes = new Set<string>();
  let cursor = acceptedVersion;
  let complete = Boolean(cursor);
  while (cursor) {
    if (lineage.includes(cursor)) throw new Error("cost version lineage cycle");
    lineage.unshift(cursor);
    const version = versions.find((item) => item.draftVersion === cursor);
    if (!version) { complete = false; break; }
    if (!version.attemptIds.length) complete = false;
    version.attemptIds.forEach((id) => selected.add(id));
    scopes.add(JSON.stringify([version.sourceSnapshotId, version.planVersion]));
    cursor = version.parentDraftVersion ?? null;
  }
  const unattributed = new Set<string>();
  for (const trace of traces) {
    if (!trace.attemptId) continue;
    if (selected.has(trace.attemptId)) continue;
    if (trace.sourceSnapshotId === undefined || trace.planVersion === undefined || trace.parentDraftVersion === undefined) {
      unattributed.add(trace.attemptId); continue;
    }
    const matchesScope = scopes.has(JSON.stringify([trace.sourceSnapshotId, trace.planVersion]));
    const sharedPreparation = trace.planVersion === null && versions.some((item) => lineage.includes(item.draftVersion) && item.sourceSnapshotId === trace.sourceSnapshotId);
    if ((matchesScope || sharedPreparation) && (trace.parentDraftVersion === null || lineage.includes(trace.parentDraftVersion))) selected.add(trace.attemptId);
  }
  return {
    acceptedVersion, lineage, attributionComplete: complete && unattributed.size === 0,
    attemptIds: [...selected].sort(), unattributedAttemptIds: [...unattributed].sort(),
    acceptedVersionCost: summarizeShortTaskCosts(traces.filter((trace) => selected.has(trace.attemptId!))),
    experimentTotal: summarizeShortTaskCosts(traces),
  };
}

export interface ShortTaskCostSummary {
  /** These records cannot be counted; knownCost is only a partial subtotal. */
  unreadableTracePaths?: string[];
  uniqueAttemptCount: number;
  successfulAttemptCount: number;
  failedAttemptCount: number;
  usageRecordedAttemptCount: number;
  usageUnknownAttemptCount: number;
  costUnknownAttemptCount: number;
  incompleteAttemptCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  knownCost: number;
  currency: "provider-reported";
}

export type ShortTaskCostTrace = Omit<ShortTaskTraceEntry, "usage"> & { usage?: Partial<NonNullable<ShortTaskTraceEntry["usage"]>> };

/** SDKs synthesize a zero usage object before receiving any provider usage. */
export function hasReportedModelUsage(usage: unknown, failed: boolean): boolean {
  if (!isRecord(usage)) return false;
  if (!failed) return true;
  return [usage.input, usage.output, usage.cacheRead, usage.cacheWrite, usage.totalTokens,
    isRecord(usage.cost) ? usage.cost.total : usage.cost].some(value => typeof value === "number" && Number.isFinite(value) && value > 0);
}

export function summarizeShortTaskCosts(traces: ShortTaskCostTrace[]): ShortTaskCostSummary {
  const unique = new Map<string, ShortTaskCostTrace>();
  for (const trace of traces) {
    if (!trace.attemptId) continue;
    const previous = unique.get(trace.attemptId);
    if (!previous || previous.status === "started" || trace.status !== "started") unique.set(trace.attemptId, trace);
  }
  const attempts = [...unique.values()];
  const numeric = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const recorded = attempts.filter((trace) => numeric(trace.usage?.input) && numeric(trace.usage?.output));
  const sum = (field: "input" | "output" | "cacheRead" | "cacheWrite" | "cost") => attempts.reduce((total, trace) => total + (numeric(trace.usage?.[field]) ? trace.usage[field] : 0), 0);
  return {
    uniqueAttemptCount: attempts.length,
    successfulAttemptCount: attempts.filter((trace) => trace.status === "successful").length,
    failedAttemptCount: attempts.filter((trace) => trace.status === "failed").length,
    usageRecordedAttemptCount: recorded.length,
    usageUnknownAttemptCount: attempts.filter((trace) => trace.usageStatus === "unknown" || !numeric(trace.usage?.input) || !numeric(trace.usage?.output)).length,
    costUnknownAttemptCount: attempts.filter((trace) => !numeric(trace.usage?.cost)).length,
    incompleteAttemptCount: attempts.filter((trace) => trace.status === "started").length,
    inputTokens: sum("input"),
    outputTokens: sum("output"),
    cacheReadTokens: sum("cacheRead"),
    cacheWriteTokens: sum("cacheWrite"),
    knownCost: sum("cost"),
    currency: "provider-reported",
  };
}

export async function readShortTaskCostSummary(task: ShortTaskBinding): Promise<ShortTaskCostSummary> {
  const traceRoot = path.join(task.taskRoot, "traces");
  const traces: ShortTaskTraceEntry[] = [];
  const unreadableTracePaths: string[] = [];
  for (const file of await readdir(traceRoot).catch((error) => {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
    throw error;
  })) {
    if (!file.endsWith(".json")) continue;
    const text = await readShortTaskText(task, `traces/${file}`);
    let value: unknown;
    try { value = JSON.parse(text); } catch { unreadableTracePaths.push(`traces/${file}`); continue; }
    const trace = traceFrom(value, `traces/${file}`);
    if (trace) traces.push(trace);
    else unreadableTracePaths.push(`traces/${file}`);
  }
  return { ...summarizeShortTaskCosts(traces), ...(unreadableTracePaths.length ? { unreadableTracePaths: unreadableTracePaths.sort() } : {}) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function traceFrom(value: unknown, artifactPath: string): ShortTaskTraceEntry | null {
  if (!isRecord(value) || typeof value.provider !== "string" || typeof value.modelId !== "string") return null;
  if (typeof value.attemptId !== "string") return null;
  return {
    provider: value.provider,
    modelId: value.modelId,
    attemptId: value.attemptId,
    ...(value.sourceSnapshotId === null || typeof value.sourceSnapshotId === "string" ? { sourceSnapshotId: value.sourceSnapshotId } : {}),
    ...(value.planVersion === null || typeof value.planVersion === "string" ? { planVersion: value.planVersion } : {}),
    ...(value.parentDraftVersion === null || typeof value.parentDraftVersion === "string" ? { parentDraftVersion: value.parentDraftVersion } : {}),
    ...(value.status === "started" || value.status === "successful" || value.status === "failed" ? { status: value.status } : {}),
    ...(typeof value.stage === "string" ? { stage: value.stage } : {}),
    ...(typeof value.requestedProvider === "string" ? { requestedProvider: value.requestedProvider } : {}),
    ...(typeof value.requestedModelId === "string" ? { requestedModelId: value.requestedModelId } : {}),
    ...(typeof value.resolvedProvider === "string" ? { resolvedProvider: value.resolvedProvider } : {}),
    ...(typeof value.resolvedModelId === "string" ? { resolvedModelId: value.resolvedModelId } : {}),
    ...(typeof value.promptVersion === "string" ? { promptVersion: value.promptVersion } : {}),
    ...(typeof value.promptSha256 === "string" ? { promptSha256: value.promptSha256 } : {}),
    ...(typeof value.promptTemplateSha256 === "string" ? { promptTemplateSha256: value.promptTemplateSha256 } : {}),
    ...(typeof value.promptRelativePath === "string" ? { promptRelativePath: value.promptRelativePath } : {}),
    ...(typeof value.responseSha256 === "string" ? { responseSha256: value.responseSha256 } : {}),
    ...(typeof value.responseRelativePath === "string" ? { responseRelativePath: value.responseRelativePath } : {}),
    ...(typeof value.stopReason === "string" ? { stopReason: value.stopReason } : {}),
    ...(value.usageStatus === "recorded" || value.usageStatus === "unknown" ? { usageStatus: value.usageStatus } : {}),
    ...(typeof value.partialResponse === "boolean" ? { partialResponse: value.partialResponse } : {}),
    ...(typeof value.generationUnitId === "string" ? { generationUnitId: value.generationUnitId } : {}),
    ...(typeof value.inputManifestRelativePath === "string" ? { inputManifestRelativePath: value.inputManifestRelativePath } : {}),
    ...(typeof value.inputFingerprint === "string" ? { inputFingerprint: value.inputFingerprint } : {}),
    ...(typeof value.cacheRetention === "string" ? { cacheRetention: value.cacheRetention } : {}),
    ...(typeof value.startedAt === "string" ? { startedAt: value.startedAt } : {}),
    ...(typeof value.completedAt === "string" ? { completedAt: value.completedAt } : {}),
    ...(typeof value.errorCode === "string" ? { errorCode: value.errorCode } : {}),
    ...(typeof value.maxTokens === "number" ? { maxTokens: value.maxTokens } : {}),
    ...(isRecord(value.modelBudget) ? { modelBudget: value.modelBudget as ShortTaskModelTraceInput["modelBudget"] } : {}),
    ...(typeof value.timeoutMs === "number" ? { timeoutMs: value.timeoutMs } : {}),
    ...(typeof value.maxRetries === "number" ? { maxRetries: value.maxRetries } : {}),
    ...(typeof value.toolsExposed === "number" ? { toolsExposed: value.toolsExposed } : {}),
    ...(typeof value.agentPolicyVersion === "string" ? { agentPolicyVersion: value.agentPolicyVersion } : {}),
    ...(typeof value.agentInstructionsPath === "string" ? { agentInstructionsPath: value.agentInstructionsPath } : {}),
    ...(typeof value.agentInstructionsSha256 === "string" ? { agentInstructionsSha256: value.agentInstructionsSha256 } : {}),
    ...(typeof value.toolPolicyFingerprint === "string" ? { toolPolicyFingerprint: value.toolPolicyFingerprint } : {}),
    ...(typeof value.modelRounds === "number" ? { modelRounds: value.modelRounds } : {}),
    ...(Array.isArray(value.toolCalls) ? { toolCalls: value.toolCalls.filter((call): call is NonNullable<ShortTaskModelTraceInput["toolCalls"]>[number] =>
      isRecord(call) && typeof call.toolName === "string" && typeof call.callId === "string" && typeof call.isError === "boolean"
      && typeof call.argumentsSha256 === "string" && typeof call.resultSha256 === "string") } : {}),
    ...(isRecord(value.samplingParameters) ? { samplingParameters: value.samplingParameters as ShortTaskModelTraceInput["samplingParameters"] } : {}),
    ...(typeof value.thinkingLevel === "string" ? { thinkingLevel: value.thinkingLevel } : {}),
    ...(isRecord(value.usage) ? { usage: value.usage as ShortTaskModelTraceInput["usage"] } : {}),
    artifactPath,
  };
}

function collectFrom(value: unknown, artifactPath: string, output: ShortTaskTraceEntry[]): void {
  const trace = traceFrom(value, artifactPath);
  if (trace) output.push(trace);
  if (Array.isArray(value)) {
    for (const item of value) collectFrom(item, artifactPath, output);
  } else if (isRecord(value)) {
    for (const item of Object.values(value)) collectFrom(item, artifactPath, output);
  }
}

async function jsonFiles(root: string, current = root): Promise<string[]> {
  const entries = await readdir(current, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) return entry.name === "source" ? [] : jsonFiles(root, absolute);
    return entry.isFile() && entry.name.endsWith(".json") && !entry.name.endsWith(".trace.json") ? [absolute] : [];
  }));
  return nested.flat();
}

async function artifactFiles(root: string, current = root): Promise<string[]> {
  const entries = await readdir(current, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) return entry.name === "source" || entry.name === "exports" ? [] : artifactFiles(root, absolute);
    return entry.isFile() && (entry.name.endsWith(".json") || entry.name.endsWith(".md")) ? [absolute] : [];
  }));
  return nested.flat();
}

export async function writeShortTaskTraceBundle(task: ShortTaskBinding, exportVersion: string, workspaceRoot: string): Promise<{ relativePath: string; bundle: ShortTaskTraceBundle }> {
  const source = task.currentSourceSnapshotId
    ? await readShortSourceSnapshot({ workspaceRoot, taskType: task.taskType, taskId: task.taskId }).catch(() => null)
    : null;
  const traces: ShortTaskTraceEntry[] = [];
  const versions: CostVersion[] = [];
  const unreadableTracePaths: string[] = [];
  for (const absolute of await jsonFiles(task.taskRoot)) {
    const relative = path.relative(task.taskRoot, absolute).replaceAll("\\", "/");
    const text = await readShortTaskText(task, relative);
    let value: unknown;
    try { value = JSON.parse(text); } catch { unreadableTracePaths.push(relative); continue; }
    if (relative.startsWith("traces/") && !traceFrom(value, relative)) unreadableTracePaths.push(relative);
    if (value !== null) collectFrom(value, relative, traces);
    if (relative.startsWith("drafts/") && isRecord(value) && typeof value.draftVersion === "string" && typeof value.sourceSnapshotId === "string") {
      const nested: ShortTaskTraceEntry[] = [];
      collectFrom(value, relative, nested);
      const parentDraftVersion = isRecord(value.revision) && typeof value.revision.previousDraftVersion === "string"
        ? value.revision.previousDraftVersion
        : isRecord(value.model) && typeof value.model.parentDraftVersion === "string" ? value.model.parentDraftVersion : undefined;
      versions.push({ draftVersion: value.draftVersion, sourceSnapshotId: value.sourceSnapshotId,
        planVersion: String(value.planVersion ?? value.contractVersion ?? ""),
        ...(parentDraftVersion ? { parentDraftVersion } : {}),
        attemptIds: nested.flatMap((trace) => trace.attemptId ? [trace.attemptId] : []),
      });
    }
  }
  const byAttempt = new Map<string, ShortTaskTraceEntry>();
  for (const trace of traces) {
    const previous = byAttempt.get(trace.attemptId!);
    if (!previous || previous.status === "started" || trace.artifactPath.startsWith("traces/")) byAttempt.set(trace.attemptId!, trace);
  }
  const deduplicatedTraces = [...byAttempt.values()].sort((left, right) => (left.startedAt ?? "").localeCompare(right.startedAt ?? "") || left.attemptId!.localeCompare(right.attemptId!));
  const versionCosts = buildShortVersionCosts(deduplicatedTraces, versions, task.currentArtifacts.draft);
  if (unreadableTracePaths.length) versionCosts.attributionComplete = false;
  const bundle: ShortTaskTraceBundle = {
    schemaVersion: "short-task-trace-bundle-v1",
    taskId: task.taskId,
    taskType: task.taskType,
    exportVersion,
    bindings: {
      sourceSnapshotId: task.currentSourceSnapshotId,
      sourceSha256: source?.normalizedSha256 ?? null,
      planVersion: task.currentArtifacts.plan,
      draftVersion: task.currentArtifacts.draft,
      reviewVersion: task.currentArtifacts.review,
    },
    artifacts: await Promise.all((await artifactFiles(task.taskRoot)).map(async (absolute) => ({
      path: path.relative(task.taskRoot, absolute).replaceAll("\\", "/"),
      sha256: createHash("sha256").update(await readFile(absolute)).digest("hex"),
    }))),
    traces: deduplicatedTraces,
    costSummary: { ...summarizeShortTaskCosts(deduplicatedTraces), ...(unreadableTracePaths.length ? { unreadableTracePaths: unreadableTracePaths.sort() } : {}) },
    versionCosts,
    generatedAt: new Date().toISOString(),
  };
  const relativePath = `exports/${exportVersion}.trace.json`;
  await writeShortTaskFileAtomic(task, relativePath, `${JSON.stringify(bundle, null, 2)}\n`);
  return { relativePath, bundle };
}
