import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { prepareNovelProseReview, recordNovelProseReview } from "./novel-prose-publication.mjs";
import { novelProseModelBudget } from "./novel-prose-runtime.mjs";
import { canonicalStageJson, runNovelStageJob, stageJobKey } from "./novel-stage-job.mjs";
import { NovelStageRequestFailure, runRecoverableNovelStageJob } from "./novel-stage-request-recovery.mjs";
import { readShortReviewPolicies, renderShortEditorContext, shortReviewResourcesMatch, projectShortReviewFacts } from "./short-editor-context.mjs";
import { bindShortReviewJob, normalizeShortReviewFormat, readCompletedShortReview, SHORT_EDITOR_CONTRACT, SHORT_REVIEW_OUTPUT_CONTRACT, validateShortReviewResult } from "./short-review-contract.mjs";
import { readShortReviewFollowup } from "./short-review-followup.mjs";
import { parseNovelReviewJson } from "./novel-review-json.mjs";
import { SHORT_INITIAL_REVIEW_SCOPE, SHORT_FOLLOWUP_REVIEW_SCOPE } from "./short-correction-policy.mjs";
import { findCompletedShortReview, ShortReviewResponseRepairError } from "./short-review-recovery.mjs";
export { ShortReviewResponseRepairError } from "./short-review-recovery.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");

export function shortReviewRecoveryReceipt(error) {
	if (error instanceof NovelStageRequestFailure && error.code !== "UNKNOWN_OUTCOME") return error.receipt;
	if (!(error instanceof ShortReviewResponseRepairError)) throw error;
	return { status: "response-requires-repair", code: "SHORT_REVIEW_RESPONSE_REQUIRES_REPAIR",
		jobKey: error.jobKey, responsePath: error.responsePath, preparationId: error.preparationId,
		recoveryTool: "run_short_prose_review", modelCallRequired: false, reviewResponseText: error.reviewResponseText,
		automaticRecovery: error.automaticRecovery, message: error.message };
}

function isReviewFormatError(error) {
	return error instanceof SyntaxError || error instanceof Error && /^(?:invalid short review |contradictory short review|invalid or unbound short review advisory evidence|unbound short review advisory evidence|short review evidence is outside current draft)/u.test(error.message);
}

async function finalizeShortReview(options, prepared, policies, { response, request: jobRequest, artifactId, createdAt, validated }) {
	options.signal?.throwIfAborted();
	const text = (response.content ?? []).filter(part => part.type === "text").map(part => part.text).join("\n");
	if (response.stopReason !== "stop" || !text.trim()) throw new Error("short review response incomplete");
	const parsed = parseNovelReviewJson(text);
	const value = normalizeShortReviewFormat(parsed.value, prepared.draft.text, options.evidenceRepairs);
	if (canonicalStageJson(await readShortReviewPolicies(options)) !== canonicalStageJson(policies)) throw new Error("short review policy changed during generation");
	const advisory = normalizeShortReviewAdvisory(value.advisory, prepared.draft.text);
	const verdict = validateShortReviewResult({ ...value, advisory }, prepared.draft.text);
	const record = await recordNovelProseReview({ ...options, preparationId: jobRequest.preparationId, reviewId: artifactId, createdAt,
		...verdict, ...(parsed.repair ? { responseRepairJson: parsed.repair.repairedText } : {}),
		reviewText: value.reviewText, blockingRisks: value.blockingRisks, advisory });
	await validated();
	return { ...record, preparationId: jobRequest.preparationId, reviewText: value.reviewText, blockingRisks: value.blockingRisks, advisory };
}

/** Recover the already-completed response; this entry has no provider callback. */
export async function recoverShortProseReview(options) {
	options.signal?.throwIfAborted();
	const runtime = resolveNovelRuntime(options);
	if (runtime.story_mode !== "short" || !runtime.runtime_ready) throw new Error("short review requires a ready short runtime");
	const root = runtime.project_directory;
	const saved = await readCompletedShortReview(root, options.recoverPreparationId);
	if (saved.prepared.binding.projectId !== runtime.project_id || saved.prepared.binding.chapter !== options.chapter
		|| saved.prepared.binding.isFinal !== options.isFinal) throw new Error("short review recovery scope mismatch");
	const prepared = await prepareNovelProseReview({ ...options, preparationId: options.recoverPreparationId });
	const policies = await readShortReviewPolicies(options);
	const result = await runNovelStageJob({ projectRoot: root, identity: saved.identity, request: saved.requestRecord.request,
		beforeInvoke: () => { throw new Error("short review recovery requires an already completed response; no model request allowed"); },
		invoke: () => { throw new Error("short review recovery cannot call a model"); },
		validateResult: async result => {
			if (hash(await readFile(resolve(root, result.reviewPath), "utf8")) !== result.artifactSha256) throw new Error("saved short review changed");
		},
		finalize: result => finalizeShortReview(options, prepared, policies, result),
	}).catch(error => {
		if (!isReviewFormatError(error)) throw error;
		throw new ShortReviewResponseRepairError(error.message, saved.provenance.jobKey, options.recoverPreparationId,
			saved.responseRecord.response.content.filter(part => part.type === "text").map(part => part.text).join("\n"));
	});
	// Completed paid responses may predate the receipt field. Bind recovery to
	// the validated original request without rewriting or purchasing that response.
	return { ...result, preparationId: saved.requestRecord.request.preparationId };
}

