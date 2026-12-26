import { deleteNovelNoteCategory, NovelNoteValidationError, updateNovelNoteCategory } from "../../../../../../lib/novel/notes.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

async function workspaceOrResponse(): Promise<string | Response> {
  const workspaceRoot = await resolveNovelWorkspaceRoot();
  if (workspaceRoot) return workspaceRoot;
  return Response.json({ error: { code: "WORKSPACE_NOT_CONFIGURED", message: "Novel workspace is not configured" } }, { status: 404 });
}

export async function PATCH(request: Request, context: { params: Promise<{ categoryId: string }> }): Promise<Response> {
  try {
    const workspaceRoot = await workspaceOrResponse();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || Array.isArray(body)) throw new NovelNoteValidationError("request body must be a JSON object");
    const category = await updateNovelNoteCategory(workspaceRoot, (await context.params).categoryId, {
      name: body.name,
      pinned: body.pinned,
    });
    return category
      ? Response.json({ category })
      : Response.json({ error: { code: "CATEGORY_NOT_FOUND", message: "分类不存在" } }, { status: 404 });
  } catch (error) {
    if (error instanceof NovelNoteValidationError) return Response.json({ error: { code: "INVALID_CATEGORY", message: error.message } }, { status: 400 });
    console.error("Novel note category API failed", error);
    return Response.json({ error: { code: "NOTE_STORE_FAILED", message: "分类暂时无法更新" } }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ categoryId: string }> }): Promise<Response> {
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) return Response.json({ error: { code: "WORKSPACE_NOT_CONFIGURED", message: "Novel workspace is not configured" } }, { status: 404 });
    const deleted = await deleteNovelNoteCategory(workspaceRoot, (await context.params).categoryId);
    return deleted
      ? Response.json({ deleted: true })
      : Response.json({ error: { code: "CATEGORY_NOT_FOUND", message: "分类不存在" } }, { status: 404 });
  } catch (error) {
    if (error instanceof NovelNoteValidationError) return Response.json({ error: { code: "INVALID_CATEGORY", message: error.message } }, { status: 400 });
    console.error("Novel note category API failed", error);
    return Response.json({ error: { code: "NOTE_STORE_FAILED", message: "分类暂时无法删除" } }, { status: 500 });
  }
}
