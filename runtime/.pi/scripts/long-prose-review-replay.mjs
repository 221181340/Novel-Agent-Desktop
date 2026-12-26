import { createHash } from "node:crypto";
import { readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { confirmNovelProseReview } from "./novel-prose-publication.mjs";
import { canonicalStageJson, stageJobKey } from "./novel-stage-job.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const id = value => /^[a-f0-9-]{36}$/u.test(value ?? "");

async function readBound(root, path, optional = false) {
	try {
		const target = await realpath(resolve(root, path)), rel = relative(root, target);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("accepted review replay path escapes project");
		return await readFile(target, "utf8");
	} catch (error) { if (optional && error.code === "ENOENT") return null; throw error; }
}
async function json(root, path, optional = false) {
	const text = await readBound(root, path, optional);
	return text === null ? null : JSON.parse(text);
}

/** Replay only an already adopted result from this independent review call.
 * Continuity can legitimately advance after adoption, so this admission occurs
 * before preparation. It never creates a request, revises prose or updates facts. */
export async function recoverAcceptedLongProseReview(options) {
	options.signal?.throwIfAborted();
	if (!/^[a-zA-Z0-9_-]{1,120}$/u.test(options.runId ?? "")) throw new Error("stable review runId required");
	if (!Number.isSafeInteger(options.chapter) || options.chapter < 1 || typeof options.isFinal !== "boolean"
		|| typeof options.reviewInstruction !== "string" || !options.reviewInstruction.trim()) throw new Error("review replay call binding required");
	const runtime = resolveNovelRuntime(options);
	if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") return null;
	const root = await realpath(runtime.project_directory);
	const manifest = await json(root, "project.json");
	if (!manifest.prose_chapters?.[String(options.chapter)]?.acceptedReviewId) return null;
	const pointer = await readCommittedProsePointer(root, "long", options.chapter);
	if (!pointer?.acceptedReviewId) return null;
	if (!id(pointer.acceptedReviewId)) throw new Error("accepted review replay has an invalid review ID");
	if (pointer.reviewStatus !== "reviewed" || pointer.exportStatus !== "accepted") return null;
	const reviewPath = `state/prose-revisions/review-${pointer.acceptedReviewId}.json`;
	const reviewText = await readBound(root, reviewPath);
	const review = JSON.parse(reviewText), artifactSha256 = hash(reviewText);
	if (pointer.reviewPath !== reviewPath || pointer.reviewSha256 !== artifactSha256
		|| review.schemaVersion !== "novel-prose-review-v2" || review.reviewId !== pointer.acceptedReviewId
		|| review.binding?.projectId !== runtime.project_id || review.binding.mode !== "long" || review.binding.chapter !== options.chapter
		|| review.fingerprint !== hash(JSON.stringify(review.binding)) || review.binding.version !== pointer.version
		|| review.binding.sha256 !== pointer.sha256 || pointer.isFinal !== review.binding.isFinal) throw new Error("accepted review replay binding or artifact hash changed");
	if (review.binding.isFinal !== options.isFinal) return null;
	const boundDraft = await readBound(root, review.draftPath);
	if (hash(boundDraft) !== review.binding.sha256) throw new Error("accepted review replay draft hash changed");
	if (!id(review.preparationId)) throw new Error("accepted review replay preparation ID changed");
	const preparation = await json(root, `state/prose-revisions/review-input-${review.preparationId}.json`);
	if (preparation.fingerprint !== review.fingerprint
		|| canonicalStageJson(preparation.binding) !== canonicalStageJson(review.binding)) throw new Error("accepted review replay preparation changed");
	let jobs;
	try {
		const directory = await realpath(resolve(root, "state/stage-jobs")), rel = relative(root, directory);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("accepted review replay jobs path escapes project");
		jobs = await readdir(directory);
	} catch (error) { if (error.code === "ENOENT") return null; throw error; }
	for (const key of jobs) {
		if (!/^[a-f0-9]{64}$/u.test(key)) continue;
		const prefix = `state/stage-jobs/${key}`;
		const request = await json(root, `${prefix}/request.json`, true);
		const savedResult = await json(root, `${prefix}/result.json`, true);
		if (request?.artifactId !== review.reviewId && savedResult?.result?.reviewId !== review.reviewId) continue;
		const identity = await json(root, `${prefix}/identity.json`);
		const response = await json(root, `${prefix}/response.json`);
		const result = savedResult?.result;
		if (!request || !result || stageJobKey(identity) !== key
			|| identity.projectId !== runtime.project_id || identity.domain !== "long" || identity.chapter !== options.chapter || identity.stage !== "review"
			|| identity.inputFingerprint !== review.fingerprint || request.artifactId !== review.reviewId || !id(request.attemptId)
			|| request.requestSha256 !== hash(canonicalStageJson(request.request)) || request.request?.reviewPreparationId !== review.preparationId
			|| savedResult.resultSha256 !== hash(canonicalStageJson(result)) || result.reviewId !== review.reviewId
			|| result.jobKey !== key || result.attemptId !== request.attemptId || result.reviewPath !== reviewPath || result.artifactSha256 !== artifactSha256
			|| result.version !== pointer.version || result.sha256 !== pointer.sha256
			|| response.attemptId !== request.attemptId || response.responseSha256 !== hash(canonicalStageJson(response.response))
			|| response.response?.stopReason !== "stop") throw new Error("accepted independent review provenance changed");
		const input = JSON.parse(request.request.messages[0].content[0].text);
		if (input.projectId !== runtime.project_id || input.chapter !== options.chapter
			|| input.draft?.version !== review.binding.version || input.draft?.path !== review.draftPath
			|| input.draft?.sha256 !== undefined && input.draft.sha256 !== review.binding.sha256
			|| input.sourceIdentity?.project_id !== runtime.project_id || input.sourceIdentity?.chapter !== options.chapter
			|| input.sourceIdentity?.source_artifact !== "chapter_draft" || input.sourceIdentity?.source_path !== review.draftPath
			|| identity.instructionHash !== hash(input.reviewInstruction)) throw new Error("accepted review request binding changed");
		if (identity.runId !== options.runId || identity.generationVariantId !== (options.generationVariantId ?? "default-v1")
			|| input.reviewInstruction !== options.reviewInstruction) continue;
		const scope = input.reviewScope;
		if (scope && !["full", "targeted-recheck"].includes(scope.mode)) throw new Error("accepted review scope changed");
		if (scope?.mode === "targeted-recheck" && (scope.previousReviewId !== options.previousReviewId || scope.revisionId !== options.revisionId)) continue;
		if (result.reviewStatus !== "pass" || !Array.isArray(result.issues) || result.issues.length
			|| !Array.isArray(result.blockingRisks) || result.blockingRisks.length
			|| !Array.isArray(review.blockingRisks) || review.blockingRisks.length) throw new Error("accepted review result is not a completed pass");
		options.signal?.throwIfAborted();
		const confirmation = await confirmNovelProseReview({ ...options, reviewId: review.reviewId }, async () => false,
			async () => { throw new Error("accepted review replay cannot create a new adoption"); });
		if (!confirmation.accepted || !confirmation.idempotent) throw new Error("accepted review replay is no longer current");
		return { ...result, runId: options.runId, chapter: options.chapter, reused: true, confirmation,
			automaticallyConfirmed: true, readyForUserConfirmation: false, continuityUpdated: false };
	}
	return null;
}
