import { AsyncLocalStorage } from "node:async_hooks";
import { withGenerationCancellation } from "./generation-cancellation.ts";

export interface ShortTaskProgress {
  percent: number | null;
  message: string;
  status: "running" | "completed" | "paused" | "cancelled" | "error";
  basis: "stages" | "chapters" | "characters" | "output";
  outputChars?: number;
  targetChars?: number;
  startedAt?: number;
}
interface ProgressScope {
  completed: number; total: number; latest: ShortTaskProgress;
  stage?: string;
  emit: (value: unknown) => void;
}
const shared = globalThis as typeof globalThis & { __shortTaskProgress?: AsyncLocalStorage<ProgressScope> };
const scopes = shared.__shortTaskProgress ??= new AsyncLocalStorage<ProgressScope>();

export function setShortTaskProgressRange(completed: number, total: number): void {
  const scope = scopes.getStore();
  if (!scope || !Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(completed) || completed < 0 || completed > total) return;
  scope.completed = completed;
  scope.total = total;
  scope.latest.basis = "chapters";
  reportShortTaskProgress(0, `已保存 ${completed} / ${total} 章`);
}

/** Stage percentages describe workflow milestones, never token/time estimates. */
export function reportShortTaskProgress(percent: number, message: string): void {
  const scope = scopes.getStore();
  if (!scope || !Number.isFinite(percent)) return;
  const local = Math.min(99, Math.max(0, percent));
  const overall = scope.latest.basis === "chapters" ? Math.floor((scope.completed + local / 100) / scope.total * 100) : local;
  scope.latest = { ...scope.latest, percent: Math.max(scope.latest.percent ?? 0, Math.min(99, overall)), message, status: "running" };
  scope.emit({ type: "progress", progress: scope.latest });
}

export function reportShortModelProgress(stage: string | undefined, finished: boolean, targetChars?: number): void {
  const scope = scopes.getStore();
  if (!scope) return;
  scope.stage = stage;
  if (!finished) {
    scope.latest = { ...scope.latest, percent: null, basis: "output", outputChars: 0, targetChars: undefined, status: "running" };
    if (Number.isSafeInteger(targetChars) && targetChars! > 0) scope.latest.targetChars = targetChars;
    scope.latest.message = stage?.startsWith("learning-") ? "正在准备写作信息，等待模型输出" : "等待模型输出";
  } else {
    scope.latest = { ...scope.latest, message: stage?.startsWith("learning-") ? "写作准备输出已返回" : "模型输出已结束，正在校验与保存" };
  }
  scope.emit({ type: "progress", progress: scope.latest });
}

/** Only visible output counts affect progress; thinking text never leaves the model layer. */
export function reportShortModelOutput(outputChars: number, thinking = false): void {
  const scope = scopes.getStore();
  if (!scope || !Number.isSafeInteger(outputChars) || outputChars < 0) return;
  const target = scope.latest.targetChars;
  const ratio = target ? Math.min(.99, outputChars / target) : null;
  const percent = ratio === null || !outputChars ? null : Math.min(99, Math.floor((scope.completed + ratio) / scope.total * 100));
  const preparing = scope.stage?.startsWith("learning-");
  scope.latest = { ...scope.latest, outputChars, percent,
    basis: percent === null ? "output" : scope.total > 1 ? "chapters" : "characters",
    message: thinking && !outputChars ? "模型正在思考，尚未输出结果" : preparing ? "正在准备写作信息" : target ? "正在生成正文" : "正在接收模型输出",
  };
  scope.emit({ type: "progress", progress: scope.latest });
}

export async function streamShortTaskResponse(request: Request, operation: () => Promise<Response>): Promise<Response> {
  const execute = operation;
  operation = () => withGenerationCancellation(request, execute);
  if (!request.headers.get("accept")?.includes("application/x-ndjson")) return operation();
  let closed = false;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (value: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
      };
      const scope: ProgressScope = { completed: 0, total: 1, emit,
        latest: { percent: null, message: "正在检查任务与输入", status: "running", basis: "output", startedAt: Date.now() } };
      emit({ type: "progress", progress: scope.latest });
      void scopes.run(scope, async () => {
        try {
          const response = await operation();
          const result = await response.json();
          if (result.cancelled) {
            scope.latest = { ...scope.latest, status: "cancelled", percent: null, message: result.message };
          } else if (!response.ok) {
            scope.latest = { ...scope.latest, status: "error", message: result.error?.message || "生成失败" };
          } else if (result.kind === "segment") {
            const completed = result.run?.segments?.length ?? 0;
            const total = result.run?.expectedSegments ?? 0;
            scope.latest = { ...scope.latest, percent: total > 0 ? Math.min(99, Math.floor(completed / total * 100)) : scope.latest.percent,
              status: "paused", basis: "chapters", message: `已保存 ${completed} / ${total} 章，可继续生成剩余章节` };
          } else {
            scope.latest = { ...scope.latest, percent: 100, status: "completed", message: "结果已校验并保存" };
          }
          emit({ type: "progress", progress: scope.latest });
          emit({ type: "result", status: response.status, result });
        } catch {
          emit({ type: "progress", progress: { ...scope.latest, status: "error", message: "生成中断，请重新打开任务检查已保存结果" } });
          emit({ type: "result", status: 500, result: { error: { message: "生成中断，请重新打开任务检查已保存结果" } } });
        } finally {
          if (!closed) { closed = true; controller.close(); }
        }
      });
    },
    // Disconnecting stops progress delivery, not an already authorized model/save operation.
    cancel() { closed = true; },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}
