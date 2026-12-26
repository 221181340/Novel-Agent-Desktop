"use client";

import { useEffect, useRef, useState } from "react";

import {
  getCachedNovelSessionContext,
  loadNovelSessionContext,
  type NovelSessionContextValue,
} from "@/lib/novel/session-context-cache";

export type { NovelSessionContextValue } from "@/lib/novel/session-context-cache";

/**
 * Resolve a session through the server-owned novel binding store. Refreshes
 * keep the last good project tree mounted so an agent finishing a turn cannot
 * flash the entire writing workbench.
 */
export function useNovelSessionContext(sessionId: string | null, refreshKey: number) {
  const [context, setContext] = useState<NovelSessionContextValue | null>(null);
  // Keep the id that produced `context` alongside the value. React renders
  // once before an effect can clear state when sessionId changes; exposing the
  // owner lets callers reject that stale value on the first render.
  const [contextSessionId, setContextSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resolvedSessionRef = useRef<string | null>(null);
  const requestGenerationRef = useRef(0);
  // `refreshKey` is an explicit invalidation signal from the workbench (for
  // example after an agent turn changes the project tree). Keep the previous
  // committed request here so ordinary effect remounts can use the prefetched
  // cache while a real refresh can ask the server for a new binding.
  const lastContextRequestRef = useRef<{ sessionId: string; refreshKey: number } | null>(null);

  useEffect(() => {
    const requestGeneration = ++requestGenerationRef.current;
    if (!sessionId) {
      resolvedSessionRef.current = null;
      lastContextRequestRef.current = null;
      setContext(null);
      setContextSessionId(null);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const forceRevalidate = lastContextRequestRef.current?.sessionId === sessionId
      && lastContextRequestRef.current.refreshKey !== refreshKey;
    lastContextRequestRef.current = { sessionId, refreshKey };
    const cachedContext = getCachedNovelSessionContext(sessionId);
    const coldLoad = resolvedSessionRef.current !== sessionId && cachedContext === null;
    if (cachedContext) {
      resolvedSessionRef.current = sessionId;
      setContext(cachedContext);
      setContextSessionId(sessionId);
      setLoading(false);
      setError(null);
    }
    if (coldLoad) {
      setContext(null);
      setContextSessionId(null);
      setLoading(true);
      setError(null);
    }

    void loadNovelSessionContext(sessionId, { force: forceRevalidate })
      .then((nextContext) => {
        if (cancelled || requestGeneration !== requestGenerationRef.current) return;
        resolvedSessionRef.current = sessionId;
        setContext(nextContext);
        setContextSessionId(nextContext ? sessionId : null);
        setError(null);
      })
      .catch((cause) => {
        if (cancelled || requestGeneration !== requestGenerationRef.current) return;
        if (coldLoad) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled && requestGeneration === requestGenerationRef.current && coldLoad) setLoading(false);
      });

    return () => {
      cancelled = true;
      // Close the dependency-change window under concurrent React.
      if (requestGenerationRef.current === requestGeneration) requestGenerationRef.current += 1;
    };
  }, [refreshKey, sessionId]);

  // Do not expose a previous session's context during the render in which a
  // new session id arrives. Keep the owner id available for an explicit
  // equality check in AppShell and for diagnostics.
  const currentContext = contextSessionId === sessionId ? context : null;
  return {
    context: currentContext,
    contextSessionId,
    requestGeneration: requestGenerationRef.current,
    loading,
    error,
  };
}
