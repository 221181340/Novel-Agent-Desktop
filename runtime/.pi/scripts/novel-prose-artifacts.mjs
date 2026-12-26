import { createHash } from "node:crypto";
import { readFile, realpath, readdir } from "node:fs/promises";
import { resolve, relative, isAbsolute } from "node:path";

/** Trusted run policy is persisted by the caller, never accepted from model tool
 * arguments. Normal projects and explicit revision tickets keep their own paths. */
export async function assertNovelProseGenerationAuthorization({ projectDirectory, projectId, chapter, version, operation, content }) {
  let policy;
  try { policy = JSON.parse(await readFile(resolve(projectDirectory, "state/prose-generation-authorization.json"), "utf8")); }
  catch (error) { if (error.code === "ENOENT") return; throw error; }
  if (policy.schemaVersion !== "short-generation-authorization-v1" || policy.projectId !== projectId
    || policy.automaticRevision !== false || !Number.isSafeInteger(policy.chapterCount) || policy.chapterCount < 1
    || !Number.isSafeInteger(chapter) || chapter < 1 || chapter > policy.chapterCount
    || !["generate", "save"].includes(operation)
    || (policy.maximumUnitChars !== undefined && (!Number.isSafeInteger(policy.maximumUnitChars) || policy.maximumUnitChars < 1))) throw new Error("short generation authorization binding mismatch");
  const manifest = JSON.parse(await readFile(resolve(projectDirectory, "project.json"), "utf8"));
  if (manifest.story_mode !== "short" || manifest.project_id !== projectId) throw new Error("short generation authorization project mismatch");
  const committed = await readCommittedProsePointer(projectDirectory, "short", chapter);
  const pattern = new RegExp(`^chapter-${String(chapter).padStart(4, "0")}(?:-v\\d+)?\\.md$`, "u");
  let names;
  try { names = (await readdir(resolve(projectDirectory, "chapters"))).filter(name => pattern.test(name)); }
  catch (error) { if (error.code !== "ENOENT") throw error; names = []; }
  if (!committed && !names.length) return policy;
  if (operation === "save" && typeof content === "string") {
    const normalized = content.endsWith("\n") ? content : `${content}\n`;
    const targetVersion = version ?? 0;
    if (committed) {
      if (committed.version === targetVersion && committed.text === normalized) return;
    } else if (names.length === 1 && Number(/-v(\d+)\.md$/u.exec(names[0])?.[1] ?? 0) === targetVersion) {
      if (await readFile(resolve(projectDirectory, "chapters", names[0]), "utf8") === normalized) return;
    }
  }
  throw new Error("SHORT_REVISION_NOT_AUTHORIZED: chapter already saved; continue the missing chapter, or obtain explicit revision authorization");
}

/** A missing pointer is legacy, not permission to ignore a corrupt new pointer. */
export async function readCommittedProsePointer(root, mode, chapter) {
	const manifest = JSON.parse(await readFile(resolve(root, "project.json"), "utf8"));
	const entry = manifest.prose_chapters?.[String(chapter)];
	if (entry === undefined) return null;
	const directory = mode === "short" ? "chapters" : "chapters/(?:drafts|final)";
	if (!entry || !Number.isSafeInteger(entry.version) || entry.version < 0
		|| typeof entry.path !== "string" || !new RegExp(`^${directory}/chapter-${String(chapter).padStart(4, "0")}(?:-v\\d+)?\\.md$`, "u").test(entry.path)
		|| !/^[a-f0-9]{64}$/u.test(entry.sha256)) throw new Error("invalid committed prose pointer");
	if (Number(/-v(\d+)\.md$/u.exec(entry.path)?.[1] ?? 0) !== entry.version) throw new Error("committed prose pointer version mismatch");
	const file = await realpath(resolve(root, entry.path));
	const rel = relative(await realpath(root), file);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("committed prose path escapes project");
	const text = await readFile(file, "utf8");
	if (createHash("sha256").update(text).digest("hex") !== entry.sha256) throw new Error("committed prose hash mismatch");
	return { ...entry, text };
}
