import { readBookAnalysisDetail } from "../../../../../lib/novel/book-analysis-runtime.ts";
import { resolveBookAnalysisProject } from "./_shared.ts";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  try {
    const resolved = await resolveBookAnalysisProject((await context.params).projectId);
    if ("response" in resolved && resolved.response) return resolved.response;
    return Response.json(await readBookAnalysisDetail(resolved.project!.projectPath));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

