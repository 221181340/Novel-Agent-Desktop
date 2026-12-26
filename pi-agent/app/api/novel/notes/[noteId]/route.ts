import { deleteNovelNote, NovelNoteValidationError, updateNovelNote } from "../../../../../lib/novel/notes.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown): Response {
  if (error instanceof NovelNoteValidationError) return Response.json({ error: { code: "INVALID_NOTE", message: error.message } }, { status: 400 });
  console.error("Novel note item API failed", error);
  return Response.json({ error: { code: "NOTE_STORE_FAILED", message: "笔记暂时无法保存" } }, { status: 500 });
}

async function workspaceOrResponse(): Promise<string | Response> {
  const workspaceRoot = await resolveNovelWorkspaceRoot();
  if (workspaceRoot) return workspaceRoot;
  return Response.json({ error: { code: "WORKSPACE_NOT_CONFIGURED", message: "Novel workspace is not configured" } }, { status: 404 });
}

export async function PATCH(request: Request, context: { params: Promise<{ noteId: string }> }): Promise<Response> {
  try {
    const workspaceRoot = await workspaceOrResponse();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || Array.isArray(body)) throw new NovelNoteValidationError("request body must be a JSON object");
    const note = await updateNovelNote(workspaceRoot, (await context.params).noteId, body);
    if (!note) return Response.json({ error: { code: "NOTE_NOT_FOUND", message: "笔记不存在" } }, { status: 404 });
    return Response.json({ note });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ noteId: string }> }): Promise<Response> {
  try {
    const workspaceRoot = await workspaceOrResponse();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const deleted = await deleteNovelNote(workspaceRoot, (await context.params).noteId);
    return deleted
      ? Response.json({ deleted: true })
      : Response.json({ error: { code: "NOTE_NOT_FOUND", message: "笔记不存在" } }, { status: 404 });
  } catch (error) {
    return errorResponse(error);
  }
}
