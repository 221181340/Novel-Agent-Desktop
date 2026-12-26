import { handleGetImitationWorkspace } from "../../../../../lib/novel/short-imitation-api.ts";
import { handleDeleteShortTask } from "../../../../../lib/novel/short-task-api.ts";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ taskId: string }> },
): Promise<Response> {
  return handleGetImitationWorkspace((await context.params).taskId);
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ taskId: string }> },
): Promise<Response> {
  return handleDeleteShortTask((await context.params).taskId, "short-imitation");
}
