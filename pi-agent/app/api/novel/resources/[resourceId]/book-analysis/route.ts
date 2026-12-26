import path from "node:path";

import {
  createBookAnalysisProject,
  deleteBookAnalysisProject,
  listBookAnalysisProjects,
} from "../../../../../../lib/novel/book-analysis-projects.ts";
import { importBookAnalysisText } from "../../../../../../lib/novel/book-analysis-runtime.ts";
import { getNovelResourceDownload } from "../../../../../../lib/novel/resource-library.ts";
import { getNovelResourceDetail } from "../../../../../../lib/novel/resource-library.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

function safeImportFileName(title: string): string {
  const safeTitle = title
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
    .replace(/[. ]+$/u, "")
    .trim()
    .slice(0, 160);
  return `${safeTitle || "未命名小说"}.txt`;
}

/** Create (or reuse) an isolated book-analysis project from a catalog resource. */
export async function POST(
  request: Request,
  context: { params: Promise<{ resourceId: string }> },
): Promise<Response> {
  const resourceId = (await context.params).resourceId.trim();
  if (!/^[a-f0-9]{24}$/u.test(resourceId)) {
    return Response.json({ error: "小说资源编号无效" }, { status: 400 });
  }
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) return Response.json({ error: "小说资源工作区尚未配置" }, { status: 404 });

    const existing = (await listBookAnalysisProjects(workspaceRoot))
      .find((project) => project.sourceResourceId === resourceId);
    if (existing) return Response.json({ success: true, alreadyExists: true, project: existing }, { status: 200 });

    const [resource, download] = await Promise.all([
      getNovelResourceDetail(workspaceRoot, resourceId),
      getNovelResourceDownload(workspaceRoot, resourceId),
    ]);
    if (!resource || !download) return Response.json({ error: "没有找到这本小说" }, { status: 404 });

    const project = await createBookAnalysisProject(workspaceRoot, resource.title, { sourceResourceId: resourceId });
    try {
      const analysis = await importBookAnalysisText({
        projectPath: project.projectPath,
        fileName: safeImportFileName(resource.title || path.basename(download.fileName, path.extname(download.fileName))),
        bytes: download.bytes,
        sourceResourceId: resourceId,
        idempotencyKey: request.headers.get("idempotency-key") ?? undefined,
      });
      const readyProject = (await listBookAnalysisProjects(workspaceRoot))
        .find((candidate) => candidate.projectId === project.projectId) ?? project;
      return Response.json({ success: true, alreadyExists: false, project: readyProject, analysis }, { status: 201 });
    } catch (error) {
      // A failed import must not leave an empty project in the user's list.
      await deleteBookAnalysisProject(workspaceRoot, project.projectId).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: /编码|正文|章节|没有找到/u.test(message) ? 422 : 500 });
  }
}
