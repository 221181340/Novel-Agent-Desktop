import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rmdir, unlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveStudioScope } from "./studio-scope.ts";
import { readNovelProjectAtDirectory } from "./project-index.ts";
import { StudioError } from "./studio-store.ts";
import type { StudioScope } from "./studio-types.ts";
import { projectDocumentKey } from "./studio-reading.ts";
import type { TextProvenance } from "./provenance.ts";
import { recordEditedOrigin, recordTextOrigin } from "./provenance-record.ts";
import { currentManuscriptArtifact, type ManuscriptChapter, type NovelManuscript } from "./manuscript-types.ts";
import { splitNovelEditorFrontmatter } from "./editor-formatting.ts";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const conflict = () => new StudioError("STUDIO_CONFLICT", "当前文档或项目已变化，请重新读取并比较后再保存", 409);
const samePath = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
interface SavedVersion { id: string; text: string; sha256: string; createdAt: string; provenance: TextProvenance | null; fileVersion?: string }
async function safeFile(root: string, relative: string, maxBytes = 2 * 1024 * 1024) {
  const target = path.resolve(root, relative), rel = path.relative(root, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new StudioError("STUDIO_UNSAFE_PATH", "文档路径无效", 403);
  let cursor = root;
  for (const part of rel.split(path.sep)) { cursor = path.join(cursor, part); if ((await lstat(cursor)).isSymbolicLink()) throw new StudioError("STUDIO_UNSAFE_PATH", "不支持链接文档", 403); }
  const actual = await realpath(target);
  if (!samePath(actual, target)) throw new StudioError("STUDIO_UNSAFE_PATH", "文档路径发生变化", 403);
  const stat = await lstat(actual);
  if (!stat.isFile() || stat.size > maxBytes) throw new StudioError("STUDIO_INVALID", "文档超过版本工具的容量限制");
  return actual;
}
async function context(scope: StudioScope, workspace: string, document: string) {
  if (scope.kind !== "long-fiction" && scope.kind !== "short-fiction") throw new StudioError("STUDIO_INVALID", "文档类型无效");
  const root = await resolveStudioScope(scope, workspace);
  const project = await readNovelProjectAtDirectory(path.join(workspace, "novel-projects"), root, scope.kind);
  if (project && document === "full_text:0:0" && project.chapters.some(chapter => chapter.prose)) {
    const manuscript = await manuscriptContext(scope, workspace);
    const currentText = manuscript.chapters.map(chapter => splitNovelEditorFrontmatter(chapter.content).body).join("\n\n");
    return { root, project, artifact: currentManuscriptArtifact(project)!, currentText,
      currentVersion: "manuscript:" + manuscript.revision, currentHash: hash(currentText) };
  }
  const artifact = project?.artifacts.find(a => projectDocumentKey(a) === document);
  if (!project || !artifact) throw new StudioError("STUDIO_NOT_FOUND", "当前作品中找不到这份文档", 404);
  const currentText = await readFile(await safeFile(root, artifact.relativePath), "utf8");
  return { root, project, artifact, currentText, currentVersion: "file:" + artifact.relativePath, currentHash: hash(currentText) };
}
/** Uses the same cross-process lock path as the authoritative prose runtime. */
async function locked<T>(root: string, action: () => Promise<T>): Promise<T> {
  const lock = path.join(root, ".novel-artifact-write.lock"), end = Date.now() + 5000;
  while (true) {
    try { await mkdir(lock); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; if (Date.now() >= end) throw conflict(); await new Promise(r => setTimeout(r, 40)); }
  }
  const heartbeat = setInterval(() => { const now = new Date(); void utimes(lock, now, now).catch(() => {}); }, 1000);
  heartbeat.unref();
  try { return await action(); } finally { clearInterval(heartbeat); await rmdir(lock); }
}
async function snapshots(root: string, document: string): Promise<SavedVersion[]> {
  const directory = path.join(root, ".author-versions");
  const stat = await lstat(directory).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
  if (!stat) return [];
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new StudioError("STUDIO_UNSAFE_PATH", "版本目录无效", 403);
  const prefix = hash(document).slice(0, 24) + "-";
  const names = (await readdir(directory)).filter(name => name.startsWith(prefix) && /^[a-f0-9-]+\.json$/u.test(name));
  if (names.length > 2000) throw new StudioError("STUDIO_INVALID", "保存版本超过 2000 个，请先整理历史");
  const result: SavedVersion[] = [];
  for (const name of names) {
    const value = JSON.parse(await readFile(await safeFile(root, ".author-versions/" + name, document === "full_text:0:0" ? 32 * 1024 * 1024 : 2 * 1024 * 1024), "utf8"));
    if (value.schemaVersion !== "author-version-v1" || value.document !== document || typeof value.text !== "string" || value.sha256 !== hash(value.text) || !Number.isFinite(Date.parse(value.createdAt))) throw new StudioError("STUDIO_CORRUPT", "保存版本损坏，已停止操作并保留原文件", 409);
    result.push({ id: "snapshot:" + name.slice(0, -5), text: value.text, sha256: value.sha256, createdAt: value.createdAt, provenance: value.provenance ?? null, fileVersion: value.fileVersion });
  }
  return result;
}
async function capture(root: string, document: string, text: string, provenance: TextProvenance | null, fileVersion: string) {
  const existing = await snapshots(root, document), sha256 = hash(text);
  if (existing.some(v => v.sha256 === sha256 && JSON.stringify(v.provenance) === JSON.stringify(provenance))) return;
  const directory = path.join(root, ".author-versions");
  await mkdir(directory, { recursive: true });
  if ((await lstat(directory)).isSymbolicLink()) throw new StudioError("STUDIO_UNSAFE_PATH", "版本目录无效", 403);
  const record = { schemaVersion: "author-version-v1", document, text, sha256, provenance, fileVersion, createdAt: new Date().toISOString() };
  if (Buffer.byteLength(JSON.stringify(record)) > (document === "full_text:0:0" ? 32 * 1024 * 1024 : 2 * 1024 * 1024)) throw new StudioError("STUDIO_INVALID", "版本记录过大");
  await writeFile(path.join(directory, hash(document).slice(0, 24) + "-" + randomUUID() + ".json"), JSON.stringify(record), { flag: "wx", mode: 0o600 });
}
async function versions(ctx: Awaited<ReturnType<typeof context>>, document: string) {
  const history = await snapshots(ctx.root, document);
  if (ctx.artifact.relativePath === ".author-manuscript") return [{ id: ctx.currentVersion, text: ctx.currentText,
    sha256: ctx.currentHash, createdAt: ctx.project.updatedAt, provenance: null }, ...history.filter(item => item.sha256 !== ctx.currentHash)];
  const manifest = JSON.parse(await readFile(await safeFile(ctx.root, "project.json"), "utf8"));
  const pointer = ctx.artifact.chapter ? manifest.prose_chapters?.[String(ctx.artifact.chapter)] : null;
  const parent = path.dirname(ctx.artifact.relativePath);
  const stem = path.basename(ctx.artifact.relativePath).replace(/(?:-v\d+)?\.[^.]+$/u, "");
  const extension = path.extname(ctx.artifact.relativePath);
  const files: SavedVersion[] = [];
  const directories = ctx.artifact.chapter && ["chapter_draft", "chapter_final"].includes(ctx.artifact.type) && ctx.project.storyMode === "long" ? ["chapters/drafts", "chapters/final"] : [parent];
  for (const directory of directories) {
    const names = await readdir(path.join(ctx.root, directory)).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return []; throw e; });
    for (const name of names) {
      if (path.extname(name) !== extension || name.replace(/(?:-v\d+)?\.[^.]+$/u, "") !== stem) continue;
      const relative = path.posix.join(directory.replaceAll("\\", "/"), name);
      const file = await safeFile(ctx.root, relative), text = await readFile(file, "utf8"), sha256 = hash(text);
      const provenance = pointer?.path === relative && pointer.sha256 === sha256 ? pointer.provenance ?? null : history.filter(v => v.fileVersion === "file:" + relative && v.sha256 === sha256).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.provenance ?? null;
      files.push({ id: "file:" + relative, text, sha256, createdAt: (await lstat(file)).mtime.toISOString(), provenance });
    }
  }
  return [...files, ...history.filter(v => !files.some(f => f.sha256 === v.sha256))].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function listProjectStudioVersions(scope: StudioScope, workspace: string, document: string, version?: string | null) {
  const ctx = await context(scope, workspace, document), saved = await versions(ctx, document);
  if (version) { const found = saved.find(v => v.id === version); if (!found) throw new StudioError("STUDIO_NOT_FOUND", "保存版本不存在", 404); return found; }
  return { versions: saved.map(v => ({ id: v.id, createdAt: v.createdAt, characterCount: Array.from(v.text).filter(c => !/\s/u.test(c)).length, provenance: v.provenance,
    canRestore: v.sha256 !== ctx.currentHash && ["chapter_draft", "chapter_final"].includes(ctx.artifact.type), reason: !["chapter_draft", "chapter_final"].includes(ctx.artifact.type) ? ctx.artifact.type === "full_text" ? "整本修改已同步各章，可从对应章节恢复版本" : "资料只读；正文恢复请从对应章节进入" : v.sha256 === ctx.currentHash ? "与当前正文相同" : "恢复产生新版本，需要重新审查" })), currentVersion: ctx.currentVersion, currentHash: ctx.currentHash };
}
async function atomic(root: string, relative: string, content: string, expected?: string) {
  const destination = await safeFile(root, relative);
  if (expected !== undefined && hash(await readFile(destination, "utf8")) !== expected) throw conflict();
  const temporary = destination + "." + randomUUID() + ".tmp";
  try { await writeFile(temporary, content, { flag: "wx", mode: 0o600 }); if (expected !== undefined && hash(await readFile(destination, "utf8")) !== expected) throw conflict(); await rename(temporary, destination); }
  finally { await unlink(temporary).catch(() => {}); }
}
export async function restoreProjectStudioVersion(scope: StudioScope, workspace: string, document: string, input: { version: string; expectedCurrentVersion: string; expectedHash: string }) {
  const initial = await context(scope, workspace, document);
  return locked(initial.root, async () => {
    const ctx = await context(scope, workspace, document);
    if (ctx.currentVersion !== input.expectedCurrentVersion || ctx.currentHash !== input.expectedHash || !["chapter_draft", "chapter_final"].includes(ctx.artifact.type)) throw conflict();
    const saved = await versions(ctx, document), selected = saved.find(v => v.id === input.version);
    if (!selected || selected.sha256 === ctx.currentHash) throw conflict();
    const manifestFile = await safeFile(ctx.root, "project.json"), manifestText = await readFile(manifestFile, "utf8"), manifest = JSON.parse(manifestText);
    // Establish all authoritative current chapter pointers before staging new
    // prose. This also invalidates derived exports for restored planning data.
    manifest.prose_chapters ??= {};
    for (const chapter of ctx.project.chapters) {
      if (!chapter.prose) continue;
      const text = await readFile(await safeFile(ctx.root, chapter.prose.relativePath), "utf8");
      manifest.prose_chapters[String(chapter.chapter)] = { ...(manifest.prose_chapters[String(chapter.chapter)] ?? {}), version: chapter.prose.version ?? 0, path: chapter.prose.relativePath, sha256: hash(text), reviewStatus: "invalidated", exportStatus: "requires-full-review" };
    }
    delete manifest.prose_export;
    await capture(ctx.root, document, ctx.currentText, saved.find(v => v.id === ctx.currentVersion)?.provenance ?? null, ctx.currentVersion);
    const now = new Date().toISOString();
    const max = Math.max(ctx.artifact.version ?? 0, ...saved.filter(v => v.id.startsWith("file:")).map(v => Number(/-v(\d+)\.[^.]+$/u.exec(v.id)?.[1] ?? 0)));
    const nextVersion = max + 1;
    if (!Number.isSafeInteger(nextVersion)) throw conflict();
    const restoredPath = ctx.artifact.relativePath.replace(/(?:-v\d+)?(\.[^.]+)$/u, "-v" + String(nextVersion).padStart(2, "0") + "$1");
    const parent = path.dirname(await safeFile(ctx.root, ctx.artifact.relativePath));
    // A valid old pointer prevents staged/orphan prose from becoming current.
    await atomic(ctx.root, "project.json", JSON.stringify(manifest, null, 2), hash(manifestText));
    const stagedManifest = await readFile(manifestFile, "utf8");
    if (hash(await readFile(await safeFile(ctx.root, ctx.artifact.relativePath), "utf8")) !== ctx.currentHash) throw conflict();
    const target = path.join(parent, path.basename(restoredPath));
    await writeFile(target, selected.text, { flag: "wx", mode: 0o600 });
    if (ctx.artifact.chapter && ["chapter_draft", "chapter_final"].includes(ctx.artifact.type)) manifest.prose_chapters[String(ctx.artifact.chapter)] = { version: nextVersion, path: restoredPath, sha256: selected.sha256, reviewStatus: "invalidated", exportStatus: "requires-full-review", provenance: recordTextOrigin(selected.text, "restored", now, selected.id) };
    manifest.updated_at = now;
    await atomic(ctx.root, "project.json", JSON.stringify(manifest, null, 2), hash(stagedManifest));
    return { id: "file:" + restoredPath, absolutePath: target, message: "已恢复为新版本，历史保留；关联审查和导出需要重新检查。" };
  });
}
export async function readProjectStudioDocument(scope: StudioScope, workspace: string, document: string) {
  const ctx = await context(scope, workspace, document), saved = await versions(ctx, document);
  return { content: ctx.currentText, sha256: ctx.currentHash, version: ctx.currentVersion, provenance: saved.find(v => v.id === ctx.currentVersion)?.provenance ?? null };
}
export async function saveProjectStudioDocument(scope: StudioScope, workspace: string, document: string, input: { content: string; expectedHash: string; inputOrigin: "author" | "unknown" }) {
  if (typeof input.content !== "string" || Buffer.byteLength(input.content) > 1024 * 1024 || !/^[a-f0-9]{64}$/u.test(input.expectedHash) || !["author", "unknown"].includes(input.inputOrigin)) throw new StudioError("STUDIO_INVALID", "文档内容或保存版本无效");
  const initial = await context(scope, workspace, document);
  return locked(initial.root, async () => {
    const ctx = await context(scope, workspace, document);
    if (ctx.currentHash !== input.expectedHash) throw conflict();
    if (ctx.artifact.type !== "chapter_draft" && ctx.artifact.type !== "chapter_final") throw new StudioError("STUDIO_INVALID", "此入口仅保存章节正文");
    const saved = await versions(ctx, document), previous = saved.find(v => v.id === ctx.currentVersion)?.provenance ?? null;
    if (ctx.currentText === input.content) return { success: true, provenance: previous };
    const now = new Date().toISOString(), provenance = recordEditedOrigin(ctx.currentText, input.content, previous, input.inputOrigin, now);
    // Save creates immutable checkpoints before and after editing, rather than
    // recording keystrokes. The shared lock also excludes runtime commits.
    await capture(ctx.root, document, ctx.currentText, previous, ctx.currentVersion);
    const manifestFile = await safeFile(ctx.root, "project.json"), manifestText = await readFile(manifestFile, "utf8"), manifest = JSON.parse(manifestText);
    manifest.prose_chapters ??= {};
    const chapter = String(ctx.artifact.chapter);
    manifest.prose_chapters[chapter] = { version: ctx.artifact.version ?? 0, path: ctx.artifact.relativePath, sha256: hash(input.content), reviewStatus: "invalidated", exportStatus: "requires-full-review", provenance };
    delete manifest.prose_export;
    manifest.updated_at = now;
    await atomic(ctx.root, ctx.artifact.relativePath, input.content, ctx.currentHash);
    try { await atomic(ctx.root, "project.json", JSON.stringify(manifest, null, 2), hash(manifestText)); }
    catch (error) {
      // Roll back only our exact bytes while the manifest is unchanged. Never
      // overwrite another writer to repair a failed commit.
      if (await readFile(manifestFile, "utf8") === manifestText) await atomic(ctx.root, ctx.artifact.relativePath, ctx.currentText, hash(input.content)).catch(() => {});
      throw error;
    }
    return { success: true, provenance };
  });
}

