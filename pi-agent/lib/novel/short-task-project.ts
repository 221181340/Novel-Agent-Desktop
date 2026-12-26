import path from "node:path";

import { findNovelProjectManifest } from "./project-index.ts";
import type { ShortTaskProjectContextStatus } from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export function normalizeShortTaskProjectId(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new ShortTaskValidationError("INVALID_PROJECT_ID", "短篇项目 ID 无效");
  }
  const projectId = value.trim();
  if (!projectId || projectId.length > 160 || /[\\/\u0000-\u001f]/u.test(projectId)) {
    throw new ShortTaskValidationError("INVALID_PROJECT_ID", "短篇项目 ID 无效");
  }
  return projectId;
}

export async function resolveShortTaskProject(workspaceRoot: string, projectId: string) {
  return findNovelProjectManifest(path.join(path.resolve(workspaceRoot), "novel-projects"), projectId, "short-fiction");
}

export async function assertShortTaskProject(workspaceRoot: string, projectId: string): Promise<void> {
  if (!(await resolveShortTaskProject(workspaceRoot, projectId))) {
    throw new ShortTaskValidationError("PROJECT_NOT_FOUND", "短篇项目不存在，或项目类型不是短篇");
  }
}

export async function shortTaskProjectContextStatus(
  workspaceRoot: string,
  projectId: string | null | undefined,
): Promise<ShortTaskProjectContextStatus> {
  if (!projectId) return "unbound";
  return (await resolveShortTaskProject(workspaceRoot, projectId)) ? "bound" : "stale";
}
