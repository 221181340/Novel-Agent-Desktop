import { parseStudioScope } from "@/lib/novel/studio-scope";
import { resolveNovelWorkspaceRoot } from "@/lib/novel/workspace-root";
import { readProjectStudioDocument, saveProjectStudioDocument } from "@/lib/novel/project-studio-versions";
import { StudioError } from "@/lib/novel/studio-store";
function fail(error: unknown) { return Response.json({ error: { code: error instanceof StudioError ? error.code : "DOCUMENT_UNAVAILABLE", message: error instanceof StudioError ? error.message : "正文暂时无法读取或保存，请保留输入后重试" } }, { status: error instanceof StudioError ? error.status : 409 }); }
async function binding(request: Request) { const scope = parseStudioScope(request.url), workspace = await resolveNovelWorkspaceRoot(); if (!workspace) throw new StudioError("STUDIO_NOT_FOUND", "工作区不可用", 404); return { scope, workspace, document: new URL(request.url).searchParams.get("document") ?? "" }; }
export async function GET(request: Request) { try { const b = await binding(request); return Response.json(await readProjectStudioDocument(b.scope, b.workspace, b.document)); } catch (error) { return fail(error); } }
export async function PUT(request: Request) {
  try {
    const raw = await request.text(); if (Buffer.byteLength(raw) > 2 * 1024 * 1024) throw new StudioError("STUDIO_INVALID", "请求过大", 413);
    const input = JSON.parse(raw); if (!input || typeof input !== "object") throw new StudioError("STUDIO_INVALID", "保存参数无效");
    const b = await binding(request);
    return Response.json(await saveProjectStudioDocument(b.scope, b.workspace, b.document, input));
  } catch (error) { return fail(error); }
}
