"use client";

import { useState, useCallback, useRef, useEffect, useReducer, useMemo } from "react";
import type { SessionInfo, SessionTreeNode, UserMessage } from "@/lib/types";
import type { FollowUpQueueSnapshot } from "@/lib/follow-up-queue";
import { calculateSessionStats } from "./agent-session/session-stats";
import { type AgentPhase } from "./agent-session/agent-phase";
import { initialStreamingState, streamReducer } from "./agent-session/stream-state";
import { useChatScroll } from "./agent-session/use-chat-scroll";
import { useAgentEvents } from "./agent-session/use-agent-events";
import { useSessionLoader } from "./agent-session/use-session-loader";
import {
  applyAgentEvent,
  applyPhaseOp,
  type ContextUsage,
  type RetryInfo,
} from "./agent-session/agent-event-apply";
import {
  sessionScopedResetPatch,
  loadedAgentStatePatch,
  type ThinkingLevelOption,
} from "./agent-session/session-lifecycle-reset";
import { useSessionModelTools } from "./agent-session/use-session-model-tools";
import {
  useSessionCommands,
  type AttachedImage,
} from "./agent-session/use-session-commands";
import type { AgentMode } from "@/lib/approval-policy";
import { DEFAULT_AGENT_MODE } from "@/lib/approval-policy";
import type { ExtensionUiRequestEvent } from "./agent-session/agent-events-manager";
import type { NeedsTrustPayload } from "@/lib/trust-types";
import { sendAgentCommand } from "@/lib/agent-client";
import { AgentProgressCursor } from "../lib/agent-progress.ts";
import { reconcileOrAppendPendingUserMessage } from "./agent-session/user-message-reconciliation";
import {
  decideAgentReconciliation,
  type AgentRuntimeSnapshot,
} from "./agent-session/agent-reconciliation";

export type { ThinkingLevelOption };
export type { AttachedImage };

export type GenerationFailure = {
  message: string;
  prompt: string | null;
};

const EMPTY_FOLLOW_UP_QUEUE: FollowUpQueueSnapshot = { revision: 0, items: [] };

function userMessageText(message: UserMessage): string {
  return typeof message.content === "string"
    ? message.content
    : message.content
        .filter((block): block is { type: "text"; text: string } => block.type === "text")
        .map((block) => block.text)
        .join("\n");
}

function clearPendingDelivery(message: UserMessage): UserMessage {
  const delivered = { ...message };
  delete delivered.deliveryState;
  return delivered;
}

function markFailedDelivery(message: UserMessage): UserMessage {
  return { ...message, deliveryState: "failed" };
}

export interface UseAgentSessionOptions {
  session: SessionInfo | null;
  newSessionCwd: string | null;
  onAgentEnd?: () => void;
  /** Called inside the agent_end event handler, BEFORE business logic (state updates).
   *  Use this for side effects that should fire on every agent_end event
   *  (e.g., notification sounds). Distinct from onAgentEnd which is the
   *  parent-component-facing callback. */
  onAgentEndEvent?: () => void;
  onSessionCreated?: (session: SessionInfo) => void;
  onSessionForked?: (newSessionId: string) => void;
  modelsRefreshKey?: number;
  chatInputRef?: React.RefObject<ChatInputHandle | null>;
  onBranchDataChange?: (
    tree: SessionTreeNode[],
    activeLeafId: string | null,
    onLeafChange: (leafId: string | null) => void
  ) => void;
  onSystemPromptChange?: (prompt: string | null) => void;
  setNewSessionModel?: (model: { provider: string; modelId: string } | null) => void;
  setToolPreset?: (preset: "none" | "default" | "full") => void;
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  insertIfEmpty: (content: string) => void;
  addImages: (files: File[]) => void;
  focus: () => void;
}

