/** An explicit stop leaves the response open until the backend has settled. */
export class GenerationRequest {
  private requestId: string | null = null;
  stopped = false;

  async fetch(url: string, init: RequestInit): Promise<Response> {
    if (this.stopped) throw new DOMException("已停止", "AbortError");
    this.requestId = crypto.randomUUID();
    const headers = new Headers(init.headers);
    headers.set("x-generation-id", this.requestId);
    return fetch(url, { ...init, headers });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (!this.requestId) return;
    const response = await fetch("/api/novel/generation/stop", {
      method: "POST", headers: { "x-generation-id": this.requestId },
    });
    if (!response.ok) throw new Error("停止请求未送达，请再次点击停止");
  }
}
