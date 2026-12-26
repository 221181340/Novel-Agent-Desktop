import { readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalStageJson, isRetryableNovelStageRejection, normalizedStageUsage, runNovelStageJob, stageJobKey } from "./novel-stage-job.mjs";
import { readShortPlanningJob, ShortPlanningRequestFailure } from "./short-planning-review-recovery.mjs";

/** Original request and runId remain immutable. Only the failed check may get another attempt. */
export async function runRecoverableShortPlanningJob(options, jobOptions) {
  const { projectRoot, identity, request } = jobOptions;
  const rootKey = identity.planningRetryOf ?? stageJobKey(identity);
  const root = await readShortPlanningJob(projectRoot, identity.projectId, rootKey, { allowUnknown: true, optional: true });
  const originalIdentity = root?.identity ?? identity;
  const originalRequest = root?.request?.request ?? request;
  const retries = [];
  for (const name of await readdir(resolve(projectRoot, "state/stage-jobs")).catch(error => { if (error.code === "ENOENT") return []; throw error; })) {
    if (!/^[a-f0-9]{64}$/u.test(name)) continue;
    const candidate = await readShortPlanningJob(projectRoot, identity.projectId, name, { allowUnknown: true }).catch(error => {
      if (error.message === "planning recovery identity mismatch") return null;
      throw error;
    });
    if (candidate?.identity.planningRetryOf !== rootKey) continue;
    if (!Number.isSafeInteger(candidate.identity.planningRetryNumber) || candidate.identity.planningRetryNumber < 1
      || canonicalStageJson(candidate.request.request) !== canonicalStageJson(originalRequest)) throw new Error("planning retry binding changed");
    retries.push(candidate);
  }
  retries.sort((a, b) => b.identity.planningRetryNumber - a.identity.planningRetryNumber);
  let current = retries[0]?.identity ?? originalIdentity;
  const approvals = await readdir(resolve(projectRoot, `state/stage-jobs/${rootKey}`)).catch(error => { if (error.code === "ENOENT") return []; throw error; });
  for (const name of approvals.filter(name => /^retry-\d+\.json$/u.test(name))) {
    const number = Number(name.match(/\d+/u)[0]);
    if (number <= (current.planningRetryNumber ?? 0)) continue;
    const reserved = JSON.parse(await readFile(resolve(projectRoot, `state/stage-jobs/${rootKey}/${name}`), "utf8"));
    const expected = { ...originalIdentity, generationVariantId: `${originalIdentity.generationVariantId}:network-retry-${number}`,
      planningRetryOf: rootKey, planningRetryNumber: number };
    if (reserved.rootJobKey !== rootKey || reserved.jobKey !== stageJobKey(expected)) throw new Error("planning retry reservation changed");
    current = expected;
  }
  let manualRetryAvailable = options.retryFailedRequest === true;
  for (;;) {
    options.signal?.throwIfAborted();
    const currentKey = stageJobKey(current);
    try {
      return await runNovelStageJob({ ...jobOptions, identity: current, request: originalRequest, retryServiceRejections: false,
        beforeInvoke: async (...args) => {
          if (current.planningRetryOf) {
            const authorization = JSON.parse(await readFile(resolve(projectRoot, `state/stage-jobs/${rootKey}/retry-${current.planningRetryNumber}.json`), "utf8"));
            if (authorization.jobKey !== currentKey || authorization.rootJobKey !== rootKey) throw new Error("planning retry authorization changed");
          } else if (options.recoveryJobKey && !options.retryFailedRequest) throw new Error("planning recovery needs an existing request or an authorized retry");
          await jobOptions.beforeInvoke?.(...args);
        } });
    } catch (error) {
      options.signal?.throwIfAborted();
      const saved = await readShortPlanningJob(projectRoot, identity.projectId, currentKey, { allowUnknown: true });
      const response = saved.response?.response;
      if (response && !["error", "aborted"].includes(response.stopReason) || !response && !saved.status) throw error;
      let transport = response?.providerTransport;
      if (!transport) {
        const events = (await readFile(resolve(projectRoot, `state/stage-jobs/${currentKey}/events.jsonl`), "utf8"))
          .split("\n").filter(Boolean).map(line => JSON.parse(line));
        transport = events.findLast(event => event.providerTransport)?.providerTransport;
      }
      const empty = response && !(response.content ?? []).some(part => part.type !== "text" || part.text?.trim())
        && normalizedStageUsage(response).status === "unknown"
        && !Object.values(response.usage?.cost ?? {}).some(value => typeof value === "number" && value > 0);
      const safeRetry = (empty || !response) && (transport?.requestDelivery === "not-sent" && !response?.responseId || isRetryableNovelStageRejection(response));
      const number = current.planningRetryNumber ?? 0;
      const detail = { jobKey: currentKey, rootJobKey: rootKey, attemptId: saved.request.attemptId,
        responsePath: saved.response ? `state/stage-jobs/${currentKey}/response.json` : null,
        requestPath: `state/stage-jobs/${currentKey}/request.json`,
        requestDelivery: safeRetry ? transport?.requestDelivery ?? "rejected" : "unknown",
        providerTransport: transport ?? null, providerError: response?.errorMessage ?? "request outcome unknown",
        retryNumber: number, requiresRetryConfirmation: !safeRetry || number >= 2, retryAvailable: true };
      let authorization;
      if (safeRetry && number < 2 && options.allowAutomaticRetry !== false) authorization = { source: "verified-not-sent-or-service-rejection" };
      else if (manualRetryAvailable && typeof options.authorizeRetry === "function") {
        manualRetryAvailable = false;
        await jobOptions.beforeInvoke?.(originalRequest);
        authorization = await options.authorizeRetry(detail);
      }
      if (authorization?.retryDeclined) throw new ShortPlanningRequestFailure(error.message, { ...detail, retryDeclined: true });
      if (!authorization) throw new ShortPlanningRequestFailure(error.message, detail);
      options.signal?.throwIfAborted();
      await jobOptions.beforeInvoke?.(originalRequest);
      const next = { ...originalIdentity, generationVariantId: `${originalIdentity.generationVariantId}:network-retry-${number + 1}`,
        planningRetryOf: rootKey, planningRetryNumber: number + 1 };
      await writeFile(resolve(projectRoot, `state/stage-jobs/${rootKey}/retry-${number + 1}.json`), JSON.stringify({
        rootJobKey: rootKey, jobKey: stageJobKey(next), originalAttemptId: root?.request?.attemptId ?? saved.request.attemptId,
        approvedAt: new Date().toISOString(), authorization,
      }, null, 2), { flag: "wx", mode: 0o600 });
      current = next;
    }
  }
}
