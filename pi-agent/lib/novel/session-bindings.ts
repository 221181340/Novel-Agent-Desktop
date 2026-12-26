import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

import type { NovelModuleType } from "./project-types.ts";

export interface NovelSessionBinding {
  projectId: string;
  moduleType: NovelModuleType;
  workspaceRoot: string;
  projectDirectory: string;
  boundAt: string;
}

type NovelSessionBindings = Record<string, NovelSessionBinding>;

const STORE_FILE = "novel-session-bindings.json";
const queues = new Map<string, Promise<void>>();

function storePath(storeDirectory = getAgentDir()): string {
  return path.join(path.resolve(storeDirectory), STORE_FILE);
}

function validBinding(value: unknown): value is NovelSessionBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<NovelSessionBinding>;
  return typeof item.projectId === "string" && item.projectId.length > 0
    && (item.moduleType === "long-fiction" || item.moduleType === "short-fiction")
    && typeof item.workspaceRoot === "string" && path.isAbsolute(item.workspaceRoot)
    && typeof item.projectDirectory === "string" && path.isAbsolute(item.projectDirectory)
    && typeof item.boundAt === "string" && Number.isFinite(Date.parse(item.boundAt));
}

/**
 * A novel binding is only usable for a session whose persisted header points
 * at the same workspace root.  Session ids are globally unique but their
 * binding file is separate from the JSONL header, so callers must not trust an
 * id-only match when presenting or inheriting module metadata.
 */
export function novelBindingMatchesSessionCwd(
  binding: Pick<NovelSessionBinding, "workspaceRoot"> | null | undefined,
  sessionCwd: string | null | undefined,
): boolean {
  if (!binding || typeof binding.workspaceRoot !== "string" || typeof sessionCwd !== "string") return false;
  if (!binding.workspaceRoot.trim() || !sessionCwd.trim()) return false;
  const bindingRoot = path.resolve(binding.workspaceRoot);
  const headerRoot = path.resolve(sessionCwd);
  return process.platform === "win32"
    ? bindingRoot.toLocaleLowerCase("en-US") === headerRoot.toLocaleLowerCase("en-US")
    : bindingRoot === headerRoot;
}

export async function readNovelSessionBindings(storeDirectory?: string, strict = false): Promise<NovelSessionBindings> {
  try {
    const raw = JSON.parse(await readFile(storePath(storeDirectory), "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid novel session binding registry");
    const document = raw as { schemaVersion?: unknown; bindings?: unknown };
    if (document.schemaVersion !== 1 || !document.bindings || typeof document.bindings !== "object" || Array.isArray(document.bindings)) throw new Error("Invalid novel session binding registry");
    if (strict && Object.values(document.bindings).some((binding) => !validBinding(binding))) throw new Error("Invalid novel session binding entry");
    return Object.fromEntries(Object.entries(document.bindings).filter(([, binding]) => validBinding(binding)));
  } catch (error) {
    if (strict && !(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
    return {};
  }
}

async function writeBindings(bindings: NovelSessionBindings, storeDirectory?: string): Promise<void> {
  const filePath = storePath(storeDirectory);
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify({ schemaVersion: 1, bindings }, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    await rename(temporaryPath, filePath);
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

async function mutateBindings(
  mutation: (bindings: NovelSessionBindings) => boolean,
  storeDirectory?: string,
): Promise<void> {
  const key = storePath(storeDirectory);
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const bindings = await readNovelSessionBindings(storeDirectory, true);
    if (!mutation(bindings)) return;
    await writeBindings(bindings, storeDirectory);
  });
  queues.set(key, next);
  try {
    await next;
  } finally {
    if (queues.get(key) === next) queues.delete(key);
  }
}

export async function bindNovelSession(
  sessionId: string,
  binding: Omit<NovelSessionBinding, "boundAt">,
  storeDirectory?: string,
): Promise<void> {
  if (!sessionId.trim()) throw new Error("sessionId is required");
  const value: NovelSessionBinding = { ...binding, boundAt: new Date().toISOString() };
  if (!validBinding(value)) throw new Error("Novel session binding is invalid");
  await mutateBindings((bindings) => {
    bindings[sessionId] = value;
    return true;
  }, storeDirectory);
}

export async function removeNovelSessionBinding(sessionId: string, storeDirectory?: string): Promise<void> {
  await mutateBindings((bindings) => {
    if (!(sessionId in bindings)) return false;
    delete bindings[sessionId];
    return true;
  }, storeDirectory);
}

export async function removeNovelProjectBindings(
  projectId: string,
  moduleType: NovelModuleType,
  workspaceRoot: string,
  storeDirectory?: string,
): Promise<void> {
  const normalizedRoot = path.resolve(workspaceRoot);
  const rootsEqual = (left: string, right: string): boolean => {
    const normalizedLeft = path.resolve(left);
    const normalizedRight = path.resolve(right);
    return process.platform === "win32"
      ? normalizedLeft.toLocaleLowerCase("en-US") === normalizedRight.toLocaleLowerCase("en-US")
      : normalizedLeft === normalizedRight;
  };
  await mutateBindings((bindings) => {
    let changed = false;
    for (const [sessionId, binding] of Object.entries(bindings)) {
      if (
        binding.projectId === projectId
        && binding.moduleType === moduleType
        && rootsEqual(binding.workspaceRoot, normalizedRoot)
      ) {
        delete bindings[sessionId];
        changed = true;
      }
    }
    return changed;
  }, storeDirectory);
}

export async function inheritNovelSessionBinding(sourceId: string, targetId: string, storeDirectory?: string): Promise<void> {
  await mutateBindings((bindings) => {
    const source = bindings[sourceId];
    if (!source) return false;
    bindings[targetId] = { ...source, boundAt: new Date().toISOString() };
    return true;
  }, storeDirectory);
}
