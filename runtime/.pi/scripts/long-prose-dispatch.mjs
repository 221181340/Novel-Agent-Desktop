import { createHash } from "node:crypto";
import { readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { readApprovedLongChapterOutline } from "./long-chapter-plan-contract.mjs";
import { assertNovelProseBatchChapter } from "./novel-prose-batch.mjs";
import { confirmNovelProseReview } from "./novel-prose-publication.mjs";
import { readNovelRevisionDraft, snapshotNovelProseRevision } from "./novel-prose-revision.mjs";
import { recoverAcceptedLongProseReview } from "./long-prose-review-replay.mjs";
import { canonicalStageJson, normalizedStageUsage, stageJobKey } from "./novel-stage-job.mjs";
import { confirmedLongChapterTarget } from "./long-prose-target.mjs";

export const LONG_PROSE_REVIEW_INSTRUCTION = "通读当前完整稿及已提供事实，检查影响主要情节、人物动机、用户硬性要求或跨章连续性的明确问题；可合理省略的小动作、轻微重复及措辞偏好只列建议。虚构规则以本书设定为准。局部修订后的复审优先核对上轮问题和修改影响，不重新开展全面润色。";
export const LONG_PROSE_DISPATCH_POLICY = "长篇 short-craft-v1 正文调度：当前章确需新生成时优先 run_long_prose_stage，由该入口完成原输入重读、Writer、原文保存、独立Editor和授权内采用；不要再逐项 prepare/generate/save/review，也不在外层重读整份Writer/Editor规则或重抄正文。已有准备、工作稿或结果未知的请求只能沿原ID恢复，不能换runId重写。已有稿仅需审查时用run_novel_prose_review。集中局部修订用revise_novel_prose(saveResult=true,previousReviewId=原reviewId)，让保存和独立复审在同一动作内完成；选区与权限仍按原合同。普通建议不触发修订或复审，不为虚构专名联网。成功采用后继续原Continuity inspect/commit，实际完成前不得推进下一章。";

/** Resolve routine parameters from the actual approved batch, never from a guessed target. */
export async function resolveLongProseStageArguments(options) {
	const required = ["runId", "isFinal", "expectedOutlineSha256", "targetChars"];
	const needsBatch = required.some(key => options[key] === undefined);
	const batch = needsBatch ? await describeLongProseBatchChapter(options) : null;
	const resolved = { ...(batch?.arguments ?? {}), ...Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)),
		reviewInstruction: options.reviewInstruction ?? LONG_PROSE_REVIEW_INSTRUCTION,
		targetScope: options.targetScope ?? "long-chapter" };
	if (options.targetChars === undefined && /^[a-zA-Z0-9_-]{1,120}$/u.test(resolved.runId ?? "")) {
		const runtime = resolveNovelRuntime(options);
		const action = await readProjectJson(runtime.project_directory, `state/stage-jobs/actions/${resolved.runId}/binding.json`, true);
		if (action) {
			const binding = action.binding;
			if (action.runId !== resolved.runId || !binding || action.bindingSha256 !== createHash("sha256").update(canonicalStageJson(binding)).digest("hex")
				|| binding.projectId !== runtime.project_id || binding.chapter !== resolved.chapter || binding.version !== (resolved.version ?? 1)
				|| binding.isFinal !== resolved.isFinal || binding.expectedOutlineSha256 !== resolved.expectedOutlineSha256
				|| !Number.isSafeInteger(binding.targetChars) || binding.targetChars < 1) throw new Error("existing prose parameter binding changed");
			resolved.targetChars = binding.targetChars;
		}
	}
	if (resolved.targetChars === undefined) {
		const runtime = resolveNovelRuntime(options);
		const brief = await readProjectJson(runtime.project_directory, "planning/creation-brief.json", true);
		resolved.targetChars = confirmedLongChapterTarget(brief, runtime.project_id)?.targetChars;
	}
	const missing = required.filter(key => resolved[key] === undefined);
	if (missing.length) throw new Error(`missing confirmed prose parameters: ${missing.join(", ")}; provide the confirmed values without inventing them`);
	return resolved;
}

