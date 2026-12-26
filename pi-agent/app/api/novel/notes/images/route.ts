import { NovelNoteImageValidationError, saveNovelNoteImage } from "../../../../../lib/novel/note-images.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) {
      return Response.json({ error: { code: "WORKSPACE_NOT_CONFIGURED", message: "Novel workspace is not configured" } }, { status: 404 });
    }
    const body = await request.formData().catch(() => null);
    const image = body?.get("image");
    if (!(image instanceof File)) throw new NovelNoteImageValidationError("请选择一张图片");
    const asset = await saveNovelNoteImage(workspaceRoot, image);
    return Response.json({ image: asset }, { status: 201 });
  } catch (error) {
    if (error instanceof NovelNoteImageValidationError) {
      return Response.json({ error: { code: "INVALID_NOTE_IMAGE", message: error.message } }, { status: 400 });
    }
    console.error("Novel note image upload failed", error);
    return Response.json({ error: { code: "NOTE_IMAGE_STORE_FAILED", message: "图片暂时无法插入" } }, { status: 500 });
  }
}
