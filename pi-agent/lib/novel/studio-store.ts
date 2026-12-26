import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { emptyStudioState, type StudioData, type StudioState } from "./studio-types.ts";

export class StudioError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) { super(message); this.code = code; this.status = status; }
}
const invalid = () => { throw new StudioError("STUDIO_INVALID", "工作台资料格式无效或超出限制"); };
const record = (v: unknown, keys?: string[]): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return invalid();
  if (keys && Object.keys(v).some(key => !keys.includes(key))) return invalid();
  return v as Record<string, unknown>;
};
function text(v: unknown, max: number, required = false): string {
  if (typeof v !== "string" || v.length > max || (required && !v.trim())) return invalid();
  return v;
}
function id(v: unknown): string { const value = text(v, 80, true); if (!/^[a-zA-Z0-9_-]+$/u.test(value)) return invalid(); return value; }
function date(v: unknown): string { const value = text(v, 40, true); if (!Number.isFinite(Date.parse(value))) return invalid(); return value; }
function list<T>(v: unknown, max: number, parse: (v: unknown) => T): T[] { if (!Array.isArray(v) || v.length > max) return invalid(); return v.map(parse); }
function unique(values: string[]) { if (new Set(values).size !== values.length) invalid(); }

export function validateStudioData(value: unknown): StudioData {
  const input = record(value);
  if (Object.keys(input).some(key => !["clips", "annotations", "nodes", "edges", "order"].includes(key))) invalid();
  const clips = list(input.clips, 100, value => { const v = record(value, ["id", "title", "text", "sourceLabel", "documentId", "version", "createdAt", "origin"]); if (v.origin !== undefined && !["quote", "author", "unknown"].includes(String(v.origin))) return invalid(); return { ...(v.origin ? { origin: v.origin as "quote" | "author" | "unknown" } : {}), id: id(v.id), title: text(v.title, 160, true), text: text(v.text, 12000, true), sourceLabel: text(v.sourceLabel, 200), documentId: text(v.documentId, 300), version: text(v.version, 160), createdAt: date(v.createdAt) }; });
  const annotations = list(input.annotations, 300, value => { const v = record(value, ["id", "documentId", "version", "quote", "note", "createdAt"]); return { id: id(v.id), documentId: text(v.documentId, 300, true), version: text(v.version, 160, true), quote: text(v.quote, 6000, true), note: text(v.note, 4000, true), createdAt: date(v.createdAt) }; });
  const nodes = list(input.nodes, 200, value => {
    const v = record(value, ["id", "kind", "label", "description", "x", "y"]);
    if (!["character", "event", "foreshadow", "chapter"].includes(String(v.kind)) || typeof v.x !== "number" || typeof v.y !== "number" || !Number.isFinite(v.x) || !Number.isFinite(v.y) || Math.abs(v.x) > 100000 || Math.abs(v.y) > 100000) return invalid();
    return { id: id(v.id), kind: v.kind as StudioData["nodes"][number]["kind"], label: text(v.label, 160, true), description: text(v.description, 4000), x: v.x, y: v.y };
  });
  const edges = list(input.edges, 600, value => { const v = record(value, ["id", "source", "target", "label"]); return { id: id(v.id), source: id(v.source), target: id(v.target), label: text(v.label, 160) }; });
  const order = list(input.order, 200, id);
  [clips, annotations, nodes, edges].forEach(values => unique(values.map(v => v.id)));
  unique(order);
  const nodeIds = new Set(nodes.map(v => v.id));
  if (edges.some(v => !nodeIds.has(v.source) || !nodeIds.has(v.target)) || order.some(v => !nodeIds.has(v))) invalid();
  const data = { clips, annotations, nodes, edges, order };
  if (Buffer.byteLength(JSON.stringify(data), "utf8") > 2 * 1024 * 1024) invalid();
  return data;
}

async function fileAt(root: string) {
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new StudioError("STUDIO_UNSAFE_PATH", "工作台资料路径无效", 403);
  const canonical = await realpath(root);
  const file = path.join(canonical, ".author-studio.json");
  const existing = await lstat(file).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) throw new StudioError("STUDIO_UNSAFE_PATH", "工作台资料路径无效", 403);
  if (existing && existing.size > 2 * 1024 * 1024) throw new StudioError("STUDIO_CORRUPT", "工作台资料过大，未覆盖原文件", 409);
  return file;
}
export async function readStudioState(root: string): Promise<StudioState> {
  const file = await fileAt(root);
  let raw: string;
  try { raw = await readFile(file, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return emptyStudioState(); throw e; }
  try {
    const v = record(JSON.parse(raw));
    if (v.schemaVersion !== "novel-studio-v1" || !Number.isSafeInteger(v.revision) || (v.revision as number) < 0) throw Error();
    const data = validateStudioData({ clips: v.clips, annotations: v.annotations, nodes: v.nodes, edges: v.edges, order: v.order });
    return { ...data, schemaVersion: "novel-studio-v1", revision: v.revision as number, updatedAt: v.updatedAt === null ? null : date(v.updatedAt) };
  } catch { throw new StudioError("STUDIO_CORRUPT", "工作台资料无法读取，原文件已保留", 409); }
}
const shared = globalThis as typeof globalThis & { __novelStudioLocks?: Map<string, Promise<void>> };
const locks = shared.__novelStudioLocks ??= new Map();
export async function writeStudioState(root: string, expectedRevision: number, input: unknown): Promise<StudioState> {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return invalid();
  const data = validateStudioData(input);
  const file = await fileAt(root);
  const key = process.platform === "win32" ? file.toLowerCase() : file;
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const queued = previous.then(() => gate);
  locks.set(key, queued);
  await previous;
  const processLock = path.join(path.dirname(file), ".author-studio.lock");
  let ownsProcessLock = false;
  const temporary = path.join(path.dirname(file), `.author-studio-${randomUUID()}.tmp`);
  try {
    const deadline = Date.now() + 5000;
    while (!ownsProcessLock) {
      try { await mkdir(processLock); ownsProcessLock = true; }
      catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
        if (Date.now() >= deadline) throw new StudioError("STUDIO_BUSY", "资料正在其他进程保存，请稍后重试", 409);
        await new Promise(resolve => setTimeout(resolve, 40));
      }
    }
    const current = await readStudioState(root);
    if (current.revision !== expectedRevision) throw new StudioError("STUDIO_CONFLICT", "资料已在其他窗口更新，请重新载入后再保存", 409);
    const next: StudioState = { ...data, schemaVersion: "novel-studio-v1", revision: current.revision + 1, updatedAt: new Date().toISOString() };
    const serialized = JSON.stringify(next);
    if (Buffer.byteLength(serialized, "utf8") > 2 * 1024 * 1024 || !Number.isSafeInteger(next.revision)) invalid();
    await writeFile(temporary, serialized, { flag: "wx", mode: 0o600 });
    await fileAt(root);
    await rename(temporary, file);
    return next;
  } finally {
    await unlink(temporary).catch(() => {});
    if (ownsProcessLock) await rmdir(processLock).catch(() => {});
    release();
    if (locks.get(key) === queued) locks.delete(key);
  }
}