export function normalizeShortReviewAdvisory(advisory, draft) {
	if (!Array.isArray(advisory) || advisory.length > 50) throw new Error("invalid short review advisory");
	return advisory.map((item, index) => {
		if (typeof item === "string") return item;
		// A description-only advisory carries the same text as a string advisory.
		// Do not discard extra fields or bypass validation of supplied evidence.
		if (item && typeof item === "object" && !Array.isArray(item)
			&& Object.keys(item).length === 1 && typeof item.description === "string" && item.description.trim()) return item.description;
		const point = typeof item?.point === "string" ? item.point
			: typeof item?.description === "string" ? (typeof item.kind === "string" ? `${item.kind}：${item.description}` : item.description) : null;
		if (!item || typeof item !== "object" || Array.isArray(item)
			|| Object.keys(item).some(key => !(typeof item.point === "string" ? ["point", "evidence"] : ["kind", "description", "evidence"]).includes(key))
			|| item.kind !== undefined && typeof item.kind !== "string"
			|| !point?.trim()
			|| typeof item.evidence !== "string" || !item.evidence.trim()) {
			throw new Error(`invalid or unbound short review advisory evidence: advisory.${index}`);
		}
		// A reviewer may add a quotation mark around a mid-dialogue excerpt.
		// Only that display punctuation may differ; all quoted words remain exact.
		const quotedText = item.evidence.replace(/^[“”"「」]|[“”"「」]$/gu, "");
		if (!draft.includes(item.evidence) && (!quotedText.trim() || !draft.includes(quotedText))) throw new Error(`unbound short review advisory evidence: advisory.${index}.evidence`);
		return `${point}\n原文：${item.evidence}`;
	});
}

