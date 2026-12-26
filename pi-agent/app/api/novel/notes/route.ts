import {
  createNovelNote,
  createNovelNoteCategory,
  listNovelNotes,
  NovelNoteValidationError,
} from "../../../../lib/novel/notes.ts";
import { resolveNovelWorkspaceRoot } from "../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown): Response {
  if (error instanceof NovelNoteValidationError) {
    return Response.json({ error: { code: "INVALID_NOTE", message: error.message } }, { status: 400 });
  }
  console.error("Novel notes API failed", error);
  return Response.json({ error: { code: "NOTE_STORE_FAILED", message: "笔记库暂时无法访问" } }, { status: 500 });
}

async function workspaceOrResponse(): Promise<string | Response> {
  const workspaceRoot = await resolveNovelWorkspaceRoot();
  if (workspaceRoot) return workspaceRoot;
  return Response.json({ error: { code: "WORKSPACE_NOT_CONFIGURED", message: "Novel workspace is not configured" } }, { status: 404 });
}

export async function GET(): Promise<Response> {
  try {
    const workspaceRoot = await workspaceOrResponse();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    return Response.json(await listNovelNotes(workspaceRoot));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const workspaceRoot = await workspaceOrResponse();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || Array.isArray(body)) throw new NovelNoteValidationError("request body must be a JSON object");
    if (body.kind === "category") {
      const category = await createNovelNoteCategory(workspaceRoot, { name: body.name, color: body.color });
      return Response.json({ category }, { status: 201 });
    }
    const note = await createNovelNote(workspaceRoot, body);
    return Response.json({ note }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
