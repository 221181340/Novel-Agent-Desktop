import { ensureTrustThenFetch } from "../../lib/trust-fetch.ts";
import type { NeedsTrustPayload } from "../../lib/trust-types.ts";
import { AgentEventsManager } from "./agent-events-manager.ts";

/** Prepare through HTTP so trust requests and startup errors remain readable. */
export class AgentEventConnection {
  private manager: AgentEventsManager;
  private promptTrust: (payload: NeedsTrustPayload) => Promise<string | null>;
  private pending: { sid: string; promise: Promise<boolean> } | null = null;
  private generation = 0;
  private sid: string | null = null;

  constructor(manager: AgentEventsManager, promptTrust: (payload: NeedsTrustPayload) => Promise<string | null>) {
    this.manager = manager;
    this.promptTrust = promptTrust;
  }

  setAgentRunning(running: boolean) {
    if (!running) {
      this.generation++;
      this.pending = null;
    }
    this.manager.setAgentRunning(running);
  }

  connect(sid: string): Promise<boolean> {
    if (this.pending?.sid === sid) return this.pending.promise;
    if (this.sid === sid && this.manager.getStatus() === "connected") {
      return this.manager.connectAndWait(sid, true, true);
    }
    const generation = ++this.generation;
    if (this.sid !== null && this.sid !== sid) this.manager.setAgentRunning(false);
    this.sid = sid;
    const promise = this.prepare(sid, generation).finally(() => {
      if (this.pending?.promise === promise) this.pending = null;
    });
    this.pending = { sid, promise };
    return promise;
  }

  private async prepare(sid: string, generation: number): Promise<boolean> {
    // get_state starts a cold wrapper without submitting a model request.
    // Extension loading and a trust dialog must not consume the SSE deadline.
    const response = await ensureTrustThenFetch(`/api/agent/${encodeURIComponent(sid)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "get_state" }),
    }, (payload) => generation === this.generation ? this.promptTrust(payload) : Promise.resolve(null));
    if (generation !== this.generation) return false;
    let body: { success?: boolean; error?: string };
    try {
      body = await response.json();
    } catch {
      throw new Error(`会话准备返回了无效响应（HTTP ${response.status}），请重新打开当前聊天。`);
    }
    if (generation !== this.generation) return false;
    if (!response.ok || body.error || body.success !== true) {
      if (response.status === 499) throw new Error("已取消工作区确认，本次请求尚未发送。");
      throw new Error(body.error ?? `会话准备失败（HTTP ${response.status}），请重新打开当前聊天。`);
    }
    return this.manager.connectAndWait(sid, true, true);
  }

  cleanup() {
    this.generation++;
    this.pending = null;
    this.sid = null;
    this.manager.cleanup();
  }
}
