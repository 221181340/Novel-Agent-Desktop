/**
 * Share only concurrent reads. Once a request settles, the next caller gets a
 * fresh response, so this avoids React StrictMode duplicates without creating
 * a stale client-side data cache.
 */
export function createInFlightRequestDeduper() {
  const inFlight = new Map<string, Promise<unknown>>();

  return function dedupe<T>(key: string, load: () => Promise<T>): Promise<T> {
    const existing = inFlight.get(key);
    if (existing) return existing as Promise<T>;

    const request = load();
    inFlight.set(key, request);
    const clear = () => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    };
    void request.then(clear, clear);
    return request;
  };
}
