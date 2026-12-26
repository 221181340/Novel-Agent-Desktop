import type { NovelProjectDetail } from "./project-types.ts";
import type { NovelSessionBinding } from "./session-bindings.ts";

export interface NovelSessionContextValue {
  binding: NovelSessionBinding;
  project: NovelProjectDetail;
}

const contextCache = new Map<string, NovelSessionContextValue | null>();
const inFlightContextRequests = new Map<string, Promise<NovelSessionContextValue | null>>();
const contextCacheTimestamps = new Map<string, number>();
const contextInvalidationGenerations = new Map<string, number>();

/** Keep a completed prefetch useful through the immediate route hand-off. */
export const NOVEL_SESSION_CONTEXT_CACHE_TTL_MS = 10_000;

export interface LoadNovelSessionContextOptions {
  /**
   * Bypass a previously primed value and ask the server for the authoritative
   * binding again. The in-flight request is still shared with other callers.
   */
  force?: boolean;
}

function currentInvalidationGeneration(sessionId: string): number {
  return contextInvalidationGenerations.get(sessionId) ?? 0;
}

interface FreshCachedContext {
  context: NovelSessionContextValue | null;
}

function getFreshCachedContext(sessionId: string): FreshCachedContext | undefined {
  if (!contextCache.has(sessionId)) return undefined;
  const cachedAt = contextCacheTimestamps.get(sessionId);
  const age = cachedAt === undefined ? Number.POSITIVE_INFINITY : Date.now() - cachedAt;
  // A backwards system-clock adjustment must not extend trust in a binding
  // past its freshness window; fail closed and revalidate instead.
  if (!Number.isFinite(age) || age < 0 || age >= NOVEL_SESSION_CONTEXT_CACHE_TTL_MS) {
    contextCache.delete(sessionId);
    contextCacheTimestamps.delete(sessionId);
    return undefined;
  }
  return { context: contextCache.get(sessionId) ?? null };
}

export function getCachedNovelSessionContext(sessionId: string): NovelSessionContextValue | null {
  return getFreshCachedContext(sessionId)?.context ?? null;
}

export function primeNovelSessionContext(
  sessionId: string,
  context: NovelSessionContextValue | null,
): void {
  if (!sessionId.trim()) return;
  contextCache.set(sessionId, context);
  contextCacheTimestamps.set(sessionId, Date.now());
}

/**
 * Drop one cached binding before a known delete/rebind. Detach any request
 * that started under the old binding; its completion is generation-checked
 * below and cannot write stale data back into the cache.
 */
export function invalidateNovelSessionContext(sessionId: string): void {
  if (!sessionId.trim()) return;
  contextCache.delete(sessionId);
  contextCacheTimestamps.delete(sessionId);
  contextInvalidationGenerations.set(sessionId, currentInvalidationGeneration(sessionId) + 1);
  inFlightContextRequests.delete(sessionId);
}

/** Clear all client-side novel binding snapshots (for project deletion). */
export function clearNovelSessionContextCache(): void {
  const sessionIds = new Set([
    ...contextCache.keys(),
    ...contextCacheTimestamps.keys(),
    ...inFlightContextRequests.keys(),
  ]);
  for (const sessionId of sessionIds) invalidateNovelSessionContext(sessionId);
  contextCache.clear();
  contextCacheTimestamps.clear();
}

/** Share concurrent context reads across navigation and React remounts. */
export function loadNovelSessionContext(
  sessionId: string,
  options: LoadNovelSessionContextOptions = {},
): Promise<NovelSessionContextValue | null> {
  const existing = inFlightContextRequests.get(sessionId);
  if (existing) return existing;

  // `null` is a meaningful cached result (the session is currently not bound
  // to a novel project), so check Map.has instead of relying on get() alone.
  // A refresh key change can opt into an authoritative revalidation via
  // `{ force: true }` while ordinary remounts stay entirely client-side.
  const cached = getFreshCachedContext(sessionId);
  if (!options.force && cached) {
    const cacheGeneration = currentInvalidationGeneration(sessionId);
    // Keep the hand-off asynchronous, but do not deliver a snapshot that was
    // invalidated between this lookup and the consumer's continuation.
    return Promise.resolve(cached.context).then((context) => (
      currentInvalidationGeneration(sessionId) === cacheGeneration ? context : null
    ));
  }

  const requestGeneration = currentInvalidationGeneration(sessionId);

  const request = fetch(`/api/novel/session-context?sessionId=${encodeURIComponent(sessionId)}`, {
    cache: "no-store",
  }).then(async (response) => {
    const body = await response.json().catch(() => ({})) as {
      context?: NovelSessionContextValue | null;
      error?: string;
    };
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    const context = body.context ?? null;
    // A delete/rebind may have happened while this request was in flight.
    // Fail closed for that stale completion instead of exposing or retaining
    // the old project under the same session id.
    if (currentInvalidationGeneration(sessionId) !== requestGeneration) return null;
    primeNovelSessionContext(sessionId, context);
    return context;
  });
  inFlightContextRequests.set(sessionId, request);
  const clear = () => {
    if (inFlightContextRequests.get(sessionId) === request) {
      inFlightContextRequests.delete(sessionId);
    }
  };
  void request.then(clear, clear);
  return request;
}
