import { existsSync } from "fs";
import { unlink } from "fs/promises";
import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createAgentSession, SessionManager, DefaultResourceLoader, getAgentDir, findCutPoint, DEFAULT_COMPACTION_SETTINGS } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { cacheSessionPath, invalidateSessionPathCache } from "./session-reader.ts";
import { readModuleModelPreferences } from "./module-model-preferences.ts";
import type { AgentSessionLike, ToolInfo } from "./pi-types";
import {
  DEFAULT_AGENT_MODE,
  DEFAULT_TOOL_PRESET,
  effectiveToolsForMode,
  isAgentMode,
  isToolPreset,
  type AgentMode,
  type ToolPreset,
  toolNamesForPreset,
} from "./approval-policy.ts";
import { ExtensionUiBridge } from "./extension-ui-bridge.ts";
import { AgentProgress } from "./agent-progress.ts";
import { desktopApprovalInlineExtension, type AgentModeRef } from "./desktop-approval-extension.ts";
import {
  desktopLtmInlineExtension,
  withMemoryTools,
} from "./desktop-ltm-extension.ts";
import { readDesktopSettings } from "./desktop-settings.ts";
import { findLastAgentMode } from "./agent-mode-persistence.ts";
import {
  branchEntriesToMessagesText,
  lastAssistantFromBranch,
  lastUserFromBranch,
  safeLtmAgentEndObserve,
  safeLtmPreCompactObserve,
} from "./ltm/observe-hooks.ts";
import { FollowUpQueue, type FollowUpQueueSnapshot, type QueuedFollowUp } from "./follow-up-queue.ts";
import {
  inheritNovelSessionBinding,
  readNovelSessionBindings,
  removeNovelSessionBinding,
} from "./novel/session-bindings.ts";
import type { NovelModuleType } from "./novel/project-types.ts";
import { readNovelProjectManifestAtDirectory } from "./novel/project-index.ts";
import { resolveNovelWorkspaceRoot } from "./novel/workspace-root.ts";
import { novelProjectCostExtension } from "./novel/project-cost-extension.ts";
import { novelToolRecoveryExtension } from "./novel/runtime-tool-recovery.ts";
import { attachProviderTransportDiagnostics } from "./provider-transport-diagnostics.ts";
import {
  enforceNovelFilesystemToolCall,
  enforceNovelProjectToolCall,
  filterNovelToolNamesForModule,
  isNovelResourcePathAllowedForModule,
  novelExtensionToolNamesForModule,
  novelProjectScopeDirective,
} from "./novel/runtime-isolation.ts";

// ============================================================================
// Constants
// ============================================================================

// Thinking format identifier used by pi's deepseek compat layer (reasoningEffortMap
// maps xhigh→max for this format). Centralized as a constant so a pi-side rename
// only requires editing one location instead of hunting string literals.
// Tracked for upstream removal — see AgentSessionWrapper.applyDeepSeekXhighWorkaround.
const DEEPSEEK_THINKING_FORMAT = "deepseek";

// ============================================================================
// Types
// ============================================================================

export interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

type EventListener = (event: AgentEvent) => void;

/**
 * LTM is keyed by a cwd-derived project id. Novel sessions keep their
 * session files under the shared novel workspace root, so use the bound
 * project directory as the memory scope when one is available. Generic
 * sessions retain their historical cwd-based scope.
 */
export function resolveLtmScopeCwd(cwd: string, projectDirectory?: string): string {
  const scopedProjectDirectory = projectDirectory?.trim();
  return scopedProjectDirectory || cwd;
}

function samePath(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === "win32"
    ? normalizedLeft.toLocaleLowerCase("en-US") === normalizedRight.toLocaleLowerCase("en-US")
    : normalizedLeft === normalizedRight;
}

function withExtensionTools(
  session: AgentSessionLike,
  toolNames: string[],
  moduleType?: NovelModuleType,
): string[] {
  if (!moduleType) return [...toolNames];
  // Filter the caller-provided allowlist before adding extension tools. A
  // set_tools command is untrusted input and must not re-enable a tool that
  // the bound module explicitly excludes.
  const filteredToolNames = filterNovelToolNamesForModule(toolNames, moduleType);
  if (filteredToolNames.length === 0) return [];
  const extensionTools = novelExtensionToolNamesForModule(
    session.getAllTools().map((tool) => tool.name),
    moduleType,
  );
  return [...new Set([
    ...filteredToolNames,
    ...extensionTools,
  ])];
}

function novelProjectScopeInlineExtension(project: {
  projectId: string;
  moduleType: NovelModuleType;
  projectDirectory: string;
  workspaceRoot: string;
}): InlineExtension {
  return {
    name: "novel-project-session-scope",
    hidden: true,
    factory(pi: ExtensionAPI) {
      pi.on("tool_call", (event) => {
        const decision = enforceNovelProjectToolCall({
          ...project,
          toolName: event.toolName,
          toolInput: event.input,
        });
        if (decision.blockReason) return { block: true, reason: decision.blockReason };
        const filesystemDecision = enforceNovelFilesystemToolCall({
          ...project,
          toolName: event.toolName,
          toolInput: event.input,
        });
        return filesystemDecision.blockReason
          ? { block: true, reason: filesystemDecision.blockReason }
          : undefined;
      });
    },
  };
}

// ============================================================================
// AgentSessionWrapper
// Wraps AgentSession with the same interface the rest of the app expects
// ============================================================================

export class AgentSessionWrapper {
  private listeners: EventListener[] = [];
  private unsubscribe: (() => void) | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private onDestroyCallbacks: Array<() => void> = [];
  private _alive = true;
  private _agentMode: AgentMode = DEFAULT_AGENT_MODE;
  private _toolPreset: ToolPreset = DEFAULT_TOOL_PRESET;
  private _toolPresetBeforePlan: ToolPreset | null = null;
  private _modeRef: AgentModeRef = { current: DEFAULT_AGENT_MODE };
  private _uiBridge: ExtensionUiBridge | null = null;
  private _moduleType: NovelModuleType | undefined;
  private _ltmCwd: string | undefined;
  private followUpQueue: FollowUpQueue;
  private pendingAgentEnd: AgentEvent | null = null;
  private suppressQueuedDispatchOnSettled = false;
  private progress = new AgentProgress(randomUUID());

  readonly inner: AgentSessionLike;

