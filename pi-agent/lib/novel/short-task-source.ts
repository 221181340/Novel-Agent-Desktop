import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  commitShortTaskManifest,
  readShortTaskBytes,
  readShortTaskManifest,
  readShortTaskText,
  resolveShortTask,
  resolveShortTaskRelativePath,
  withShortTaskWriteLock,
} from "./short-task-store.ts";
import {
  emptyShortTaskArtifactPointers,
  type ParsedShortSourceSegment,
  type ShortSourceEncoding,
  type ShortSourceKind,
  type ShortSourceSnapshot,
  type ShortTaskType,
  type ShortTaskBinding,
} from "./short-task-types.ts";
import { assertTxtFileName, ShortTaskValidationError } from "./short-task-validators.ts";

export const SHORT_SOURCE_MAX_BYTES = 25 * 1024 * 1024;

const HEADING_PATTERN = /^[ \t]*(?:#{1,6}[ \t]*)?(?:(?:第[ \t]*[零〇一二三四五六七八九十百千万两0-9]{1,12}[ \t]*[章节回篇][^\r\n]{0,80})|(?:chapter[ \t]+\d+[^\r\n]{0,80})|(?:\d{1,4}[ \t]*[.、．](?:[ \t]+[^\r\n]{0,32})?))[ \t]*$/gimu;

function countCharacters(value: string): number {
  return [...value].length;
}

function normalizeSourceText(value: string): string {
  return value.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").trim();
}

function decodeSource(bytes: Uint8Array): { text: string; encoding: ShortSourceEncoding } {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf8" };
  } catch {
    try {
      return { text: new TextDecoder("gb18030", { fatal: true }).decode(bytes), encoding: "gb18030" };
    } catch {
      throw new ShortTaskValidationError("UNSUPPORTED_ENCODING", "TXT 编码无法识别，请使用 UTF-8 或 GB18030");
    }
  }
}

export function segmentShortSource(source: string): ParsedShortSourceSegment[] {
  const text = normalizeSourceText(source);
  if (!text) return [];
  const headings = [...text.matchAll(HEADING_PATTERN)].map((match) => ({
    index: match.index ?? 0,
    title: match[0].trim().replace(/^#{1,6}\s*/u, ""),
  }));
  if (headings.length === 0) {
    return [{ segmentId: "segment-0001", ordinal: 1, title: "全文", text, hasReliableHeading: false }];
  }
  const result: ParsedShortSourceSegment[] = [];
  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index]!;
    const next = headings[index + 1];
    const segmentText = text.slice(heading.index, next?.index ?? text.length).trim();
    if (!segmentText) continue;
    const ordinal = result.length + 1;
    result.push({
      segmentId: `segment-${String(ordinal).padStart(4, "0")}`,
      ordinal,
      title: heading.title,
      text: segmentText,
      hasReliableHeading: true,
    });
  }
  return result;
}

function parseSnapshot(value: unknown): ShortSourceSnapshot {
  if (!value || typeof value !== "object") throw new ShortTaskValidationError("INVALID_SOURCE_SNAPSHOT", "来源快照无效");
  const snapshot = value as Partial<ShortSourceSnapshot>;
  if (
    snapshot.schemaVersion !== "short-source-snapshot-v1"
    || typeof snapshot.snapshotId !== "string"
    || typeof snapshot.taskId !== "string"
    || !Array.isArray(snapshot.segmentIds)
    || !Array.isArray(snapshot.segments)
    || (snapshot.rightsAcknowledged !== true && !(snapshot.intakeMode === "direct-save" && snapshot.rightsAcknowledged === false))
    || snapshot.allowLocalStorage !== true
  ) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SNAPSHOT", "来源快照无效");
  }
  return snapshot as ShortSourceSnapshot;
}

