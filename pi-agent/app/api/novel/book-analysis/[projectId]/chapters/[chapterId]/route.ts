import {
  readBookAnalysisChapterText,
  readBookAnalysisState,
} from "../../../../../../../lib/novel/book-analysis-runtime.ts";
import { resolveBookAnalysisProject } from "../../_shared.ts";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ projectId: string; chapterId: string }> },
): Promise<Response> {
  try {
    const params = await context.params;
    const resolved = await resolveBookAnalysisProject(params.projectId);
    if ("response" in resolved && resolved.response) return resolved.response;
    const state = await readBookAnalysisState(resolved.project!.projectPath);
    const chapter = state.chapters.find((item) => item.chapterId === params.chapterId);
    if (!chapter) return Response.json({ error: "章节不存在" }, { status: 404 });
    const text = await readBookAnalysisChapterText(resolved.project!.projectPath, chapter);
    return Response.json({ chapterId: chapter.chapterId, title: chapter.title, text });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