  constructor(inner: AgentSessionLike, options?: { modeRef?: AgentModeRef; moduleType?: NovelModuleType; ltmCwd?: string; followUpQueuePath?: string }) {
    this.inner = inner;
    this.followUpQueue = new FollowUpQueue(options?.followUpQueuePath
      ?? (inner.sessionFile && path.isAbsolute(inner.sessionFile) ? `${inner.sessionFile}.follow-ups.json` : undefined));
    if (options?.modeRef) {
      this._modeRef = options.modeRef;
      this._agentMode = options.modeRef.current;
    }
    this._moduleType = options?.moduleType;
    this._ltmCwd = options?.ltmCwd?.trim() || undefined;
  }

  get agentMode(): AgentMode {
    return this._agentMode;
  }

  get toolPreset(): ToolPreset {
    return this._toolPreset;
  }

  /** Emit a synthetic event to SSE subscribers (extension UI, errors). */
  emitEvent(event: AgentEvent): void {
    this.progress.observe(event);
    const observed = event.type === "extension_status"
      ? { type: "agent_progress", sessionId: this.sessionId, active: this.inner.isStreaming,
          progress: this.progress.snapshot() }
      : { ...event, progressCursor: this.progress.cursor };
    for (const l of this.listeners) {
      try {
        l(observed);
      } catch (err) {
        console.error("Error in event listener:", err);
      }
    }
  }

  attachUiBridge(bridge: ExtensionUiBridge): void {
    this._uiBridge = bridge;
  }

  get modeRef(): AgentModeRef {
    return this._modeRef;
  }

  initPolicy(mode: AgentMode, preset: ToolPreset): void {
    this._agentMode = mode;
    this._toolPreset = preset;
    this._modeRef.current = mode;
    if (mode === "plan") {
      this._toolPresetBeforePlan = preset;
    }
  }

  applyAgentMode(mode: AgentMode): void {
    if (mode === "plan" && this._agentMode !== "plan") {
      this._toolPresetBeforePlan = this._toolPreset;
    }
    if (mode !== "plan" && this._agentMode === "plan" && this._toolPresetBeforePlan) {
      this._toolPreset = this._toolPresetBeforePlan;
      this._toolPresetBeforePlan = null;
    }
    this._agentMode = mode;
    this._modeRef.current = mode;
    const tools = withExtensionTools(
      this.inner,
      withMemoryTools(effectiveToolsForMode(mode, this._toolPreset), mode),
      this._moduleType,
    );
    this.inner.setActiveToolsByName(tools);
  }

  private reconcileNovelToolPolicy(selectedTools?: string[]): void {
    if (!this._moduleType) return;
    const active = this.inner.getActiveToolNames();
    // SDK tree navigation restores declarations from the historical transcript.
    // Keep the desktop's mode/explicit no-tools choice authoritative, preserve
    // allowed custom selections, and add the current module's registered tools.
    const policyTools = withMemoryTools(effectiveToolsForMode(this._agentMode, this._toolPreset), this._agentMode);
    const selected = this._agentMode === "plan" || this._toolPreset === "none"
      ? policyTools
      : filterNovelToolNamesForModule(selectedTools ?? active, this._moduleType);
    const tools = withExtensionTools(this.inner, selected.length > 0 ? selected : policyTools, this._moduleType);
    if (tools.length !== active.length || tools.some((name, index) => name !== active[index])) {
      this.inner.setActiveToolsByName(tools);
    }
  }
  setAgentMode(mode: AgentMode): void {
    if (!isAgentMode(mode)) throw new Error(`Invalid agent mode: ${String(mode)}`);
    this.applyAgentMode(mode);
    if (this.inner.sessionManager && typeof this.inner.sessionManager.appendCustomEntry === "function") {
      this.inner.sessionManager.appendCustomEntry("desktop_agent_mode", { mode });
    }
  }

  /** Infer preset from tool name list when client calls set_tools. */
  private inferPresetFromTools(names: string[]): ToolPreset {
    const key = [...names].sort().join(",");
    if (key === "") return "none";
    if (key === [...toolNamesForPreset("default")].sort().join(",")) return "default";
    if (key === [...toolNamesForPreset("full")].sort().join(",")) return "full";
    return "default";
  }

  get sessionId(): string {
    return this.inner.sessionId;
  }

  get sessionFile(): string {
    return this.inner.sessionFile ?? "";
  }

  isAlive(): boolean {
    return this._alive;
  }

  start(): void {
    this.unsubscribe = this.inner.subscribe((event: AgentEvent) => {
      this.resetIdleTimer();
      if (event.type === "message_end") {
        const message = event.message as { stopReason?: string; errorMessage?: string } | undefined;
        if (message?.stopReason === "aborted" || message?.stopReason === "error") {
          this.recordLifecycle("provider-ended", { stopReason: message.stopReason, errorMessage: message.errorMessage });
        }
      }
      // Best-effort LTM observe when an agent loop settles.
      if (event.type === "agent_end") {
        try {
          const source = Array.isArray(event.messages)
            ? (event.messages as unknown[])
            : (this.inner.sessionManager.getBranch() as unknown[]);
          void safeLtmAgentEndObserve({
            sessionId: this.sessionId,
            cwd: this._ltmCwd ?? this.inner.sessionManager.getHeader()?.cwd ?? process.cwd(),
            userText: lastUserFromBranch(source),
            assistantText: lastAssistantFromBranch(source),
          });
        } catch (err) {
          console.error("ltm agent_end observe wire failed:", err);
        }
      }
      if (event.type === "agent_end") {
        this.pendingAgentEnd = event;
        return;
      }
      if (event.type === "agent_settled") {
        this.handleAgentSettled();
        return;
      }
      this.emitEvent(event);
    });
    this.resetIdleTimer();
    // Only definitely unsubmitted items may resume automatically. An unknown
    // dispatch blocks later items until the author checks the saved result.
    queueMicrotask(() => {
      if (this._alive && !this.inner.isStreaming && !this.pendingAgentEnd && this.followUpQueue.canDispatch()
        && this.followUpQueue.snapshot().items.length) this.dispatchNextFollowUp(null);
    });
  }

  private emitFollowUpQueue(snapshot = this.followUpQueue.snapshot()): FollowUpQueueSnapshot {
    this.emitEvent({ type: "follow_up_queue_update", ...snapshot });
    return snapshot;
  }

