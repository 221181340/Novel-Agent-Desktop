import type { AgentMessage } from "./types.ts";

export type AgentProgressSnapshot = {
  instanceId: string;
  revision: number;
  startedAt: number | null;
  updatedAt: number;
  message: Partial<AgentMessage> | null;
  tools: { id: string; name: string }[];
  status?: string;
};

/** Observation only: never starts, cancels or retries a model request. */
export class AgentProgress {
  private value: AgentProgressSnapshot;
  private statuses = new Map<string, string>();

  constructor(instanceId: string) {
    this.value = { instanceId, revision: 0, startedAt: null, updatedAt: Date.now(), message: null, tools: [] };
  }

  observe(event: { type: string; [key: string]: unknown }): void {
    switch (event.type) {
      case "agent_start":
        this.value.startedAt = Date.now();
        this.value.message = null;
        this.value.tools = [];
        this.statuses.clear();
        break;
      case "message_start":
      case "message_update":
        if (!event.message || typeof event.message !== "object") return;
        // The SDK owns this live object. Clone only when taking a snapshot.
        this.value.message = event.message as Partial<AgentMessage>;
        break;
      case "message_end":
        this.value.message = null;
        break;
      case "tool_execution_start":
        if (typeof event.toolCallId !== "string" || typeof event.toolName !== "string") return;
        if (!this.value.tools.some(tool => tool.id === event.toolCallId)) {
          this.value.tools.push({ id: event.toolCallId, name: event.toolName });
        }
        break;
      case "tool_execution_end":
        this.value.tools = this.value.tools.filter(tool => tool.id !== event.toolCallId);
        break;
      case "extension_status":
        if (typeof event.key !== "string" || !event.key.startsWith("novel-stage:")) return;
        if (typeof event.text === "string") this.statuses.set(event.key, event.text);
        else this.statuses.delete(event.key);
        break;
      case "agent_end":
      case "agent_error":
        this.value.message = null;
        this.value.tools = [];
        this.statuses.clear();
        break;
      default:
        return;
    }
    this.value.status = [...this.statuses.values()].at(-1);
    this.value.revision++;
    this.value.updatedAt = Date.now();
  }

  snapshot(): AgentProgressSnapshot {
    return structuredClone(this.value);
  }

  get cursor() {
    return { instanceId: this.value.instanceId, revision: this.value.revision };
  }
}

/** A slow GET must not overwrite a newer SSE event, including across reconnects. */
export class AgentProgressCursor {
  private current: { instanceId: string; revision: number } | null = null;
  private retired = new Set<string>();

  isStale(cursor: { instanceId: string; revision: number }): boolean {
    return this.retired.has(cursor.instanceId)
      || (this.current?.instanceId === cursor.instanceId && cursor.revision < this.current.revision);
  }

  accept(cursor: { instanceId: string; revision: number }): boolean {
    if (this.isStale(cursor)) return false;
    if (this.current?.instanceId === cursor.instanceId && cursor.revision <= this.current.revision) return false;
    if (this.current && this.current.instanceId !== cursor.instanceId) this.retired.add(this.current.instanceId);
    this.current = cursor;
    return true;
  }
}
