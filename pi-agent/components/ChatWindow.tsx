"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import type { SessionInfo, SessionTreeNode, ToolResultMessage } from "@/lib/types";
import { isAuthorVisibleConversationMessage } from "@/lib/author-message-visibility";
import { resolveActiveThinking } from "@/lib/active-thinking";
import { MessageList } from "./MessageList";
import { ChatInput, type ChatInputHandle } from "./ChatInput";
import { ExtensionUiDialog } from "./ExtensionUiDialog";
import { ProjectTrustDialog } from "./ProjectTrustDialog";
import { ExecutePlanBar } from "./ExecutePlanBar";
import { ChatMinimap, useMessageRefs } from "./ChatMinimap";
import { ExtensionsConfigModal } from "./ExtensionsConfigModal";
import { SessionExportModal } from "./SessionExportModal";
import { BranchCloneModal, type BranchCloneMode } from "./BranchCloneModal";
import { useAgentSession } from "@/hooks/useAgentSession";
import { useAudio } from "@/hooks/useAudio";
import { AgentThinkingOrb } from "./AgentThinkingOrb";
import { useDragDrop } from "@/hooks/useDragDrop";
import { formatDroppedPathMentions, getDroppedFilePath } from "@/lib/file-paths";
import { novelUserError } from "@/lib/novel/user-facing-error";
import { ACCOUNT_QUOTA_REFRESH_EVENT } from "@/lib/account-quota-types";
interface Props {
  session: SessionInfo | null;
  newSessionCwd: string | null;
  onAgentEnd?: () => void;
  onArtifactsChanged?: () => void;
  onSessionCreated?: (session: SessionInfo) => void;
  onSessionForked?: (newSessionId: string) => void;
  modelsRefreshKey?: number;
  chatInputRef?: React.RefObject<ChatInputHandle | null>;
  onBranchDataChange?: (tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null) => void) => void;
  onSystemPromptChange?: (prompt: string | null) => void;
  onSessionStatsChange?: (stats: { tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }; cost?: number } | null) => void;
  onContextUsageChange?: (usage: { percent: number | null; contextWindow: number; tokens: number | null } | null) => void;
  /** Optional local onboarding shown only while the conversation has no user/assistant messages. */
  emptyGuide?: ReactNode;
  /** Explicit visibility for the optional onboarding. Keeps parent dismissal state authoritative. */
  emptyGuideVisible?: boolean;
  /** Author-facing mode hides tool internals and local paths from the conversation. */
  authorMode?: boolean;
}