async function readProjectText(root, path) {
	const base = await realpath(root), file = await realpath(resolve(base, path));
	const rel = relative(base, file);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("prose dispatch record escapes project");
	return readFile(file, "utf8");
}

async function readProjectJson(root, path, optional = false) {
	try { return JSON.parse(await readProjectText(root, path)); }
	catch (error) { if (optional && error.code === "ENOENT") return null; throw error; }
}

export async function readLongProsePreparationScope(options) {
	if (!/^[a-f0-9-]{36}$/u.test(options.preparationId ?? "")) throw new Error("invalid prose preparation ID");
	const runtime = resolveNovelRuntime(options);
	if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") return null;
	const prepared = await readProjectJson(runtime.project_directory, `state/prose-inputs/${options.preparationId}.json`);
	if (prepared.schemaVersion !== "novel-prose-input-v1" || prepared.projectId !== runtime.project_id || prepared.mode !== "long"
		|| prepared.longCreationProfile !== "short-craft-v1" || !Number.isSafeInteger(prepared.chapter) || prepared.chapter < 1
		|| !Number.isSafeInteger(prepared.version) || prepared.version < 1 || typeof prepared.isFinal !== "boolean") throw new Error("invalid long prose preparation scope");
	return { chapter: prepared.chapter, version: prepared.version, isFinal: prepared.isFinal };
}

/** Tie the low-level generation bridge to this preparation before adopting a review. */
export async function longProseGenerationBridge(options, generated) {
	const scope = await readLongProsePreparationScope(options);
	if (!scope) return null;
	const runtime = resolveNovelRuntime(options), root = runtime.project_directory;
	const prepared = await readProjectJson(root, `state/prose-inputs/${options.preparationId}.json`);
	const variant = options.generationVariantId ?? "default-v1";
	const variantHash = createHash("sha256").update(variant).digest("hex");
	const file = `state/prose-inputs/${options.preparationId}-dispatch-${variantHash}.json`;
	const binding = { projectId: runtime.project_id, preparationId: options.preparationId, ...scope, generationVariantId: variant,
		preparedSha256: createHash("sha256").update(JSON.stringify(prepared)).digest("hex") };
	let prior;
	try { prior = await readProjectJson(root, file); }
	catch (error) { if (error.code !== "ENOENT") throw error; }
	if (prior && (JSON.stringify(prior.binding) !== JSON.stringify(binding) || !/^[a-f0-9]{64}$/u.test(prior.sha256)
		|| !/^[a-f0-9-]{36}$/u.test(prior.attemptId))) throw new Error("prose generation bridge binding changed");
	if (!generated) return prior ?? null;
	if (generated.chapter !== scope.chapter || generated.version !== scope.version || generated.preparationId !== options.preparationId
		|| generated.status !== "working-draft" || !/^[a-f0-9]{64}$/u.test(generated.sha256) || !/^[a-f0-9-]{36}$/u.test(generated.attemptId)) throw new Error("invalid completed prose bridge");
	const value = { binding, sha256: generated.sha256, attemptId: generated.attemptId };
	if (prior) {
		if (JSON.stringify(prior) !== JSON.stringify(value)) throw new Error("prose generation bridge result changed");
		return prior;
	}
	const directory = await realpath(resolve(root, "state/prose-inputs"));
	const rel = relative(await realpath(root), directory);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("prose dispatch directory escapes project");
	try { await writeFile(resolve(root, file), JSON.stringify(value), { flag: "wx", mode: 0o600 }); }
	catch (error) { if (error.code !== "EEXIST" || JSON.stringify(await readProjectJson(root, file)) !== JSON.stringify(value)) throw error; }
	return value;
}