  private handleQueuedPromptFailure(item: QueuedFollowUp, completedEvent: AgentEvent | null, error: unknown): void {
    try { this.emitFollowUpQueue(this.followUpQueue.markUncertain(item.id)); }
    catch (saveError) { console.error("Could not persist uncertain follow-up", saveError); }
    if (completedEvent) this.emitEvent(completedEvent);
    this.emitAgentError(error instanceof Error ? error.message : String(error));
  }

  private dispatchNextFollowUp(completedEvent: AgentEvent | null): FollowUpQueueSnapshot {
    let claimed: ReturnType<FollowUpQueue["shift"]>;
    try { claimed = this.followUpQueue.shift(); }
    catch (error) {
      if (completedEvent) this.emitEvent(completedEvent);
      this.emitAgentError(error instanceof Error ? error.message : String(error));
      return this.followUpQueue.snapshot();
    }
    if (!claimed) {
      if (completedEvent) this.emitEvent(completedEvent);
      return this.followUpQueue.snapshot();
    }

    const snapshot = this.emitFollowUpQueue(claimed.snapshot);
    const { item } = claimed;
    try {
      this.reconcileNovelToolPolicy();
      const prompt = this.inner.prompt(
        item.message,
        item.images?.length ? { images: item.images } : undefined,
      );
      void prompt.then(() => {
        try { this.followUpQueue.complete(item.id); }
        catch (error) { this.handleQueuedPromptFailure(item, completedEvent, error); }
      }, (error) => this.handleQueuedPromptFailure(item, completedEvent, error));
    } catch (error) {
      this.handleQueuedPromptFailure(item, completedEvent, error);
    }
    return snapshot;
  }

  private handleAgentSettled(): void {
    const completedEvent = this.pendingAgentEnd;
    this.pendingAgentEnd = null;

    if (this.suppressQueuedDispatchOnSettled) {
      this.suppressQueuedDispatchOnSettled = false;
      if (completedEvent) this.emitEvent(completedEvent);
      return;
    }

    this.dispatchNextFollowUp(completedEvent);
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (!this._alive) return;
    this.idleTimer = setTimeout(() => {
      // Missing SSE heartbeats/output do not mean the work has finished.
      // Preserve slow model/tool calls, dialogs, and in-memory queued input.
      if (this.inner.isStreaming || this.inner.isCompacting || this.pendingAgentEnd
        || this._uiBridge?.pendingCount || this.followUpQueue.snapshot().items.length > 0) {
        this.resetIdleTimer();
        return;
      }
      this.destroy("idle-timeout").catch((err) => console.error("Error during idle destroy:", err));
    }, 10 * 60 * 1000);
  }

