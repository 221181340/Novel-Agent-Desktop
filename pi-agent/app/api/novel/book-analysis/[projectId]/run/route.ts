import {
  startBookAnalysisJob,
  stopBookAnalysisJob,
} from "@/lib/novel/book-analysis-runner";
import { readBookAnalysisDetail } from "@/lib/novel/book-analysis-runtime";
import { resolveBookAnalysisProject } from "../_shared.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  try {
    const resolved = await resolveBookAnalysisProject((await context.params).projectId);
    if ("response" in resolved && resolved.response) return resolved.response;
    const body = await request.json().catch(() => null) as {
      provider?: unknown;
      modelId?: unknown;
      thinkingLevel?: unknown;
      chapterIds?: unknown;
    } | null;
    const provider = typeof body?.provider === "string" ? body.provider.trim() : "";
    const modelId = typeof body?.modelId === "string" ? body.modelId.trim() : "";
    const thinkingLevel = typeof body?.thinkingLevel === "string" ? body.thinkingLevel.trim() : undefined;
    if (!provider || !modelId) {
      return Response.json({ error: "模型选择无效" }, { status: 422 });
    }
    if (body?.chapterIds !== undefined) {
      return Response.json({ error: "新版深度拆书以整本为分析单位，章节仅用于原文导航" }, { status: 422 });
    }
    await startBookAnalysisJob({
      projectPath: resolved.project!.projectPath,
      selection: { provider, modelId, ...(thinkingLevel ? { thinkingLevel } : {}) },
    });
    return Response.json(await readBookAnalysisDetail(resolved.project!.projectPath), { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /已经在运行/u.test(message)
      ? 409
      : /以整本为分析单位/u.test(message) ? 422 : 500;
    return Response.json({ error: message }, { status });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  try {
    const resolved = await resolveBookAnalysisProject((await context.params).projectId);
    if ("response" in resolved && resolved.response) return resolved.response;
    await stopBookAnalysisJob(resolved.project!.projectPath);
    return Response.json(await readBookAnalysisDetail(resolved.project!.projectPath), { status: 202 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
