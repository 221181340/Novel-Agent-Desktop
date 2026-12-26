import { AsyncLocalStorage } from "node:async_hooks";

interface Entry { controller: AbortController; running: boolean; finished: boolean }
const shared = globalThis as typeof globalThis & {
  __novelGenerationCancellation?: { entries: Map<string, Entry>; scope: AsyncLocalStorage<AbortSignal> };
};
const state = shared.__novelGenerationCancellation ??= { entries: new Map(), scope: new AsyncLocalStorage<AbortSignal>() };
export const GENERATION_STOPPED = "已停止，已保存的内容保留。";

export function generationSignal(): AbortSignal | undefined { return state.scope.getStore(); }

function validId(id: string): boolean { return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id); }

function expire(id: string, entry: Entry): void {
  const timer = setTimeout(() => { if (!entry.running && state.entries.get(id) === entry) state.entries.delete(id); }, 300_000);
  timer.unref();
}

export function cancelGeneration(id: string): Response {
  if (!validId(id)) return Response.json({ error: "停止请求无效" }, { status: 400 });
  let entry = state.entries.get(id);
  if (!entry) {
    // A stop can arrive before the original POST. Remember it without starting work.
    entry = { controller: new AbortController(), running: false, finished: false };
    state.entries.set(id, entry);
    expire(id, entry);
  }
  if (!entry.finished) entry.controller.abort(new DOMException(GENERATION_STOPPED, "AbortError"));
  return Response.json({ status: entry.finished ? "finished" : "stopping" });
}

export async function withGenerationCancellation(request: Request, operation: () => Promise<Response>): Promise<Response> {
  const id = request.headers.get("x-generation-id");
  if (!id) return operation();
  if (!validId(id)) return Response.json({ error: { message: "生成请求编号无效" } }, { status: 400 });
  const entry = state.entries.get(id) ?? { controller: new AbortController(), running: false, finished: false };
  if (entry.running || entry.finished) return Response.json({ error: { message: "生成请求编号已使用" } }, { status: 409 });
  state.entries.set(id, entry);
  entry.running = true;
  const stopped = () => Response.json({ cancelled: true, message: GENERATION_STOPPED }, { status: 200 });
  try {
    if (entry.controller.signal.aborted) return stopped();
    const result = await state.scope.run(entry.controller.signal, operation);
    return entry.controller.signal.aborted ? stopped() : result;
  } catch (error) {
    if (entry.controller.signal.aborted) return stopped();
    throw error;
  } finally {
    entry.running = false;
    entry.finished = true;
    expire(id, entry);
  }
}
