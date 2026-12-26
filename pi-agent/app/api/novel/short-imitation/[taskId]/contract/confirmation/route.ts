import { handleConfirmImitationPlan } from "../../../../../../../lib/novel/short-imitation-api.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ taskId: string }> }): Promise<Response> {
  return handleConfirmImitationPlan(request, (await context.params).taskId);
}