export async function importShortTaskSource(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  sourceKind: Exclude<ShortSourceKind, "short-project-readonly">;
  originalFileName?: string;
  bytes: Uint8Array;
  rightsAcknowledged: boolean;
  allowLocalStorage: boolean;
  intakeMode?: "direct-save";
  /** Server-only compare-and-swap guard; never accepted from source upload requests. */
  continuedFrom?: { sourceSnapshotId: string; draftVersion: string };
}): Promise<ShortSourceSnapshot> {
  if ((!options.rightsAcknowledged && options.intakeMode !== "direct-save") || !options.allowLocalStorage) {
    throw new ShortTaskValidationError("SOURCE_ACKNOWLEDGEMENT_REQUIRED", "请先确认有权使用来源，并允许在本机保存");
  }
  if (!(options.bytes instanceof Uint8Array) || options.bytes.byteLength > SHORT_SOURCE_MAX_BYTES) {
    throw new ShortTaskValidationError("SOURCE_TOO_LARGE", "TXT 文件过大，当前上限为 25 MiB");
  }
  if (options.sourceKind !== "paste" && options.sourceKind !== "txt") {
    throw new ShortTaskValidationError("INVALID_SOURCE_KIND", "来源类型无效");
  }
  if (options.sourceKind === "txt") assertTxtFileName(options.originalFileName);
  const decoded = decodeSource(options.bytes);
  const normalizedText = normalizeSourceText(decoded.text);
  if (!normalizedText) throw new ShortTaskValidationError("EMPTY_SOURCE", "来源中没有可用正文");
  const segments = segmentShortSource(normalizedText);
  if (segments.length > 2_000) throw new ShortTaskValidationError("TOO_MANY_SEGMENTS", "识别到的章节数量过多");

  const initialTask = await resolveShortTask(options);
  return withShortTaskWriteLock(initialTask, async () => {
    const task = await resolveShortTask(options);
    const current = await readShortTaskManifest(options);
    if (options.continuedFrom && (current.taskType !== "short-continuation"
      || current.currentSourceSnapshotId !== options.continuedFrom.sourceSnapshotId
      || current.currentArtifacts.draft !== options.continuedFrom.draftVersion
      || current.status === "drafting")) {
      throw new ShortTaskValidationError("STALE_CONTINUATION", "正文或来源已变化，请刷新后再接着写");
    }
    const version = current.sourceVersion + 1;
    const snapshotId = `source-v${String(version).padStart(4, "0")}`;
    const snapshotsRoot = await resolveShortTaskRelativePath(task, "source/snapshots", { mustExist: true });
    const finalRoot = path.join(snapshotsRoot, snapshotId);
    const temporaryRoot = path.join(snapshotsRoot, `.${snapshotId}-${randomUUID()}.tmp`);
    await mkdir(path.join(temporaryRoot, "segments"), { recursive: true, mode: 0o700 });
    try {
      await writeFile(path.join(temporaryRoot, "original.txt"), options.bytes, { flag: "wx", mode: 0o600 });
      await writeFile(path.join(temporaryRoot, "normalized.txt"), normalizedText, { encoding: "utf8", flag: "wx", mode: 0o600 });
      for (const segment of segments) {
        await writeFile(path.join(temporaryRoot, "segments", `${segment.segmentId}.txt`), segment.text, { encoding: "utf8", flag: "wx", mode: 0o600 });
      }
      const prefix = `source/snapshots/${snapshotId}`;
      const importedAt = new Date().toISOString();
      const snapshot: ShortSourceSnapshot = {
        schemaVersion: "short-source-snapshot-v1",
        snapshotId,
        version,
        taskId: task.taskId,
        taskType: task.taskType,
        domain: "short",
        scope: "short_only",
        sourceKind: options.sourceKind,
        ...(options.continuedFrom ? { continuedFrom: options.continuedFrom } : {}),
        ...(options.sourceKind === "txt" ? { originalFileName: options.originalFileName!.trim() } : {}),
        originalSha256: createHash("sha256").update(options.bytes).digest("hex"),
        normalizedSha256: createHash("sha256").update(normalizedText).digest("hex"),
        encoding: decoded.encoding,
        originalRelativePath: `${prefix}/original.txt`,
        normalizedTextPath: `${prefix}/normalized.txt`,
        segmentIds: segments.map((segment) => segment.segmentId),
        segments: segments.map((segment) => ({
          segmentId: segment.segmentId,
          ordinal: segment.ordinal,
          title: segment.title,
          relativePath: `${prefix}/segments/${segment.segmentId}.txt`,
          characterCount: countCharacters(segment.text),
          hasReliableHeading: segment.hasReliableHeading,
        })),
        byteCount: options.bytes.byteLength,
        characterCount: countCharacters(normalizedText),
        nonWhitespaceCharacterCount: [...normalizedText].filter((character) => !/\s/u.test(character)).length,
        rightsAcknowledged: options.rightsAcknowledged,
        ...(options.intakeMode ? { intakeMode: options.intakeMode } : {}),
        allowLocalStorage: true,
        importedAt,
      };
      await writeFile(path.join(temporaryRoot, "snapshot.json"), `${JSON.stringify(snapshot, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
      await rename(temporaryRoot, finalRoot);

      const invalidations = current.currentSourceSnapshotId
        ? [...current.invalidations, {
          invalidatedAt: importedAt,
          reason: options.continuedFrom ? "source_continued" as const : "source_reimported" as const,
          previousSourceSnapshotId: current.currentSourceSnapshotId,
          invalidatedArtifacts: current.currentArtifacts,
        }]
        : current.invalidations;
      await commitShortTaskManifest(task, {
        ...current,
        status: "source_imported",
        updatedAt: importedAt,
        sourceVersion: version,
        currentSourceSnapshotId: snapshotId,
        currentArtifacts: emptyShortTaskArtifactPointers(),
        invalidations,
      });
      return snapshot;
    } finally {
      await rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}

export async function readShortSourceSnapshot(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  snapshotId?: string;
}): Promise<ShortSourceSnapshot> {
  const task = await resolveShortTask(options);
  const snapshotId = options.snapshotId ?? task.currentSourceSnapshotId;
  if (!snapshotId || !/^source-v\d{4,}$/u.test(snapshotId)) {
    throw new ShortTaskValidationError("SOURCE_NOT_IMPORTED", "尚未导入来源");
  }
  const raw = await readShortTaskText(task, `source/snapshots/${snapshotId}/snapshot.json`);
  const snapshot = parseSnapshot(JSON.parse(raw) as unknown);
  if (snapshot.taskId !== task.taskId || snapshot.taskType !== task.taskType || snapshot.snapshotId !== snapshotId) {
    throw new ShortTaskValidationError("SOURCE_BINDING_MISMATCH", "来源快照与当前任务不匹配");
  }
  return snapshot;
}

export async function readShortSourcePreview(options: {
  workspaceRoot: string;
  taskType: ShortTaskType;
  taskId: string;
  snapshotId?: string;
}): Promise<{
  snapshot: ShortSourceSnapshot;
  originalBytes: Uint8Array;
  normalizedText: string;
  segments: Array<ShortSourceSnapshot["segments"][number] & { text: string }>;
}> {
  const task = await resolveShortTask(options);
  const snapshot = await readShortSourceSnapshot(options);
  const [originalBytes, normalizedText, segments] = await Promise.all([
    readShortTaskBytes(task, snapshot.originalRelativePath),
    readShortTaskText(task, snapshot.normalizedTextPath),
    Promise.all(snapshot.segments.map(async (segment) => ({
      ...segment,
      text: await readShortTaskText(task, segment.relativePath),
    }))),
  ]);
  if (createHash("sha256").update(originalBytes).digest("hex") !== snapshot.originalSha256) {
    throw new ShortTaskValidationError("SOURCE_INTEGRITY_ERROR", "来源原始文件校验失败");
  }
  if (createHash("sha256").update(normalizedText).digest("hex") !== snapshot.normalizedSha256) {
    throw new ShortTaskValidationError("SOURCE_INTEGRITY_ERROR", "来源规范化文本校验失败");
  }
  return { snapshot, originalBytes, normalizedText, segments };
}

/** Read the immutable source bound to a saved analysis or review, not the latest import. */
export async function readShortArtifactSource(task: ShortTaskBinding, snapshotId: string, expectedSha256?: string): Promise<string> {
  if (!/^source-v\d{4,}$/u.test(snapshotId)) {
    throw new ShortTaskValidationError("INVALID_SOURCE_SNAPSHOT", "来源快照无效");
  }
  const prefix = `source/snapshots/${snapshotId}`;
  const snapshot = parseSnapshot(JSON.parse(await readShortTaskText(task, `${prefix}/snapshot.json`)) as unknown);
  if (snapshot.snapshotId !== snapshotId || snapshot.taskId !== task.taskId || snapshot.taskType !== task.taskType) {
    throw new ShortTaskValidationError("SOURCE_BINDING_MISMATCH", "来源快照与当前任务不匹配");
  }
  const source = await readShortTaskText(task, `${prefix}/normalized.txt`);
  const actual = createHash("sha256").update(source).digest("hex");
  if (actual !== snapshot.normalizedSha256 || (expectedSha256 !== undefined && actual !== expectedSha256)) {
    throw new ShortTaskValidationError("SOURCE_INTEGRITY_ERROR", "来源规范化文本校验失败");
  }
  return source;
}
