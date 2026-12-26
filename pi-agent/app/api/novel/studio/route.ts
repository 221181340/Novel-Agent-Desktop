import { parseStudioScope, resolveStudioScope } from "@/lib/novel/studio-scope";
import { readStudioState, StudioError, writeStudioState } from "@/lib/novel/studio-store";

function failure(error: unknown) {
  if (error instanceof StudioError) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
  return Response.json({ error: { code: "STUDIO_UNAVAILABLE", message: "工作台资料暂时无法读取或保存，原文件未被清空" } }, { status: 500 });
}
export async function GET(request: Request) {
  try { return Response.json({ state: await readStudioState(await resolveStudioScope(parseStudioScope(request.url))) }); }
  catch (error) { return failure(error); }
}
export async function PUT(request: Request) {
  try {
    if (Number(request.headers.get("content-length") || 0) > 2 * 1024 * 1024) throw new StudioError("STUDIO_INVALID", "工作台资料超出大小限制", 413);
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > 2 * 1024 * 1024) throw new StudioError("STUDIO_INVALID", "工作台资料超出大小限制", 413);
    let body: { expectedRevision?: unknown; data?: unknown };
    try { body = JSON.parse(raw); } catch { throw new StudioError("STUDIO_INVALID", "请求内容无效"); }
    if (!body || typeof body !== "object" || typeof body.expectedRevision !== "number") throw new StudioError("STUDIO_INVALID", "缺少资料版本");
    const root = await resolveStudioScope(parseStudioScope(request.url));
    return Response.json({ state: await writeStudioState(root, body.expectedRevision, body.data) });
  } catch (error) { return failure(error); }
}
