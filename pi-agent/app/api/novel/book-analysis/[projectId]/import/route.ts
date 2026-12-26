import { parseFormDataWithinLimit, RequestBodyTooLargeError } from "../../../../../../lib/bounded-form-data.ts";
import { importBookAnalysisText } from "../../../../../../lib/novel/book-analysis-runtime.ts";
import { resolveBookAnalysisProject } from "../_shared.ts";

const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  try {
    const resolved = await resolveBookAnalysisProject((await context.params).projectId);
    if ("response" in resolved && resolved.response) return resolved.response;
    if (!request.headers.get("content-type")?.toLocaleLowerCase("en-US").startsWith("multipart/form-data")) {
      return Response.json({ error: "Content-Type must be multipart/form-data" }, { status: 415 });
    }
    const form = await parseFormDataWithinLimit(request, MAX_IMPORT_BYTES);
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "请选择一个 TXT 文件" }, { status: 422 });
    const analysis = await importBookAnalysisText({
      projectPath: resolved.project!.projectPath,
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
      idempotencyKey: request.headers.get("idempotency-key") ?? undefined,
    });
    return Response.json({ analysis });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return Response.json({ error: "TXT 文件过大" }, { status: 413 });
    const message = error instanceof Error ? error.message : String(error);
    const status = /已经导入|请选择|编码|正文|章节/u.test(message) ? 422 : 500;
    return Response.json({ error: message }, { status });
  }
}