async function manuscriptContext(scope: StudioScope, workspace: string) {
  if (scope.kind !== "long-fiction" && scope.kind !== "short-fiction") throw new StudioError("STUDIO_INVALID", "整本文稿仅适用于小说项目");
  const root = await resolveStudioScope(scope, workspace);
  const project = await readNovelProjectAtDirectory(path.join(workspace, "novel-projects"), root, scope.kind);
  if (!project) throw new StudioError("STUDIO_NOT_FOUND", "小说项目不存在", 404);
  const chapters = await Promise.all([...project.chapters].sort((a, b) => a.chapter - b.chapter).flatMap(chapter => chapter.prose ? [
    (async () => ({ chapter: chapter.chapter, path: chapter.prose!.relativePath, version: chapter.prose!.version ?? 0,
      content: await readFile(await safeFile(root, chapter.prose!.relativePath), "utf8") }))(),
  ] : []));
  if (!chapters.length) throw new StudioError("STUDIO_NOT_FOUND", "还没有可以汇总的章节正文", 404);
  const revision = hash(JSON.stringify({ scope, chapters: chapters.map(chapter => ({ chapter: chapter.chapter, path: chapter.path, sha256: hash(chapter.content) })) }));
  return { root, chapters, revision };
}

export async function readProjectManuscript(scope: StudioScope, workspace: string): Promise<NovelManuscript> {
  const root = await resolveStudioScope(scope, workspace);
  return locked(root, async () => {
    const current = await manuscriptContext(scope, workspace);
    return { revision: current.revision, chapters: current.chapters.map(({ chapter, content }) => ({ chapter, content })),
      content: current.chapters.map(chapter => splitNovelEditorFrontmatter(chapter.content).body).join("\n\n") };
  });
}

