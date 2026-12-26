import {
  SessionManager,
  sessionEntryToContextMessages,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import type { SessionEntry, SessionInfo, SessionContext, SessionTreeNode, AgentMessage, SessionHeader } from "./types.ts";
import type { SessionEntry as PiSessionEntry, SessionInfo as PiSessionInfo } from "@earendil-works/pi-coding-agent";
import { normalizeToolCalls } from "./normalize.ts";
import { resolveSessionParent, sessionPathKey } from "./session-relations.ts";
import { readFile, readdir, stat } from "fs/promises";
import { createReadStream } from "fs";
import { join, resolve } from "path";
import { createInterface } from "readline";
import {
  cacheSessionPathEntry,
  createSessionPathCacheState,
  getCachedSessionPath,
  invalidateSessionPathEntry,
  markSessionPathMiss,
  type SessionPathCacheState,
} from "./session-path-cache.ts";
import {
  novelBindingMatchesSessionCwd,
  readNovelSessionBindings,
} from "./novel/session-bindings.ts";

export { getAgentDir };

// ============================================================================
// Session path cache: sessionId → absolute file path
// Stored in globalThis for hot-reload safety
// Positive + short-TTL negative cache (see session-path-cache.ts)
// ============================================================================
declare global {
  var __piSessionPathCacheState: SessionPathCacheState | undefined;
}

function getPathCacheState(): SessionPathCacheState {
  if (!globalThis.__piSessionPathCacheState) {
    globalThis.__piSessionPathCacheState = createSessionPathCacheState();
  }
  return globalThis.__piSessionPathCacheState;
}

function getPathCache(): Map<string, string> {
  return getPathCacheState().paths;
}

export function getSessionsDir(): string {
  return `${getAgentDir()}/sessions`;
}

async function decorateSessions(piSessions: PiSessionInfo[]): Promise<SessionInfo[]> {
  const novelBindings = await readNovelSessionBindings();
  const pathToId = new Map<string, string>();
  for (const s of piSessions) pathToId.set(sessionPathKey(s.path), s.id);

  const parents = new Map<string, Promise<string | undefined>>();
  for (const s of piSessions) {
    if (s.parentSessionPath && !parents.has(s.parentSessionPath)) {
      parents.set(s.parentSessionPath, resolveSessionParent(s.parentSessionPath));
    }
  }
  const resolvedParents = new Map(await Promise.all(
    [...parents].map(async ([key, value]) => [key, await value] as const),
  ));

  const state = getPathCacheState();
  return piSessions.map((s) => {
    // Populate path cache so resolveSessionPath works without a full scan
    cacheSessionPathEntry(state, s.id, s.path);
    const leafEntryId =
      typeof s === "object" && s !== null && "leafEntryId" in s && typeof s.leafEntryId === "string"
        ? s.leafEntryId
        : undefined;
    const candidateBinding = novelBindings[s.id];
    const binding = novelBindingMatchesSessionCwd(candidateBinding, s.cwd)
      ? candidateBinding
      : undefined;
    return {
      path: s.path,
      id: s.id,
      cwd: s.cwd,
      name: s.name,
      created: s.created instanceof Date ? s.created.toISOString() : String(s.created),
      modified: s.modified instanceof Date ? s.modified.toISOString() : String(s.modified),
      messageCount: s.messageCount,
      firstMessage: s.firstMessage || "(no messages)",
      parentSessionId: s.parentSessionPath && resolvedParents.get(s.parentSessionPath)
        ? pathToId.get(sessionPathKey(resolvedParents.get(s.parentSessionPath)!)) : undefined,
      leafEntryId,
      ...(binding ? {
        projectId: binding.projectId,
        moduleType: binding.moduleType,
        projectWorkspaceRoot: binding.workspaceRoot,
        projectDirectory: binding.projectDirectory,
      } : {}),
    };
  });
}

export async function listAllSessions(): Promise<SessionInfo[]> {
  return decorateSessions(await SessionManager.listAll());
}

/** List only one working directory, avoiding an app-wide session scan. */
export async function listSessionsForCwd(cwd: string): Promise<SessionInfo[]> {
  return decorateSessions(await SessionManager.list(cwd));
}

function sessionMessageText(message: unknown): string {
  if (!message || typeof message !== "object" || !("content" in message)) return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is { type: "text"; text: string } => (
      Boolean(block)
      && typeof block === "object"
      && (block as { type?: unknown }).type === "text"
      && typeof (block as { text?: unknown }).text === "string"
    ))
    .map((block) => block.text)
    .join(" ");
}

