import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import {
  emptyShortTaskArtifactPointers,
  type ShortTaskBinding,
  type ShortTaskManifest,
  type ShortTaskType,
} from "./short-task-types.ts";
import {
  assertSafeRelativePath,
  assertShortTaskId,
  assertShortTaskManifest,
  assertShortTaskType,
  normalizeShortTaskTitle,
  ShortTaskValidationError,
} from "./short-task-validators.ts";
import { assertShortTaskProject } from "./short-task-project.ts";

const SHORT_TASK_RELATIVE_PARENT = path.join("data", "projects");

declare global {
  var __piShortTaskWriteLocks: Map<string, Promise<void>> | undefined;
}

function writeLocks(): Map<string, Promise<void>> {
  globalThis.__piShortTaskWriteLocks ??= new Map<string, Promise<void>>();
  return globalThis.__piShortTaskWriteLocks;
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function safeTaskSlug(title: string): string {
  return title.normalize("NFKC")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^[.-]+|[.-]+$/gu, "")
    .slice(0, 80) || "short-task";
}

export function shortTaskRoot(workspaceRoot: string, taskType: ShortTaskType): string {
  assertShortTaskType(taskType);
  return path.join(path.resolve(workspaceRoot), SHORT_TASK_RELATIVE_PARENT, taskType);
}

function relativeTaskRoot(taskType: ShortTaskType, taskId: string): string {
  return path.posix.join("data", "projects", taskType, taskId);
}

async function writeAtomic(filePath: string, contents: string | Uint8Array): Promise<void> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { flag: "wx", mode: 0o600 });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rename(temporaryPath, filePath);
        return;
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
        if (!(code === "EPERM" || code === "EACCES" || code === "EBUSY") || attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 25 * (2 ** attempt)));
      }
    }
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

function manifestPath(taskRoot: string): string {
  return path.join(taskRoot, "manifest.json");
}

async function readManifestAt(taskRoot: string): Promise<ShortTaskManifest> {
  const value = JSON.parse(await readFile(manifestPath(taskRoot), "utf8")) as unknown;
  assertShortTaskManifest(value);
  return value;
}

function binding(manifest: ShortTaskManifest, taskRoot: string): ShortTaskBinding {
  return { ...manifest, taskRoot };
}

export async function createShortTask(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  title: string;
  projectId?: string | null;
}): Promise<ShortTaskBinding> {
  assertShortTaskType(options.taskType);
  if (options.projectId) await assertShortTaskProject(options.workspaceRoot, options.projectId);
  const title = normalizeShortTaskTitle(options.title);
  const root = shortTaskRoot(options.workspaceRoot, options.taskType);
  await mkdir(root, { recursive: true });
  const canonicalRoot = await realpath(root);
  const taskId = `${safeTaskSlug(title)}-${randomUUID().slice(0, 8)}`;
  assertShortTaskId(taskId);
  const taskRoot = path.join(canonicalRoot, taskId);
  await mkdir(taskRoot, { recursive: false, mode: 0o700 });
  try {
    await Promise.all([
      "source/snapshots",
      "analysis",
      "planning",
      "drafts",
      "reviews",
      "evidence",
      "evidence/outcomes",
      "run",
      "exports",
      "traces",
    ].map((directory) => mkdir(path.join(taskRoot, ...directory.split("/")), { recursive: true, mode: 0o700 })));
    const now = new Date().toISOString();
    const manifest: ShortTaskManifest = {
      schemaVersion: "short-task-manifest-v1",
      taskId,
      taskType: options.taskType,
      domain: "short",
      scope: "short_only",
      title,
      ...(options.projectId ? { projectId: options.projectId } : {}),
      taskRelativeRoot: relativeTaskRoot(options.taskType, taskId),
      status: "created",
      createdAt: now,
      updatedAt: now,
      sourceVersion: 0,
      currentSourceSnapshotId: null,
      currentArtifacts: emptyShortTaskArtifactPointers(),
      invalidations: [],
    };
    await writeAtomic(manifestPath(taskRoot), `${JSON.stringify(manifest, null, 2)}\n`);
    return binding(manifest, await realpath(taskRoot));
  } catch (error) {
    // The target is a freshly generated direct child and still carries no
    // user artifacts. Resolve it under the verified root before cleanup.
    const canonicalTask = await realpath(taskRoot).catch(() => null);
    if (canonicalTask && path.dirname(canonicalTask).toLocaleLowerCase("en-US") === canonicalRoot.toLocaleLowerCase("en-US")) {
      await rm(canonicalTask, { recursive: true, force: true }).catch(() => undefined);
    }
    throw error;
  }
}

export async function resolveShortTask(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  validateProjectBinding?: boolean;
}): Promise<ShortTaskBinding> {
  assertShortTaskType(options.taskType);
  assertShortTaskId(options.taskId);
  const root = shortTaskRoot(options.workspaceRoot, options.taskType);
  const canonicalRoot = await realpath(root).catch(() => null);
  if (!canonicalRoot) throw new ShortTaskValidationError("TASK_NOT_FOUND", "短篇任务不存在");
  const lexicalTask = path.join(canonicalRoot, options.taskId);
  const stat = await lstat(lexicalTask).catch(() => null);
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) {
    throw new ShortTaskValidationError("TASK_NOT_FOUND", "短篇任务不存在");
  }
  const canonicalTask = await realpath(lexicalTask);
  if (path.dirname(canonicalTask).toLocaleLowerCase("en-US") !== canonicalRoot.toLocaleLowerCase("en-US")) {
    throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
  }
  const manifest = await readManifestAt(canonicalTask).catch((error) => {
    if (error instanceof ShortTaskValidationError) throw error;
    throw new ShortTaskValidationError("TASK_NOT_FOUND", "短篇任务不存在");
  });
  if (
    manifest.taskId !== options.taskId
    || manifest.taskType !== options.taskType
    || manifest.taskRelativeRoot !== relativeTaskRoot(options.taskType, options.taskId)
  ) {
    throw new ShortTaskValidationError("TASK_BINDING_MISMATCH", "短篇任务绑定无效");
  }
  if (options.validateProjectBinding !== false && manifest.projectId) {
    await assertShortTaskProject(options.workspaceRoot, manifest.projectId);
  }
  return binding(manifest, canonicalTask);
}

