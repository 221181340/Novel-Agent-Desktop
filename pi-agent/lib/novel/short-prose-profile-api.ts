import { caughtErrorResponse, errorResponse, readJsonObject, requireWorkspaceRoot } from "./short-task-api.ts";
import { readShortProseProfile, saveShortProseProfile } from "./short-prose-profile-store.ts";
import { resolveShortTask } from "./short-task-store.ts";
import type { ShortTaskType } from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export async function handleShortProseProfile(request: Request, taskType: ShortTaskType, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const task = await resolveShortTask({ workspaceRoot, taskType, taskId });
    if (request.method === "GET") {
      return Response.json({ document: await readShortProseProfile(task) }, { headers: { "Cache-Control": "no-store" } });
    }
    const body = await readJsonObject(request, 8 * 1024);
    if (body instanceof Response) return body;
    return Response.json({ document: await saveShortProseProfile(task, body) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ShortTaskValidationError && error.code === "PROSE_PROFILE_CHANGED") return errorResponse(error.code, error.message, 409);
    return caughtErrorResponse(error);
  }
}