async function summarizeSessionFile(filePath: string): Promise<PiSessionInfo | null> {
  try {
    const fileStat = await stat(filePath);
    let header: SessionHeader | null = null;
    let messageCount = 0;
    let firstMessage = "";
    let name: string | undefined;
    let leafEntryId: string | undefined;
    let lastActivityTime: number | undefined;
    const allMessages: string[] = [];
    const lines = createInterface({
      input: createReadStream(filePath, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });

    for await (const line of lines) {
      let entry: SessionHeader | PiSessionEntry;
      try {
        entry = JSON.parse(line) as SessionHeader | PiSessionEntry;
      } catch {
        continue;
      }
      if (!header) {
        if (entry.type !== "session") return null;
        header = entry as SessionHeader;
        continue;
      }
      if (entry.type === "session_info") {
        name = entry.name?.trim() || undefined;
      }
      if ("id" in entry && typeof entry.id === "string") leafEntryId = entry.id;
      if (entry.type !== "message") continue;
      messageCount += 1;
      const message = entry.message as unknown as { role?: unknown; content?: unknown; timestamp?: unknown };
      if (message.role !== "user" && message.role !== "assistant") continue;
      const messageTime = typeof message.timestamp === "number"
        ? message.timestamp
        : new Date(entry.timestamp).getTime();
      if (!Number.isNaN(messageTime)) lastActivityTime = Math.max(lastActivityTime ?? 0, messageTime);
      const text = sessionMessageText(message);
      if (!text) continue;
      allMessages.push(text);
      if (!firstMessage && message.role === "user") firstMessage = text;
    }

    if (!header) return null;

    const headerTime = new Date(header.timestamp).getTime();
    const modified = typeof lastActivityTime === "number" && lastActivityTime > 0
      ? new Date(lastActivityTime)
      : !Number.isNaN(headerTime)
        ? new Date(headerTime)
        : fileStat.mtime;
    return {
      path: filePath,
      id: header.id,
      cwd: typeof header.cwd === "string" ? header.cwd : "",
      name,
      parentSessionPath: header.parentSession,
      created: new Date(header.timestamp),
      modified,
      messageCount,
      firstMessage: firstMessage || "(no messages)",
      allMessagesText: allMessages.join(" "),
      leafEntryId,
    } as PiSessionInfo;
  } catch {
    return null;
  }
}

/**
 * Load only the sessions named by bindings instead of parsing every JSONL file
 * in the workspace. Directory enumeration is cheap; JSONL parsing is limited to
 * the small set that the caller will actually render.
 */
export async function listSessionsByIdsForCwd(
  cwd: string,
  sessionIds: ReadonlySet<string>,
  sessionDir = join(
    resolve(getAgentDir()),
    "sessions",
    `--${resolve(cwd).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`,
  ),
): Promise<SessionInfo[]> {
  if (sessionIds.size === 0) return [];
  let fileNames: string[];
  try {
    fileNames = await readdir(sessionDir);
  } catch {
    return [];
  }
  const matchingPaths = fileNames
    .filter((fileName) => fileName.endsWith(".jsonl"))
    .filter((fileName) => Array.from(sessionIds).some((id) => fileName.endsWith(`_${id}.jsonl`)))
    .map((fileName) => join(sessionDir, fileName));
  const summaries = (await Promise.all(matchingPaths.map(summarizeSessionFile)))
    .filter((session): session is PiSessionInfo => session !== null)
    .filter((session) => sessionIds.has(session.id))
    .sort((a, b) => b.modified.getTime() - a.modified.getTime());
  return decorateSessions(summaries);
}

export async function resolveSessionPath(sessionId: string): Promise<string | null> {
  const state = getPathCacheState();
  const cached = getCachedSessionPath(state, sessionId);
  if (cached.hit) return cached.path;

  // A negative entry can go stale within its TTL: the session file may have
  // been created right after the miss was recorded (先查后建 — a fork/clone
  // registering a brand-new id), which would hide the now-existing session
  // from real requests → false 404. If a live RPC wrapper exists for this id,
  // the file is guaranteed to exist (startRpcSession opened it), so drop the
  // stale negative and fall through to a re-scan instead of returning null.
  if (cached.negative) {
    if (!getLiveRpcSession(sessionId)) return null;
    state.misses.delete(sessionId);
  }

  // Cache miss: scan all sessions to populate cache, then retry
  await listAllSessions();
  const after = getPathCache().get(sessionId) ?? null;
  if (!after) markSessionPathMiss(state, sessionId);
  else state.misses.delete(sessionId);
  return after;
}

/** Live RPC wrappers are stored on globalThis by lib/rpc-manager.ts (HMR-safe). */
type LiveRpcSession = { isAlive(): boolean };

function getLiveRpcSession(sessionId: string): LiveRpcSession | undefined {
  const registry = (globalThis as { __piSessions?: Map<string, LiveRpcSession> }).__piSessions;
  const session = registry?.get(sessionId);
  return session?.isAlive() ? session : undefined;
}

export function cacheSessionPath(sessionId: string, filePath: string): void {
  cacheSessionPathEntry(getPathCacheState(), sessionId, filePath);
}

export function invalidateSessionPathCache(sessionId: string): void {
  invalidateSessionPathEntry(getPathCacheState(), sessionId);
}

export function readFirstLineAsync(filePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    const stream = createReadStream(filePath, { encoding: "utf8", highWaterMark: 4096 });
    let buffer = "";
    let resolved = false;

    stream.on("data", (chunk: Uint8Array | string) => {
      buffer += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      const idx = buffer.indexOf("\n");
      if (idx !== -1) {
        resolved = true;
        resolve(buffer.slice(0, idx));
        stream.destroy();
      }
    });

    stream.on("end", () => {
      if (!resolved) {
        resolve(buffer || null);
      }
    });

    stream.on("error", (err) => {
      console.error("Error reading first line from", filePath, err);
      if (!resolved) {
        resolve(null);
      }
    });
  });
}

