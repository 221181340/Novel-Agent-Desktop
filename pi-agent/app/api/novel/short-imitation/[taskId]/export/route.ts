import { handleExportImitationStory } from "../../../../../../lib/novel/short-imitation-api.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ taskId: string }> }): Promise<Response> {
  return handleExportImitationStory(request, (await context.params).taskId);
}
