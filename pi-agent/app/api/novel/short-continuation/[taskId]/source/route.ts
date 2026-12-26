import { handleGetShortTaskSource, handleImportShortTaskSource } from "../../../../../../lib/novel/short-task-api.ts";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ taskId: string }> },
): Promise<Response> {
  return handleGetShortTaskSource((await context.params).taskId, "short-continuation");
}

export async function POST(
  request: Request,
  context: { params: Promise<{ taskId: string }> },
): Promise<Response> {
  return handleImportShortTaskSource(request, (await context.params).taskId, "short-continuation");
}