export function buildTree(entries: SessionEntry[]): SessionTreeNode[] {
  const nodeMap = new Map<string, SessionTreeNode>();
  const labelsById = new Map<string, string>();

  for (const entry of entries) {
    if (entry.type === "label") {
      const l = entry as { type: "label"; targetId: string; label?: string };
      if (l.label) labelsById.set(l.targetId, l.label);
      else labelsById.delete(l.targetId);
    }
  }

  const roots: SessionTreeNode[] = [];
  for (const entry of entries) {
    nodeMap.set(entry.id, { entry, children: [], label: labelsById.get(entry.id) });
  }
  for (const entry of entries) {
    const node = nodeMap.get(entry.id)!;
    if (!entry.parentId) {
      roots.push(node);
    } else {
      const parent = nodeMap.get(entry.parentId);
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
  }

  const stack = [...roots];
  while (stack.length > 0) {
    const node = stack.pop()!;
    node.children.sort((a, b) => new Date(a.entry.timestamp).getTime() - new Date(b.entry.timestamp).getTime());
    stack.push(...node.children);
  }
  return roots;
}

/** Full chat history on the selected branch, independent of model compaction
 * and context edits. Never use this transcript as model input. */
export function buildSessionTranscript(entries: SessionEntry[], leafId?: string | null): SessionContext {
  const byId = new Map<string, SessionEntry>();
  for (const e of entries) byId.set(e.id, e);
  const branch: SessionEntry[] = [];
  const visited = new Set<string>();
  let entry = leafId === null ? undefined : (leafId ? byId.get(leafId) : undefined) ?? entries.at(-1);
  while (entry && !visited.has(entry.id)) {
    visited.add(entry.id);
    branch.push(entry);
    entry = entry.parentId ? byId.get(entry.parentId) : undefined;
  }
  branch.reverse();

  const messages: AgentMessage[] = [];
  const entryIds: string[] = [];
  let thinkingLevel = "off";
  let model: SessionContext["model"] = null;
  for (const item of branch) {
    if (item.type === "thinking_level_change") thinkingLevel = item.thinkingLevel;
    else if (item.type === "model_change") model = { provider: item.provider, modelId: item.modelId };
    else if (item.type === "message" && item.message.role === "assistant") {
      model = { provider: item.message.provider, modelId: item.message.model };
    }
    if (item.type !== "message" && item.type !== "custom_message") continue;
    for (const message of sessionEntryToContextMessages(item as unknown as PiSessionEntry)) {
      // System checkpoints and summaries belong to model context, not chat rows.
      if (!["user", "assistant", "toolResult", "custom"].includes(message.role)) continue;
      messages.push(normalizeToolCalls(message as AgentMessage));
      entryIds.push(item.id);
    }
  }
  return { messages, entryIds, thinkingLevel, model };
}

export function getLeafId(entries: SessionEntry[]): string | null {
  if (entries.length === 0) return null;
  return entries[entries.length - 1].id;
}

export async function getSessionEntriesAsync(filePath: string): Promise<SessionEntry[]> {
  const content = await readFile(filePath, "utf8");
  const lines = content.split("\n");
  const entries: SessionEntry[] = [];
  for (const line of lines) {
    if (line.trim()) {
      try {
        entries.push(JSON.parse(line) as SessionEntry);
      } catch (err) {
        console.error("Failed to parse JSONL line:", line, err);
      }
    }
  }
  return entries;
}

export async function getHeaderAsync(filePath: string): Promise<SessionHeader | null> {
  try {
    const firstLine = await readFirstLineAsync(filePath);
    if (firstLine && firstLine.trim()) {
      const header = JSON.parse(firstLine);
      if (header.type === "session") {
        return header as SessionHeader;
      }
    }
  } catch (err) {
    console.error("Failed to read header asynchronously:", err);
  }
  return null;
}

export function getSessionName(entries: SessionEntry[]): string | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].type === "session_info") {
      return (entries[i] as { name?: string }).name;
    }
  }
  return undefined;
}



