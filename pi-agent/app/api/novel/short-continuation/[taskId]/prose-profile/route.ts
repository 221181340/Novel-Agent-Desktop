import { handleShortProseProfile } from "../../../../../../lib/novel/short-prose-profile-api.ts";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ taskId: string }> };
export async function GET(request: Request, context: Context): Promise<Response> {
  return handleShortProseProfile(request, "short-continuation", (await context.params).taskId);
}
export async function PUT(request: Request, context: Context): Promise<Response> {
  return handleShortProseProfile(request, "short-continuation", (await context.params).taskId);
}
