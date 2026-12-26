import { lstat, readdir, realpath, unlink } from "node:fs/promises";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { invalidateSessionPathCache, readFirstLineAsync } from "../session-reader.ts";
import { withFileLock } from "../session-lock.ts";
import { novelBindingMatchesSessionCwd, type NovelSessionBinding } from "./session-bindings.ts";
import type { NovelModuleType } from "./project-types.ts";

/** Only explicit project bindings authorize deletion; filenames alone do not. */
export async function deleteNovelProjectHistory(options: {
  bindings: Readonly<Record<string, NovelSessionBinding>>;
  projectId: string;
  moduleType: NovelModuleType;
  workspaceRoot: string;
  projectDirectory: string;
  agentDirectory?: string;
}): Promise<void> {
  const selected = Object.entries(options.bindings).filter(([, binding]) =>
    binding.projectId === options.projectId && binding.moduleType === options.moduleType
    && novelBindingMatchesSessionCwd(binding, options.workspaceRoot));
  if (!selected.length) return;
  for (const [id, binding] of selected) {
    if (!/^[a-zA-Z0-9-]+$/u.test(id)
      || !novelBindingMatchesSessionCwd({ workspaceRoot: binding.projectDirectory }, options.projectDirectory)) {
      throw new Error("项目历史对话绑定不一致，未删除文件");
    }
  }
  const agentDirectory = await realpath(options.agentDirectory ?? getAgentDir());
  const sessionsRoot = path.join(agentDirectory, "sessions");
  const directory = path.join(sessionsRoot, `--${path.resolve(options.workspaceRoot).replace(/^[/\\]/u, "").replace(/[/\\:]/gu, "-")}--`);
  for (const folder of [sessionsRoot, directory]) {
    const stat = await lstat(folder).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat) return;
    if (!stat.isDirectory() || stat.isSymbolicLink()
      || !novelBindingMatchesSessionCwd({ workspaceRoot: folder }, await realpath(/* turbopackIgnore: true */ folder))) {
      throw new Error("历史对话目录不安全，未删除文件");
    }
  }
  const names = await readdir(directory);
  const files: Array<{ id: string; file: string; binding: NovelSessionBinding }> = [];
  for (const [id, binding] of selected) {
    const matches = names.filter((name) => name.endsWith(`_${id}.jsonl`));
    if (matches.length > 1) throw new Error("项目历史对话文件重复，未删除文件");
    if (matches[0]) files.push({ id, binding, file: path.join(directory, matches[0]) });
  }
  async function validate(file: string, id: string, binding: NovelSessionBinding): Promise<boolean> {
    const stat = await lstat(file).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat) return false;
    if (!stat.isFile() || stat.isSymbolicLink()
      || !novelBindingMatchesSessionCwd({ workspaceRoot: directory }, path.dirname(await realpath(file)))) {
      throw new Error("项目历史对话文件不安全，未删除文件");
    }
    const header = JSON.parse(await readFirstLineAsync(file) ?? "null") as { type?: unknown; id?: unknown; cwd?: unknown } | null;
    if (!header || header.type !== "session" || header.id !== id || typeof header.cwd !== "string"
      || !novelBindingMatchesSessionCwd(binding, header.cwd)) throw new Error("项目历史对话内容与绑定不一致，未删除文件");
    return true;
  }
  // Preflight every file before deleting any, then recheck under its write lock.
  for (const { file, id, binding } of files) await validate(file, id, binding);
  for (const { file, id, binding } of files) {
    await withFileLock(file, async () => {
      if (await validate(file, id, binding)) await unlink(file);
    });
    invalidateSessionPathCache(id);
  }
}