/** Full short Editor, including projects with expression learning disabled. */
export async function runShortProseReview(options, complete) {
	options.signal?.throwIfAborted();
	if (options.evidenceRepairs !== undefined) throw new Error("evidence repairs require recovery of the original completed review, not another model request");
	const runtime = resolveNovelRuntime(options);
	if (runtime.story_mode !== "short" || !runtime.runtime_ready) throw new Error("short review requires a ready short runtime");
	if (typeof complete !== "function" || typeof options.reviewInstruction !== "string" || !options.reviewInstruction.trim()
		|| options.reviewInstruction.length > 4000) throw new Error("bounded review instruction and completion callback required");
	const prepared = await prepareNovelProseReview(options);
	const learning = prepared.expressionLearning;
	const root = runtime.project_directory;
	const bound = JSON.parse(await readFile(resolve(root, `state/prose-revisions/review-input-${prepared.preparationId}.json`), "utf8"));
	// A completed response that failed serialization still belongs to this draft.
	// Recover it before considering a new instruction, run ID or review variant.
	const unfinished = await findCompletedShortReview(root, bound.binding, { unrecordedOnly: true });
	if (unfinished) return { ...await recoverShortProseReview({ ...options, recoverPreparationId: unfinished.prepared.preparationId }), reused: true };
	const policies = await readShortReviewPolicies(options);
	const policyBindings = policies.map(({ content, ...binding }) => binding);
	const followup = await readShortReviewFollowup({ projectDirectory: root, projectId: runtime.project_id, chapter: options.chapter,
		draft: prepared.draft, inputs: bound.binding.inputs, reviewResources: policyBindings });
	// A current independent verdict already fulfils this version's review. A
	// changed outer instruction alone must not buy the same Editor again.
	if ((options.generationVariantId ?? "default-v1") === "default-v1") {
		const names = await readdir(resolve(root, "state/prose-revisions"));
		const candidates = [];
		for (const name of names.filter(name => /^review-[a-f0-9-]{36}\.json$/u.test(name))) {
			const value = JSON.parse(await readFile(resolve(root, `state/prose-revisions/${name}`), "utf8"));
			if (value.shortEditorContract === SHORT_EDITOR_CONTRACT && value.fingerprint === bound.fingerprint
				&& canonicalStageJson(value.binding) === canonicalStageJson(bound.binding)
				&& shortReviewResourcesMatch(value.reviewResources, policies)) candidates.push(value);
		}
		const current = candidates.sort((a,b) => b.createdAt.localeCompare(a.createdAt))[0];
		if (current) return { ...await recoverShortProseReview({ ...options, recoverPreparationId: current.preparationId }), reused: true };
	}
	const reviewScope = followup && !followup.upstreamChanged ? "targeted-recheck" : "full";
	const reviewScopeInstructions = reviewScope === "targeted-recheck" ? SHORT_FOLLOWUP_REVIEW_SCOPE : SHORT_INITIAL_REVIEW_SCOPE;
	const prompt = JSON.stringify({ chapter: options.chapter, isFinal: options.isFinal, draft: prepared.draft.text,
		facts: projectShortReviewFacts(prepared.facts), sourceFingerprint: bound.fingerprint, reviewInstruction: options.reviewInstruction,
		reviewPhase: followup ? "followup" : "complete-initial-review", reviewScope, reviewScopeInstructions,
		...(followup ? { followup } : {}), outputContract: SHORT_REVIEW_OUTPUT_CONTRACT });
	const request = { preparationId: prepared.preparationId,
		systemPrompt: `${prepared.policy}\n\n${renderShortEditorContext(policies)}\n输出合同规定保存格式。审查范围以本次reviewScopeInstructions为准。\n${reviewScopeInstructions}`,
		messages: [{ role: "user", content: [{ type: "text", text: prompt },
			...(learning?.text ? [{ type: "text", text: learning.text }] : [])], timestamp: Date.now() }] };
	const budget = novelProseModelBudget(options.capacity, request.systemPrompt + prompt + (learning?.text ?? ""));
	const identity = { runId: options.runId ?? `short-review-${options.chapter}-${prepared.draft.sha256.slice(0, 16)}`,
		projectId: runtime.project_id, domain: "short", chapter: options.chapter, stage: "review",
		logicalJobId: `short-review-${options.chapter}`, inputFingerprint: hash(canonicalStageJson({ binding: bound.binding, learning: learning?.receipt ?? null, policyBindings, ...(followup ? { followup } : {}) })),
		instructionHash: hash(options.reviewInstruction), policyVersion: hash(request.systemPrompt), schemaVersion: "short-review-worker-v2",
		templateHash: hash(canonicalStageJson({ systemPrompt: request.systemPrompt, content: request.messages[0].content })),
		generationVariantId: options.generationVariantId ?? "default-v1",
		modelConfig: options.resolveModelOptions?.(budget).receipt ?? { model: options.model, thinkingLevel: options.thinkingLevel ?? "off", capacity: options.capacity } };
	return runRecoverableNovelStageJob({ projectRoot: root, identity, request, signal: options.signal, authorizeRetry: options.authorizeRetry, beforeResultSave: options.beforeResultSave,
		beforeInvoke: async (jobRequest, job) => {
			options.signal?.throwIfAborted();
			await prepareNovelProseReview({ ...options, preparationId: jobRequest.preparationId });
			if (canonicalStageJson(await readShortReviewPolicies(options)) !== canonicalStageJson(policies)) throw new Error("short review policy changed before invocation");
			await bindShortReviewJob(root, jobRequest.preparationId, job);
		},
		invoke: jobRequest => complete({ systemPrompt: jobRequest.systemPrompt, messages: jobRequest.messages }, budget),
		validateResult: async result => {
			const text = await readFile(resolve(root, result.reviewPath), "utf8");
			if (hash(text) !== result.artifactSha256) throw new Error("saved short review changed");
		},
		finalize: result => finalizeShortReview(options, prepared, policies, result),
	}).catch(async error => {
		if (!isReviewFormatError(error)) throw error;
		const jobKey = error.jobKey ?? stageJobKey(identity);
		let saved, savedRequest;
		try {
			saved = JSON.parse(await readFile(resolve(root, `state/stage-jobs/${jobKey}/response.json`), "utf8"));
			savedRequest = JSON.parse(await readFile(resolve(root, `state/stage-jobs/${jobKey}/request.json`), "utf8"));
		}
		catch { throw error; }
		// Only a fully returned response is repairable; pending/truncated calls keep their original failure.
		if (saved.response?.stopReason !== "stop") throw error;
		throw new ShortReviewResponseRepairError(error.message, jobKey, savedRequest.request.preparationId,
			saved.response.content.filter(part => part.type === "text").map(part => part.text).join("\n"));
	});
}
