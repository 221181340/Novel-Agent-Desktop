import {
  errorMessage,
  getRequestId,
  logApiError,
} from "../../../../lib/api-error.ts";
import { generateHookStudio } from "../../../../lib/novel/hook-studio.ts";
import { withGenerationCancellation } from "../../../../lib/novel/generation-cancellation.ts";

export const dynamic = "force-dynamic";

function responseHeaders(requestId: string): HeadersInit {
  return {
    "cache-control": "no-store",
    "x-request-id": requestId,
  };
}

export async function POST(request: Request): Promise<Response> {
  return withGenerationCancellation(request, () => generate(request));
}

async function generate(request: Request): Promise<Response> {
  const requestId = getRequestId(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "请求格式无效", requestId },
      { status: 422, headers: responseHeaders(requestId) },
    );
  }

  try {
    const result = await generateHookStudio(body);
    return Response.json(
      { result, requestId },
      { headers: responseHeaders(requestId) },
    );
  } catch (error) {
    const message = errorMessage(error);
    const status = /模型|凭据|调用|返回/u.test(message) ? 502 : 422;
    logApiError({
      route: "/api/novel/hooks",
      method: "POST",
      requestId,
      error,
      status,
    });
    return Response.json(
      { error: message, requestId },
      { status, headers: responseHeaders(requestId) },
    );
  }
}
