import { cancelGeneration } from "../../../../../lib/novel/generation-cancellation.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return cancelGeneration(request.headers.get("x-generation-id") ?? "");
}