/** A legacy record call may resume real Editor work, but its handwritten verdict is never trusted. */
export async function readLongReviewResumeTarget(options) {
	options.signal?.throwIfAborted();
	if (!/^[a-f0-9-]{36}$/u.test(options.preparationId ?? "")) throw new Error("invalid review preparation ID");
	const runtime = resolveNovelRuntime(options);
	if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("long review recovery requires the fusion profile");
	const root = runtime.project_directory;
	const hash = value => createHash("sha256").update(value).digest("hex");
	const id = value => /^[a-f0-9-]{36}$/u.test(value ?? "");
	const prepared = await readProjectJson(root, `state/prose-revisions/review-input-${options.preparationId}.json`);
	if (prepared.schemaVersion !== "novel-prose-review-input-v1" || prepared.preparationId !== options.preparationId
		|| prepared.binding?.projectId !== runtime.project_id || prepared.binding.mode !== "long"
		|| !Number.isSafeInteger(prepared.binding.chapter) || prepared.binding.chapter < 1 || typeof prepared.binding.isFinal !== "boolean"
		|| !Number.isSafeInteger(prepared.binding.version) || prepared.binding.version < 0 || !/^[a-f0-9]{64}$/u.test(prepared.binding.sha256)
		|| prepared.fingerprint !== hash(JSON.stringify(prepared.binding))) throw new Error("review project binding mismatch");
	const target = { chapter: prepared.binding.chapter, isFinal: prepared.binding.isFinal };
	if (options.chapter !== undefined && options.chapter !== target.chapter || options.isFinal !== undefined && options.isFinal !== target.isFinal) throw new Error("review call scope changed");
	const draft = await readNovelRevisionDraft({ ...options, ...target });
	if (draft.draftVersion !== prepared.binding.version || draft.sha256 !== prepared.binding.sha256) throw new Error("review draft binding changed");
	let keys;
	try {
		const directory = await realpath(resolve(root, "state/stage-jobs")), rel = relative(await realpath(root), directory);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("review recovery jobs path escapes project");
		keys = await readdir(directory);
	} catch (error) { if (error.code !== "ENOENT") throw error; keys = []; }
	const candidates = [], otherPreparations = new Set();
	for (const key of keys) {
		if (!/^[a-f0-9]{64}$/u.test(key)) continue;
		const prefix = `state/stage-jobs/${key}`;
		const [identity, request] = await Promise.all([
			readProjectJson(root, `${prefix}/identity.json`, true), readProjectJson(root, `${prefix}/request.json`, true),
		]);
		const directlyBound = request?.request?.reviewPreparationId === options.preparationId;
		const sameSource = identity?.projectId === runtime.project_id && identity.domain === "long" && identity.stage === "review"
			&& identity.chapter === target.chapter && identity.inputFingerprint === prepared.fingerprint;
		if (!directlyBound && !sameSource) continue;
		if (!identity || !sameSource || stageJobKey(identity) !== key || !request
			|| !id(request.attemptId) || !id(request.artifactId) || request.requestSha256 !== hash(canonicalStageJson(request.request))) {
			throw new Error("existing review job identity or request binding changed");
		}
		if (!directlyBound) {
			otherPreparations.add(request.request.reviewPreparationId);
			continue;
		}
		const inputText = request.request.messages?.[0]?.content?.[0]?.text;
		const input = typeof inputText === "string" ? JSON.parse(inputText) : null;
		if (!input || typeof request.request.systemPrompt !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/u.test(identity.runId)
			|| typeof identity.generationVariantId !== "string" || !identity.generationVariantId || [...identity.generationVariantId].length > 120
			|| typeof input.reviewInstruction !== "string" || !input.reviewInstruction.trim() || [...input.reviewInstruction].length > 4000
			|| identity.instructionHash !== hash(input.reviewInstruction) || identity.policyVersion !== hash(request.request.systemPrompt)
			|| identity.templateHash !== hash(request.request.systemPrompt + "\n" + inputText)
			|| input.projectId !== runtime.project_id || input.chapter !== target.chapter || input.draft?.version !== prepared.binding.version
			|| typeof input.draft?.path !== "string" || input.draft.sha256 !== undefined && input.draft.sha256 !== prepared.binding.sha256
			|| input.sourceIdentity?.project_id !== runtime.project_id || input.sourceIdentity?.chapter !== target.chapter
			|| input.sourceIdentity?.source_artifact !== "chapter_draft" || input.sourceIdentity?.source_path !== input.draft.path
			|| hash(await readProjectText(root, input.draft.path)) !== prepared.binding.sha256) throw new Error("existing review request source or instruction changed");
		const scope = input.reviewScope;
		if (scope && !["full", "targeted-recheck"].includes(scope.mode)
			|| scope?.mode === "targeted-recheck" && (!id(scope.previousReviewId) || !id(scope.revisionId))) throw new Error("existing review recheck scope changed");
		const [status, response, result] = await Promise.all([
			readProjectJson(root, `${prefix}/status.json`, true), readProjectJson(root, `${prefix}/response.json`, true),
			readProjectJson(root, `${prefix}/result.json`, true),
		]);
		if (status && (status.status !== "started" || status.attemptId !== request.attemptId)
			|| response && (response.attemptId !== request.attemptId || !response.response || response.responseSha256 !== hash(canonicalStageJson(response.response)))
			|| result && (!response || result.resultSha256 !== hash(canonicalStageJson(result.result))
				|| result.result?.jobKey !== key || result.result.attemptId !== request.attemptId || result.result.reviewId !== request.artifactId
				|| result.result.version !== prepared.binding.version || result.result.sha256 !== prepared.binding.sha256)) throw new Error("existing review response or result binding changed");
		if (!response && !result) throw Object.assign(new Error(status
			? "existing review has an unknown outcome; resume the original request without another paid call"
			: "existing review request has no saved response; resume its original stage job"), { code: status ? "UNKNOWN_OUTCOME" : "REVIEW_RECOVERY_ONLY", attemptId: request.attemptId });
		if (!result && response.response.stopReason === "error" && /\b429\b/u.test(response.response.errorMessage ?? "")
			&& !(response.response.content ?? []).some(block => block.type !== "text" || block.text?.trim())
			&& normalizedStageUsage(response.response).status === "unknown") throw Object.assign(new Error("rate-limited review requires an explicit retry of its original call"), { code: "REVIEW_RECOVERY_ONLY", attemptId: request.attemptId });
		candidates.push({ jobKey: key, parameters: { ...target, runId: identity.runId, generationVariantId: identity.generationVariantId, reviewInstruction: input.reviewInstruction,
			...(scope?.mode === "targeted-recheck" ? { previousReviewId: scope.previousReviewId, revisionId: scope.revisionId } : {}) } });
	}
	if (candidates.length > 1) throw new Error("ambiguous existing review jobs; resume the original stage job without a new paid call");
	if (!candidates.length && otherPreparations.size) throw Object.assign(new Error("existing review uses another preparation; resume its original preparationId without a new paid call"), { code: "REVIEW_PREPARATION_MISMATCH" });
	const resumed = { ...(candidates[0]?.parameters ?? { ...target, reviewInstruction: options.reviewInstruction ?? LONG_PROSE_REVIEW_INSTRUCTION,
		runId: options.runId, generationVariantId: options.generationVariantId, previousReviewId: options.previousReviewId, revisionId: options.revisionId }),
		preparationId: options.preparationId };
	if (candidates.length && !candidates[0].parameters.previousReviewId) {
		resumed.previousReviewId = undefined;
		resumed.revisionId = undefined;
	}
	// Adoption can legitimately precede a Continuity update. Only proven accepted
	// independent work may bypass the now-changed upstream snapshot, never a pass
	// supplied by the outer controller or a different current draft.
	if (candidates.length) {
		const replayed = await recoverAcceptedLongProseReview({ ...options, ...resumed });
		if (replayed) {
			if (replayed.jobKey !== candidates[0].jobKey) throw new Error("accepted review belongs to another preparation's stage job");
			return { ...resumed, replayed };
		}
	}
	options.signal?.throwIfAborted();
	const current = await snapshotNovelProseRevision({ ...options, ...target });
	const binding = { projectId: current.draft.runtime.project_id, mode: current.draft.runtime.story_mode,
		...target, version: current.draft.draftVersion, sha256: current.draft.sha256,
		inputs: current.upstream.inputs.map(({ content, ...input }) => input), profile: current.profile };
	if (hash(JSON.stringify(binding)) !== prepared.fingerprint) throw new Error("review source or upstream changed");
	return resumed;
}

