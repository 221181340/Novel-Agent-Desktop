/** Observe one provider invocation. Never retry or retain request text/credentials. */
export async function observeNovelProviderRequest(invoke, options = {}) {
  const events = [];
  const fetch = options.fetch ?? globalThis.fetch;
  const observed = async (input, init) => {
    const startedAt = Date.now();
    let origin;
    try { origin = new URL(typeof input === "string" || input instanceof URL ? input : input.url).origin; } catch { /* Diagnostic only. */ }
    try {
      const response = await fetch(input, init);
      events.push({ at: new Date().toISOString(), elapsedMs: Date.now() - startedAt, origin, outcome: "headers-received", status: response.status });
      return response;
    } catch (error) {
      const causes = [], seen = new Set();
      let current = error;
      while (current && typeof current === "object" && !seen.has(current) && causes.length < 5) {
        seen.add(current);
        causes.push(Object.fromEntries(["name", "code", "errno", "syscall"].flatMap(key => {
          const value = current[key];
          return typeof value === "number" || typeof value === "string" && /^[\w .:-]{1,120}$/u.test(value) ? [[key, value]] : [];
        })));
        current = current.cause;
      }
      events.push({ at: new Date().toISOString(), elapsedMs: Date.now() - startedAt, origin,
        outcome: init?.signal?.aborted || options.signal?.aborted ? "aborted" : "transport-error", causes });
      throw error;
    }
  };
  const snapshot = () => ({ events: [...events], requestDelivery: events.length === 1 && events[0].outcome === "transport-error"
    && events[0].causes.some(cause => cause.code === "UND_ERR_CONNECT_TIMEOUT") ? "not-sent" : "unknown" });
  try {
    const response = await invoke({ ...options, fetch: observed });
    return events.length ? { ...response, providerTransport: snapshot() } : response;
  } catch (error) {
    if (error && typeof error === "object") {
      try { Object.defineProperty(error, "novelProviderTransport", { value: snapshot(), configurable: true }); } catch { /* Logging cannot replace a frozen provider error. */ }
    }
    throw error;
  }
}
