import { NovelNoteImageValidationError, readNovelNoteImage } from "../../../../../../lib/novel/note-images.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ imageId: string }> }): Promise<Response> {
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) {
      return Response.json({ error: { code: "WORKSPACE_NOT_CONFIGURED", message: "Novel workspace is not configured" } }, { status: 404 });
    }
    const asset = await readNovelNoteImage(workspaceRoot, (await context.params).imageId);
    return new Response(Uint8Array.from(asset.data).buffer, {
      headers: {
        "Cache-Control": "private, max-age=31536000, immutable",
        "Content-Type": asset.mimeType,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof NovelNoteImageValidationError) {
      const missing = error.message === "图片不存在";
      return Response.json(
        { error: { code: missing ? "NOTE_IMAGE_NOT_FOUND" : "INVALID_NOTE_IMAGE", message: error.message } },
        { status: missing ? 404 : 400 },
      );
    }
    console.error("Novel note image read failed", error);
    return Response.json({ error: { code: "NOTE_IMAGE_READ_FAILED", message: "图片暂时无法读取" } }, { status: 500 });
  }
}
