import { handleGenerateContinuationReview } from "../../../../../../lib/novel/short-continuation-api.ts";
import { streamShortTaskResponse } from "../../../../../../lib/novel/short-task-progress.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ taskId: string }> }): Promise<Response> {
  const { taskId } = await context.params;
  return streamShortTaskResponse(request, () => handleGenerateContinuationReview(request, taskId));
}
