import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

export const NOVEL_NOTE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

export function isNovelNoteImageId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/u.test(value);
}

export function referencedNovelNoteImages(notes: ReadonlyArray<{ richContent?: string }>): Set<string> {
  const ids = new Set<string>();
  for (const note of notes) {
    for (const match of (note.richContent ?? "").matchAll(/\bsrc="\/api\/novel\/notes\/images\/([^"]+)"/gu)) {
      const id = match[1].toLowerCase();
      if (isNovelNoteImageId(id)) ids.add(id);
    }
  }
  return ids;
}

export async function deleteNovelNoteImage(workspaceRoot: string, imageId: string): Promise<void> {
  if (!isNovelNoteImageId(imageId)) throw new NovelNoteImageValidationError("图片标识无效");
  const root = await realpath(workspaceRoot);
  let cursor = root;
  for (const segment of ["data", "client", "novel-note-assets", imageId]) {
    // User data lives outside the application bundle; never trace it into a build.
    cursor = path.join(/* turbopackIgnore: true */ cursor, segment);
    const stat = await lstat(cursor).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat) return;
    if (stat.isSymbolicLink() || (segment === imageId ? !stat.isFile() : !stat.isDirectory())) {
      throw new NovelNoteImageValidationError("笔记图片路径不安全，未删除附件");
    }
  }
  const canonical = await realpath(/* turbopackIgnore: true */ cursor);
  if (path.relative(root, canonical) !== path.join("data", "client", "novel-note-assets", imageId)) {
    throw new NovelNoteImageValidationError("笔记图片路径不安全，未删除附件");
  }
  await unlink(canonical);
}

export class NovelNoteImageValidationError extends Error {
  override name = "NovelNoteImageValidationError";
}

export interface NovelNoteImageUpload {
  name?: string;
  type?: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer | Uint8Array>;
}

export interface NovelNoteImageAsset {
  id: string;
  url: string;
  mimeType: string;
  originalName: string;
}

interface DetectedImage {
  extension: "png" | "jpg" | "gif" | "webp";
  mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
}

function assetsDirectory(workspaceRoot: string): string {
  return path.join(workspaceRoot, "data", "client", "novel-note-assets");
}

async function ensureAssetsDirectory(workspaceRoot: string): Promise<string> {
  const directory = assetsDirectory(workspaceRoot);
  await mkdir(directory, { recursive: true });
  const stats = await lstat(directory);
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    throw new NovelNoteImageValidationError("笔记图片目录不安全");
  }
  return directory;
}

function detectImage(data: Uint8Array): DetectedImage | null {
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
    && data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a) {
    return { extension: "png", mimeType: "image/png" };
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { extension: "jpg", mimeType: "image/jpeg" };
  }
  if (data.length >= 6) {
    const signature = Buffer.from(data.subarray(0, 6)).toString("ascii");
    if (signature === "GIF87a" || signature === "GIF89a") return { extension: "gif", mimeType: "image/gif" };
  }
  if (data.length >= 12
    && Buffer.from(data.subarray(0, 4)).toString("ascii") === "RIFF"
    && Buffer.from(data.subarray(8, 12)).toString("ascii") === "WEBP") {
    return { extension: "webp", mimeType: "image/webp" };
  }
  return null;
}

function safeOriginalName(value: unknown): string {
  const name = typeof value === "string" ? path.basename(value).replace(/[\u0000-\u001f]/gu, "").trim() : "";
  return (name || "笔记图片").slice(0, 120);
}

export async function saveNovelNoteImage(workspaceRoot: string, upload: NovelNoteImageUpload): Promise<NovelNoteImageAsset> {
  if (!Number.isFinite(upload.size) || upload.size <= 0 || upload.size > NOVEL_NOTE_IMAGE_MAX_BYTES) {
    throw new NovelNoteImageValidationError("图片大小必须在 1 字节到 8 MB 之间");
  }
  const raw = await upload.arrayBuffer();
  const data = raw instanceof ArrayBuffer ? Buffer.from(raw) : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (data.byteLength !== upload.size || data.byteLength > NOVEL_NOTE_IMAGE_MAX_BYTES) {
    throw new NovelNoteImageValidationError("图片大小与上传信息不一致");
  }
  const detected = detectImage(data);
  if (!detected) throw new NovelNoteImageValidationError("仅支持 PNG、JPEG、GIF 或 WebP 图片");

  const directory = await ensureAssetsDirectory(workspaceRoot);
  const id = `${randomUUID()}.${detected.extension}`;
  await writeFile(path.join(directory, id), data, { flag: "wx" });
  return {
    id,
    url: `/api/novel/notes/images/${id}`,
    mimeType: detected.mimeType,
    originalName: safeOriginalName(upload.name),
  };
}

export async function readNovelNoteImage(workspaceRoot: string, imageId: string): Promise<{ data: Buffer; mimeType: string }> {
  const normalizedId = typeof imageId === "string" ? imageId.toLocaleLowerCase() : "";
  const match = normalizedId.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(png|jpg|gif|webp)$/u);
  if (!match) throw new NovelNoteImageValidationError("图片标识无效");
  const directory = await ensureAssetsDirectory(workspaceRoot);
  const filePath = path.join(directory, normalizedId);
  const stats = await lstat(filePath).catch((error: unknown) => {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code === "ENOENT") throw new NovelNoteImageValidationError("图片不存在");
    throw error;
  });
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size <= 0 || stats.size > NOVEL_NOTE_IMAGE_MAX_BYTES) {
    throw new NovelNoteImageValidationError("图片文件无效");
  }
  const mimeTypes: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
  return { data: await readFile(filePath), mimeType: mimeTypes[match[2]] };
}
