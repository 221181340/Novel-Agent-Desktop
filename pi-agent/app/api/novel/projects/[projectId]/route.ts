import path from "node:path";
import { findNovelProjectManifest } from "../../../../../lib/novel/project-index.ts";
import { deleteNovelProjectHistory } from "../../../../../lib/novel/project-history-delete.ts";
import { deleteNovelProjectMemory } from "../../../../../lib/novel/project-memory-delete.ts";
import { deleteBookAnalysisProject, listBookAnalysisProjects, renameBookAnalysisProject } from "../../../../../lib/novel/book-analysis-projects.ts";
import { stopBookAnalysisJob } from "../../../../../lib/novel/book-analysis-runner.ts";
import { deleteNovelProject, renameNovelProject } from "../../../../../lib/novel/project-create.ts";
import {
  readNovelSessionBindings,
  removeNovelProjectBindings,
} from "../../../../../lib/novel/session-bindings.ts";
import { destroyBoundNovelProjectSessions } from "../../../../../lib/novel/project-session-lifecycle.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../lib/novel/workspace-root.ts";
import type { NovelModuleType } from "../../../../../lib/novel/project-types.ts";

export const dynamic = "force-dynamic";

function requestedModuleType(request: Request): NovelModuleType | "book-analysis" | null {
  const value = new URL(request.url).searchParams.get("moduleType");
  return value === "long-fiction" || value === "short-fiction" || value === "book-analysis" ? value : null;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) return Response.json({ error: "Novel workspace is not configured" }, { status: 404 });
    const moduleType = requestedModuleType(request);
    if (!moduleType) return Response.json({ error: "moduleType is invalid" }, { status: 400 });
    const projectId = (await context.params).projectId.trim();
    if (!projectId || projectId.length > 160 || /[\\/\u0000-\u001f]/u.test(projectId)) {
      return Response.json({ error: "projectId is invalid" }, { status: 400 });
    }
    const body = await request.json().catch(() => null) as { title?: unknown } | null;
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 200) {
      return Response.json({ error: "title must be between 1 and 200 characters" }, { status: 400 });
    }

    const project = moduleType === "book-analysis"
      ? await renameBookAnalysisProject(workspaceRoot, projectId, title)
      : await renameNovelProject({ workspaceRoot, moduleType, projectId, title });
    return Response.json({ success: true, project });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const notFound = /not found/iu.test(message);
    return Response.json({ error: message }, { status: notFound ? 404 : 500 });
  }
}


export async function DELETE(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) return Response.json({ error: "Novel workspace is not configured" }, { status: 404 });
    const moduleType = requestedModuleType(request);
    if (!moduleType) return Response.json({ error: "moduleType is invalid" }, { status: 400 });
    const projectId = (await context.params).projectId.trim();
    if (!projectId || projectId.length > 160 || /[\\/\u0000-\u001f]/u.test(projectId)) {
      return Response.json({ error: "projectId is invalid" }, { status: 400 });
    }

    if (moduleType === "book-analysis") {
      const project = (await listBookAnalysisProjects(workspaceRoot)).find((candidate) => candidate.projectId === projectId);
      if (!project) return Response.json({ error: "Book analysis project not found" }, { status: 404 });
      // Stop before removing the directory. Otherwise an in-flight runner can
      // continue writing into a deleted path (or a newly recreated project
      // with the same id), leaking results across project lifecycles.
      await stopBookAnalysisJob(project.projectPath);
      await deleteBookAnalysisProject(workspaceRoot, projectId);
    } else {
      // Drain bound wrappers before removing the directory. A live wrapper
      // keeps its project-specific tools/LTM scope and could otherwise finish
      // an in-flight turn into a newly recreated project with the same id.
      const project = await findNovelProjectManifest(path.join(workspaceRoot, "novel-projects"), projectId, moduleType);
      if (!project) return Response.json({ error: "Novel project not found" }, { status: 404 });
      const bindings = await readNovelSessionBindings(undefined, true);
      await destroyBoundNovelProjectSessions(bindings, projectId, moduleType, workspaceRoot);
      await deleteNovelProjectHistory({ bindings, projectId, moduleType, workspaceRoot, projectDirectory: project.projectPath });
      await deleteNovelProjectMemory(project.projectPath);
      await deleteNovelProject({
        workspaceRoot,
        moduleType,
        projectId,
      });
      await removeNovelProjectBindings(projectId, moduleType, workspaceRoot);
    }

    return Response.json({ success: true, projectId, moduleType });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const notFound = /not found/iu.test(message);
    return Response.json({ error: message }, { status: notFound ? 404 : 500 });
  }
}
