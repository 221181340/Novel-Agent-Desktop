import { streamShortTaskResponse } from "../../../../../../lib/novel/short-task-progress.ts";
import { handleGenerateImitationContract } from "../../../../../../lib/novel/short-imitation-api.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ taskId: string }> }): Promise<Response> {
  const { taskId } = await context.params;
  return streamShortTaskResponse(request, () => handleGenerateImitationContract(request, taskId));
}
