import type { AssistantMessage } from "@earendil-works/pi-ai/compat";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { resolveShortTaskRelativePath, writeShortTaskFileAtomic } from "./short-task-store.ts";
import type { ShortTaskBinding, ShortTaskModelTraceInput } from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export interface ShortRecoverableResult {
  message: AssistantMessage;
  trace: ShortTaskModelTraceInput;
}

export interface ShortModelRequestScope {
  stage: string;
  generationUnitId: string | null;
  sourceSnapshotId: string | null;
  planVersion: string | null;
  parentDraftVersion: string | null;
}

/** Local rule/model changes must not buy a second unresolved request. */
export async function assertNoUnknownShortTaskRequest(task: ShortTaskBinding, key: string, scope: ShortModelRequestScope): Promise<void> {
  const directory = await resolveShortTaskRelativePath(task, "state/model-results");
  const files = await readdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return []; throw error; });
  for (const file of files) {
    if (!/^[a-f0-9]{64}\.json$/u.test(file) || file === `${key}.json`) continue;
    const value: unknown = JSON.parse(await readFile(await resolveShortTaskRelativePath(task, `state/model-results/${file}`, { mustExist: true }), "utf8"));
    if (!value || typeof value !== "object" || !("schemaVersion" in value) || value.schemaVersion !== "short-recoverable-result-v1") {
      throw new ShortTaskValidationError("SHORT_RESULT_BINDING_MISMATCH", "模型恢复记录无效，请先核对原调用");
    }
    if (!("status" in value) || value.status !== "running") continue;
    if (!("requestScope" in value) || JSON.stringify(value.requestScope) === JSON.stringify(scope)) {
      throw new ShortTaskValidationError("SHORT_MODEL_RESULT_UNKNOWN", `同一任务仍有结果未知的模型请求 ${file.slice(0, -5)}，不能因规则、配置或指令变化重复发起；请先核对原调用记录`);
    }
  }
}

export function shortTaskRecoveryKey(task: ShortTaskBinding, request: unknown): string {
  return createHash("sha256").update(JSON.stringify({ taskId: task.taskId, taskType: task.taskType,
    sourceSnapshotId: task.currentSourceSnapshotId, artifacts: task.currentArtifacts, request })).digest("hex");
}

export async function readShortRecoverableResult(task: ShortTaskBinding, key: string): Promise<ShortRecoverableResult | null> {
  const target = await resolveShortTaskRelativePath(task, `state/model-results/${key}.json`);
  const text = await readFile(target, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (text === null) return null;
  const value = JSON.parse(text) as { schemaVersion?: string; key?: string; status?: string; result?: ShortRecoverableResult; resultSha256?: string };
  if (value.schemaVersion !== "short-recoverable-result-v1" || value.key !== key) throw new ShortTaskValidationError("SHORT_RESULT_BINDING_MISMATCH", "已返回结果的恢复绑定无效");
  if (value.status === "failed") return null;
  if (value.status === "running") throw new ShortTaskValidationError("SHORT_MODEL_RESULT_UNKNOWN", "上次模型请求结果尚未确认，不能重复发起；请先核对原调用记录");
  if (value.status !== "returned" || !value.result || value.result.message.stopReason !== "stop"
    || createHash("sha256").update(JSON.stringify(value.result)).digest("hex") !== value.resultSha256) throw new ShortTaskValidationError("SHORT_RESULT_BINDING_MISMATCH", "已返回结果不完整或内容已变化");
  return value.result;
}

export async function writeShortRecoverableResult(task: ShortTaskBinding, key: string, status: "running" | "failed" | "returned", result?: ShortRecoverableResult, requestScope?: ShortModelRequestScope): Promise<void> {
  await mkdir(await resolveShortTaskRelativePath(task, "state/model-results"), { recursive: true });
  await writeShortTaskFileAtomic(task, `state/model-results/${key}.json`, JSON.stringify({ schemaVersion: "short-recoverable-result-v1", key, status,
    ...(requestScope ? { requestScope } : {}),
    ...(result ? { result, resultSha256: createHash("sha256").update(JSON.stringify(result)).digest("hex") } : {}) }));
}