export async function listShortTasks(workspaceRoot: string, taskType: ShortTaskType): Promise<ShortTaskBinding[]> {
  assertShortTaskType(taskType);
  const root = shortTaskRoot(workspaceRoot, taskType);
  await mkdir(root, { recursive: true });
  const canonicalRoot = await realpath(root);
  const entries = await readdir(canonicalRoot, { withFileTypes: true });
  const tasks = (await Promise.all(entries.map(async (entry) => {
    if (!entry.isDirectory() || entry.isSymbolicLink()) return null;
    try {
      return await resolveShortTask({ workspaceRoot, taskType, taskId: entry.name, validateProjectBinding: false });
    } catch {
      // A malformed sibling stays invisible and cannot hide healthy tasks.
      return null;
    }
  }))).filter((task): task is ShortTaskBinding => task !== null);
  return tasks.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export async function readShortTaskManifest(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
}): Promise<ShortTaskManifest> {
  const task = await resolveShortTask(options);
  return readManifestAt(task.taskRoot);
}

export async function deleteShortTask(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
}): Promise<void> {
  const initial = await resolveShortTask({ ...options, validateProjectBinding: false });
  await withShortTaskWriteLock(initial, async () => {
    // Revalidate after waiting: only this module's verified direct child may
    // be removed. A stale request or a substituted link must fail closed.
    const task = await resolveShortTask({ ...options, validateProjectBinding: false });
    const parent = await realpath(shortTaskRoot(options.workspaceRoot, options.taskType));
    const expectedParent = shortTaskRoot(await realpath(options.workspaceRoot), options.taskType);
    if (parent.toLocaleLowerCase("en-US") !== expectedParent.toLocaleLowerCase("en-US")
      || path.dirname(task.taskRoot).toLocaleLowerCase("en-US") !== parent.toLocaleLowerCase("en-US")) {
      throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
    }
    await rm(task.taskRoot, { recursive: true });
  });
}

export async function withShortTaskWriteLock<T>(task: Pick<ShortTaskBinding, "taskRoot">, operation: () => Promise<T>): Promise<T> {
  const key = path.resolve(task.taskRoot).toLocaleLowerCase("en-US");
  const locks = writeLocks();
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const queued = previous.then(() => current);
  locks.set(key, queued);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (locks.get(key) === queued) locks.delete(key);
  }
}

export async function commitShortTaskManifest(task: ShortTaskBinding, manifest: ShortTaskManifest): Promise<void> {
  assertShortTaskManifest(manifest);
  if (
    manifest.taskId !== task.taskId
    || manifest.taskType !== task.taskType
    || manifest.taskRelativeRoot !== task.taskRelativeRoot
  ) {
    throw new ShortTaskValidationError("TASK_BINDING_MISMATCH", "短篇任务绑定无效");
  }
  await writeAtomic(manifestPath(task.taskRoot), `${JSON.stringify(manifest, null, 2)}\n`);
}

async function assertNoSymlinkPath(taskRoot: string, candidate: string, includeCandidate: boolean): Promise<void> {
  if (!isWithin(taskRoot, candidate) || candidate === taskRoot) {
    throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
  }
  const relative = path.relative(taskRoot, candidate);
  const segments = relative.split(path.sep);
  const limit = includeCandidate ? segments.length : Math.max(0, segments.length - 1);
  let cursor = taskRoot;
  for (let index = 0; index < limit; index += 1) {
    cursor = path.join(cursor, segments[index]!);
    const stat = await lstat(cursor).catch(() => null);
    if (!stat) continue;
    if (stat.isSymbolicLink()) throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径包含不安全的链接");
  }
}

export async function resolveShortTaskRelativePath(
  task: ShortTaskBinding,
  relativePath: string,
  options: { mustExist?: boolean } = {},
): Promise<string> {
  assertSafeRelativePath(relativePath);
  const candidate = path.resolve(task.taskRoot, ...relativePath.replaceAll("\\", "/").split("/"));
  if (!isWithin(task.taskRoot, candidate) || candidate === task.taskRoot) {
    throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
  }
  const mustExist = options.mustExist ?? false;
  await assertNoSymlinkPath(task.taskRoot, candidate, mustExist);
  if (!mustExist) return candidate;
  const canonical = await realpath(candidate).catch(() => null);
  if (!canonical || !isWithin(task.taskRoot, canonical) || canonical === task.taskRoot) {
    throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
  }
  return canonical;
}

export async function readShortTaskText(task: ShortTaskBinding, relativePath: string): Promise<string> {
  const filePath = await resolveShortTaskRelativePath(task, relativePath, { mustExist: true });
  const stat = await lstat(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
  return readFile(filePath, "utf8");
}

export async function readShortTaskBytes(task: ShortTaskBinding, relativePath: string): Promise<Uint8Array> {
  const filePath = await resolveShortTaskRelativePath(task, relativePath, { mustExist: true });
  const stat = await lstat(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
  return Uint8Array.from(await readFile(filePath));
}

export async function writeShortTaskFileAtomic(
  task: ShortTaskBinding,
  relativePath: string,
  contents: string | Uint8Array,
): Promise<void> {
  const filePath = await resolveShortTaskRelativePath(task, relativePath);
  await writeAtomic(filePath, contents);
}