  onEvent(listener: EventListener): () => void {
    this.listeners.push(listener);
    try {
      listener({ type: "agent_progress", sessionId: this.sessionId,
        active: this.inner.isStreaming || this.inner.isCompacting || Boolean(this.pendingAgentEnd) || Boolean(this._uiBridge?.pendingCount),
        progress: this.progress.snapshot() });
    } catch (error) {
      console.error("Error replaying session progress", error);
    }
    // Dialogs outlive an SSE connection. Restore the original request after
    // navigation/reconnect without re-running its tool or implying consent.
    const pendingRequest = this._uiBridge?.getPendingRequests()[0];
    const queue = this.followUpQueue.snapshot();
    if (queue.items.length || queue.uncertain?.length) {
      try { listener({ type: "follow_up_queue_update", ...queue }); }
      catch (error) { console.error("Error replaying follow-up queue", error); }
    }
    if (pendingRequest) {
      try {
        listener(pendingRequest);
      } catch (err) {
        console.error("Error replaying pending UI request:", err);
      }
    }
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i !== -1) this.listeners.splice(i, 1);
    };
  }

  /**
   * Emit an agent_error event to all listeners (SSE subscribers).
   * Used to surface pi-side prompt/steer/followUp failures to the client,
   * so the UI can reset agentRunning/agentPhase instead of hanging waiting
   * for an agent_end that will never come.
   *
   * Each listener is invoked inside try/catch so one throwing listener
   * does not prevent the others from receiving the event.
   *
   * NOTE: the message is currently passed through as-is. A sanitization
   * step (stripping paths / credentials) can be added later.
   */
  private emitAgentError(message: string): void {
    this.recordLifecycle("agent-error", { errorMessage: message });
    this.emitEvent({ type: "agent_error", errorMessage: message });
  }

  private recordLifecycle(reason: string, detail: Record<string, unknown> = {}): void {
    try {
      this.inner.sessionManager?.appendCustomEntry?.("desktop_run_lifecycle", {
        reason, at: new Date().toISOString(), sessionId: this.sessionId,
        active: this.inner.isStreaming, tools: this.progress.snapshot().tools, ...detail,
      });
    } catch (error) {
      console.error("Could not record session lifecycle", error);
    }
  }

  onDestroy(cb: () => void): void {
    this.onDestroyCallbacks.push(cb);
  }

  /**
   * Signal that this wrapper is still in use (e.g., SSE heartbeat).
   * Resets the idle timer without emitting any events.
   * No-op if the wrapper is already destroyed.
   */
  keepAlive(): void {
    if (!this._alive) return;
    this.resetIdleTimer();
  }

  /**
   * Build the current state snapshot. Shared by `send({ type: "get_state" })`
   * (which resets the idle timer, since the caller is actively driving the
   * session) and `peekState()` (which does not, since the caller is only
   * observing).
   */
  private buildStateSnapshot(): Record<string, unknown> {
    const model = this.inner.model;
    const contextUsage = this.inner.getContextUsage();
    const followUpQueue = this.followUpQueue.snapshot();
    return {
      sessionId: this.inner.sessionId,
      sessionFile: this.inner.sessionFile ?? "",
      isStreaming: this.inner.isStreaming,
      isCompacting: this.inner.isCompacting,
      autoCompactionEnabled: this.inner.autoCompactionEnabled,
      autoRetryEnabled: this.inner.autoRetryEnabled,
      model: model ? { id: model.id, provider: model.provider } : undefined,
      messageCount: 0,
      pendingMessageCount: this.followUpQueue.canDispatch() ? followUpQueue.items.length : 0,
      followUpQueue,
      contextUsage: contextUsage
        ? { percent: contextUsage.percent, contextWindow: contextUsage.contextWindow, tokens: contextUsage.tokens }
        : null,
      systemPrompt: this.inner.getActiveToolNames().length === 0 ? "" : this.inner.agent.state?.systemPrompt ?? "",
      thinkingLevel: this.inner.agent.state?.thinkingLevel ?? "off",
      agentMode: this._agentMode,
      toolPreset: this._toolPreset,
      pendingUiRequestCount: this._uiBridge?.pendingCount ?? 0,
      pendingUiRequests: this._uiBridge?.getPendingRequests() ?? [],
      progress: this.progress.snapshot(),
    };
  }

  /**
   * Read-only state snapshot. Returns the same payload as
   * `send({ type: "get_state" })` but does NOT reset the idle timer.
   *
   * Use this from observation endpoints (e.g.
   * `GET /api/sessions/[id]?includeState=1`) so that polling clients —
   * sidebar refreshes, stats panels — don't accidentally keep idle sessions
   * alive forever and prevent the 10-minute idle reclamation. Callers that
   * are intentionally driving the session should still use
   * `send({ type: "get_state" })`.
   */
  peekState(): Record<string, unknown> {
    return this.buildStateSnapshot();
  }

  async send(command: Record<string, unknown>): Promise<unknown> {
    this.resetIdleTimer();
    const type = command.type as string;

    switch (type) {
      case "prompt": {
        // Server-side backstop: the UI disables the send button while
        // streaming, but a racing / double-fired prompt (double-click, retry
        // after a dropped agent_end) must not start a second agent loop in
        // parallel with the in-flight one. Reject deterministically here
        // instead of relying on pi's internal isStreaming handling.
        if (this.inner.isStreaming) throw new Error("Session is streaming");
        if (this.followUpQueue.snapshot().items.length && this.followUpQueue.canDispatch()) throw new Error("Pending follow-ups are being restored; wait for the queue to finish");
        if (this._moduleType) {
          await this.applyModuleModelPreference();
          if (this.inner.isStreaming) throw new Error("Session is streaming");
        }
        this.reconcileNovelToolPolicy();
        this.suppressQueuedDispatchOnSettled = false;
        // Fire and forget — events come via subscribe
        const promptImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        this.inner.prompt(command.message as string, promptImages?.length ? { images: promptImages } : undefined)
          .catch((err) => {
            console.error("pi prompt failed:", err);
            this.emitAgentError(err instanceof Error ? err.message : String(err));
          });
        return null;
      }

      case "abort":
        this.recordLifecycle("abort-command");
        this.suppressQueuedDispatchOnSettled = true;
        try {
          this._uiBridge?.cancelPending();
          await this.inner.abort();
          return null;
        } catch (error) {
          this.suppressQueuedDispatchOnSettled = false;
          throw error;
        }

      case "get_state": {
        return this.buildStateSnapshot();
      }

      case "set_model": {
        const { provider, modelId } = command as { provider: string; modelId: string };
        const model = this.inner.modelRuntime.getModel(provider, modelId);
        if (!model) throw new Error(`Model not found: ${provider}/${modelId}`);
        await this.inner.setModel(model);
        return { id: model.id, provider: model.provider };
      }

      case "fork": {
        // Refuse to fork while the session is actively streaming: the branch
        // copy below reads the .jsonl up to the fork point, which is unsafe
        // mid-write (a half-appended line), and the trailing this.destroy()
        // would abort the running loop mid-turn. The UI disables fork while
        // streaming; this is the deterministic server-side backstop.
        if (this.inner.isStreaming) throw new Error("Session is streaming");
        const entryId = command.entryId as string;
        const sessionManager = this.inner.sessionManager;
        const currentSessionFile = this.inner.sessionFile;

        if (!sessionManager.isPersisted()) return { cancelled: true };
        if (!currentSessionFile) throw new Error("Persisted session is missing a session file");

        // Guard: refuse to fork if the underlying session file has been deleted
        // (e.g., a concurrent DELETE racing with this fork — see Task D4).
        // isPersisted() reflects in-memory state and may still return true while
        // the file is already gone; without this check, SessionManager.open()
        // below would throw, or — worse — createBranchedSession would produce a
        // new .jsonl whose parentSession references a dead path. existsSync is a
        // synchronous stat; acceptable here because fork is already an async,
        // user-initiated, infrequent operation.
        if (!existsSync(currentSessionFile)) return { cancelled: true };

        const entry = sessionManager.getEntry(entryId);
        if (!entry) throw new Error("Invalid entry ID for forking");

        const sessionDir = sessionManager.getSessionDir();
        let newSessionFile: string;

        if (!entry.parentId) {
          // Fork before the first message: create an empty session linked to this one
          const newManager = SessionManager.create(sessionManager.getCwd(), sessionDir);
          newManager.newSession({ parentSession: currentSessionFile });
          newSessionFile = newManager.getSessionFile() as string;
        } else {
          // Fork after some history: copy path up to (but not including) the fork point
          const sourceManager = SessionManager.open(currentSessionFile, sessionDir);
          const forkedPath = sourceManager.createBranchedSession(entry.parentId);
          if (!forkedPath) throw new Error("Failed to create forked session");
          newSessionFile = forkedPath;
        }

        const newSessionId = SessionManager.open(newSessionFile, sessionDir).getSessionId();
        cacheSessionPath(newSessionId, newSessionFile);

        // A fork created through the wrapper command must retain the same
        // novel project binding as its parent. The HTTP branch/clone routes
        // already inherit this binding, but this in-process path is what the
        // author-facing message fork button uses. Inherit before starting the
        // new agent so its resource loader, tool filter, and scope extension
        // are all initialized from the copied binding.
        const sourceNovelBinding = (await readNovelSessionBindings())[this.sessionId];
        const bindingInheritanceAttempted = Boolean(sourceNovelBinding);

        // Pre-register the new wrapper BEFORE destroying the old.
        // Contract: by the time send() returns, newSessionId is in the registry.
        // If startRpcSession throws, do NOT destroy — old wrapper stays usable under the old id.
        // The orphaned new .jsonl file is cleaned up in the catch below (its name is a unique
        // <timestamp>_<uuid>.jsonl, so it would never be overwritten by future forks).
        const newCwd = sessionManager.getHeader()?.cwd ?? process.cwd();
        try {
          if (bindingInheritanceAttempted) {
            await inheritNovelSessionBinding(this.sessionId, newSessionId);
          }
          await startRpcSession(newSessionId, newSessionFile, newCwd);
        } catch (err) {
          // startRpcSession failed: clean up the orphan .jsonl file (it uses a unique
          // <timestamp>_<uuid>.jsonl name, so it would never be overwritten by future forks).
          // The cached path is also invalidated so future lookups don't find a dead entry.
          invalidateSessionPathCache(newSessionId);
          if (bindingInheritanceAttempted) {
            await removeNovelSessionBinding(newSessionId).catch(() => { /* best-effort */ });
          }
          await unlink(newSessionFile).catch(() => { /* best-effort: file may not exist */ });
          throw err;
        }

        await this.destroy("fork");
        return { cancelled: false, newSessionId };
      }

      case "navigate_tree": {
        const selectedTools = this.inner.getActiveToolNames();
        const result = await this.inner.navigateTree(command.targetId as string, {});
        if (!result.cancelled && !result.aborted) this.reconcileNovelToolPolicy(selectedTools);
        return { cancelled: result.cancelled };
      }

      case "set_thinking_level": {
        if (this._moduleType) await this.applyModuleModelPreference();
        const level = command.level as string;
        this.inner.setThinkingLevel(level);
        // setThinkingLevel clamps xhigh→high for models where supportsXhigh()===false.
        // For deepseek compat models, force xhigh back so the compat layer works.
        // See applyDeepSeekXhighWorkaround for details and upstream tracking.
        this.applyDeepSeekXhighWorkaround(level);
        return null;
      }

      case "compact": {
        // Refuse to compact while streaming: the pre-check reads
        // sessionManager.getBranch() (possibly mid-write) and pi's compact()
        // aborts the running loop as a side effect. The UI hides the compact
        // button while streaming; this is the server-side backstop.
        if (this.inner.isStreaming) throw new Error("Session is streaming");
        // pi's compact() does not guard against empty messagesToSummarize — use findCutPoint
        // to pre-check and throw a clean error instead of generating a useless empty summary.
        const pathEntries = this.inner.sessionManager.getBranch() as Array<{ type: string }>;
        const settings = { ...DEFAULT_COMPACTION_SETTINGS, ...this.inner.settingsManager.getCompactionSettings() };
        let prevCompactionIndex = -1;
        for (let i = pathEntries.length - 1; i >= 0; i--) {
          if (pathEntries[i].type === "compaction") { prevCompactionIndex = i; break; }
        }
        const boundaryStart = prevCompactionIndex + 1;
        const cutPoint = findCutPoint(pathEntries as never, boundaryStart, pathEntries.length, settings.keepRecentTokens);
        const historyEnd = cutPoint.isSplitTurn ? cutPoint.turnStartIndex : cutPoint.firstKeptEntryIndex;
        if (historyEnd <= boundaryStart) {
          throw new Error("Conversation too short to compact");
        }
        // Best-effort LTM observe of branch text before compaction rewrites context.
        void safeLtmPreCompactObserve({
          sessionId: this.sessionId,
          cwd: this._ltmCwd ?? this.inner.sessionManager.getHeader()?.cwd ?? process.cwd(),
          messagesText: branchEntriesToMessagesText(pathEntries),
        });
        const result = await this.inner.compact(command.customInstructions as string | undefined);
        this.reconcileNovelToolPolicy();
        return result;
      }

      case "set_auto_compaction": {
        this.inner.setAutoCompactionEnabled(command.enabled as boolean);
        return null;
      }

      case "steer": {
        const steerImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        try {
          await this.inner.steer(command.message as string, steerImages?.length ? steerImages : undefined);
        } catch (err) {
          console.error("pi steer failed:", err);
          this.emitAgentError(err instanceof Error ? err.message : String(err));
          throw err;
        }
        return null;
      }

      case "follow_up": {
        const followImages = command.images as Array<{ type: "image"; data: string; mimeType: string }> | undefined;
        const snapshot = this.followUpQueue.enqueue({
          id: randomUUID(),
          message: command.message as string,
          images: followImages?.length ? followImages : undefined,
          createdAt: Date.now(),
        });
        this.emitFollowUpQueue(snapshot);

        // The renderer can still think a run is active while its final SSE
        // events are in transit. If the wrapper is already fully idle, there
        // will be no future agent_settled event to drain this item, so dispatch
        // it immediately. pendingAgentEnd means agent_settled is still due and
        // remains the single ordering boundary for that run.
        if (!this.inner.isStreaming && !this.pendingAgentEnd) {
          return this.dispatchNextFollowUp(null);
        }
        return snapshot;
      }

      case "reorder_follow_ups": {
        const snapshot = this.followUpQueue.reorder(
          command.orderedIds as string[],
          command.expectedRevision as number,
        );
        return this.emitFollowUpQueue(snapshot);
      }

      case "acknowledge_follow_up": {
        if (typeof command.id !== "string" || !Number.isSafeInteger(command.expectedRevision)) throw new Error("Invalid follow-up acknowledgement");
        const snapshot = this.followUpQueue.acknowledgeUncertain(command.id, command.expectedRevision as number);
        this.emitFollowUpQueue(snapshot);
        if (!this.inner.isStreaming && !this.pendingAgentEnd) return this.dispatchNextFollowUp(null);
        return snapshot;
      }

      case "get_tools": {
        const all: ToolInfo[] = this.inner.getAllTools();
        // Do not expose the opposite fiction module's schemas to the model or
        // the author-facing tool picker. `set_tools` and execution are already
        // guarded, but returning forbidden tools here still makes a bound
        // session appear to support another module and invites futile calls.
        const allowedNames = new Set(filterNovelToolNamesForModule(
          all.map((tool) => tool.name),
          this._moduleType,
        ));
        const active = new Set<string>(this.inner.getActiveToolNames());
        return all.filter((tool) => allowedNames.has(tool.name)).map((t) => ({
          name: t.name,
          description: t.description,
          active: active.has(t.name),
        }));
      }

      case "set_tools": {
        const toolNames = (command.toolNames as string[]) ?? [];
        this._toolPreset = this.inferPresetFromTools(toolNames);
        if (this._agentMode === "plan") {
          this._toolPresetBeforePlan = this._toolPreset;
          this.inner.setActiveToolsByName(withExtensionTools(
            this.inner,
            withMemoryTools([...effectiveToolsForMode("plan", this._toolPreset)], "plan"),
            this._moduleType,
          ));
        } else {
          this.inner.setActiveToolsByName(withExtensionTools(
            this.inner,
            withMemoryTools(toolNames, this._agentMode),
            this._moduleType,
          ));
        }
        return null;
      }

      case "set_agent_mode": {
        const mode = command.mode;
        if (!isAgentMode(mode)) throw new Error(`Invalid agent mode: ${String(mode)}`);
        this.setAgentMode(mode);
        return { agentMode: this._agentMode, toolPreset: this._toolPreset };
      }

      case "extension_ui_response": {
        if (!this._uiBridge) throw new Error("No extension UI bridge");
        const id = command.id as string;
        if (typeof id !== "string" || !id) throw new Error("extension_ui_response requires id");
        const err = this._uiBridge.respond({
          id,
          confirmed: command.confirmed as boolean | undefined,
          value: command.value as string | undefined,
          cancelled: command.cancelled as boolean | undefined,
        });
        if (err) throw new Error(err);
        const nextRequest = this._uiBridge.getPendingRequests()[0];
        if (nextRequest) this.emitEvent(nextRequest);
        return null;
      }

      case "abort_compaction": {
        this.inner.abortCompaction();
        return null;
      }

      case "set_auto_retry": {
        this.inner.setAutoRetryEnabled(command.enabled as boolean);
        return null;
      }

      default:
        throw new Error(`Unsupported command: ${type}`);
    }
  }

  /**
   * Workaround for DeepSeek thinking format compat: pi's setThinkingLevel clamps
   * xhigh→high when supportsXhigh()===false, but for models with deepseek thinking
   * format, the compat layer (reasoningEffortMap maps xhigh→max) needs the raw
   * xhigh value. Force the state back.
   *
   * This hack is isolated here (not inlined in set_thinking_level case) so it's
   * easy to remove once pi's setThinkingLevel handles compat internally.
   * Tracked in upstream pi issue (TODO: link).
   *
   * Once pi's setThinkingLevel handles compat internally, remove this method
   * and the call site in the set_thinking_level case above.
   *
   * @returns true if the workaround was applied, false otherwise.
   */
  private applyDeepSeekXhighWorkaround(level: string): boolean {
    if (level !== "xhigh") return false;
    const model = this.inner.model as { compat?: { thinkingFormat?: string } } | null;
    if (model?.compat?.thinkingFormat !== DEEPSEEK_THINKING_FORMAT) return false;
    const state = this.inner.agent?.state as { thinkingLevel?: string } | undefined;
    if (!state) return false;
    state.thinkingLevel = "xhigh";
    return true;
  }

  private async applyModuleModelPreference(): Promise<void> {
    if (!this._moduleType) return;
    const preference = (await readModuleModelPreferences({ cwd: this.inner.sessionManager.getHeader()?.cwd ?? process.cwd(), agentDir: getAgentDir(), initialize: false,
      fallbackModel: this.inner.model ? { provider: this.inner.model.provider, modelId: this.inner.model.id } : null }))[this._moduleType];
    const selection = preference.model;
    if (selection && (this.inner.model?.provider !== selection.provider || this.inner.model?.id !== selection.modelId)) {
      const model = this.inner.modelRuntime.getModel(selection.provider, selection.modelId);
      if (!model) throw new Error(`所选模块模型暂不可用，请手动更换：${selection.provider}/${selection.modelId}`);
      await this.inner.setModel(model);
    }
    const selected = selection ?? (this.inner.model ? { provider: this.inner.model.provider, modelId: this.inner.model.id } : null);
    const saved = selected ? preference.modelThinkingLevels[`${selected.provider}/${selected.modelId}`] : undefined;
    const level = saved && saved !== "auto" ? saved : preference.defaultThinkingLevel;
    this.inner.setThinkingLevel(level);
    this.applyDeepSeekXhighWorkaround(level);
  }

  async destroy(reason = "session-destroy"): Promise<void> {
    if (!this._alive) return;
    this.recordLifecycle(reason);
    this._alive = false;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    // Unsubscribe BEFORE aborting. abort() emits terminal events (agent_end,
    // agent_error, …) as it tears down the loop; with the SSE listener still
    // attached, those would be delivered to a stream that is about to close
    // (previously papered over by the per-listener try/catch, M2). Detaching
    // first shrinks that delivery window to ~zero.
    // Await unsubscribe in case pi's subscribe() returns an async cleanup fn
    // in the future. Current type is `() => void` (sync) — awaiting a void
    // expression is a no-op but future-proof.
    try {
      await this.unsubscribe?.();
    } catch (err) {
      console.error("Error during unsubscribe:", err);
    }
    // Release dialogs before awaiting the loop: a tool may be awaiting UI
    // without forwarding its abort signal to the bridge.
    try {
      this._uiBridge?.destroy();
    } catch (err) {
      console.error("Error destroying UI bridge:", err);
    }
    // Terminate the inner pi agent loop. Without this, a forked/deleted
    // session keeps running and writing its .jsonl (snapshot after fork is
    // lost; DELETE fails on Windows with EPERM because the file is open), and
    // stale wrappers accumulate live AgentSessions holding runtime resources.
    // Best-effort: abort() is a no-op when the loop is already idle.
    try {
      await this.inner.abort();
    } catch (err) {
      console.error("Error aborting inner agent session:", err);
    }
    this._uiBridge = null;
    for (const cb of this.onDestroyCallbacks) {
      try {
        await cb();
      } catch (err) {
        console.error("Error in onDestroy callback:", err);
      }
    }
    this.onDestroyCallbacks = [];
  }
}

