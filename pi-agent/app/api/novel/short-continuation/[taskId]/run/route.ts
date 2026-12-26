import { handleShortRun } from "../../../../../../lib/novel/short-run-revision-api.ts";
import { streamShortTaskResponse } from "../../../../../../lib/novel/short-task-progress.ts";

export const dynamic = "force-dynamic";
export async function GET(request: Request, context: { params: Promise<{ taskId: string }> }): Promise<Response> {
  return handleShortRun(request, (await context.params).taskId, "short-continuation");
}
export async function POST(request: Request, context: { params: Promise<{ taskId: string }> }): Promise<Response> {
  const { taskId } = await context.params;
  return streamShortTaskResponse(request, () => handleShortRun(request, taskId, "short-continuation"));
}
