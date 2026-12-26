import { readBookAnalysisSource } from "../../../../../../lib/novel/book-analysis-runtime.ts";
import { resolveBookAnalysisProject } from "../_shared.ts";

export async function GET(
  _request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  try {
    const resolved = await resolveBookAnalysisProject((await context.params).projectId);
    if ("response" in resolved && resolved.response) return resolved.response;
    return new Response(await readBookAnalysisSource(resolved.project!.projectPath), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

