import { reparseBookAnalysisChapters } from "../../../../../../lib/novel/book-analysis-runtime.ts";
import { isBookAnalysisJobActive } from "../../../../../../lib/novel/book-analysis-runner.ts";
import { resolveBookAnalysisProject } from "../_shared.ts";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  try {
    const resolved = await resolveBookAnalysisProject((await context.params).projectId);
    if ("response" in resolved && resolved.response) return resolved.response;
    if (isBookAnalysisJobActive(resolved.project!.projectPath)) return Response.json({ error: "分析进行中，暂时不能重新识别章节" }, { status: 409 });
    return Response.json(await reparseBookAnalysisChapters(resolved.project!.projectPath));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
