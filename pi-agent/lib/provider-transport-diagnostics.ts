import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { FetchFunction } from "@earendil-works/pi-ai";

/** Record transport facts before the provider reduces an Error to "fetch failed". Never retries. */
export function diagnosticProviderFetch(fetch: FetchFunction, record: (detail: Record<string, unknown>) => void): FetchFunction {
  return async (input, options) => {
    const startedAt = Date.now();
    let origin: string | undefined;
    try { origin = new URL(typeof input === "string" || input instanceof URL ? input : input.url).origin; } catch { /* Diagnostic only. */ }
    const observe = (detail: Record<string, unknown>) => {
      try { record({ at: new Date().toISOString(), elapsedMs: Date.now() - startedAt, origin, ...detail }); } catch { /* Logging cannot change a paid request. */ }
    };
    try {
      const response = await fetch(input, options);
      observe({ outcome: "headers-received", status: response.status });
      return response;
    } catch (error) {
      const causes: Array<Record<string, string | number>> = [];
      const seen = new Set<unknown>();
      let current: unknown = error;
      while (current && typeof current === "object" && !seen.has(current) && causes.length < 5) {
        seen.add(current);
        const item = current as Record<string, unknown>;
        causes.push(Object.fromEntries(["name", "code", "errno", "syscall"].flatMap(key => {
          const value = item[key];
          return typeof value === "number" || typeof value === "string" && /^[\w .:-]{1,120}$/u.test(value) ? [[key, value]] : [];
        })));
        current = item.cause;
      }
      observe({ outcome: options?.signal?.aborted ? "aborted" : "transport-error", causes, resultKnown: false });
      throw error;
    }
  };
}

export function attachProviderTransportDiagnostics(session: Pick<AgentSession, "agent" | "sessionManager">): void {
  const stream = session.agent.streamFunction;
  session.agent.streamFunction = (model, context, options) => {
    if (model.api !== "openai-codex-responses") return stream(model, context, options);
    return stream(model, context, { ...options, fetch: diagnosticProviderFetch(options?.fetch ?? globalThis.fetch,
      detail => session.sessionManager.appendCustomEntry("desktop_provider_transport", { provider: model.provider, model: model.id, ...detail })) });
  };
}