export async function saveProjectManuscript(scope: StudioScope, workspace: string, input: {
  chapters: ManuscriptChapter[]; expectedRevision: string; inputOrigin: "author" | "unknown";
}): Promise<{ success: true; revision: string }> {
  if (!input || !/^[a-f0-9]{64}$/u.test(input.expectedRevision) || !["author", "unknown"].includes(input.inputOrigin)
    || !Array.isArray(input.chapters) || !input.chapters.length || input.chapters.length > 10000
    || input.chapters.some(chapter => !chapter || !Number.isSafeInteger(chapter.chapter) || chapter.chapter < 1
      || typeof chapter.content !== "string" || Buffer.byteLength(chapter.content) > 1024 * 1024)) {
    throw new StudioError("STUDIO_INVALID", "整本文稿内容或保存版本无效");
  }
  const root = await resolveStudioScope(scope, workspace);
  return locked(root, async () => {
    const current = await manuscriptContext(scope, workspace);
    if (current.revision !== input.expectedRevision || input.chapters.length !== current.chapters.length
      || input.chapters.some((chapter, index) => chapter.chapter !== current.chapters[index].chapter)) throw conflict();
    const changes = current.chapters.flatMap((chapter, index) => chapter.content === input.chapters[index].content
      ? [] : [{ ...chapter, next: input.chapters[index].content }]);
    if (!changes.length) return { success: true, revision: current.revision };
    await capture(root, "full_text:0:0", current.chapters.map(chapter => splitNovelEditorFrontmatter(chapter.content).body).join("\n\n"), null, "manuscript:" + current.revision);
    const manifestFile = await safeFile(root, "project.json"), manifestText = await readFile(manifestFile, "utf8"), manifest = JSON.parse(manifestText);
    const now = new Date().toISOString();
    manifest.prose_chapters ??= {};
    for (const chapter of changes) {
      const previous: TextProvenance | null = manifest.prose_chapters[String(chapter.chapter)]?.provenance ?? null;
      await capture(root, `chapter_prose:${chapter.chapter}:0`, chapter.content, previous, "file:" + chapter.path);
      manifest.prose_chapters[String(chapter.chapter)] = { version: chapter.version, path: chapter.path,
        sha256: hash(chapter.next), reviewStatus: "invalidated", exportStatus: "requires-full-review",
        provenance: recordEditedOrigin(chapter.content, chapter.next, previous, input.inputOrigin, now) };
    }
    delete manifest.prose_export;
    manifest.updated_at = now;
    const written: typeof changes = [];
    try {
      for (const chapter of changes) {
        await atomic(root, chapter.path, chapter.next, hash(chapter.content));
        written.push(chapter);
      }
      await atomic(root, "project.json", JSON.stringify(manifest, null, 2), hash(manifestText));
    } catch (error) {
      if (await readFile(manifestFile, "utf8") === manifestText) {
        for (const chapter of written.reverse()) await atomic(root, chapter.path, chapter.content, hash(chapter.next)).catch(() => {});
      }
      throw error;
    }
    return { success: true, revision: (await manuscriptContext(scope, workspace)).revision };
  });
}
