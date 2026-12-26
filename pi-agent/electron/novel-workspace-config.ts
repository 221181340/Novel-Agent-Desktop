import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";

/** An installation owns its workspace binding; explicit environment overrides win. */
export function readPackagedNovelWorkspaceRoot(resourcesRoot: string): string | null {
  const file = path.join(resourcesRoot, "novel-workspace.json");
  let state;
  try { state = lstatSync(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  if (!state.isFile() || state.isSymbolicLink() || state.size > 4096) throw new Error("客户端工作区绑定文件无效");
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!value || typeof value !== "object" || !("schemaVersion" in value) || value.schemaVersion !== 1
    || !("workspaceRoot" in value) || typeof value.workspaceRoot !== "string" || !path.isAbsolute(value.workspaceRoot)
    || !value.workspaceRoot.trim() || /[\u0000-\u001f]/u.test(value.workspaceRoot)) throw new Error("客户端工作区绑定必须是有效的绝对路径");
  return path.resolve(value.workspaceRoot);
}
