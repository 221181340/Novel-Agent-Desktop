import type { AgentMessage } from "@/lib/types";
import type { AgentProgressSnapshot } from "../../lib/agent-progress.ts";
import type { FollowUpQueueItem } from "../../lib/follow-up-queue.ts";

/**
 * Events pushed from server to client via SSE. Each variant is discriminated
 * by `type`, so `switch (event.type)` narrows automatically — no `as` casts
 * needed at call sites.
 *
 * Note: the server-side `AgentEvent` in `lib/rpc-manager.ts` is intentionally
 * a separate, broader type — the server only forwards pi's events without
 * narrowing, and the two runtimes should not share a type.
 */
export type ExtensionUiRequestEvent = {
  type: "extension_ui_request";
  id: string;
  method: "confirm" | "select" | "input" | "editor";
  title: string;
  message?: string;
  options?: string[];
  placeholder?: string;
  prefill?: string;
  timeout?: number;
};

export type ExtensionUiNotifyEvent = {
  type: "extension_ui_notify";
  message: string;
  notifyType?: "info" | "warning" | "error";
};

export type AgentEvent = (
  | { type: "agent_progress"; sessionId: string; active: boolean; progress: AgentProgressSnapshot }
  | { type: "connected"; sessionId: string }
  | { type: "agent_start" }
  | { type: "agent_end" }
  | { type: "agent_settled" }
  | { type: "agent_error"; errorMessage: string }
  | { type: "message_start"; message: Partial<AgentMessage> }
  | { type: "message_update"; message: Partial<AgentMessage> }
  | { type: "message_end"; message: AgentMessage }
  | { type: "tool_execution_start"; toolCallId: string; toolName: string }
  | { type: "tool_execution_end"; toolCallId: string }
  | { type: "auto_retry_start"; attempt: number; maxAttempts: number; errorMessage?: string }
  | { type: "auto_retry_end" }
  | { type: "auto_compaction_start" }
  | { type: "compaction_start" }
  | { type: "auto_compaction_end"; errorMessage?: string; aborted?: boolean }
  | { type: "compaction_end"; errorMessage?: string; aborted?: boolean }
  | { type: "queue_update"; steering: readonly string[]; followUp: readonly string[] }
  | {
      type: "follow_up_queue_update";
      revision: number;
      items: Array<{ id: string; message: string; attachmentCount: number; createdAt: number }>;
      uncertain?: FollowUpQueueItem[];
    }
  | ExtensionUiRequestEvent
  | ExtensionUiNotifyEvent
) & { progressCursor?: { instanceId: string; revision: number } };

export type ConnectionStatus = "disconnected" | "connecting" | "connected" | "failed";

