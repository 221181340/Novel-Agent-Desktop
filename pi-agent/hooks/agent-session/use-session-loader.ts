"use client";

import { useCallback, useRef, useState } from "react";
import type { AgentMessage, SessionHistoryPage, SessionInfo, SessionTreeNode } from "../../lib/types";
import type { FollowUpQueueSnapshot } from "../../lib/follow-up-queue";
import { fetchSession, fetchContext } from "./session-loader-api.ts";
import type { ExtensionUiRequestEvent } from "./agent-events-manager";

/** Latest-request-wins guard: stale() goes true once a newer call bumps the ref. */
export function latestRequestStale(ref: { current: number }): () => boolean {
  const reqId = ++ref.current;
  return () => reqId !== ref.current;
}

export interface SessionData {
  sessionId: string;
  filePath: string;
  info?: SessionInfo | null;
  tree: SessionTreeNode[];
  historyPage?: SessionHistoryPage;
  leafId: string | null;
  context: {
    messages: AgentMessage[];
    entryIds: string[];
    thinkingLevel: string;
    model: { provider: string; modelId: string } | null;
  };
}

export interface LoadedAgentState {
  running: boolean;
  state?: {
    isStreaming?: boolean;
    isCompacting?: boolean;
    contextUsage?: { percent: number | null; contextWindow: number; tokens: number | null } | null;
    systemPrompt?: string;
    thinkingLevel?: string;
    followUpQueue?: FollowUpQueueSnapshot;
    pendingUiRequests?: ExtensionUiRequestEvent[];
  };
}

export interface LoadedSessionState {
  agentState: LoadedAgentState | null;
  contextThinkingLevel?: string;
}

export function useSessionLoader(isNew: boolean) {
  const [data, setData] = useState<SessionData | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [error, setError] = useState<string | null>(null);
  const [activeLeafId, setActiveLeafId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [entryIds, setEntryIds] = useState<string[]>([]);
  const [historyPage, setHistoryPage] = useState<SessionHistoryPage | null>(null);
  const historyPageRef = useRef<SessionHistoryPage | null>(null);
  const loadedSessionRef = useRef<string | null>(null);
  const earlierBusyRef = useRef(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Latest-request-wins guard (M3): when sessions switch quickly, a stale
  // response must not overwrite newer state. The caller's `cancelled` flag
  // only guards its outer .then, not these setState calls.
  const loadReqIdRef = useRef(0);
  const loadContextReqIdRef = useRef(0);

  const loadSession = useCallback(async (sid: string, showLoading = false, includeState = false): Promise<LoadedSessionState | null> => {
    const stale = latestRequestStale(loadReqIdRef);
    ++loadContextReqIdRef.current;
    loadedSessionRef.current = sid;
    historyPageRef.current = null;
    try {
      if (showLoading) setLoading(true);
      const d = await fetchSession(sid, includeState) as SessionData & { agentState?: LoadedAgentState } | null;
      if (stale()) return null;
      if (d === null) {
        if (showLoading) {
          setData(null);
          setActiveLeafId(null);
          setMessages([]);
          setEntryIds([]);
          setHistoryPage(null);
          setError(null);
        }
        return null;
      }
      setData(d);
      setActiveLeafId(d.leafId);
      setMessages(d.context.messages);
      setEntryIds(d.context.entryIds ?? []);
      historyPageRef.current = d.historyPage ?? null;
      setHistoryPage(d.historyPage ?? null);
      setHistoryError(null);
      setError(null);
      return { agentState: d.agentState ?? null, contextThinkingLevel: d.context.thinkingLevel };
    } catch (e) {
      if (stale()) return null;
      setError(String(e));
      return null;
    } finally {
      // Reset loading when the latest request settles (stale showLoading
      // requests may be superseded by a later showLoading=false request that
      // never set loading true — skipping the reset here would wedge it).
      if (!stale()) setLoading(false);
    }
  }, []);

  const loadContext = useCallback(async (sid: string, leafId: string | null) => {
    const stale = latestRequestStale(loadContextReqIdRef);
    ++loadReqIdRef.current;
    loadedSessionRef.current = sid;
    historyPageRef.current = null;
    try {
      const d = await fetchContext(sid, leafId);
      if (stale()) return;
      setMessages(d.context.messages);
      setEntryIds(d.context.entryIds ?? []);
      historyPageRef.current = d.historyPage ?? null;
      setHistoryPage(d.historyPage ?? null);
      setHistoryError(null);
    } catch (e) {
      if (stale()) return;
      console.error("Failed to load context:", e);
    } finally {
      if (!stale()) setLoading(false);
    }
  }, []);

  const loadEarlier = useCallback(async (beforePrepend?: () => void): Promise<boolean> => {
    const page = historyPageRef.current;
    const sid = loadedSessionRef.current;
    if (!page || page.before === null || !sid || earlierBusyRef.current) return false;
    earlierBusyRef.current = true;
    setLoadingEarlier(true);
    const requestVersion = loadContextReqIdRef.current;
    try {
      const d = await fetchContext(sid, page.leafId, page.before);
      if (loadedSessionRef.current !== sid || requestVersion !== loadContextReqIdRef.current
        || historyPageRef.current !== page) return false;
      beforePrepend?.();
      setMessages(current => [...d.context.messages, ...current]);
      setEntryIds(current => [...d.context.entryIds, ...current]);
      historyPageRef.current = d.historyPage ?? null;
      setHistoryPage(d.historyPage ?? null);
      setHistoryError(null);
      return true;
    } catch (error) {
      if (loadedSessionRef.current === sid && requestVersion === loadContextReqIdRef.current) setHistoryError(String(error));
      return false;
    } finally {
      earlierBusyRef.current = false;
      setLoadingEarlier(false);
    }
  }, []);

  return {
    data,
    setData,
    loading,
    error,
    activeLeafId,
    setActiveLeafId,
    messages,
    setMessages,
    entryIds,
    setEntryIds,
    loadSession,
    loadContext,
    loadEarlier,
    loadingEarlier,
    historyPage,
    historyError,
  };
}
