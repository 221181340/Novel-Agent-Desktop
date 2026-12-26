import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { canonicalStageJson, isRetryableNovelStageRejection, normalizedStageUsage, runNovelStageJob, stageJobKey } from "./novel-stage-job.mjs";
import { withNovelProcessLock } from "./novel-process-lock.mjs";

const hash = value => createHash("sha256").update(canonicalStageJson(value)).digest("hex");
async function read(root, key, name) {
  if (!/^[a-f0-9]{64}$/u.test(key)) throw new Error("invalid recovery job key");
  try {
    const path = await realpath(resolve(root, "state/stage-jobs", key, name));
    const local = relative(await realpath(root), path);
    if (local.startsWith("..") || isAbsolute(local)) throw new Error("request recovery escapes project");
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

export class NovelStageRequestFailure extends Error {
  constructor(detail) {
    const action = detail.retryDeclined ? "已取消重试，保留原进度并停止。"
      : "用户要求继续时，沿原工具和原参数恢复；程序会在必要时明确询问重试，不要更换runId、准备编号、模型或generationVariantId。";
    super(`${detail.responseReused ? "读取的是已保存的失败记录，本次没有新增模型请求" : "本次模型请求未完成"}。${detail.providerError}。${action}`);
    this.code = detail.responsePending ? "UNKNOWN_OUTCOME" : "NOVEL_STAGE_REQUEST_RECOVERY_REQUIRED";
    this.receipt = { ...detail, code: this.code, status: detail.retryDeclined ? "retry-cancelled" : "request-recovery-required", message: this.message };
  }
}

/** Zero usage alone never proves that a request was not sent. */
export function safelyRetryableStageResponse(response) {
  const empty = response?.stopReason === "error" && Array.isArray(response.content)
    && !response.content.some(part => part.type !== "text" || part.text?.trim())
    && normalizedStageUsage(response).status === "unknown"
    && !Object.values(response.usage?.cost ?? {}).some(value => typeof value === "number" && value > 0)
    && !response.responseId;
  if (!empty) return false;
  const history = response.providerRequestHistory;
  // Last-round transport alone cannot erase earlier research/model work.
  if (history && (history.rounds !== 1 || history.toolCalls !== 0)
    || response.usage?.researchUsageIncomplete && !history) return false;
  return response.providerTransport?.requestDelivery === "not-sent" || isRetryableNovelStageRejection(response);
}

async function state(root, identity) {
  const key = stageJobKey(identity);
  const storedIdentity = await read(root, key, "identity.json");
  const request = await read(root, key, "request.json");
  const response = await read(root, key, "response.json");
  const status = await read(root, key, "status.json");
  if (storedIdentity && canonicalStageJson(storedIdentity) !== canonicalStageJson(identity)) throw new Error("request recovery identity changed");
  if (request && request.requestSha256 !== hash(request.request)) throw new Error("request recovery request hash mismatch");
  if (response && (response.responseSha256 !== hash(response.response) || response.attemptId !== request?.attemptId)) throw new Error("request recovery response hash mismatch");
  if (status && request && status.attemptId !== request.attemptId) throw new Error("request recovery status binding changed");
  return { key, request, response, status };
}

/** Used by Editor provenance before advancing from a failed parent to its child. */
export async function assertNovelRequestRetryBinding(root, parentKey, childIdentity) {
  const parentIdentity = await read(root, parentKey, "identity.json");
  if (!parentIdentity || stageJobKey(parentIdentity) !== parentKey) throw new Error("request retry parent identity changed");
  const parent = await state(root, parentIdentity);
  const authorization = await read(root, parentKey, "request-retry.json");
  const number = (parentIdentity.requestRetryNumber ?? 0) + 1;
  const rootKey = parentIdentity.requestRetryRoot ?? parentKey;
  const originalIdentity = await read(root, rootKey, "identity.json");
  if (!originalIdentity || stageJobKey(originalIdentity) !== rootKey) throw new Error("request retry root identity changed");
  const expected = { ...originalIdentity, generationVariantId: `${originalIdentity.generationVariantId}:request-retry-${number}`,
    requestRetryRoot: rootKey, requestRetryOf: parentKey, requestRetryNumber: number };
  const response = parent.response?.response;
  if (!parent.request || !parent.status || response && !["error", "aborted"].includes(response.stopReason)
    || !authorization || authorization.parentJobKey !== parentKey || authorization.childJobKey !== stageJobKey(expected)
    || authorization.parentAttemptId !== parent.request.attemptId || authorization.requestSha256 !== parent.request.requestSha256
    || authorization.responseSha256 !== (parent.response?.responseSha256 ?? null)
    || canonicalStageJson(childIdentity) !== canonicalStageJson(expected)
    || authorization.authorization?.source !== "interactive-retry" && !(authorization.authorization?.source === "verified-not-sent-or-rejection" && number <= 2 && safelyRetryableStageResponse(response))) {
    throw new Error("request retry authorization or source binding changed");
  }
  const original = await state(root, originalIdentity);
  if (canonicalStageJson(original.request?.request) !== canonicalStageJson(parent.request.request)) throw new Error("request retry original input changed");
  const child = await state(root, childIdentity);
  if (child.request && canonicalStageJson(child.request.request) !== canonicalStageJson(parent.request.request)) throw new Error("request retry child input changed");
  return { identity: expected, request: parent.request.request };
}

/** Retry only the failed Writer/Editor/revision; successful paid work is reused. */
export async function runRecoverableNovelStageJob(options) {
  const { identity, projectRoot } = options;
  if (!["long", "short"].includes(identity.domain) || !["draft", "review", "revision"].includes(identity.stage) || options.enabled === false) return runNovelStageJob(options);
  const rootKey = identity.requestRetryRoot ?? stageJobKey(identity);
  if (!/^[a-f0-9]{64}$/u.test(rootKey)) throw new Error("invalid request recovery root key");
  const lock = resolve(projectRoot, "state/stage-jobs", rootKey, "request-recovery");
  for (const directory of [resolve(projectRoot, "state"), resolve(projectRoot, "state/stage-jobs"), resolve(projectRoot, "state/stage-jobs", rootKey), lock]) {
    await mkdir(directory, { recursive: true });
    const local = relative(await realpath(projectRoot), await realpath(directory));
    if (local.startsWith("..") || isAbsolute(local)) throw new Error("request recovery lock escapes project");
  }
  return withNovelProcessLock(lock, async () => {
    let current = identity.requestRetryRoot ? await read(projectRoot, rootKey, "identity.json") : identity;
    let manualAvailable = true;
    const seen = new Set();
    for (;;) {
      options.signal?.throwIfAborted();
      const key = stageJobKey(current);
      if (seen.has(key)) throw new Error("request retry cycle");
      seen.add(key);
      const reservation = await read(projectRoot, key, "request-retry.json");
      if (reservation) {
        const nextIdentity = await read(projectRoot, reservation.childJobKey, "identity.json") ?? reservation.identity;
        current = (await assertNovelRequestRetryBinding(projectRoot, key, nextIdentity)).identity;
        continue;
      }
      const root = await state(projectRoot, current.requestRetryRoot ? await read(projectRoot, rootKey, "identity.json") : current);
      let requested = false;
      try {
        return await runNovelStageJob({ ...options, identity: current, request: root.request?.request ?? options.request, retryServiceRejections: false,
          beforeInvoke: async (request, meta) => {
            options.signal?.throwIfAborted();
            if (current.requestRetryOf) await assertNovelRequestRetryBinding(projectRoot, current.requestRetryOf, current);
            await options.beforeInvoke?.(request, meta);
          },
          invoke: (...args) => { requested = true; return options.invoke(...args); },
        });
      } catch (error) {
        if (requested && options.signal?.aborted) {
          const path = resolve(projectRoot, "state/stage-jobs", key, "request-interruption.json");
          if (!await read(projectRoot, key, "request-interruption.json")) await writeFile(path, JSON.stringify({ source: "caller", at: new Date().toISOString() }), { flag: "wx", mode: 0o600 });
        }
        options.signal?.throwIfAborted();
        const saved = await state(projectRoot, current);
        const response = saved.response?.response;
        // Contract/save failures on a complete paid result follow their original recovery.
        if (!saved.request || !saved.status || response && !["error", "aborted"].includes(response.stopReason)
          || ["EXISTING_STAGE_RESPONSE", "UNKNOWN_OUTCOME"].includes(error.code) && error.jobKey && error.jobKey !== key) {
          if (response?.stopReason === "stop") error.jobKey ??= key;
          throw error;
        }
        const safe = safelyRetryableStageResponse(response);
        // Service rate limits retain their later-invocation retry boundary.
        // Immediately repeating a rejection only consumes the same rate window.
        if (requested && isRetryableNovelStageRejection(response)) throw error;
        const interruption = await read(projectRoot, key, "request-interruption.json");
        const number = current.requestRetryNumber ?? 0;
        const detail = { projectId: current.projectId, chapter: current.chapter, stage: current.stage,
          jobKey: key, rootJobKey: rootKey, attemptId: saved.request.attemptId, preparationId: identity.preparationId, requestCreatedAt: saved.request.createdAt,
          responsePending: !saved.response, responseReused: !requested, modelRequestMade: requested, requestDelivery: safe ? response.providerTransport?.requestDelivery ?? "rejected" : "unknown",
          reason: interruption?.source === "caller" || response?.providerRequestHistory?.interruption?.source === "caller" ? "user-cancelled" : response?.stopReason === "aborted" ? "request-aborted" : "provider-request-failed",
          providerError: response?.errorMessage ?? error.message, retryNumber: number, retryAvailable: true,
          requiresRetryConfirmation: !safe || number >= 2 };
        let authorization;
        if (safe && number < 2) authorization = { source: "verified-not-sent-or-rejection" };
        // Never turn Stop, or a newly unknown request, into an immediate repurchase.
        else if (!requested && manualAvailable && typeof options.authorizeRetry === "function") {
          manualAvailable = false;
          authorization = await options.authorizeRetry(detail);
        }
        if (authorization?.retryDeclined) throw new NovelStageRequestFailure({ ...detail, retryDeclined: true });
        if (!authorization) throw new NovelStageRequestFailure(detail);
        if (!["verified-not-sent-or-rejection", "interactive-retry"].includes(authorization.source)) throw new Error("invalid request retry authorization");
        options.signal?.throwIfAborted();
        const originalIdentity = current.requestRetryRoot ? await read(projectRoot, rootKey, "identity.json") : current;
        const next = { ...originalIdentity, generationVariantId: `${originalIdentity.generationVariantId}:request-retry-${number + 1}`,
          requestRetryRoot: rootKey, requestRetryOf: key, requestRetryNumber: number + 1 };
        await writeFile(resolve(projectRoot, "state/stage-jobs", key, "request-retry.json"), JSON.stringify({ schemaVersion: "novel-request-retry-v1",
          parentJobKey: key, childJobKey: stageJobKey(next), identity: next, parentAttemptId: saved.request.attemptId,
          requestSha256: saved.request.requestSha256, responseSha256: saved.response?.responseSha256 ?? null,
          approvedAt: new Date().toISOString(), authorization }, null, 2), { flag: "wx", mode: 0o600 });
        current = next;
      }
    }
  });
}