export class AgentEventsManager {
  private eventSource: EventSource | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private agentRunning = false;
  private handleAgentEvent: ((event: AgentEvent) => void) | null = null;
  private statusChangeHandler: ((status: ConnectionStatus) => void) | null = null;
  private sid: string | null = null;
  private reconnectDelay: number;
  private reconnectAttempts = 0;
  private status: ConnectionStatus = "disconnected";
  private connectionWaiters = new Set<{
    sid: string;
    resolve: (connected: boolean) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(reconnectDelay = 1000) {
    this.reconnectDelay = reconnectDelay;
  }

  private setStatus(newStatus: ConnectionStatus) {
    this.status = newStatus;
    this.statusChangeHandler?.(newStatus);
    if (newStatus === "connected" && this.sid) {
      this.settleConnectionWaiters(this.sid, true);
    } else if (newStatus === "failed" || newStatus === "disconnected") {
      this.settleConnectionWaiters(null, false);
    }
  }

  private settleConnectionWaiters(sid: string | null, connected: boolean) {
    for (const waiter of this.connectionWaiters) {
      if (sid !== null && waiter.sid !== sid) continue;
      clearTimeout(waiter.timer);
      this.connectionWaiters.delete(waiter);
      waiter.resolve(connected);
    }
  }

  setStatusChangeHandler(handler: ((status: ConnectionStatus) => void) | null) {
    this.statusChangeHandler = handler;
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  setAgentRunning(running: boolean) {
    this.agentRunning = running;
    if (!running) {
      this.disconnect();
      this.setStatus("disconnected");
    }
  }

  getAgentRunning() {
    return this.agentRunning;
  }

  setEventHandler(handler: (event: AgentEvent) => void) {
    this.handleAgentEvent = handler;
  }

  getEventSource() {
    return this.eventSource;
  }

  connect(sid: string, resetAttempts = true, expectRunning?: boolean) {
    if (this.sid !== sid) this.settleConnectionWaiters(null, false);
    this.sid = sid;
    if (resetAttempts) {
      this.reconnectAttempts = 0;
    }
    // Callers (use-agent-events.connectEvents) may fire connect() before the
    // React [agentRunning] effect has propagated setAgentRunning(true). Pass
    // expectRunning to express intent synchronously so an early onerror takes
    // the reconnect path instead of silently disconnecting (which left the UI
    // stuck on "Waiting for model…").
    if (expectRunning !== undefined) this.agentRunning = expectRunning;
    this.disconnect();
    this.setStatus("connecting");

    const es = new EventSource(`/api/agent/${encodeURIComponent(sid)}/events`);
    this.eventSource = es;

    es.onopen = () => {
      if (this.eventSource === es) {
        this.reconnectAttempts = 0;
        this.setStatus("connected");
      }
    };

    es.onmessage = (e) => {
      // EventSource.close() does not guarantee that already queued browser
      // callbacks disappear. Drop callbacks from an obsolete stream before
      // parsing them, otherwise a slow long/short session can paint into the
      // newly selected project. The connected handshake also carries an
      // explicit session id, which is a second defense against a proxy or
      // server returning the wrong stream.
      if (this.eventSource !== es) return;
      try {
        const event = JSON.parse(e.data) as AgentEvent;
        if ((event.type === "connected" || event.type === "agent_progress") && event.sessionId !== this.sid) return;
        this.handleAgentEvent?.(event);
      } catch (err) {
        console.error("Failed to parse agent event", { data: e.data, error: err });
      }
    };

    es.onerror = () => {
      if (this.eventSource === es && this.agentRunning) {
        this.disconnect();
        this.reconnectAttempts++;
        if (this.reconnectAttempts > 5) {
          this.setStatus("failed");
          return;
        }

        this.setStatus("connecting");
        // Exponential backoff: 1s, 2s, 4s, 8s, 16s, up to 30s max
        const delay = Math.min(30000, this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1));
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (this.agentRunning && this.sid) {
            this.connect(this.sid, false);
          }
        }, delay);
      } else if (this.eventSource === es) {
        this.disconnect();
        this.setStatus("disconnected");
      }
    };
  }

  /**
   * Open the SSE stream and wait until the browser confirms it is connected.
   * Prompt callers use this barrier so a fast model response cannot finish
   * before the server has registered the stream subscriber.
   */
  connectAndWait(
    sid: string,
    resetAttempts = true,
    expectRunning?: boolean,
    timeoutMs = 60_000,
  ): Promise<boolean> {
    // Initial extension loading can outlast a polling interval or an early
    // reconnect. Share the in-flight stream instead of restarting it when
    // session loading and prompt dispatch both request a connection.
    if (this.sid !== sid || (this.status !== "connecting" && this.status !== "connected")) {
      this.connect(sid, resetAttempts, expectRunning);
    } else if (expectRunning !== undefined) {
      this.agentRunning = expectRunning;
    }
    if (this.sid === sid && this.status === "connected") return Promise.resolve(true);
    if (this.sid !== sid || this.status === "failed" || this.status === "disconnected") {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      const waiter = {
        sid,
        resolve,
        timer: setTimeout(() => {
          this.connectionWaiters.delete(waiter);
          if (this.sid === sid && this.status === "connecting" && this.connectionWaiters.size === 0) {
            this.disconnect();
            this.setStatus("failed");
          }
          resolve(false);
        }, timeoutMs),
      };
      this.connectionWaiters.add(waiter);
    });
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  cleanup() {
    this.disconnect();
    this.sid = null;
    this.handleAgentEvent = null;
    this.setStatus("disconnected");
  }
}
