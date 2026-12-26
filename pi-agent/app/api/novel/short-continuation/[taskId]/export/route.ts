import { handleExportContinuationStory } from "../../../../../../lib/novel/short-continuation-api.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ taskId: string }> }): Promise<Response> {
  return handleExportContinuationStory(request, (await context.params).taskId);
}
