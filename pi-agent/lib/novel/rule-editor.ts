import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { withFileLock } from "../session-lock.ts";
import type { RuleDocument, RuleDomain, RuleFile, RuleHistoryEntry, RuleKind } from "./rule-editor-types.ts";

const MAX_BYTES = 512 * 1024;
const ROOT_FILES = new Set([
  "AGENTS.md", "CREATION-WORKFLOW.md", "chapter-outline-core.md", "chapter-hook-core.md",
  "opening-three-chapters.md", "prose-generative-core.md", "opening-prose-generative.md",
  "prose-writing-core.md", "opening-prose-writing.md",
]);
const DIRECTORIES = [
  ".pi/skills", ".pi/prompts", "novel-domains/short-form/prompts", "novel-domains/short-form/workflows",
  "novel-domains/short-form/skills", "novel-domains/long-form/prompts", "novel-domains/long-form/workflows",
  "novel-domains/shared",
];

export class RuleEditorError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function classify(relative: string): { domain: RuleDomain; kind: RuleKind } | null {
  if (!relative.endsWith(".md") || relative.includes("\\") || relative.split("/").some(p => !p || p === "." || p === ".." || p.includes(":"))) return null;
  const domain = relative.startsWith("novel-domains/short-form/") ? "short" : relative === "AGENTS.md" || relative.startsWith("novel-domains/shared/") || relative.startsWith(".pi/prompts/") ? "shared" : "long";
  if (ROOT_FILES.has(relative)) return { domain, kind: relative.includes("WORKFLOW") ? "workflow" : "reference" };
  if (/^(?:\.pi\/prompts|novel-domains\/(?:short-form|long-form|shared)\/prompts)\/[^/]+\.md$/u.test(relative)) return { domain, kind: "prompt" };
  if (/^novel-domains\/(?:short-form|long-form|shared)\/workflows\/[^/]+\.md$/u.test(relative)) return { domain, kind: "workflow" };
  if (/^(?:\.pi\/skills\/novel-[^/]+|novel-domains\/(?:short-form|shared)\/skills\/[^/]+)\/(?:SKILL\.md|references\/.+\.md)$/u.test(relative)) return { domain, kind: relative.endsWith("/SKILL.md") ? "skill" : "reference" };
  return null;
}

// Reject symlinks/junctions at every component, including the history directory.
async function safePath(root: string, relative: string, createDirectories = false): Promise<string> {
  const canonicalRoot = await realpath(root);
  const parts = relative.split("/");
  let current = canonicalRoot;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    if (createDirectories && i < parts.length - 1) await mkdir(current).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT" && i === parts.length - 1 && createDirectories) return null; throw error; });
    if (info?.isSymbolicLink() || (i < parts.length - 1 && !info?.isDirectory())) throw new RuleEditorError("文件路径包含链接或无效目录，无法编辑。", 403);
  }
  return current;
}

export async function readRuleFile(root: string, relative: string): Promise<RuleDocument> {
  const classification = classify(relative);
  if (!classification) throw new RuleEditorError("只能编辑规则列表中的 Markdown 文件。", 403);
  const absolutePath = await safePath(root, relative);
  const info = await lstat(absolutePath);
  if (!info.isFile() || info.size > MAX_BYTES) throw new RuleEditorError("规则文件过大或不是普通文件。");
  const content = await readFile(absolutePath, "utf8");
  const heading = /^#\s+(.+)$/mu.exec(content)?.[1]?.trim();
  const title = heading || (relative.endsWith("/SKILL.md") ? relative.split("/").at(-2)! : path.basename(relative, ".md"));
  return { path: relative, title, ...classification, content, absolutePath, revision: createHash("sha256").update(content).digest("hex"), modifiedAt: info.mtime.toISOString() };
}

export async function listRuleFiles(root: string): Promise<RuleFile[]> {
  const candidates = [...ROOT_FILES];
  async function walk(relative: string) {
    let directory: string;
    try { directory = await safePath(root, relative); }
    catch (error) { if (error instanceof RuleEditorError || (error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const child = `${relative}/${entry.name}`;
      if (entry.isFile() && classify(child)) candidates.push(child);
      if (entry.isDirectory() && !["scripts", "tests", "node_modules", "fixtures", ".git"].includes(entry.name)) await walk(child);
    }
  }
  for (const directory of DIRECTORIES) await walk(directory);
  const files: RuleFile[] = [];
  for (const relative of [...new Set(candidates)]) {
    try {
      const { path: filePath, title, domain, kind } = await readRuleFile(root, relative);
      files.push({ path: filePath, title, domain, kind });
    } catch (error) {
      if (error instanceof RuleEditorError || (error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function historyDirectory(relative: string) {
  return `.pi/rule-history/${createHash("sha256").update(relative).digest("hex")}`;
}

export async function listRuleHistory(root: string, relative: string): Promise<RuleHistoryEntry[]> {
  await readRuleFile(root, relative);
  try {
    const directory = await safePath(root, historyDirectory(relative));
    const files = await readdir(directory);
    return files.filter(id => /^\d{13}-[a-f0-9-]{36}\.md$/u.test(id)).sort().reverse().slice(0, 50)
      .map(id => ({ id, savedAt: new Date(Number(id.slice(0, 13))).toISOString() }));
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
}

export async function readRuleHistory(root: string, relative: string, id: string): Promise<string> {
  await readRuleFile(root, relative);
  if (!/^\d{13}-[a-f0-9-]{36}\.md$/u.test(id)) throw new RuleEditorError("历史版本无效。");
  return readFile(await safePath(root, `${historyDirectory(relative)}/${id}`), "utf8");
}

export async function saveRuleFile(root: string, relative: string, content: string, expectedRevision: string): Promise<RuleDocument> {
  if (!content.trim() || Buffer.byteLength(content) > MAX_BYTES) throw new RuleEditorError("规则不能为空，且不能超过 512 KB。");
  if (relative.endsWith("/writer-policy-short-v3.md") && [...content].length > 12_000) throw new RuleEditorError("短篇正文策略不能超过 12000 个字符。");
  const initial = await readRuleFile(root, relative);
  return withFileLock(initial.absolutePath, async () => {
    const current = await readRuleFile(root, relative);
    if (current.revision !== expectedRevision) throw new RuleEditorError("本地文件已被其他窗口或程序修改。你的编辑仍保留，请比较最新文件后再保存。", 409);
    if (current.content === content) return current;
    const backup = await safePath(root, `${historyDirectory(relative)}/${Date.now()}-${randomUUID()}.md`, true);
    await writeFile(backup, current.content, { flag: "wx" });
    const temporary = path.join(path.dirname(current.absolutePath), `.rule-editor-${randomUUID()}.tmp`);
    try {
      const mode = (await lstat(current.absolutePath)).mode;
      await writeFile(temporary, content, { flag: "wx", mode });
      const latest = await readRuleFile(root, relative);
      if (latest.revision !== expectedRevision) throw new RuleEditorError("保存期间文件发生变化，请重新比较后保存。", 409);
      await rename(temporary, latest.absolutePath);
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    }
    return readRuleFile(root, relative);
  });
}
