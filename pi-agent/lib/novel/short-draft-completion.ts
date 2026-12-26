import { generationSignal } from "./generation-cancellation.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

interface DraftRun {
  runId: string;
  taskId: string;
  sourceSnapshotId: string;
  planConfirmedAt: string;
  planVersion?: string;
  contractVersion?: string;
  expectedSegments: number;
  segments: readonly unknown[];
}

interface DraftResult { kind: "draft" | "segment"; run?: DraftRun }

/** Continue saved technical units within the already confirmed plan. Errors
 * propagate immediately: this is sequencing, never a retry of a model request. */
export async function completeShortDraftGeneration<T extends DraftResult>(generate: () => Promise<T>, signal = generationSignal()): Promise<T> {
  let binding: string | undefined;
  let completed = 0;
  for (;;) {
    signal?.throwIfAborted();
    const result = await generate();
    if (result.kind === "draft" && binding === undefined) return result;
    const run = result.run;
    if (!run || !Number.isSafeInteger(run.expectedSegments) || run.expectedSegments < 1) {
      throw new ShortTaskValidationError("INVALID_DRAFT_PROGRESS", "生成进度无效，已保存内容保留，请检查任务。");
    }
    const nextBinding = JSON.stringify([run.runId, run.taskId, run.sourceSnapshotId, run.planConfirmedAt,
      run.planVersion, run.contractVersion, run.expectedSegments]);
    const count = run.segments.length;
    if ((binding !== undefined && binding !== nextBinding) || count <= completed || count > run.expectedSegments
      || (result.kind === "draft" ? count !== run.expectedSegments : count >= run.expectedSegments)) {
      throw new ShortTaskValidationError("INVALID_DRAFT_PROGRESS", "任务绑定已变化或生成未推进，已保存内容保留，请检查任务。");
    }
    if (result.kind === "draft") return result;
    binding = nextBinding;
    completed = count;
  }
}
