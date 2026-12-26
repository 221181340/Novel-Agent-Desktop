import { createHash } from "node:crypto";
import { readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { canonicalStageJson, isRetryableNovelStageRejection, stageJobKey } from "./novel-stage-job.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");

async function load(root, path) {
	try {
		const target = await realpath(resolve(root, path)), rel = relative(await realpath(root), target);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("review job recovery path escapes project");
		return JSON.parse(await readFile(target, "utf8"));
	} catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

/** Changing the local policy is not permission for a second paid request for
 * the same review. Reuse old immutable requests; unresolved remote outcomes
 * continue to block. A caller's explicit generation variant is a new job. */
export async function recoverExistingReviewJob(root, identity, expectedScope = { mode: "full" }, { allowLegacyProjectRunIdRecovery = false } = {}) {
	const exactKey = stageJobKey(identity);
	if (await load(root, `state/stage-jobs/${exactKey}/request.json`)) return null;
	let keys;
	try { keys = await readdir(resolve(root, "state/stage-jobs")); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
	const candidates = [];
	const logicalFields = ["projectId", "domain", "chapter", "stage", "inputFingerprint", "generationVariantId"];
	for (const key of keys) {
		if (!/^[a-f0-9]{64}$/u.test(key)) continue;
		const prefix = `state/stage-jobs/${key}`;
		const savedIdentity = await load(root, `${prefix}/identity.json`);
		if (!savedIdentity || logicalFields.some(field => savedIdentity[field] !== identity[field])) continue;
		// Only the tool's implicit default may bridge the historical project ID.
		// An explicit run ID never authorizes arbitrary cross-run reuse.
		if (savedIdentity.runId !== identity.runId
			&& !(allowLegacyProjectRunIdRecovery && savedIdentity.runId === `project-${identity.projectId}`)) continue;
		if (stageJobKey(savedIdentity) !== key) throw new Error("existing review job identity hash mismatch");
		const request = await load(root, `${prefix}/request.json`);
		const status = await load(root, `${prefix}/status.json`);
		if (!request) {
			if (status) throw Object.assign(new Error("existing review has an unknown outcome; a policy change cannot restart it"), { code: "UNKNOWN_OUTCOME" });
			continue;
		}
		if (request.requestSha256 !== hash(canonicalStageJson(request.request))) throw new Error("existing review request hash mismatch");
		const response = await load(root, `${prefix}/response.json`);
		const result = await load(root, `${prefix}/result.json`);
		if (response && (response.attemptId !== request.attemptId || response.responseSha256 !== hash(canonicalStageJson(response.response)))) {
			throw new Error("existing review response hash mismatch");
		}
		if (result && result.resultSha256 !== hash(canonicalStageJson(result.result))) throw new Error("existing review result hash mismatch");
		if (status && !response && !result) {
			throw Object.assign(new Error(`existing review has an unknown outcome; preserve attempt ${request.attemptId} before applying a new policy`), { code: "UNKNOWN_OUTCOME", attemptId: request.attemptId });
		}
		if (!result && isRetryableNovelStageRejection(response?.response)) continue;
		const inputText = request.request.messages?.[0]?.content?.[0]?.text;
		const priorScope = inputText ? JSON.parse(inputText).reviewScope : null;
		const scopeCompatible = priorScope?.mode !== "targeted-recheck" || expectedScope.mode === "targeted-recheck"
			&& priorScope.previousReviewId === expectedScope.previousReviewId && priorScope.revisionId === expectedScope.revisionId;
		if (scopeCompatible && savedIdentity.instructionHash === identity.instructionHash && (response || result)) candidates.push({ identity: savedIdentity, request: request.request, attemptId: request.attemptId,
			createdAt: request.createdAt, jobKey: key, hasResult: Boolean(result) });
	}
	if (!candidates.length) return null;
	// Historical duplicate completed jobs are not an excuse to create another.
	// Prefer an already finalized artifact, then the latest recorded request.
	candidates.sort((a, b) => Number(b.hasResult) - Number(a.hasResult) || b.createdAt.localeCompare(a.createdAt));
	return candidates[0];
}
