import { handleCreateShortTask, handleListShortTasks } from "../../../../lib/novel/short-task-api.ts";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListShortTasks(request, "short-continuation");
}

export function POST(request: Request): Promise<Response> {
  return handleCreateShortTask(request, "short-continuation");
}