export function ChatWindow({ session, newSessionCwd, onAgentEnd, onArtifactsChanged, onSessionCreated, onSessionForked, modelsRefreshKey, chatInputRef, onBranchDataChange, onSystemPromptChange, onSessionStatsChange, onContextUsageChange, emptyGuide, emptyGuideVisible = true, authorMode = false }: Props) {
  const { soundEnabled, onSoundToggle, playDoneSound } = useAudio();
  const playDoneSoundRef = useRef(playDoneSound);
  playDoneSoundRef.current = playDoneSound;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  // Play a sound on agent_end — wired via useAgentSession's onAgentEndEvent
  // option so it runs inside the real event handler (not a stale ref wrapper
  // that could drift behind the latest business handler on re-render).
  const handleAgentEndEvent = useCallback(() => {
    window.dispatchEvent(new Event(ACCOUNT_QUOTA_REFRESH_EVENT));
    if (soundEnabledRef.current) playDoneSoundRef.current();
  }, []);

  const {
    loading, error, messages, entryIds, streamState,
    loadingEarlier, hasEarlierMessages, historyError, handleLoadEarlier,
    agentRunning, modelNames, modelList, modelThinkingLevels, modelThinkingLevelMaps, toolPreset, thinkingLevel,
    retryInfo, contextUsage, forkingEntryId,
    isCompacting, compactError, displayModel: displayModelValue, sessionStats,
    agentPhase,
    followUpQueue, followUpQueueBusy,
    generationFailure, dismissGenerationFailure,
    isNew,
    agentMode,
    canExecutePlan,
    extensionUiRequest,
    extensionUiNotify,
    trustPrompt,
    resolveTrustPrompt,
    handleExtensionUiRespond,
    messagesEndRef, scrollContainerRef,
    lastUserMsgRef,
    handleSend, handleAbort, handleFork, handleNavigate, handleModelChange,
    handleCompact, handleSteer, handleFollowUp, handleAbortCompaction,
    handleReorderFollowUps,
    handleAcknowledgeFollowUp,
    handleToolPresetChange, handleThinkingLevelChange,
    handleAgentModeChange, handleExecutePlan,
    connectEvents, connectionStatus,
  } = useAgentSession({
    session, newSessionCwd, onAgentEnd, onSessionCreated, onSessionForked,
    modelsRefreshKey, onBranchDataChange, onSystemPromptChange,
    onAgentEndEvent: handleAgentEndEvent,
  });

  const [stopState, setStopState] = useState<{ sessionId: string | undefined; pending: boolean; error: string | null }>({ sessionId: undefined, pending: false, error: null });
  const stopRequestRef = useRef<symbol | null>(null);
  const activeSessionRef = useRef(session?.id);
  activeSessionRef.current = session?.id;
  const stopping = stopState.sessionId === session?.id && stopState.pending;
  const stopError = stopState.sessionId === session?.id ? stopState.error : null;
  useEffect(() => { stopRequestRef.current = null; }, [session?.id]);
  const handleStop = useCallback(async () => {
    if (stopRequestRef.current) return;
    const request = Symbol("stop"), sessionId = session?.id;
    stopRequestRef.current = request;
    setStopState({ sessionId, pending: true, error: null });
    try {
      await handleAbort();
      if (activeSessionRef.current === sessionId) setStopState({ sessionId, pending: false, error: null });
    } catch {
      if (activeSessionRef.current === sessionId) setStopState({ sessionId, pending: false,
        error: "停止请求未获确认，请检查连接后重试。任务是否停止以当前运行状态为准。" });
    } finally {
      if (stopRequestRef.current === request) stopRequestRef.current = null;
    }
  }, [handleAbort, session?.id]);

  const lastArtifactResultRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authorMode || !onArtifactsChanged) return;
    const saved = [...messages].reverse().find(message => message.role === "toolResult" && !message.isError
      && ["save_novel_artifact", "prepare_novel_prose_input", "commit_novel_prose_revision", "revise_novel_prose",
        "run_long_prose_stage", "confirm_novel_prose_review", "export_reviewed_novel_prose"].includes(message.toolName ?? ""));
    if (saved?.role !== "toolResult" || saved.toolCallId === lastArtifactResultRef.current) return;
    lastArtifactResultRef.current = saved.toolCallId;
    onArtifactsChanged();
  }, [authorMode, messages, onArtifactsChanged]);

  const displayError = authorMode
    ? novelUserError(error, "AI 对话暂时无法连接，请稍后再试。")
    : error;
  const displayCompactError = authorMode && compactError
    ? novelUserError(compactError, "整理内容时遇到问题，请稍后再试。")
    : compactError;
  const displayRetryInfo = useMemo(() => {
    if (!authorMode || !retryInfo?.errorMessage) return retryInfo;
    return {
      ...retryInfo,
      errorMessage: novelUserError(retryInfo.errorMessage, "连接暂时不稳定"),
    };
  }, [authorMode, retryInfo]);

  const [extensionsModalOpen, setExtensionsModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [branchCloneModal, setBranchCloneModal] = useState<{
    isOpen: boolean;
    mode: BranchCloneMode;
    targetEntryId?: string;
  }>({ isOpen: false, mode: "branch" });

  const handleBranchMessage = useCallback((entryId: string) => {
    setBranchCloneModal({ isOpen: true, mode: "branch", targetEntryId: entryId });
  }, []);
  const handleReconnect = useCallback(() => {
    if (session) {
      void connectEvents(session.id).catch((error: unknown) => {
        console.error("Failed to reconnect session:", error);
      });
    }
  }, [session, connectEvents]);

  // Push session stats up to AppShell for the top bar.
  // Compare scalar fields to avoid loops from new object identity each render.
  const statsKey = sessionStats
    ? `${sessionStats.tokens.input}|${sessionStats.tokens.output}|${sessionStats.tokens.cacheRead}|${sessionStats.tokens.cacheWrite}|${sessionStats.cost ?? 0}`
    : null;
  const sessionStatsRef = useRef(sessionStats);
  sessionStatsRef.current = sessionStats;
  useEffect(() => {
    onSessionStatsChange?.(sessionStatsRef.current);
  }, [statsKey, onSessionStatsChange]);
  useEffect(() => () => { onSessionStatsChange?.(null); }, [onSessionStatsChange]);

  // Push context usage up to AppShell as well.
  const ctxKey = contextUsage
    ? `${contextUsage.percent ?? "null"}|${contextUsage.contextWindow}|${contextUsage.tokens ?? "null"}`
    : null;
  const contextUsageRef = useRef(contextUsage);
  contextUsageRef.current = contextUsage;
  useEffect(() => {
    onContextUsageChange?.(contextUsageRef.current);
  }, [ctxKey, onContextUsageChange]);
  useEffect(() => () => { onContextUsageChange?.(null); }, [onContextUsageChange]);

  const onDrop = useCallback((files: File[]) => {
    if (!files.length) return;

    const cwd = session?.cwd ?? newSessionCwd;
    const absolutePaths = files
      .map((file) => getDroppedFilePath(file))
      .filter((path): path is string => Boolean(path));
    if (!authorMode) {
      const mentions = formatDroppedPathMentions(absolutePaths, cwd);
      if (mentions) chatInputRef?.current?.insertText(mentions);
    }

    // Keep multimodal image attach for vision models. Author mode intentionally
    // drops non-image path mentions so local filesystem details stay private.
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (images.length) chatInputRef?.current?.addImages(images);
  }, [authorMode, chatInputRef, session?.cwd, newSessionCwd]);

  const { isDragOver, handleDragEnter, handleDragOver, handleDragLeave, handleDrop } = useDragDrop(onDrop);

  const visibleMessages = messages.filter((message) => (
    (message.role === "user" || message.role === "assistant")
    && (!authorMode || isAuthorVisibleConversationMessage(message))
  ));
  const messageRefs = useMessageRefs(visibleMessages.length);

  const toolResultsMap = useMemo(() => {
    const m = new Map<string, ToolResultMessage>();
    for (const msg of messages) {
      if (msg.role === "toolResult") {
        m.set((msg as ToolResultMessage).toolCallId, msg as ToolResultMessage);
      }
    }
    return m;
  }, [messages]);

  const { activeThinking, visibleStreamingMessage, thinkingSource } = useMemo(
    () => resolveActiveThinking(streamState.streamingMessage, messages, agentPhase),
    [streamState.streamingMessage, messages, agentPhase]
  );

  const { nextUserIdx, nextAssistantIdx } = useMemo(() => {
    const nextUserIdx: number[] = new Array(messages.length).fill(-1);
    const nextAssistantIdx: number[] = new Array(messages.length).fill(-1);
    let lastUser = -1;
    let lastAssistant = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        nextUserIdx[i] = lastUser;
        lastUser = i;
      } else if (messages[i].role === "assistant") {
        nextAssistantIdx[i] = lastAssistant;
        lastAssistant = i;
      }
    }
    return { nextUserIdx, nextAssistantIdx };
  }, [messages]);

  const handleEditContent = useCallback((content: string) => {
    chatInputRef?.current?.insertIfEmpty(content);
  }, [chatInputRef]);

  const isEmptyNew = isNew && messages.length === 0 && !streamState.isStreaming && !agentRunning;
  const showEmptyGuide = emptyGuideVisible !== false
    && Boolean(emptyGuide)
    && !hasEarlierMessages
    && visibleMessages.length === 0
    && !streamState.isStreaming
    && !agentRunning;
  // Existing novel sessions can be perfectly healthy while still having no
  // user/assistant messages (for example after opening a freshly imported
  // project). Give the author rail a calm starting point instead of leaving a
  // large, ambiguous empty column above the composer.
  const showAuthorEmptyState = authorMode
    && !isNew
    && !hasEarlierMessages
    && !showEmptyGuide
    && visibleMessages.length === 0
    && !streamState.isStreaming
    && !agentRunning;
  const authorPromptSuggestions = [
    "继续当前章节",
    "检查人物动机",
    "给我 3 个转折",
  ];

  const availableThinkingLevels = displayModelValue
    ? (modelThinkingLevels[`${displayModelValue.provider}:${displayModelValue.modelId}`] ?? null)
    : null;

  const currentThinkingLevelMap = displayModelValue
    ? (modelThinkingLevelMaps[`${displayModelValue.provider}:${displayModelValue.modelId}`] ?? null)
    : null;

  const displayGenerationFailure = generationFailure
    ? (authorMode
      ? novelUserError(generationFailure.message, "生成过程意外中断，请检查模型或网络后重试。")
      : generationFailure.message)
    : null;

  const restoreInterruptedPrompt = useCallback(() => {
    if (generationFailure?.prompt) {
      chatInputRef?.current?.insertText(generationFailure.prompt);
    }
    dismissGenerationFailure();
  }, [chatInputRef, dismissGenerationFailure, generationFailure?.prompt]);

  const chatInputElement = (
    <>
      {followUpQueue.uncertain?.map(item => (
        <div key={item.id} role="alert" className="mx-4 mb-2 rounded-control border border-danger-border bg-danger-bg p-3 text-[12px] text-text">
          <p>这条排队指令的执行结果尚未确认，后续队列已暂停，避免重复生成。</p>
          <p className="my-2 whitespace-pre-wrap">{item.message}{item.attachmentCount ? `（${item.attachmentCount} 个附件）` : ""}</p>
          <p className="mb-2 text-text-muted">请先核对聊天和作品。确认后可移出待确认项；需要重做时请另行发送指令。</p>
          <button type="button" disabled={followUpQueueBusy || agentRunning}
            onClick={() => { void handleAcknowledgeFollowUp(item.id); }}
            className="rounded-control border border-border px-2 py-1 disabled:opacity-50">已核对，移出待确认项并继续队列</button>
        </div>
      ))}
      <ExecutePlanBar
        visible={canExecutePlan && agentMode === "plan" && !agentRunning}
        disabled={agentRunning}
        onExecute={handleExecutePlan}
      />
      {generationFailure && displayGenerationFailure && (
        <div
          data-generation-failure="true"
          role="alert"
          className="mx-4 mb-2 rounded-[12px] border border-danger-border bg-danger-bg px-3 py-3 text-danger shadow-sm"
        >
          <div className="flex items-start gap-2.5">
            <svg className="mt-0.5 shrink-0" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" /><path d="M12 7v6" /><path d="M12 17h.01" />
            </svg>
            <div className="min-w-0 flex-1">
              <strong className="block text-[12px] font-semibold text-text-strong">
                {authorMode ? "本次请求未完成" : "Request incomplete"}
              </strong>
              <p className="mt-1 text-[11px] leading-5 text-text-muted">{displayGenerationFailure}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {generationFailure.prompt && (
                  <button
                    type="button"
                    onClick={restoreInterruptedPrompt}
                    className="min-h-8 rounded-control border border-danger-border bg-bg-elevated px-2.5 text-[11px] font-medium text-text transition-colors hover:bg-bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                  >
                    {authorMode ? "放回输入框" : "Restore prompt"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={dismissGenerationFailure}
                  className="min-h-8 rounded-control border border-transparent px-2.5 text-[11px] text-text-muted transition-colors hover:bg-bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                >
                  {authorMode ? "关闭" : "Dismiss"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {stopError && <div role="alert" className="px-4 py-2 text-xs text-danger">{stopError}
        <button type="button" disabled={stopping} onClick={handleStop} className="ml-2 underline">重试停止</button>
      </div>}
      <ChatInput
        ref={chatInputRef}
        onSend={handleSend}
        onAbort={handleStop}
        isStopping={stopping}
        onSteer={agentRunning && !stopping ? handleSteer : undefined}
        onFollowUp={agentRunning && !stopping ? handleFollowUp : undefined}
        followUpQueue={followUpQueue}
        followUpQueueBusy={followUpQueueBusy}
        onReorderFollowUps={handleReorderFollowUps}
        isStreaming={agentRunning || stopping}
        currentCwd={session?.cwd ?? newSessionCwd}
        model={displayModelValue}
        modelNames={modelNames}
        modelList={modelList}
        onModelChange={handleModelChange}
        onCompact={session || isNew ? handleCompact : undefined}
        onAbortCompaction={handleAbortCompaction}
        isCompacting={isCompacting}
        compactError={displayCompactError}
        toolPreset={toolPreset}
        onToolPresetChange={session || isNew ? handleToolPresetChange : undefined}
        agentMode={agentMode}
        onAgentModeChange={session || isNew ? handleAgentModeChange : undefined}
        thinkingLevel={thinkingLevel}
        onThinkingLevelChange={session || isNew ? handleThinkingLevelChange : undefined}
        availableThinkingLevels={availableThinkingLevels}
        thinkingLevelMap={currentThinkingLevelMap}
        retryInfo={displayRetryInfo}
        soundEnabled={soundEnabled}
        onSoundToggle={onSoundToggle}
        authorMode={authorMode}
        showModelSelector={!authorMode || !isNew}
      />
    </>
  );

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-text-muted">
        {authorMode ? "正在打开小说对话…" : "Loading session..."}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center text-red-400">
        {displayError}
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <ExtensionUiDialog request={extensionUiRequest} onRespond={handleExtensionUiRespond}
        onAbort={handleStop} isStopping={stopping} stopError={stopError} />
      <ProjectTrustDialog
        payload={trustPrompt}
        onChoose={(id) => resolveTrustPrompt(id)}
        onCancel={() => resolveTrustPrompt(null)}
        authorMode={authorMode}
      />
      {extensionUiNotify && (
        <div
          className="t-toast is-open material-popover absolute top-3 left-1/2 z-[60] rounded-panel border border-border px-3 py-2 text-[12px] text-text shadow-popover"
          style={{ "--toast-x": "-50%" } as React.CSSProperties}
          role="status"
        >
          {authorMode
            ? novelUserError(extensionUiNotify.message, "操作完成")
            : extensionUiNotify.message}
        </div>
      )}
      {connectionStatus === "failed" && (
        <div className="bg-danger-bg border-b border-danger-border px-4 py-2.5 flex items-center justify-between text-[12px] text-danger shrink-0 z-50">
          <div className="flex items-center gap-2">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>实时回复连接未就绪，请重新连接或重新打开当前聊天</span>
          </div>
          <button
            onClick={handleReconnect}
            className="px-2.5 py-1 bg-danger text-accent-contrast rounded-control cursor-pointer hover:bg-danger-hover transition-colors font-medium text-[11px]"
          >
            手动重新连接
          </button>
        </div>
      )}
      {isDragOver && (
        <div
          className="pointer-events-none absolute inset-0 z-50 grid place-items-center backdrop-blur-sm"
          style={{ background: "color-mix(in srgb, var(--bg) 72%, transparent)" }}
        >
          <div className="t-modal is-open material-popover flex items-center gap-3 rounded-[16px] border border-info-border px-5 py-4 text-info shadow-popover">
            <div className="grid h-9 w-9 place-items-center rounded-full bg-info-bg">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V4" /><polyline points="7 9 12 4 17 9" /><path d="M5 20h14" />
              </svg>
            </div>
            <div>
              <div className="text-[13px] font-medium text-text">Add to conversation</div>
              <div className="mt-0.5 text-[11px] text-text-muted">
                {authorMode ? "拖入图片即可添加到对话" : "Drop files to insert paths (images also attach)"}
              </div>
            </div>
          </div>
        </div>
      )}

      {isEmptyNew ? (
        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-10 md:py-16">
          <div className="flex w-full max-w-[820px] flex-col justify-center">
            {showEmptyGuide ? (
              <div className="mx-auto mb-4 w-full max-w-[420px]">{emptyGuide}</div>
            ) : (
              <div className="mb-8 flex justify-center select-none">
                <Image
                  src="/logo.png"
                  alt=""
                  aria-hidden="true"
                  width={64}
                  height={64}
                  priority
                  draggable={false}
                  className="h-16 w-16 rounded-[18px] shadow-sm"
                />
              </div>
            )}

            {chatInputElement}
          </div>
        </div>
      ) : (
      <>
      <div className="relative flex flex-1 overflow-hidden">
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto pt-4 [scrollbar-width:none]">
          <div className="mx-auto max-w-[820px] px-4">

            {hasEarlierMessages && (
              <div className="mb-4 text-center">
                <button type="button" disabled={loadingEarlier} onClick={() => { void handleLoadEarlier(); }}
                  className="rounded-control border border-border px-3 py-2 text-[12px] text-text-muted disabled:opacity-50">
                  {loadingEarlier ? "正在加载…" : "加载更早的消息"}
                </button>
                {historyError && <p role="alert" className="mt-2 text-[12px] text-danger">更早的消息加载失败，请重试。</p>}
              </div>
            )}

            {showEmptyGuide && (
              <div className="mx-auto mb-4 max-w-[420px] py-4">{emptyGuide}</div>
            )}

            {showAuthorEmptyState && (
              <div
                data-author-empty-state="true"
                className="flex min-h-[42vh] items-center justify-center py-10"
              >
                <div className="w-full max-w-[360px] rounded-[14px] border border-border bg-bg-elevated/55 px-5 py-6 text-center shadow-sm">
                  <div className="mx-auto grid h-9 w-9 place-items-center rounded-[11px] border border-accent/35 bg-accent/10 text-[11px] font-semibold tracking-[0.08em] text-accent">
                    AI
                  </div>
                  <h2 className="mt-4 text-[14px] font-semibold text-text-strong">写作助手已就位</h2>
                  <p className="mx-auto mt-2 max-w-[290px] text-[11px] leading-5 text-text-muted">
                    从一个问题开始，把下一场戏、人物动机或节奏交给我一起推敲。
                  </p>
                  <div className="mt-5 flex flex-wrap justify-center gap-2">
                    {authorPromptSuggestions.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="min-h-9 rounded-full border border-border bg-bg px-3 text-[11px] text-text-muted transition-colors hover:border-accent/45 hover:bg-bg-hover hover:text-text-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        onClick={() => chatInputRef?.current?.insertText(prompt)}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <MessageList
              messages={messages}
              entryIds={entryIds}
              toolResultsMap={toolResultsMap}
              nextUserIdx={nextUserIdx}
              nextAssistantIdx={nextAssistantIdx}
              isStreaming={streamState.isStreaming}
              streamingMessage={visibleStreamingMessage}
              isNew={isNew}
              agentRunning={agentRunning}
              forkingEntryId={forkingEntryId}
              onFork={handleFork}
              onNavigate={handleNavigate}
              onBranchMessage={handleBranchMessage}
              onEditContent={handleEditContent}
              messageRefs={messageRefs}
              lastUserMsgRef={lastUserMsgRef}
              modelNames={modelNames}
              activeAgentIndicator={agentRunning
                ? <AgentThinkingOrb phase={agentPhase} thinking={activeThinking} thinkingSource={thinkingSource} authorMode={authorMode} retryInfo={displayRetryInfo} />
                : null}
              authorMode={authorMode}
            />

            <div ref={messagesEndRef} />
          </div>
        </div>
        <ChatMinimap
          messages={messages}
          streamingMessage={streamState.streamingMessage}
          scrollContainer={scrollContainerRef}
          messageRefs={messageRefs}
        />
      </div>

      <div className="relative">
        {chatInputElement}
      </div>
      </>
      )}
      {/* Modals mounted inside ChatWindow */}
      <ExtensionsConfigModal
        isOpen={extensionsModalOpen}
        onClose={() => setExtensionsModalOpen(false)}
        cwd={session?.cwd ?? newSessionCwd ?? undefined}
        authorMode={authorMode}
      />
      <SessionExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        sessionId={session?.id ?? null}
      />
      <BranchCloneModal
        isOpen={branchCloneModal.isOpen}
        onClose={() => setBranchCloneModal((prev) => ({ ...prev, isOpen: false }))}
        mode={branchCloneModal.mode}
        sessionId={session?.id ?? null}
        targetEntryId={branchCloneModal.targetEntryId}
        cwd={session?.cwd ?? newSessionCwd ?? undefined}
        onSuccess={(newSessionId) => {
          onSessionForked?.(newSessionId);
        }}
      />
    </div>
  );
}
