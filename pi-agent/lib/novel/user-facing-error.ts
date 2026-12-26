/**
 * Keep implementation details out of the author-facing novel UI.
 *
 * The server and file adapter may return paths, error codes, or HTTP details
 * that are useful in logs but confusing (and sometimes sensitive) in the
 * writing workspace. Components provide a contextual fallback for those
 * technical failures.
 */
export function novelUserError(cause: unknown, fallback: string): string {
  const message = cause instanceof Error ? cause.message : String(cause ?? "");
  const technical = /(?:ENOENT|EACCES|EPERM|HTTP\s+\d+|project\.json|manifest|workspaceRoot|projectPath|projectDirectory|[A-Za-z]:[\\/]|\\\\|(?:^|[\\/])(?:Users|home|tmp|var|data)[\\/])/iu;
  if (!message.trim() || technical.test(message)) return fallback;
  return message.length > 180 ? fallback : message;
}

/**
 * Redact local filesystem references before they reach the author-facing
 * conversation. The agent still receives the original text; this only keeps
 * implementation paths out of the rendered novel workspace.
 */
export function redactNovelLocalPaths(value: string): string {
  return value
    .replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s`"'<>]+/gu, "本地文件")
    .replace(/(?:^|\s)(?:\/(?:Users|home|tmp|var|data)\/(?:[^\s`"'<>]+))/gu, (match) => match.startsWith(" ") ? " 本地文件" : "本地文件");
}
