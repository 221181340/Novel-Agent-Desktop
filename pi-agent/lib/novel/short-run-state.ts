import { createHash, randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import type { ContinuationRun } from "./short-continuation-workflow.ts";
import type { ImitationRun } from "./short-imitation-workflow.ts";
import type { ShortTaskBinding, ShortTaskModelTraceInput } from "./short-task-types.ts";
import type { ShortTaskEditorReview } from "./short-task-editor.ts";
import { readShortTaskText, writeShortTaskFileAtomic, withShortTaskWriteLock, resolveShortTask, resolveShortTaskRelativePath } from "./short-task-store.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";
import { generationSignal } from "./generation-cancellation.ts";

export type ShortEditableRun = ContinuationRun | ImitationRun;
export interface ShortRunSegmentRevision {
  revisionId: string;
  receiptRelativePath: string;
  previousRelativePath: string;
  previousSha256: string;
}
export const shortRunPath = (task: Pick<ShortTaskBinding, "taskType">) => `run/${task.taskType === "short-continuation" ? "continuation" : "imitation"}-current.json`;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

export async function readShortEditableRun(task: ShortTaskBinding): Promise<ShortEditableRun | null> {
  const file = await resolveShortTaskRelativePath(task, shortRunPath(task));
  const entry = await lstat(file).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
  if (entry === null) return null;
  if (!entry.isFile() || entry.isSymbolicLink()) throw new ShortTaskValidationError("UNSAFE_PATH", "暂停稿路径无效");
  const text = await readShortTaskText(task, shortRunPath(task));
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ShortTaskValidationError("INVALID_PARTIAL_RUN", "暂停稿运行记录无效");
  const run = value as ShortEditableRun;
  if (run.taskId !== task.taskId || run.schemaVersion !== (task.taskType === "short-continuation" ? "short-continuation-run-v1" : "short-imitation-run-v1")
    || !Array.isArray(run.segments) || !Number.isSafeInteger(run.expectedSegments)
    || (run.status !== "running" && run.status !== "completed")) throw new ShortTaskValidationError("INVALID_PARTIAL_RUN", "暂停稿不属于当前任务");
  return run;
}

export async function shortRunFingerprintUnlocked(task: ShortTaskBinding, run?: ShortEditableRun | null): Promise<string> {
  run = run === undefined ? await readShortEditableRun(task) : run;
  if (!run) return hash("no-saved-run");
  const texts = await Promise.all(run.segments.map(segment => readShortTaskText(task, segment.relativePath)));
  return hash(JSON.stringify({ run, texts }));
}

export async function captureShortRun(task: ShortTaskBinding, expected: ShortEditableRun | null) {
  return withShortTaskWriteLock(task, async () => {
    const run = await readShortEditableRun(task);
    if (JSON.stringify(run) !== JSON.stringify(expected)) throw new ShortTaskValidationError("STALE_PARTIAL_RUN", "已保存正文已变化，请重新准备；未发起新的正文请求");
    const texts = run ? await Promise.all(run.segments.map(segment => readShortTaskText(task, segment.relativePath))) : [];
    return { run, texts, fingerprint: run ? hash(JSON.stringify({ run, texts })) : hash("no-saved-run") };
  });
}

export async function assertShortRunFingerprint(task: ShortTaskBinding, expected: string): Promise<void> {
  if (await shortRunFingerprintUnlocked(task) !== expected) throw new ShortTaskValidationError("STALE_PARTIAL_RUN", "模型运行期间已保存正文被修改，旧响应保留但不能接入新版本，请从当前进度继续");
}

export async function saveShortRunRevision(options: {
  task: ShortTaskBinding;
  workspaceRoot: string;
  expectedFingerprint: string;
  runId: string;
  segmentIndex: number;
  text: string;
  userInstruction: string;
  model: ShortTaskModelTraceInput;
  reviewModel: ShortTaskModelTraceInput;
  review: ShortTaskEditorReview;
  invalidateFollowingConfirmed?: boolean;
  idempotencyKey: string;
  expectedProfileRevision: string | null;
  assertInputsCurrent: () => Promise<void>;
}): Promise<ShortEditableRun> {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(options.idempotencyKey)) throw new ShortTaskValidationError("INVALID_REVISION_ID", "修订编号无效");
  return withShortTaskWriteLock(options.task, async () => {
    const currentTask = await resolveShortTask({ workspaceRoot: options.workspaceRoot, taskType: options.task.taskType, taskId: options.task.taskId });
    const run = await readShortEditableRun(currentTask);
    if (run?.segments[options.segmentIndex]?.revision?.revisionId === options.idempotencyKey) return run;
    await assertShortRunFingerprint(currentTask, options.expectedFingerprint);
    await options.assertInputsCurrent();
    if (!run || run.runId !== options.runId || run.status !== "running" || run.segments.length === run.expectedSegments
      || run.sourceSnapshotId !== currentTask.currentSourceSnapshotId
      || ("planVersion" in run ? run.planVersion : run.contractVersion) !== currentTask.currentArtifacts.plan) {
      throw new ShortTaskValidationError("STALE_PARTIAL_RUN", "暂停稿来源、计划或进度已变化，未采用修订");
    }
    const previous = run.segments[options.segmentIndex];
    if (!previous) throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", "要修改的已保存段落不存在");
    if (options.segmentIndex < run.segments.length - 1 && !options.invalidateFollowingConfirmed) {
      throw new ShortTaskValidationError("DEPENDENT_PROSE_CONFIRMATION_REQUIRED", "修改本段会使后续已保存正文需要重新生成，请先确认；旧文件会保留");
    }
    if (options.review.blockingRisks.length) throw new ShortTaskValidationError("SHORT_EDITOR_BLOCKED", "暂停稿修订未通过独立复核，未替换已保存正文");
    const revisionId = options.idempotencyKey;
    const previousText = await readShortTaskText(currentTask, previous.relativePath);
    const relativePath = `drafts/${run.runId}-segment-${options.segmentIndex + 1}-edit-${revisionId}.md`;
    const receiptRelativePath = `run/revision-${revisionId}.json`;
    const revision: ShortRunSegmentRevision = { revisionId, receiptRelativePath, previousRelativePath: previous.relativePath, previousSha256: hash(previousText) };
    const savedAt = new Date().toISOString();
    generationSignal()?.throwIfAborted();
    await writeShortTaskFileAtomic(currentTask, relativePath, options.text);
    const next = { ...run, editRevision: randomUUID(), updatedAt: savedAt,
      segments: [...run.segments.slice(0, options.segmentIndex), { ...previous, relativePath, characterCount: [...options.text].length,
        inputFingerprint: hash(JSON.stringify({ original: previous.inputFingerprint, text: options.text, revisionId })), savedAt, revision }] };
    await writeShortTaskFileAtomic(currentTask, receiptRelativePath, `${JSON.stringify({ schemaVersion: "short-run-revision-v1", taskId: run.taskId,
      sourceSnapshotId: run.sourceSnapshotId, runId: run.runId, previousFingerprint: options.expectedFingerprint,
      segmentIndex: options.segmentIndex, previousSegment: previous, userInstruction: options.userInstruction, revision, revisedSha256: hash(options.text),
      invalidatedFollowing: run.segments.slice(options.segmentIndex + 1), model: options.model, reviewModel: options.reviewModel,
      review: options.review, profileRevision: options.expectedProfileRevision, createdAt: savedAt }, null, 2)}\n`);
    await writeShortTaskFileAtomic(currentTask, shortRunPath(currentTask), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  });
}