// ============================================================================
// Session registry
// ============================================================================

declare global {
  var __piSessions: Map<string, AgentSessionWrapper> | undefined;
  var __piStartLocks: Map<string, Promise<{ session: AgentSessionWrapper; realSessionId: string }>> | undefined;
  var __piSessionOnlyTrust: Map<string, boolean> | undefined;
}

export function getSessionOnlyTrustMap(): Map<string, boolean> {
  if (!globalThis.__piSessionOnlyTrust) globalThis.__piSessionOnlyTrust = new Map();
  return globalThis.__piSessionOnlyTrust;
}

export type StartRpcSessionOptions = {
  toolNames?: string[];
  agentMode?: AgentMode;
  toolPreset?: ToolPreset;
  moduleType?: NovelModuleType;
};

function normalizeStartOptions(
  toolNamesOrOpts?: string[] | StartRpcSessionOptions
): StartRpcSessionOptions {
  if (Array.isArray(toolNamesOrOpts)) return { toolNames: toolNamesOrOpts };
  return toolNamesOrOpts ?? {};
}

function getRegistry(): Map<string, AgentSessionWrapper> {
  if (!globalThis.__piSessions) {
    globalThis.__piSessions = new Map();
    // The 'exit' event cannot await (the process is already tearing down), so
    // per-wrapper destroy stays fire-and-forget here.
    const exitCleanup = () => {
      globalThis.__piSessions?.forEach((s) => {
        s.destroy("server-exit").catch((err) => console.error("Error during exit destroy:", err));
      });
    };
    // SIGINT/SIGTERM handlers CAN await: drain every wrapper's destroy() before
    // the process exits, so the final batch of .jsonl writes is not lost to a
    // fire-and-forget destroy. destroy() never rejects (every step is wrapped),
    // allSettled is belt-and-suspenders. Conventional signal exit codes are
    // preserved (128 + signal).
    //
    // The event system never awaits the handler's Promise, so a one-shot `once`
    // binding would be consumed by the first signal — a second SIGINT/SIGTERM
    // would then fall back to default behavior and kill the process mid-destroy,
    // losing the final .jsonl writes. The handlers therefore stay `process.on`
    // (repeatable) behind a "cleaning in progress" guard flag:
    //   - first signal → start the cleanup, await every destroy(), then exit
    //   - second signal while cleaning → immediate exit (the first cleanup is
    //     already draining destroys; a repeat Ctrl+C means force-quit), and no
    //     duplicate cleanup flow is ever started
    let signalCleanupStarted = false;
    const gracefulCleanup = async (signal: string) => {
      const exitNow = () => process.exit(signal === "SIGINT" ? 130 : 143);
      if (signalCleanupStarted) {
        exitNow();
        return;
      }
      signalCleanupStarted = true;
      const sessions = globalThis.__piSessions ? [...globalThis.__piSessions.values()] : [];
      await Promise.allSettled(sessions.map((s) => s.destroy(`server-${signal}`)));
      exitNow();
    };
    process.once("exit", exitCleanup);
    process.on("SIGINT", () => { void gracefulCleanup("SIGINT"); });
    process.on("SIGTERM", () => { void gracefulCleanup("SIGTERM"); });
  }
  return globalThis.__piSessions;
}

