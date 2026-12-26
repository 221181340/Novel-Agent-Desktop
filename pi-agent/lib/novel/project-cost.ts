import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { findNovelProjectManifest } from "./project-index.ts";
import { novelBindingMatchesSessionCwd, readNovelSessionBindings } from "./session-bindings.ts";
import { hasReportedModelUsage, summarizeShortTaskCosts, type ShortTaskCostTrace } from "./short-task-trace.ts";

interface CostDiagnostic { code: string; sessionId?: string; entryId?: string; line?: number }
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const samePath = (left: string, right: string) => novelBindingMatchesSessionCwd({ workspaceRoot: left }, right);
export interface NovelCostTarget { kind: "review" | "export"; id: string }
interface AcceptedCostSnapshot {
  schemaVersion: "novel-accepted-cost-v1"; snapshotId: string; projectId: string;
  target: NovelCostTarget; parentSnapshotId: string | null; attemptIds: string[];
  cost: ReturnType<typeof summarizeShortTaskCosts>; coverageComplete: boolean;
  turnComplete: boolean; createdAt: string; relativePath: string;
  versions?: Array<{ chapter: number; version: number; sha256: string }>;
  costScope?: "cumulative-project-through-acceptance";
}

/** Read only real project-bound session files; source text never leaves this report. */
export async function readNovelProjectCosts(options: { workspaceRoot: string; projectId: string; agentDirectory?: string }) {
  const workspaceRoot = await realpath(options.workspaceRoot);
  const project = await findNovelProjectManifest(path.join(workspaceRoot, "novel-projects"), options.projectId);
  if (!project) throw new Error("Novel project cost binding is invalid");
  const agentDirectory = path.resolve(options.agentDirectory ?? getAgentDir());
  const diagnostics: CostDiagnostic[] = [];
  // The ordinary bindings reader is deliberately forgiving for UI startup; cost audit cannot silently use {} on corruption.
  try {
    const raw: unknown = JSON.parse(await readFile(path.join(agentDirectory, "novel-session-bindings.json"), "utf8"));
    if (!record(raw) || raw.schemaVersion !== 1 || !record(raw.bindings)) diagnostics.push({ code: "INVALID_BINDING_REGISTRY" });
  } catch { diagnostics.push({ code: "UNAVAILABLE_BINDING_REGISTRY" }); }
  const bindings = await readNovelSessionBindings(agentDirectory);
  const selected = Object.entries(bindings).filter(([, binding]) => binding.projectId === project.projectId
    && binding.moduleType === project.moduleType && samePath(binding.workspaceRoot, workspaceRoot) && samePath(binding.projectDirectory, project.projectPath));
  const directory = path.join(agentDirectory, "sessions", `--${workspaceRoot.replace(/^[/\\]/u, "").replace(/[/\\:]/gu, "-")}--`);
  let names: string[] = [];
  if (selected.length) {
    try {
      const stat = await lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("unsafe session directory");
      names = await readdir(directory);
    } catch { diagnostics.push({ code: "UNAVAILABLE_SESSION_DIRECTORY" }); }
  }
  const traces: ShortTaskCostTrace[] = [], sessionIds: string[] = [];
  const seen = new Map<string, Set<string>>();
  for (const [sessionId, binding] of selected) {
    const matches = names.filter(name => name.endsWith(`_${sessionId}.jsonl`));
    if (matches.length !== 1) { diagnostics.push({ code: matches.length ? "AMBIGUOUS_SESSION_FILE" : "MISSING_SESSION_FILE", sessionId }); continue; }
    const file = path.join(directory, matches[0]!);
    let lines: string[];
    try {
      const stat = await lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || path.dirname(await realpath(file)).toLocaleLowerCase("en-US") !== (await realpath(directory)).toLocaleLowerCase("en-US")) throw new Error("unsafe session file");
      lines = (await readFile(file, "utf8")).split(/\r?\n/u).filter(Boolean);
      const header: unknown = JSON.parse(lines[0] ?? "");
      if (!record(header) || header.type !== "session" || header.id !== sessionId || typeof header.cwd !== "string" || !novelBindingMatchesSessionCwd(binding, header.cwd)) {
        diagnostics.push({ code: "SESSION_HEADER_BINDING_MISMATCH", sessionId }); continue;
      }
    } catch { diagnostics.push({ code: "UNREADABLE_SESSION_FILE", sessionId }); continue; }
    sessionIds.push(sessionId);
    for (let index = 1; index < lines.length; index++) {
      let entry: unknown;
      try { entry = JSON.parse(lines[index]!); }
      catch { diagnostics.push({ code: "MALFORMED_SESSION_RECORD", sessionId, line: index + 1 }); continue; }
      if (!record(entry)) { diagnostics.push({ code: "INVALID_SESSION_RECORD", sessionId, line: index + 1 }); continue; }
      let message: Record<string, unknown>, stage = "outer-assistant";
      if (entry.type === "compaction" || entry.type === "branch_summary") {
        stage = entry.type;
        message = { role: "assistant", summaryKind: entry.type, content: entry.summary, usage: entry.usage, timestamp: entry.timestamp, stopReason: "stop" };
      } else if (entry.type === "message") {
        if (!record(entry.message)) { diagnostics.push({ code: "INVALID_MESSAGE_RECORD", sessionId, line: index + 1 }); continue; }
        message = entry.message;
        if (message.role === "toolResult" && typeof message.toolName === "string" && record(message.usage)
          && !["prepare_novel_prose_input", "generate_novel_prose", "revise_novel_prose"].includes(message.toolName)) {
          stage = `external-tool:${message.toolName}`;
          message = { ...message, stopReason: message.isError === true ? "error" : "stop" };
        } else if (message.role !== "assistant") continue;
      } else continue;
      const entryId = typeof entry.id === "string" && entry.id ? entry.id : `${sessionId}:line-${index + 1}`;
      if (typeof entry.id !== "string" || !entry.id) diagnostics.push({ code: "MISSING_ATTEMPT_ID", sessionId, entryId });
      const fingerprint = createHash("sha256").update(JSON.stringify(message)).digest("hex");
      const identities = seen.get(entryId) ?? new Set<string>();
      if (identities.has(fingerprint)) continue;
      if (identities.size) diagnostics.push({ code: "CONFLICTING_ATTEMPT_ID", sessionId, entryId });
      identities.add(fingerprint); seen.set(entryId, identities);
      const raw = record(message.usage) && hasReportedModelUsage(message.usage, ["error", "aborted", "length"].includes(String(message.stopReason))) ? message.usage : null;
      const cost = raw && record(raw.cost) && number(raw.cost.total) ? raw.cost.total : null;
      const usage = raw ? { input: number(raw.input) ? raw.input : undefined, output: number(raw.output) ? raw.output : undefined,
        cacheRead: number(raw.cacheRead) ? raw.cacheRead : undefined, cacheWrite: number(raw.cacheWrite) ? raw.cacheWrite : undefined, cost } : undefined;
      traces.push({ provider: typeof message.provider === "string" ? message.provider : "unknown", modelId: typeof message.model === "string" ? message.model : "unknown",
        attemptId: `outer:${entryId}:${fingerprint}`, artifactPath: `session:${sessionId}:${entryId}`, stage,
        status: ["error", "aborted", "length"].includes(String(message.stopReason)) ? "failed" : "successful",
        stopReason: String(message.stopReason ?? "unknown"), usageStatus: usage ? "recorded" : "unknown", ...(usage ? { usage } : {}),
        ...(typeof entry.timestamp === "string" ? { startedAt: entry.timestamp } : {}) });
    }
  }
  const outerSessionCost = summarizeShortTaskCosts(traces);
  const controlled: ShortTaskCostTrace[] = [];
  for (const relative of ["state/prose-inputs", "state/prose-revisions"]) {
    const folder = path.join(project.projectPath, relative);
    let files: string[];
    try {
      const state = await lstat(folder);
      if (!state.isDirectory() || state.isSymbolicLink() || !path.relative(project.projectPath, await realpath(folder)).startsWith(`state${path.sep}`)) throw new Error("unsafe trace folder");
      files = await readdir(folder);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") continue;
      diagnostics.push({ code: "UNREADABLE_CONTROLLED_TRACES", entryId: relative }); continue;
    }
    for (const file of files.filter(name => name.endsWith("-trace.json"))) {
      const artifactPath = `${relative}/${file}`;
      try {
        const absolute = path.join(folder, file), state = await lstat(absolute);
        if (!state.isFile() || state.isSymbolicLink() || !samePath(path.dirname(await realpath(absolute)), await realpath(folder))) throw new Error("unsafe trace file");
        const value: unknown = JSON.parse(await readFile(absolute, "utf8"));
        if (!record(value) || typeof value.attemptId !== "string") throw new Error("invalid trace");
        const raw = record(value.usage) && hasReportedModelUsage(value.usage, value.status === "failed" || value.status === "incomplete" || ["error", "aborted", "length"].includes(String(value.stopReason))) ? value.usage : null;
        const usage = raw ? { input: number(raw.input) ? raw.input : undefined, output: number(raw.output) ? raw.output : undefined,
          cacheRead: number(raw.cacheRead) ? raw.cacheRead : undefined, cacheWrite: number(raw.cacheWrite) ? raw.cacheWrite : undefined,
          cost: record(raw.cost) && number(raw.cost.total) ? raw.cost.total : number(raw.cost) ? raw.cost : null } : undefined;
        const requested = typeof value.requestedModel === "string" ? value.requestedModel : "unknown/unknown";
        controlled.push({ provider: requested.split("/")[0]!, modelId: typeof value.actualModel === "string" ? value.actualModel : requested.slice(requested.indexOf("/") + 1),
          attemptId: `controlled:${value.attemptId}`, artifactPath,
          status: value.status === "started" ? "started" : value.status === "failed" || value.status === "incomplete" || ["error", "aborted", "length"].includes(String(value.stopReason)) || typeof value.errorCode === "string" ? "failed" : "successful",
          stage: typeof value.stage === "string" ? value.stage : "unknown", usageStatus: usage ? "recorded" : "unknown", ...(usage ? { usage } : {}),
          ...(typeof value.startedAt === "string" ? { startedAt: value.startedAt } : {}),
          ...(typeof value.stopReason === "string" ? { stopReason: value.stopReason } : {}) });
      } catch { diagnostics.push({ code: "UNREADABLE_CONTROLLED_TRACE", entryId: artifactPath }); }
    }
  }
  const controlledCost = summarizeShortTaskCosts(controlled);
  const totalCost = summarizeShortTaskCosts([...traces, ...controlled]);
  const snapshots: AcceptedCostSnapshot[] = [];
  const snapshotRoot = path.join(project.projectPath, "state", "prose-costs");
  try {
    const state = await lstat(snapshotRoot);
    if (state.isSymbolicLink() || !state.isDirectory()) throw new Error("unsafe cost snapshot directory");
    for (const name of await readdir(snapshotRoot)) {
      if (!/^cost-[\dT-]+-[a-f0-9-]{36}\.json$/u.test(name)) continue;
      const file = path.join(snapshotRoot, name);
      if ((await lstat(file)).isSymbolicLink()) throw new Error("unsafe cost snapshot");
      const value: unknown = JSON.parse(await readFile(file, "utf8"));
      const snapshotCost = record(value) && record(value.cost) ? value.cost : null;
      if (!record(value) || value.schemaVersion !== "novel-accepted-cost-v1" || value.projectId !== project.projectId
        || !record(value.target) || !["review", "export"].includes(String(value.target.kind)) || !snapshotCost
        || !Array.isArray(value.attemptIds) || value.attemptIds.some(item => typeof item !== "string")
        || typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt))
        || typeof value.snapshotId !== "string" || !/^[a-f0-9-]{36}$/u.test(value.snapshotId)
        || typeof value.target.id !== "string" || !/^[a-f0-9-]{36}$/u.test(value.target.id)
        || value.relativePath !== `state/prose-costs/${name}` || typeof value.turnComplete !== "boolean" || typeof value.coverageComplete !== "boolean"
        || Object.entries(summarizeShortTaskCosts([])).some(([key, example]) => typeof example === "number" ? !number(snapshotCost[key]) : snapshotCost[key] !== example)) throw new Error("invalid cost snapshot");
      if (value.versions !== undefined && (!Array.isArray(value.versions) || value.versions.some(item => !record(item) || !Number.isSafeInteger(item.chapter) || Number(item.chapter) < 1
        || !Number.isSafeInteger(item.version) || Number(item.version) < 0 || typeof item.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(item.sha256)))) throw new Error("invalid accepted version binding");
      snapshots.push(value as unknown as AcceptedCostSnapshot);
    }
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) diagnostics.push({ code: "UNREADABLE_ACCEPTED_COST_SNAPSHOT" });
  }
  snapshots.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const accepted = new Map<string, AcceptedCostSnapshot>();
  for (const snapshot of snapshots) {
    const key = `${snapshot.target.kind}:${snapshot.target.id}`, previous = accepted.get(key);
    if (!previous || !previous.turnComplete || snapshot.turnComplete) accepted.set(key, snapshot);
  }
  return { schemaVersion: "novel-project-cost-v1", projectId: project.projectId, moduleType: project.moduleType,
    sessionIds, outerSessionCost, controlledCost, totalCost, diagnostics, traces: [...traces, ...controlled], generatedAt: new Date().toISOString(),
    acceptedVersions: [...accepted.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), costBasis: "SDK-reported estimate, not a provider invoice",
    coverageComplete: diagnostics.length === 0 && totalCost.usageUnknownAttemptCount === 0 && totalCost.costUnknownAttemptCount === 0,
    coverage: "project-bound outer planning/editor sessions plus controlled learning/prose/revision attempts; tool results are not charged again" };
}

