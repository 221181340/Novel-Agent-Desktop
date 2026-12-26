import { NextRequest, NextResponse } from "next/server";
import { buildWebCspHeader } from "@/lib/csp";
import { isAllowedOrigin, validateRequestOrigin } from "@/lib/auth-policy";

export { isAllowedOrigin };

// CSP for HTML page responses — shared builder with Electron (lib/csp.ts).
// API responses skip CSP (JSON; CSP is meaningless there).
const CSP_HEADER = buildWebCspHeader();

/**
 * Decides whether the middleware should run the Origin check for a given
 * request. All /api/* requests are checked regardless of HTTP method:
 * sensitive GET endpoints (session data, file reads) are also vulnerable
 * to DNS-rebinding attacks, not just write operations.
 *
 * Exported for unit testing.
 */
export function shouldApplyOriginCheck(pathname: string, _method: string): boolean {
  void _method;
  return pathname.startsWith("/api");
}

/**
 * Next.js middleware. Two responsibilities, dispatched by pathname:
 *
 *   - /api/* requests: validate exact Host/Origin and desktop credentials.
 *     The health probe is credential-free but still validates Host/Origin. CSP is NOT
 *     injected — API responses are JSON and CSP is meaningless there.
 *   - page requests (anything else): validate the request authority and
 *     browser origin, then inject Content-Security-Policy. Page navigation
 *     does not require the private desktop API credential.
 *
 * Same-origin requests may omit Origin. This does not bypass Host validation
 * or desktop authentication. Pages also validate Host before serving HTML.
 */
export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;

  if (shouldApplyOriginCheck(pathname, request.method)) {
    // Only the non-sensitive liveness probe is exempt from the token check.
    const healthProbe = pathname === "/api/health" && (request.method === "GET" || request.method === "HEAD");
    const checked = validateRequestOrigin(request, { requireCredential: !healthProbe });
    if (checked) {
      return new NextResponse(JSON.stringify({ error: checked }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    }
    return NextResponse.next();
  }

  // Page request: inject CSP.
  const hostError = validateRequestOrigin(request, { requireCredential: false });
  if (hostError) return new NextResponse("Forbidden", { status: 403 });
  const response = NextResponse.next();
  response.headers.set("Content-Security-Policy", CSP_HEADER);
  return response;
}

// Matcher includes /api so that the Origin check actually runs on API write
// requests (POST /api/agent/[id], etc.) — the previous matcher excluded /api
// entirely, which defeated the entire point of the Origin check. Only
// Next.js internal static assets and the favicon are bypassed.
export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
