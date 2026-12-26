import { lstat } from "node:fs/promises";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { getLtmConfig } from "../ltm/config.ts";
import { projectIdFromCwd } from "../ltm/project-id.ts";
import { SqliteBackend } from "../ltm/sqlite-backend.ts";

export async function deleteNovelProjectMemory(projectDirectory: string, agentDirectory = getAgentDir()): Promise<void> {
  const config = getLtmConfig(agentDirectory);
  // Local memory can still exist when memory collection has been disabled.
  const stat = await lstat(config.dbPath).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return;
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("项目记忆数据库路径不安全");
  const backend = new SqliteBackend(config.dbPath);
  try {
    await backend.deleteProject(projectIdFromCwd(projectDirectory));
  } finally {
    await backend.close();
  }
}
