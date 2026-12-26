/**
 * Validate an auth provider identifier from URL path parameters.
 *
 * Provider names are used by pi-coding-agent's AuthStorage as config keys
 * (and potentially as file names on disk). This rejects path traversal,
 * shell metacharacters, and other characters that could be misinterpreted
 * by downstream layers.
 *
 * Allowed: lowercase letters, digits, hyphens (e.g. "anthropic", "openai",
 * "google", "openrouter"). Matches typical OAuth provider slugs.
 *
 * Returns an error message string if rejected, or null if allowed.
 */
export function validateProviderName(provider: string): string | null {
  if (!provider) return "provider is required";
  // Reasonable length cap to prevent pathological inputs
  if (provider.length > 64) return "provider name too long (max 64 chars)";
  // Allowed: lowercase alpha, digits, hyphens. Must start with a letter.
  if (!/^[a-z][a-z0-9-]*$/.test(provider)) {
    return "Invalid provider name (allowed: lowercase letters, digits, hyphens; must start with a letter)";
  }
  return null;
}
const ALLOWED_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Returns true if the given Origin header value points at localhost or the
 * loopback address.
 */
export function isAllowedOrigin(origin: string): boolean {
  return ALLOWED_ORIGIN_RE.test(origin);
}

/**
 * Validate the exact service authority and same-origin browser requests.
 * Desktop launches additionally require a private, per-server credential.
 * Returns an error message string if rejected (403), or null if allowed.
 */
export function validateRequestOrigin(req: Request, options: { requireCredential?: boolean } = {}): string | null {
  let expected: URL;
  try {
    const configured = process.env.PI_DESKTOP_SERVICE_ORIGIN || process.env.PI_WEB_ORIGIN;
    expected = new URL(configured || req.url);
    if (!configured && (!isAllowedOrigin(expected.origin)
      || (process.env.PORT && expected.port !== process.env.PORT))) return "forbidden host";
    if (!/^https?:$/.test(expected.protocol) || expected.username || expected.password) return "forbidden host";
    const authority = req.headers.get("host") ?? new URL(req.url).host;
    // Do not trust X-Forwarded-Host/Port to grant access to a local service.
    if (authority.toLowerCase() !== expected.host.toLowerCase()) return "forbidden host";
  } catch {
    return "forbidden host";
  }
  const origin = req.headers.get("origin");
  if (origin !== null) {
    try {
      const parsed = new URL(origin);
      if (parsed.origin !== expected.origin || parsed.href !== `${parsed.origin}/`) return "forbidden origin";
    } catch {
      return "forbidden origin";
    }
  }
  // Same-origin GET/EventSource may omit Origin. Browser cross-site requests
  // remain rejected; desktop API access always requires the credential below.
  if (req.headers.get("sec-fetch-site") === "cross-site") return "forbidden origin";
  if (options.requireCredential !== false) {
    const token = process.env.PI_DESKTOP_API_TOKEN;
    if (process.env.PI_DESKTOP_SERVICE_ORIGIN && !token) return "desktop authentication unavailable";
    if (token && req.headers.get("x-pi-desktop-token") !== token) return "unauthorized desktop request";
  }
  return null;
}
