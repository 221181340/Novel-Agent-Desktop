import path from "node:path";
import { findNovelProjectManifest } from "./project-index.ts";
import { resolveShortTask } from "./short-task-store.ts";
import { resolveNovelWorkspaceRoot } from "./workspace-root.ts";
import { StudioError } from "./studio-store.ts";
import type { StudioKind, StudioScope } from "./studio-types.ts";

export function parseStudioScope(url: string): StudioScope {
  const params = new URL(url).searchParams;
  const kind = params.get("kind");
  const rawId = params.get("id");
  const id = rawId?.trim();
  if (!kind || !["long-fiction", "short-fiction", "short-continuation", "short-imitation"].includes(kind) || !id || id.length > 200 || /[\u0000-\u001f\u007f/\\]/u.test(rawId!) || id === "." || id === "..") {
    throw new StudioError("STUDIO_INVALID", "作品标识无效");
  }
  return { kind: kind as StudioKind, id };
}
export async function resolveStudioScope(scope: StudioScope, workspaceRoot?: string): Promise<string> {
  const workspace = workspaceRoot ?? await resolveNovelWorkspaceRoot();
  if (!workspace) throw new StudioError("STUDIO_NOT_FOUND", "小说工作区不可用", 404);
  if (scope.kind === "short-continuation" || scope.kind === "short-imitation") {
    return (await resolveShortTask({ workspaceRoot: workspace, taskType: scope.kind, taskId: scope.id })).taskRoot;
  }
  const project = await findNovelProjectManifest(path.join(workspace, "novel-projects"), scope.id, scope.kind);
  if (!project) throw new StudioError("STUDIO_NOT_FOUND", "小说项目不存在或归属不明确", 404);
  return project.projectPath;
}
