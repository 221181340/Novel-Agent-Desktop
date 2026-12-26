import path from "node:path";

import { parseFormDataWithinLimit, RequestBodyTooLargeError } from "../../../../lib/bounded-form-data.ts";
import {
  indexNovelProjects,
} from "../../../../lib/novel/project-index.ts";
import {
  createBookAnalysisProject,
  deleteBookAnalysisProject,
  listBookAnalysisProjects,
  type BookAnalysisProjectSummary,
} from "../../../../lib/novel/book-analysis-projects.ts";
import { importBookAnalysisText } from "../../../../lib/novel/book-analysis-runtime.ts";
import { createNovelProject } from "../../../../lib/novel/project-create.ts";
import type { NovelProjectIndexResult } from "../../../../lib/novel/project-types.ts";
import type { NovelModuleType } from "../../../../lib/novel/project-types.ts";
import { resolveNovelWorkspaceRoot } from "../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

type WorkspaceModuleType = NovelModuleType | "book-analysis";
const MAX_BOOK_ANALYSIS_IMPORT_BYTES = 25 * 1024 * 1024;

function projectTitleFromFileName(fileName: string): string {
  const baseName = path.basename(fileName.trim()).replace(/\.txt$/iu, "").normalize("NFKC").trim();
  return (baseName || "未命名拆书").slice(0, 200);
}

function requestedModuleType(request: Request): WorkspaceModuleType | null | Response {
  const value = new URL(request.url).searchParams.get("moduleType")?.trim();
  if (!value || value === "all") return null;
  if (value === "long-fiction" || value === "short-fiction" || value === "book-analysis") return value;
  return Response.json({ error: "moduleType is invalid" }, { status: 400 });
}

/** Novel workspace project index. Workspace selection is server-owned. */
export async function GET(request: Request): Promise<Response> {
  try {
    const moduleType = requestedModuleType(request);
    if (moduleType instanceof Response) return moduleType;

    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) {
      return Response.json(
        {
          error: "Novel workspace is not configured",
          environmentVariable: "NOVEL_AGENT_WORKSPACE_ROOT",
        },
        { status: 404 },
      );
    }

    const [index, bookAnalysisProjects] = await Promise.all([
      // Keep the isolated book-analysis view from touching the fiction index.
      moduleType === "book-analysis"
        ? Promise.resolve({ projects: [], diagnostics: [] } as NovelProjectIndexResult)
        : indexNovelProjects(path.join(workspaceRoot, "novel-projects")),
      // Book analysis has its own module and storage root. Never include its
      // summaries in a long/short filtered response; the unfiltered workspace
      // view is the only combined index by contract.
      moduleType === "long-fiction" || moduleType === "short-fiction"
        ? Promise.resolve([] as BookAnalysisProjectSummary[])
        : listBookAnalysisProjects(workspaceRoot),
    ]);
    const projects = index.projects
      .filter((project) => !moduleType || (moduleType !== "book-analysis" && project.moduleType === moduleType));

    return Response.json({
      workspaceRoot,
      projects,
      bookAnalysisProjects,
      diagnostics: index.diagnostics,
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}

/** Create a long, short, or isolated book-analysis project. */
export async function POST(request: Request): Promise<Response> {
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) {
      return Response.json({ error: "Novel workspace is not configured" }, { status: 404 });
    }
    const contentType = request.headers.get("content-type")?.toLocaleLowerCase("en-US") ?? "";
    if (contentType.startsWith("multipart/form-data")) {
      const form = await parseFormDataWithinLimit(request, MAX_BOOK_ANALYSIS_IMPORT_BYTES);
      if (form.get("moduleType") !== "book-analysis") {
        return Response.json({ error: "moduleType is invalid" }, { status: 400 });
      }
      const file = form.get("file");
      if (!(file instanceof File)) {
        return Response.json({ error: "请选择一个 TXT 文件" }, { status: 422 });
      }
      const project = await createBookAnalysisProject(workspaceRoot, projectTitleFromFileName(file.name));
      try {
        const analysis = await importBookAnalysisText({
          projectPath: project.projectPath,
          fileName: file.name,
          bytes: new Uint8Array(await file.arrayBuffer()),
          idempotencyKey: request.headers.get("idempotency-key") ?? undefined,
        });
        const readyProject = (await listBookAnalysisProjects(workspaceRoot))
          .find((candidate) => candidate.projectId === project.projectId) ?? project;
        return Response.json({ success: true, project: readyProject, analysis }, { status: 201 });
      } catch (error) {
        await deleteBookAnalysisProject(workspaceRoot, project.projectId).catch(() => undefined);
        throw error;
      }
    }

    const body = await request.json().catch(() => null) as {
      moduleType?: unknown;
      title?: unknown;
      projectId?: unknown;
    } | null;
    const moduleType = body?.moduleType;
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 200) {
      return Response.json({ error: "title must be between 1 and 200 characters" }, { status: 400 });
    }
    if (moduleType === "book-analysis") {
      const project = await createBookAnalysisProject(workspaceRoot, title);
      return Response.json({ success: true, project }, { status: 201 });
    }
    if (moduleType !== "long-fiction" && moduleType !== "short-fiction") {
      return Response.json({ error: "moduleType is invalid" }, { status: 400 });
    }
    const projectId = body?.projectId === undefined
      ? undefined
      : typeof body.projectId === "string" ? body.projectId.trim() : "";
    if (projectId !== undefined && (!projectId || projectId.length > 160)) {
      return Response.json({ error: "projectId is invalid" }, { status: 400 });
    }
    const project = await createNovelProject({ workspaceRoot, moduleType, title, projectId });
    return Response.json({ success: true, project }, { status: 201 });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "TXT 文件过大" }, { status: 413 });
    }
    const message = error instanceof Error ? error.message : String(error);
    return Response.json(
      { error: message },
      { status: /请选择|编码|正文|章节/u.test(message) ? 422 : 500 },
    );
  }
}