/** Called after controlled acceptance/export, and again at agent_end to include the final assistant response. */
export async function persistNovelAcceptedCosts(options: { workspaceRoot: string; projectId: string; agentDirectory?: string }, target: NovelCostTarget, turnComplete = false) {
  if (!/^[a-f0-9-]{36}$/u.test(target.id)) throw new Error("Invalid accepted cost target");
  const project = await findNovelProjectManifest(path.join(options.workspaceRoot, "novel-projects"), options.projectId);
  if (!project) throw new Error("Invalid project cost binding");
  const relative = target.kind === "review" ? `state/prose-revisions/accept-${target.id}.json` : `exports/full-text-${target.id}.json`;
  const file = path.join(project.projectPath, relative);
  const canonical = await realpath(file);
  const rel = path.relative(project.projectPath, canonical);
  if (rel.startsWith("..") || path.isAbsolute(rel) || (await lstat(file)).isSymbolicLink()) throw new Error("Unsafe accepted cost binding");
  const artifact: unknown = JSON.parse(await readFile(canonical, "utf8"));
  if (!record(artifact) || (target.kind === "review" ? artifact.reviewId !== target.id || !record(artifact.binding) || artifact.binding.projectId !== project.projectId : artifact.exportId !== target.id)) throw new Error("Accepted cost target mismatch");
  const rawVersions = target.kind === "review" ? [artifact.binding] : Array.isArray(artifact.chapters) ? artifact.chapters : [];
  const versions = rawVersions.flatMap(value => record(value) && Number.isSafeInteger(value.chapter) && Number(value.chapter) > 0
    && Number.isSafeInteger(value.version) && Number(value.version) >= 0 && typeof value.sha256 === "string" && /^[a-f0-9]{64}$/u.test(value.sha256)
    ? [{ chapter: Number(value.chapter), version: Number(value.version), sha256: value.sha256 }] : []);
  const report = await readNovelProjectCosts(options);
  const folder = path.join(project.projectPath, "state", "prose-costs");
  await mkdir(folder, { recursive: true });
  const folderRel = path.relative(project.projectPath, await realpath(folder));
  if (folderRel.startsWith("..") || path.isAbsolute(folderRel) || (await lstat(folder)).isSymbolicLink()) throw new Error("Unsafe cost snapshot path");
  const snapshotId = randomUUID(), createdAt = new Date().toISOString();
  const relativePath = `state/prose-costs/cost-${createdAt.replace(/[^\dT-]/gu, "-")}-${snapshotId}.json`;
  const previous = report.acceptedVersions.at(-1);
  const snapshot: AcceptedCostSnapshot = { schemaVersion: "novel-accepted-cost-v1", snapshotId, projectId: project.projectId, target,
    parentSnapshotId: previous?.snapshotId ?? null, attemptIds: [...new Set(report.traces.map(trace => trace.attemptId!))].sort(),
    versions, costScope: "cumulative-project-through-acceptance",
    cost: report.totalCost, coverageComplete: report.coverageComplete && versions.length > 0, turnComplete, createdAt, relativePath };
  await writeFile(path.join(project.projectPath, relativePath), JSON.stringify(snapshot, null, 2), { flag: "wx", mode: 0o600 });
  return snapshot;
}
