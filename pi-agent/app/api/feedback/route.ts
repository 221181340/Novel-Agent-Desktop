import { validateRequestOrigin } from "../../../lib/auth-policy.ts";
import { readRequestBytesWithinLimit, RequestBodyTooLargeError } from "../../../lib/bounded-form-data.ts";
import { feedbackValidationError, type FeedbackInput } from "../../../lib/feedback-contract.ts";
import { createFeedbackService, FeedbackDeliveryError } from "../../../lib/feedback-delivery.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const shared = globalThis as typeof globalThis & { __novelFeedbackService?: ReturnType<typeof createFeedbackService> };
// Keep in-flight deduplication and throttling across Next.js development reloads.
const submitFeedback = shared.__novelFeedbackService ??= createFeedbackService();

export async function POST(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  if (validateRequestOrigin(request)) return Response.json({ error: "请求来源无效。" }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "请使用有效的反馈格式。" }, { status: 415, headers });
  }
  try {
    const bytes = await readRequestBytesWithinLimit(request, 24 * 1024);
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return Response.json({ error: "反馈内容格式无效。" }, { status: 400, headers });
    }
    const error = feedbackValidationError(body);
    if (error) return Response.json({ error }, { status: 400, headers });
    return Response.json(await submitFeedback(body as FeedbackInput), { headers });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "反馈内容过长，请缩短后重试。" }, { status: 413, headers });
    }
    if (error instanceof FeedbackDeliveryError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    return Response.json({ error: "反馈暂时无法提交，请稍后重试。" }, { status: 500, headers });
  }
}