/** Supplies references, never a new authorization or an invented length target. */
export async function describeLongProseBatchChapter(options) {
	const runtime = resolveNovelRuntime(options);
	if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") return null;
	const batch = await assertNovelProseBatchChapter(options);
	if (!batch) return null;
	const plan = await readApprovedLongChapterOutline({ projectDirectory: runtime.project_directory, chapter: options.chapter });
	if (!plan || plan.invalidation) return null;
	const runId = `batch-prose-${createHash("sha256").update(JSON.stringify({ batchId: batch.batchId, bindingSha256: batch.bindingSha256, chapter: options.chapter })).digest("hex").slice(0, 40)}`;
	const briefTarget = Number.isSafeInteger(plan.sidecar.targetChars) && plan.sidecar.targetChars > 0 ? null
		: confirmedLongChapterTarget(await readProjectJson(runtime.project_directory, "planning/creation-brief.json", true), runtime.project_id);
	const args = { projectId: runtime.project_id, chapter: options.chapter, version: 1,
		isFinal: plan.outline.isStoryFinal, targetScope: "long-chapter", runId,
		expectedOutlineSha256: plan.outlineSha256, reviewInstruction: LONG_PROSE_REVIEW_INSTRUCTION,
		...(Number.isSafeInteger(plan.sidecar.targetChars) && plan.sidecar.targetChars > 0 ? { targetChars: plan.sidecar.targetChars }
			: briefTarget ? { targetChars: briefTarget.targetChars } : {}) };
	return { preferredTool: "run_long_prose_stage", arguments: args, outlinePath: plan.outlinePath,
		...(briefTarget ? { targetCharsSource: { path: "planning/creation-brief.json", ...briefTarget } } : {}),
		instruction: `${LONG_PROSE_DISPATCH_POLICY}${args.targetChars ? "直接沿用所附参数；已经启动的动作沿原runId恢复。" : "targetChars沿用用户已确认目标；本回执不另定篇幅。"}` };
}

/** Delegates adoption to the existing source/version/approval contract. */
export async function adoptLongProseReviewWhenAuthorized(options, reviewed) {
	options.signal?.throwIfAborted();
	if (reviewed.reviewStatus !== "pass" || reviewed.blockingRisks.length || reviewed.issues.length) {
		return { ...reviewed, automaticallyConfirmed: false, readyForUserConfirmation: false };
	}
	const runtime = resolveNovelRuntime(options);
	if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") return reviewed;
	const manifest = JSON.parse(await readFile(resolve(runtime.project_directory, "project.json"), "utf8"));
	const batch = await assertNovelProseBatchChapter({ ...options, allowDelivered: true });
	if (manifest.prose_confirmation_mode !== "auto" && !batch) {
		return { ...reviewed, automaticallyConfirmed: false, readyForUserConfirmation: true };
	}
	const confirmation = await confirmNovelProseReview({ ...options, reviewId: reviewed.reviewId }, async () => {
		throw new Error("automatic prose confirmation authorization changed");
	});
	return { ...reviewed, automaticallyConfirmed: confirmation.accepted === true,
		readyForUserConfirmation: !confirmation.accepted, confirmation };
}