function getLocks(): Map<string, Promise<{ session: AgentSessionWrapper; realSessionId: string }>> {
  if (!globalThis.__piStartLocks) globalThis.__piStartLocks = new Map();
  return globalThis.__piStartLocks;
}

export function getRpcSession(sessionId: string): AgentSessionWrapper | undefined {
  return getRegistry().get(sessionId);
}

/**
 * Get or create an AgentSession for the given session.
 * For new sessions (sessionFile === ""), pi generates its own id.
 * Pass toolNames to pre-configure active tools (empty array = all tools disabled).
 */
export async function startRpcSession(
  sessionId: string,
  sessionFile: string,
  cwd: string,
  toolNamesOrOpts?: string[] | StartRpcSessionOptions
): Promise<{ session: AgentSessionWrapper; realSessionId: string }> {
  const registry = getRegistry();
  const locks = getLocks();
  const opts = normalizeStartOptions(toolNamesOrOpts);

  const existing = registry.get(sessionId);
  if (existing?.isAlive()) return { session: existing, realSessionId: sessionId };

  const inflight = locks.get(sessionId);
  if (inflight) return inflight;

  const starting = (async () => {
    const agentDir = getAgentDir();
    const desktop = readDesktopSettings(agentDir);
    const persistedBinding = (await readNovelSessionBindings(agentDir))[sessionId] ?? null;
    const sessionManager = sessionFile
      ? SessionManager.open(sessionFile, undefined)
      : SessionManager.create(cwd, undefined);

    let novelProject: {
      projectId: string;
      moduleType: NovelModuleType;
      projectDirectory: string;
    } | undefined;
    if (persistedBinding) {
      // A persisted binding is server-owned identity. Never let a caller's
      // module hint reinterpret it (for example, opening a short session via
      // the long-fiction endpoint).
      if (opts.moduleType && opts.moduleType !== persistedBinding.moduleType) {
        throw new Error("Novel session module binding mismatch");
      }

      // The caller-supplied cwd is transport input, not binding authority.
      // Require it to identify the same workspace before using any runtime
      // resources; otherwise a caller could shift the built-in tool cwd or
      // resource search root while re-opening a bound session.
      if (!samePath(cwd, persistedBinding.workspaceRoot)) {
        throw new Error("Novel session workspace binding mismatch");
      }

      // The JSONL header and the binding must describe the same workspace.
      // This catches stale clones and hand-edited binding files before any
      // resources, tools, or memory scope are initialized.
      const headerCwd = sessionManager.getHeader()?.cwd ?? cwd;
      if (!samePath(headerCwd, persistedBinding.workspaceRoot)) {
        throw new Error("Novel session workspace binding mismatch");
      }
      const configuredWorkspaceRoot = await resolveNovelWorkspaceRoot();
      if (!configuredWorkspaceRoot || !samePath(configuredWorkspaceRoot, persistedBinding.workspaceRoot)) {
        throw new Error("Novel session workspace is no longer configured");
      }

      // Validate the stable project id, module, and canonical directory against
      // the current manifest. This is a lightweight manifest-only read so
      // reopening a large novel does not rescan/count sibling artifacts.
      const manifestTarget = await readNovelProjectManifestAtDirectory(
        path.join(persistedBinding.workspaceRoot, "novel-projects"),
        persistedBinding.projectDirectory,
        persistedBinding.moduleType,
      );
      if (!manifestTarget
        || manifestTarget.projectId !== persistedBinding.projectId
        || !samePath(manifestTarget.projectPath, persistedBinding.projectDirectory)) {
        throw new Error("Novel session binding is invalid or stale");
      }
      novelProject = {
        projectId: persistedBinding.projectId,
        moduleType: persistedBinding.moduleType,
        projectDirectory: manifestTarget.projectPath,
      };
    }

    // For a bound novel session, persisted binding state is authoritative for
    // every filesystem/resource consumer. Generic sessions retain the caller
    // cwd for backwards compatibility.
    const runtimeCwd = persistedBinding?.workspaceRoot ?? cwd;

    // Once a session has a persisted novel binding, that binding is the
    // authority for module routing. Callers may provide moduleType for a new
    // unbound session, but cannot override a bound long/short identity.
    const moduleType = novelProject?.moduleType ?? opts.moduleType;
    // Session files for long/short projects intentionally live under one
    // workspace-root session directory. Keep that layout, but isolate LTM by
    // the bound project directory so memories/observations cannot bleed
    // between projects or fiction modules.
    const ltmCwd = novelProject
      ? resolveLtmScopeCwd(runtimeCwd, novelProject.projectDirectory)
      : undefined;

    const storedMode = findLastAgentMode(sessionManager.getEntries() as never);
    const agentMode: AgentMode = isAgentMode(opts.agentMode)
      ? opts.agentMode
      : (storedMode ?? desktop.defaultAgentMode);
    let toolPreset: ToolPreset = isToolPreset(opts.toolPreset)
      ? opts.toolPreset
      : desktop.defaultToolPreset;

    // If caller passed explicit toolNames (legacy), infer preset when possible.
    if (opts.toolNames && !opts.toolPreset) {
      const key = [...opts.toolNames].sort().join(",");
      if (key === "") toolPreset = "none";
      else if (key === [...toolNamesForPreset("default")].sort().join(",")) toolPreset = "default";
      else if (key === [...toolNamesForPreset("full")].sort().join(",")) toolPreset = "full";
    }

    const effectiveTools = withMemoryTools(
      effectiveToolsForMode(agentMode, toolPreset),
      agentMode
    );

    const modeRef: AgentModeRef = { current: agentMode };
    const resourceLoader = new DefaultResourceLoader({
      cwd: runtimeCwd,
      agentDir,
      extensionFactories: [
        desktopApprovalInlineExtension(modeRef),
        desktopLtmInlineExtension({ getCwd: () => ltmCwd ?? runtimeCwd }),
        ...(moduleType ? [novelToolRecoveryExtension(moduleType)] : []),
        ...(novelProject
          ? [novelProjectScopeInlineExtension({ ...novelProject, workspaceRoot: runtimeCwd }), novelProjectCostExtension({ ...novelProject, workspaceRoot: runtimeCwd })]
          : []),
        {
          name: "desktop-no-tools-prompt",
          hidden: true,
          factory(pi) {
            pi.on("before_agent_start", () => pi.getActiveTools().length === 0
              ? { systemPrompt: "" }
              : undefined);
          },
        },
      ],
      ...(novelProject ? { appendSystemPrompt: [novelProjectScopeDirective(novelProject)] } : {}),
      ...(moduleType
        ? {
            ...(moduleType === "short-fiction" ? { noContextFiles: true } : {}),
            skillsOverride: (base) => ({
              ...base,
              skills: base.skills.filter((skill) => isNovelResourcePathAllowedForModule(skill.filePath, moduleType)),
            }),
            promptsOverride: (base) => ({
              ...base,
              prompts: base.prompts.filter((prompt) => isNovelResourcePathAllowedForModule(prompt.filePath, moduleType)),
            }),
          }
        : {}),
    });
    await resourceLoader.reload();

    // Pi 0.82+: empty tools allowlist is expressed via noTools: "all"
    // Do not pass a builtin-only allowlist for non-empty presets: that prevents
    // workspace extensions from registering their novel tools at all. Register
    // the full tool catalog, then narrow the active set immediately below.
    const createOptions =
      effectiveTools.length === 0 ? { noTools: "all" as const } : {};

    const { session: inner } = await createAgentSession({
      cwd: runtimeCwd,
      agentDir,
      sessionManager,
      resourceLoader,
      ...createOptions,
    });
    attachProviderTransportDiagnostics(inner);

    if (effectiveTools.length > 0) {
      const moduleTools = withExtensionTools(inner as unknown as AgentSessionLike, effectiveTools, moduleType);
      effectiveTools.splice(0, effectiveTools.length, ...moduleTools);
      inner.setActiveToolsByName(effectiveTools);
    }

    // Pi 1.3 derives the prompt from its transcript. Apply the no-tools policy
    // through before_agent_start instead of mutating the read-only state.

    // AgentSession is structurally compatible with AgentSessionLike; cast keeps
    // our thin facade free of full ExtensionUIContext coupling.
    const wrapper = new AgentSessionWrapper(inner as unknown as AgentSessionLike, { modeRef, moduleType, ltmCwd });
    wrapper.initPolicy(agentMode, toolPreset);

    const bridge = new ExtensionUiBridge((event) => {
      wrapper.emitEvent(event);
    });
    wrapper.attachUiBridge(bridge);

    if (typeof inner.bindExtensions === "function") {
      await inner.bindExtensions({
        uiContext: bridge as unknown as Parameters<NonNullable<AgentSessionLike["bindExtensions"]>>[0]["uiContext"],
        mode: "rpc",
      });
    }

    wrapper.start();

    const realSessionId = inner.sessionId as string;
    const realSessionFile = inner.sessionFile as string | undefined;
    if (realSessionFile) cacheSessionPath(realSessionId, realSessionFile);

    // Ownership guard on the registry delete: destroy() is async and only runs
    // onDestroy callbacks after awaiting abort/unsubscribe, so a NEWER wrapper
    // started for the same id during that window can already be registered
    // here. An unconditional delete would evict the live wrapper (P2-4).
    wrapper.onDestroy(() => {
      if (registry.get(realSessionId) === wrapper) registry.delete(realSessionId);
    });
    registry.set(realSessionId, wrapper);

    return { session: wrapper, realSessionId };
  })().finally(() => locks.delete(sessionId));

  locks.set(sessionId, starting);
  return starting;
}

/** Make a named, otherwise-empty session immediately visible to the native sidebar. */
export async function persistSessionManager(manager: SessionManager): Promise<string | null> {
  const sessionFile = manager.getSessionFile();
  if (!sessionFile) return null;
  if (existsSync(sessionFile)) {
    cacheSessionPath(manager.getSessionId(), sessionFile);
    return sessionFile;
  }
  const header = manager.getHeader();
  if (!header) return null;
  const content = `${[header, ...manager.getEntries()].map((entry) => JSON.stringify(entry)).join("\n")}\n`;
  await writeFile(sessionFile, content, { encoding: "utf8", flag: "wx" });
  (manager as unknown as { flushed: boolean }).flushed = true;
  cacheSessionPath(manager.getSessionId(), sessionFile);
  return sessionFile;
}