export function useAgentSession(opts: UseAgentSessionOptions) {
  const {
    session,
    newSessionCwd,
    onAgentEnd,
    onAgentEndEvent,
    onSessionCreated,
    onSessionForked,
    modelsRefreshKey,
    onBranchDataChange,
    onSystemPromptChange,
  } = opts;

  const isNew = session === null && newSessionCwd !== null;

  const {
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
    loadSession: loadSessionFromApi,
    loadContext,
    loadEarlier,
    loadingEarlier,
    historyPage,
    historyError,
  } = useSessionLoader(isNew);

  const [streamState, dispatch] = useReducer(streamReducer, initialStreamingState);
  const [agentRunning, setAgentRunning] = useState(false);
  const [retryInfo, setRetryInfo] = useState<RetryInfo | null>(null);
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);
  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [forkingEntryId, setForkingEntryId] = useState<string | null>(null);
  const [isCompacting, setIsCompacting] = useState(false);
  const [compactError, setCompactError] = useState<string | null>(null);
  const [agentPhase, setAgentPhase] = useState<AgentPhase>(null);
  const [agentMode, setAgentMode] = useState<AgentMode>(DEFAULT_AGENT_MODE);
  const [canExecutePlan, setCanExecutePlan] = useState(false);
  const [extensionUiRequest, setExtensionUiRequest] = useState<ExtensionUiRequestEvent | null>(null);
  const extensionUiRequestRef = useRef(extensionUiRequest);
  extensionUiRequestRef.current = extensionUiRequest;
  const [extensionUiNotify, setExtensionUiNotify] = useState<{
    message: string;
    notifyType: "info" | "warning" | "error";
  } | null>(null);
  const [trustPrompt, setTrustPrompt] = useState<NeedsTrustPayload | null>(null);
  const [followUpQueue, setFollowUpQueue] = useState<FollowUpQueueSnapshot>(EMPTY_FOLLOW_UP_QUEUE);
  const [followUpQueueBusy, setFollowUpQueueBusy] = useState(false);
  const [generationFailure, setGenerationFailure] = useState<GenerationFailure | null>(null);
  const agentRunningRef = useRef(agentRunning);
  agentRunningRef.current = agentRunning;
  const agentPhaseRef = useRef(agentPhase);
  agentPhaseRef.current = agentPhase;
  const followUpQueueRef = useRef(followUpQueue);
  followUpQueueRef.current = followUpQueue;
  const pendingSteersRef = useRef<Array<{ id: string; message: string; glowing: boolean }>>([]);
  const pendingPromptsRef = useRef<Array<{ id: string; message: string }>>([]);
  const activePromptRef = useRef<{ id: string; message: string } | null>(null);
  const reconciliationInFlightRef = useRef(false);
  const promptDispatchPendingRef = useRef(false);
  const progressCursorRef = useRef(new AgentProgressCursor());
  const trustResolverRef = useRef<((optionId: string | null) => void) | null>(null);
  const agentModeRef = useRef(agentMode);
  agentModeRef.current = agentMode;

  const promptTrust = useCallback((payload: NeedsTrustPayload) => {
    return new Promise<string | null>((resolve) => {
      trustResolverRef.current = resolve;
      setTrustPrompt(payload);
    });
  }, []);

  const acceptFollowUpQueue = useCallback((snapshot: FollowUpQueueSnapshot) => {
    if (snapshot.revision < followUpQueueRef.current.revision) return;
    followUpQueueRef.current = snapshot;
    setFollowUpQueue(snapshot);
  }, []);

  const handlePendingSteerQueued = useCallback((item: { id: string; message: string }) => {
    pendingSteersRef.current.push({ ...item, glowing: true });
  }, []);

  const handlePendingSteerFailed = useCallback((id: string) => {
    pendingSteersRef.current = pendingSteersRef.current.filter((item) => item.id !== id);
    setMessages((prev) => prev.map((message) => {
      if (message.role !== "user" || message.clientMessageId !== id) return message;
      return markFailedDelivery(message);
    }));
  }, [setMessages]);

  const handlePendingPromptQueued = useCallback((item: { id: string; message: string }) => {
    pendingPromptsRef.current.push(item);
    activePromptRef.current = item;
    setGenerationFailure(null);
  }, []);

  const handlePendingPromptFailed = useCallback((id: string, reason: string, restorePrompt: boolean) => {
    const failedPrompt = pendingPromptsRef.current.find((item) => item.id === id)
      ?? (activePromptRef.current?.id === id ? activePromptRef.current : null);
    pendingPromptsRef.current = pendingPromptsRef.current.filter((item) => item.id !== id);
    setGenerationFailure({
      message: reason || "生成请求未能发送，请稍后重试。",
      prompt: restorePrompt ? failedPrompt?.message ?? null : null,
    });
    setMessages((prev) => prev.map((message) => {
      if (message.role !== "user" || message.clientMessageId !== id) return message;
      return markFailedDelivery(message);
    }));
  }, [setMessages]);

  const reconcileSteeringQueue = useCallback((steering: readonly string[]) => {
    const remaining = new Map<string, number>();
    for (const message of steering) remaining.set(message, (remaining.get(message) ?? 0) + 1);
    const deliveredIds = new Set<string>();
    pendingSteersRef.current = pendingSteersRef.current.map((item) => {
      if (!item.glowing) return item;
      const count = remaining.get(item.message) ?? 0;
      if (count > 0) {
        remaining.set(item.message, count - 1);
        return item;
      }
      deliveredIds.add(item.id);
      return { ...item, glowing: false };
    });
    if (!deliveredIds.size) return;
    setMessages((prev) => prev.map((message) => {
      if (message.role !== "user" || !message.clientMessageId || !deliveredIds.has(message.clientMessageId)) {
        return message;
      }
      return clearPendingDelivery(message);
    }));
  }, [setMessages]);

  const {
    messagesEndRef,
    scrollContainerRef,
    lastUserMsgRef,
    pendingScrollToUserRef,
    initialScrollDoneRef,
    prependScrollRef,
  } = useChatScroll({ messageCount: messages.length, agentRunning });

  const sessionIdRef = useRef<string | null>(session?.id ?? null);
  const {
    eventSourceRef,
    handleAgentEventRef,
    connectEvents,
    connectionStatus,
  } = useAgentEvents({ agentRunning, promptTrust });

  const modelTools = useSessionModelTools({
    isNew,
    modelsRefreshKey,
    sessionIdRef,
    activeModel: data?.context.model ?? null,
    modelPreferenceScope: session?.moduleType,
    setNewSessionModelExternal: opts.setNewSessionModel,
    setToolPresetExternal: opts.setToolPreset,
  });

  const {
    modelNames,
    modelList,
    modelThinkingLevels,
    modelThinkingLevelMaps,
    newSessionModel,
    toolPreset,
    setToolPreset,
    thinkingLevel,
    setThinkingLevel,
    currentModelOverride,
    setCurrentModelOverride,
    pendingModel,
    setPendingModel,
    loadTools,
    handleModelChange,
    handleThinkingLevelChange,
    waitForModelChanges,
    handleToolPresetChange,
  } = modelTools;

  const currentModel = useMemo(
    () => currentModelOverride ?? (session?.moduleType ? newSessionModel : data?.context.model ?? pendingModel ?? newSessionModel),
    [currentModelOverride, session?.moduleType, data?.context.model, pendingModel, newSessionModel]
  );

  // Transcript reloads can supersede the initial includeState request (for
  // example when a fast agent_end immediately triggers a second reload). Keep
  // the selector synchronized from every authoritative session payload so it
  // never falls back to "auto" while the persisted session is actually using
  // a concrete thinking level.
  useEffect(() => {
    if (session?.moduleType || isNew || !data?.context.model) return;
    const loadedThinkingLevel = data?.context.thinkingLevel as ThinkingLevelOption | undefined;
    if (loadedThinkingLevel) setThinkingLevel(loadedThinkingLevel);
  }, [session?.moduleType, data?.context.thinkingLevel, data?.context.model, data?.sessionId, isNew, setThinkingLevel]);

  const displayModel = useMemo(
    () => (isNew ? newSessionModel : currentModel),
    [isNew, newSessionModel, currentModel]
  );
  const sessionStats = useMemo(() => {
    const visible = calculateSessionStats(messages);
    const earlier = historyPage?.earlierUsage;
    if (!earlier) return visible;
    return {
      tokens: {
        input: earlier.tokens.input + (visible?.tokens.input ?? 0),
        output: earlier.tokens.output + (visible?.tokens.output ?? 0),
        cacheRead: earlier.tokens.cacheRead + (visible?.tokens.cacheRead ?? 0),
        cacheWrite: earlier.tokens.cacheWrite + (visible?.tokens.cacheWrite ?? 0),
      },
      cost: (earlier.cost ?? 0) + (visible?.cost ?? 0),
    };
  }, [messages, historyPage]);

  const handleLoadEarlier = useCallback(async () => {
    await loadEarlier(() => {
      const container = scrollContainerRef.current;
      if (container) prependScrollRef.current = { height: container.scrollHeight, top: container.scrollTop };
    });
  }, [loadEarlier, prependScrollRef, scrollContainerRef]);

  const loadSession = useCallback(
    async (sid: string, showLoading = false, includeState = false) => {
      // A canonical transcript replaces any optimistic delivery state. Clear
      // the matching refs first so a later same-text event cannot consume a
      // stale client id and suppress a real message.
      pendingPromptsRef.current = [];
      pendingSteersRef.current = [];
      const loaded = await loadSessionFromApi(sid, showLoading, includeState);
      if (loaded) setCurrentModelOverride(null);
      return loaded;
    },
    [loadSessionFromApi, setCurrentModelOverride]
  );

  const resolveTrustPrompt = useCallback((optionId: string | null) => {
    setTrustPrompt(null);
    const r = trustResolverRef.current;
    trustResolverRef.current = null;
    r?.(optionId);
  }, []);

  const handleExtensionUiRespond = useCallback(
    async (payload: {
      id: string;
      confirmed?: boolean;
      value?: string;
      cancelled?: boolean;
    }) => {
      const sid = sessionIdRef.current;
      if (!sid) throw new Error("会话不可用，请重新打开当前会话。");
      await sendAgentCommand(sid, { type: "extension_ui_response", ...payload }, AbortSignal.timeout(15_000));
      if (sessionIdRef.current === sid) {
        setExtensionUiRequest((current) => current?.id === payload.id ? null : current);
      }
    },
    []
  );

  const handleAgentEvent = useCallback(
    (event: Parameters<typeof applyAgentEvent>[0]) => {
      if (event.type === "agent_progress") {
        if (event.sessionId !== sessionIdRef.current || !progressCursorRef.current.accept(event.progress)) return;
      } else if (event.progressCursor) {
        progressCursorRef.current.accept(event.progressCursor);
      }
      if (event.type === "follow_up_queue_update") {
        acceptFollowUpQueue({ revision: event.revision, items: event.items, ...(event.uncertain ? { uncertain: event.uncertain } : {}) });
      } else if (event.type === "queue_update") {
        reconcileSteeringQueue(event.steering);
      }

      if (event.type === "agent_start") {
        setGenerationFailure(null);
      } else if (event.type === "agent_error") {
        setGenerationFailure({
          message: event.errorMessage || "生成过程意外中断，请检查模型或网络后重试。",
          prompt: activePromptRef.current?.message ?? null,
        });
      } else if (event.type === "agent_end"
        || (event.type === "agent_progress" && !event.active && !promptDispatchPendingRef.current)) {
        activePromptRef.current = null;
        setExtensionUiRequest(null);
      }

      let reconciledSteerId: string | null = null;
      let reconciledPromptId: string | null = null;
      if (event.type === "message_end" && event.message.role === "user") {
        const canonicalText = userMessageText(event.message);
        const pendingIndex = pendingSteersRef.current.findIndex((item) => item.message === canonicalText);
        if (pendingIndex !== -1) {
          reconciledSteerId = pendingSteersRef.current[pendingIndex].id;
          pendingSteersRef.current.splice(pendingIndex, 1);
        } else {
          const promptIndex = pendingPromptsRef.current.findIndex((item) => item.message === canonicalText);
          if (promptIndex !== -1) {
            reconciledPromptId = pendingPromptsRef.current[promptIndex].id;
            pendingPromptsRef.current.splice(promptIndex, 1);
          }
        }
      }
      const result = applyAgentEvent(event, { dispatchPending: promptDispatchPendingRef.current });

      if (reconciledSteerId && event.type === "message_end" && event.message.role === "user") {
        const clientMessageId = reconciledSteerId;
        const canonical = event.message;
        result.appendMessages = undefined;
        setMessages((prev) => prev.map((message) => {
          if (message.role !== "user" || message.clientMessageId !== clientMessageId) return message;
          return { ...canonical, timestamp: message.timestamp };
        }));
      }

      if (reconciledPromptId && event.type === "message_end" && event.message.role === "user") {
        const clientMessageId = reconciledPromptId;
        const canonical = event.message;
        result.appendMessages = undefined;
        setMessages((prev) =>
          reconcileOrAppendPendingUserMessage(prev, canonical, clientMessageId)
        );
        setEntryIds((prev) => [...prev, undefined as unknown as string]);
      }

      if (result.agentRunning !== undefined) {
        agentRunningRef.current = result.agentRunning;
        setAgentRunning(result.agentRunning);
      }
      if (result.phaseOp) {
        const nextPhase = applyPhaseOp(agentPhaseRef.current, result.phaseOp);
        if (nextPhase !== agentPhaseRef.current) {
          agentPhaseRef.current = nextPhase;
          setAgentPhase(nextPhase);
        }
      }
      if (result.streamAction) dispatch(result.streamAction);
      if (result.retryInfo !== undefined) setRetryInfo(result.retryInfo);
      if (result.isCompacting !== undefined) setIsCompacting(result.isCompacting);
      if (result.compactError !== undefined) setCompactError(result.compactError);
      if (result.appendMessages?.length) {
        const appended = result.appendMessages!;
        // Pure updater: a side-effect-free spread (React StrictMode can
        // double-invoke updaters during render, so setCanExecutePlan must live
        // outside the updater, below).
        setMessages((prev) => [...prev, ...appended]);
        // Keep entryIds parallel with messages. SSE message events don't carry
        // the session entry id, so the new slots stay undefined until the next
        // reload populates real ids; MessageList falls back to idx keys, gates
        // fork/navigate on a truthy entryId, and handleFork guards empty ids.
        setEntryIds((prev) => [...prev, ...appended.map(() => undefined as unknown as string)]);
        if (agentModeRef.current === "plan") {
          const last = appended[appended.length - 1];
          if (last && last.role === "assistant") {
            const text =
              typeof last.content === "string"
                ? last.content
                : Array.isArray(last.content)
                  ? last.content
                      .filter((b): b is { type: "text"; text: string } => b.type === "text")
                      .map((b) => b.text)
                      .join("")
                  : "";
            if (text.trim()) setCanExecutePlan(true);
          }
        }
      }

      for (const effect of result.effects) {
        switch (effect.type) {
          case "onAgentEndEvent":
            onAgentEndEvent?.();
            break;
          case "onAgentEnd":
            onAgentEnd?.();
            break;
          case "reloadSession":
            if (sessionIdRef.current) loadSession(sessionIdRef.current);
            break;
          case "fetchAgentState":
            if (sessionIdRef.current) {
              fetch(`/api/agent/${encodeURIComponent(sessionIdRef.current)}`)
                .then((r) => r.json())
                .then(
                  (d: {
                    state?: {
                      contextUsage?: ContextUsage | null;
                      systemPrompt?: string;
                      agentMode?: AgentMode;
                      followUpQueue?: FollowUpQueueSnapshot;
                    };
                  }) => {
                    if (d.state?.contextUsage !== undefined) {
                      setContextUsage(d.state.contextUsage ?? null);
                    }
                    if (d.state?.systemPrompt !== undefined) {
                      setSystemPrompt(d.state.systemPrompt ?? null);
                    }
                    if (d.state?.agentMode) setAgentMode(d.state.agentMode);
                    if (d.state?.followUpQueue) acceptFollowUpQueue(d.state.followUpQueue);
                  }
                )
                .catch((err) => {
                  console.error("Agent end fetch failed:", err);
                });
            }
            break;
          case "consoleError":
            console.error("Agent error from server:", effect.message);
            break;
          case "extensionUiRequest":
            setExtensionUiRequest(effect.request);
            break;
          case "extensionUiNotify":
            setExtensionUiNotify({
              message: effect.message,
              notifyType: effect.notifyType,
            });
            break;
        }
      }
    },
    [acceptFollowUpQueue, loadSession, onAgentEnd, onAgentEndEvent, reconcileSteeringQueue, setMessages, setEntryIds, setCanExecutePlan]
  );
  handleAgentEventRef.current = handleAgentEvent;

  const reconcileAgentRuntime = useCallback(async (source: "poll" | "reconnect") => {
    const sid = sessionIdRef.current;
    if (!sid || !agentRunning || promptDispatchPendingRef.current || reconciliationInFlightRef.current) return;
    reconciliationInFlightRef.current = true;
    const observedUiRequest = extensionUiRequestRef.current;
    try {
      const response = await fetch(`/api/agent/${encodeURIComponent(sid)}`, { cache: "no-store" });
      if (sessionIdRef.current !== sid || !agentRunningRef.current || promptDispatchPendingRef.current) return;
      if (response.status === 404) {
        setGenerationFailure({
          message: "后台会话已停止，本次回复没有完成。请恢复原提示词后重试。",
          prompt: activePromptRef.current?.message ?? null,
        });
        handleAgentEvent({ type: "agent_end" });
        return;
      }
      if (!response.ok) return;
      const snapshot = await response.json() as AgentRuntimeSnapshot;
      if (sessionIdRef.current !== sid || !agentRunningRef.current || promptDispatchPendingRef.current) return;
      // A late idle GET must not settle a run that newer SSE events advanced.
      if (snapshot.state?.progress && progressCursorRef.current.isStale(snapshot.state.progress)) return;
      if (snapshot.state?.progress) {
        handleAgentEvent({ type: "agent_progress", sessionId: sid,
          active: Boolean(snapshot.state.isStreaming || snapshot.state.isCompacting || snapshot.state.pendingUiRequests?.length || snapshot.state.pendingMessageCount),
          progress: snapshot.state.progress });
      }
      if (snapshot.state?.pendingUiRequests) {
        const pendingRequest = snapshot.state.pendingUiRequests[0] ?? null;
        setExtensionUiRequest((current) => current !== observedUiRequest || current?.id === pendingRequest?.id
          ? current : pendingRequest);
      }
      const decision = decideAgentReconciliation({
        localRunning: agentRunning,
        dispatchPending: promptDispatchPendingRef.current,
        source,
        snapshot,
      });
      if (decision.interrupted) {
        setGenerationFailure({
          message: "生成进程已意外停止，回复可能没有完整保存。",
          prompt: activePromptRef.current?.message ?? null,
        });
      }
      if (decision.settleLocalRun) {
        handleAgentEvent({ type: "agent_end" });
      }
      if (decision.reloadTranscript) {
        await loadSession(sid);
      }
    } catch {
      // EventSource owns reconnect messaging. A failed observation should not
      // add a second error surface or interrupt the current run.
    } finally {
      reconciliationInFlightRef.current = false;
    }
  }, [agentRunning, handleAgentEvent, loadSession]);

  useEffect(() => {
    if (!agentRunning) return;
    if (connectionStatus !== "connected") return;
    // The initial connection after a project switch also has a GET -> SSE gap.
    void reconcileAgentRuntime("reconnect");
  }, [agentRunning, connectionStatus, reconcileAgentRuntime]);

  useEffect(() => {
    if (!agentRunning) return;
    const poll = () => { void reconcileAgentRuntime("poll"); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") poll();
    };
    const timer = window.setInterval(poll, 4_000);
    window.addEventListener("online", poll);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", poll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [agentRunning, reconcileAgentRuntime]);

  const commands = useSessionCommands({
    waitForModelChanges,
    session,
    newSessionCwd,
    isNew,
    agentRunning,
    isCompacting,
    toolPreset,
    agentMode,
    setAgentMode,
    thinkingLevel,
    newSessionModel,
    sessionIdRef,
    promptDispatchPendingRef,
    pendingScrollToUserRef,
    setMessages,
    setAgentRunning,
    setExtensionUiRequest,
    setAgentPhase,
    dispatch,
    setPendingModel,
    setIsCompacting,
    setCompactError,
    setForkingEntryId,
    setActiveLeafId,
    setCanExecutePlan,
    promptTrust,
    loadSession,
    loadContext,
    connectEvents,
    onSessionCreated,
    onSessionForked,
    onFollowUpQueueSnapshot: acceptFollowUpQueue,
    onPendingSteerQueued: handlePendingSteerQueued,
    onPendingSteerFailed: handlePendingSteerFailed,
    onPendingPromptQueued: handlePendingPromptQueued,
    onPendingPromptFailed: handlePendingPromptFailed,
  });

  const handleReorderFollowUps = useCallback(async (orderedIds: string[]) => {
    if (followUpQueueBusy) return;
    const previous = followUpQueueRef.current;
    if (
      orderedIds.length !== previous.items.length ||
      orderedIds.every((id, index) => id === previous.items[index]?.id)
    ) return;
    const byId = new Map(previous.items.map((item) => [item.id, item]));
    const optimistic: FollowUpQueueSnapshot = {
      revision: previous.revision,
      items: orderedIds.map((id) => byId.get(id)).filter((item): item is FollowUpQueueSnapshot["items"][number] => Boolean(item)),
      ...(previous.uncertain ? { uncertain: previous.uncertain } : {}),
    };
    if (optimistic.items.length !== previous.items.length) return;
    followUpQueueRef.current = optimistic;
    setFollowUpQueue(optimistic);
    setFollowUpQueueBusy(true);
    const sid = sessionIdRef.current;
    if (!sid) {
      acceptFollowUpQueue(previous);
      setFollowUpQueueBusy(false);
      return;
    }
    try {
      const snapshot = await sendAgentCommand<FollowUpQueueSnapshot>(sid, {
        type: "reorder_follow_ups",
        orderedIds,
        expectedRevision: previous.revision,
      });
      acceptFollowUpQueue(snapshot);
    } catch (error) {
      console.error("Failed to reorder follow-ups:", error);
      try {
        const state = await sendAgentCommand<{ followUpQueue?: FollowUpQueueSnapshot }>(sid, { type: "get_state" });
        if (state.followUpQueue) acceptFollowUpQueue(state.followUpQueue);
      } catch {
        if (followUpQueueRef.current.revision === previous.revision) {
          followUpQueueRef.current = previous;
          setFollowUpQueue(previous);
        }
      }
    } finally {
      setFollowUpQueueBusy(false);
    }
  }, [acceptFollowUpQueue, followUpQueueBusy, sessionIdRef]);

  const handleAcknowledgeFollowUp = useCallback(async (id: string) => {
    const sid = sessionIdRef.current;
    if (!sid || followUpQueueBusy) return;
    setFollowUpQueueBusy(true);
    try {
      if (!await connectEvents(sid)) throw new Error("实时回复通道连接失败，请重试。");
      if (sessionIdRef.current !== sid) return;
      const snapshot = await sendAgentCommand<FollowUpQueueSnapshot>(sid, { type: "acknowledge_follow_up", id, expectedRevision: followUpQueueRef.current.revision });
      if (sessionIdRef.current === sid) acceptFollowUpQueue(snapshot);
    } catch (error) {
      if (sessionIdRef.current === sid) setGenerationFailure({ message: error instanceof Error ? error.message : String(error), prompt: null });
    } finally { if (sessionIdRef.current === sid) setFollowUpQueueBusy(false); }
  }, [acceptFollowUpQueue, connectEvents, followUpQueueBusy]);

  // Load session on mount AND on session change.
  //
  // On session change, reset all session-scoped state to avoid bleed
  // from a previous session. AppShell's sessionKey remount is kept
  // as defense-in-depth (covers state in sub-hooks like
  // useChatScroll / useAgentEvents that we can't reset from here).
  useEffect(() => {
    if (!session) return;
    const sid = session.id;
    sessionIdRef.current = sid;
    progressCursorRef.current = new AgentProgressCursor();
    let cancelled = false;

    const reset = sessionScopedResetPatch();
    setData(null);
    setActiveLeafId(null);
    setMessages([]);
    setEntryIds([]);
    setToolPreset(reset.toolPreset);
    setThinkingLevel(reset.thinkingLevel);
    setAgentRunning(reset.agentRunning);
    setAgentPhase(reset.agentPhase);
    dispatch({ type: "reset" });
    setRetryInfo(reset.retryInfo);
    setContextUsage(reset.contextUsage);
    setSystemPrompt(reset.systemPrompt);
    setForkingEntryId(reset.forkingEntryId);
    setIsCompacting(reset.isCompacting);
    setCompactError(reset.compactError);
    setCurrentModelOverride(reset.currentModelOverride);
    setPendingModel(reset.pendingModel);
    setAgentMode(DEFAULT_AGENT_MODE);
    setCanExecutePlan(false);
    setExtensionUiRequest(null);
    followUpQueueRef.current = EMPTY_FOLLOW_UP_QUEUE;
    setFollowUpQueue(EMPTY_FOLLOW_UP_QUEUE);
    setFollowUpQueueBusy(false);
    setGenerationFailure(null);
    pendingSteersRef.current = [];
    pendingPromptsRef.current = [];
    activePromptRef.current = null;

    fetch("/api/desktop-settings")
      .then((r) => r.json())
      .then((d: { defaultAgentMode?: AgentMode }) => {
        if (!cancelled && d.defaultAgentMode) setAgentMode(d.defaultAgentMode);
      })
      .catch(() => {});

    loadSessionFromApi(sid, true, true).then((loaded) => {
      if (cancelled) return;
      const patch = loadedAgentStatePatch({
        agentState: loaded?.agentState ?? null,
        contextThinkingLevel: loaded?.contextThinkingLevel ?? null,
      });
      if (!session.moduleType && patch.thinkingLevel !== undefined) setThinkingLevel(patch.thinkingLevel);
      if (patch.loadTools) loadTools(sid);
      if (patch.pendingUiRequest !== undefined) setExtensionUiRequest(patch.pendingUiRequest);
      if (patch.agentRunning) setAgentRunning(true);
      if (patch.agentPhaseWaitingModel) setAgentPhase({ kind: "waiting_model" });
      if (patch.connectEvents) {
        void connectEvents(sid).catch((error: unknown) => {
          if (cancelled) return;
          setGenerationFailure({ message: error instanceof Error ? error.message : String(error), prompt: null });
        });
      }
      if (patch.isCompacting !== undefined) setIsCompacting(patch.isCompacting);
      if (patch.contextUsage !== undefined) setContextUsage(patch.contextUsage);
      if (patch.systemPrompt !== undefined) setSystemPrompt(patch.systemPrompt);
      const loadedQueue = loaded?.agentState?.state?.followUpQueue;
      if (loadedQueue) acceptFollowUpQueue(loadedQueue);
    });

    return () => {
      cancelled = true;
    };
    // useState setters are reference-stable but exhaustive-deps
    // doesn't recognize them as such; deps is intentionally
    // [session?.id] only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id]);

  useEffect(() => {
    onSystemPromptChange?.(systemPrompt);
  }, [systemPrompt, onSystemPromptChange]);

  useEffect(() => {
    if (!onBranchDataChange) return;
    onBranchDataChange(data?.tree ?? [], activeLeafId, commands.handleLeafChange);
  }, [data?.tree, activeLeafId, commands.handleLeafChange, onBranchDataChange]);

  // Compact error auto-dismiss
  useEffect(() => {
    if (!compactError) return;
    const t = setTimeout(() => setCompactError(null), 3000);
    return () => clearTimeout(t);
  }, [compactError]);

  // Load global default mode for brand-new sessions
  useEffect(() => {
    if (!isNew) return;
    fetch("/api/desktop-settings")
      .then((r) => r.json())
      .then((d: { defaultAgentMode?: AgentMode; defaultToolPreset?: "none" | "default" | "full" }) => {
        if (d.defaultAgentMode) setAgentMode(d.defaultAgentMode);
        if (d.defaultToolPreset) setToolPreset(d.defaultToolPreset);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew]);

  // Auto-clear notify toast
  useEffect(() => {
    if (!extensionUiNotify) return;
    const t = setTimeout(() => setExtensionUiNotify(null), 4000);
    return () => clearTimeout(t);
  }, [extensionUiNotify]);

  return {
    // State
    data,
    loading,
    loadingEarlier,
    hasEarlierMessages: historyPage?.before !== null && historyPage?.before !== undefined,
    historyError,
    handleLoadEarlier,
    error,
    activeLeafId,
    messages,
    entryIds,
    streamState,
    agentRunning,
    modelNames,
    modelList,
    modelThinkingLevels,
    modelThinkingLevelMaps,
    newSessionModel,
    agentMode,
    canExecutePlan,
    extensionUiRequest,
    extensionUiNotify,
    trustPrompt,
    resolveTrustPrompt,
    handleExtensionUiRespond,
    toolPreset,
    thinkingLevel,
    retryInfo,
    contextUsage,
    systemPrompt,
    forkingEntryId,
    isCompacting,
    compactError,
    currentModel,
    displayModel,
    sessionStats,
    agentPhase,
    followUpQueue,
    followUpQueueBusy,
    generationFailure,
    isNew,
    // Refs
    sessionIdRef,
    eventSourceRef,
    messagesEndRef,
    scrollContainerRef,
    lastUserMsgRef,
    pendingScrollToUserRef,
    initialScrollDoneRef,
    // Actions
    handleSend: commands.handleSend,
    handleAgentModeChange: commands.handleAgentModeChange,
    handleExecutePlan: commands.handleExecutePlan,
    handleAbort: commands.handleAbort,
    handleFork: commands.handleFork,
    handleNavigate: commands.handleNavigate,
    handleModelChange,
    handleCompact: commands.handleCompact,
    handleSteer: commands.handleSteer,
    handleFollowUp: commands.handleFollowUp,
    handleReorderFollowUps,
    handleAcknowledgeFollowUp,
    handleAbortCompaction: commands.handleAbortCompaction,
    handleToolPresetChange,
    handleThinkingLevelChange,
    dismissGenerationFailure: () => setGenerationFailure(null),
    loadTools,
    setActiveLeafId,
    setData,
    setMessages,
    dispatch,
    setAgentRunning,
    setForkingEntryId,
    connectEvents,
    connectionStatus,
    // Subscriptions
    handleAgentEventRef,
  };
}
