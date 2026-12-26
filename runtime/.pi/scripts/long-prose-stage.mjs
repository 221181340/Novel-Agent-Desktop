import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { saveArtifact } from "../extensions/novel-project.ts";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { prepareNovelProseInput, generateNovelProse } from "./novel-prose-runtime.mjs";
import { confirmNovelProseReview, prepareNovelProseReview } from "./novel-prose-publication.mjs";
import { runNovelProseReview } from "./novel-prose-review-worker.mjs";
import { canonicalStageJson } from "./novel-stage-job.mjs";
import { withNovelProcessLock } from "./novel-process-lock.mjs";
import { readNovelRevisionDraft } from "./novel-prose-revision.mjs";
import { assertNovelTaskModel } from "./novel-task-model-lock.mjs";
import { adoptLongProseReviewWhenAuthorized } from "./long-prose-dispatch.mjs";
import { prepareAcceptedLongContinuity } from "./long-continuity-handoff.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
async function load(path) {
	try { return JSON.parse(await readFile(path, "utf8")); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

export async function appendLongProseClientEvent({ workspaceRoot, projectId, runId, chapter, phase, at = new Date().toISOString(), detail = {} }) {
	if (!/^[a-zA-Z0-9_-]{1,120}$/u.test(runId ?? "")) throw new Error("stable prose runId required");
	if (!["clicked", "final-display"].includes(phase)) throw new Error("unsupported client prose phase");
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
	const root = await realpath(runtime.project_directory);
	const folder = resolve(root, "state/stage-jobs/actions", runId);
	for (const path of [resolve(root, "state"), resolve(root, "state/stage-jobs"), resolve(root, "state/stage-jobs/actions"), folder]) {
		await mkdir(path, { recursive: true });
		const rel = relative(root, await realpath(path));
		if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("prose client event path escapes project");
	}
	const event = { runId, projectId: runtime.project_id, chapter, phase, at, ...detail, timingScope: detail.timingScope ?? "client" };
	await appendFile(resolve(folder, "client-events.jsonl"), `${JSON.stringify(event)}\n`, { mode: 0o600 });
	return event;
}

/** A deterministic caller of existing stages, not a second approval/workflow state machine.
 * runId is stable across reconnects. StageJob owns every remote attempt and recovery. */
export async function runLongProseStage(options, complete) {
	options.signal?.throwIfAborted();
	if (!/^[a-zA-Z0-9_-]{1,120}$/u.test(options.runId ?? "")) throw new Error("stable prose runId required");
	if (typeof options.reviewInstruction !== "string" || !options.reviewInstruction.trim() || [...options.reviewInstruction].length > 4000) throw new Error("review instruction required");
	const validTargetScopes = new Set(["independent-sample", "long-chapter"]);
	if (options.targetScope !== undefined && !validTargetScopes.has(options.targetScope)) throw new Error("invalid targetScope");
	if (options.targetScope === "independent-sample" && options.chapter !== 1) throw new Error("independent-sample targetScope is only valid for chapter 1");
	const runtime = resolveNovelRuntime(options);
	if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") {
		throw new Error("long prose stage requires a ready new long fusion project");
	}
	const root = await realpath(runtime.project_directory);
	await assertNovelTaskModel({ projectDirectory: root, projectId: runtime.project_id, model: options.model });
	const folder = resolve(root, "state/stage-jobs/actions", options.runId);
	for (const path of [resolve(root, "state"), resolve(root, "state/stage-jobs"), resolve(root, "state/stage-jobs/actions"), folder]) {
		await mkdir(path, { recursive: true });
		const rel = relative(root, await realpath(path));
		if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("prose action path escapes project");
	}
	return withNovelProcessLock(folder, async () => {
		options.signal?.throwIfAborted();
		let action = await load(resolve(folder, "binding.json"));
		const existingTargetScope = action?.binding?.targetScope;
		if (existingTargetScope !== undefined && !validTargetScopes.has(existingTargetScope)) throw new Error("prose run binding has invalid targetScope");
		if (!action && options.targetScope === undefined) throw new Error("targetScope required for new prose runs");
		if (action && existingTargetScope !== undefined && options.targetScope === undefined) throw new Error("targetScope required to resume scoped prose run");
		const legacyBinding = action && existingTargetScope === undefined && options.targetScope === undefined;
		const targetScope = options.targetScope ?? existingTargetScope;
		const binding = { projectId: runtime.project_id, chapter: options.chapter, version: options.version ?? 1, isFinal: options.isFinal,
			expectedOutlineSha256: options.expectedOutlineSha256, targetChars: options.targetChars,
			...(legacyBinding ? {} : { targetScope }), reviewInstruction: options.reviewInstruction, expressionNeeds: options.expressionNeeds ?? [],
			model: options.model, thinkingLevel: options.thinkingLevel, capacity: options.capacity,
			modelConfigs: options.modelConfigs, generationVariantId: options.generationVariantId ?? "default-v1" };
		const bindingSha256 = hash(canonicalStageJson(binding));
		if (!action) {
			let existingDraft = null;
			try { existingDraft = await readNovelRevisionDraft(options); }
			catch (error) { if (error.message !== "saved draft required for revision") throw error; }
			if (existingDraft && existingDraft.draftVersion >= (options.version ?? 1)) throw new Error("existing saved prose requires review or revision; do not start a new Writer action");
			let names = [];
			try { names = await readdir(resolve(root, "state/prose-inputs")); }
			catch (error) { if (error.code !== "ENOENT") throw error; }
			for (const name of names.filter(name => /^[a-f0-9-]{36}\.json$/u.test(name))) {
				const preparedPath = await realpath(resolve(root, "state/prose-inputs", name));
				const rel = relative(root, preparedPath);
				if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("prose preparation path escapes project");
				const prepared = await load(preparedPath);
				if (prepared?.projectId === runtime.project_id && prepared.mode === "long" && prepared.chapter === options.chapter
					&& prepared.version === (options.version ?? 1)) throw new Error(`existing prose preparation ${name.slice(0, -5)} must be recovered with its original action; do not change runId`);
			}
			action = { runId: options.runId, binding, bindingSha256, reviewPreparationId: randomUUID() };
			await writeFile(resolve(folder, "binding.json"), JSON.stringify(action), { flag: "wx", mode: 0o600 });
		}
		if (action.bindingSha256 !== bindingSha256 || hash(canonicalStageJson(action.binding)) !== bindingSha256) throw new Error("prose run binding changed");
		const emit = async (phase, detail = {}) => {
			const event = { runId: options.runId, projectId: runtime.project_id, chapter: options.chapter, phase, at: new Date().toISOString(), ...detail };
			await appendFile(resolve(folder, "events.jsonl"), `${JSON.stringify(event)}\n`, { mode: 0o600 });
			options.onProgress?.(event);
		};
		const stageOptions = stage => ({ ...options, resolveModelOptions: options.resolveStageOptions?.[stage] });
		const pendingObservations = [];
		const completedRequests = [];
		const flushCompletedRequests = async () => {
			while (completedRequests.length) await emit("request-completed", completedRequests.shift());
		};
		const flushObservations = async () => {
			while (pendingObservations.length) {
				const { observation, ...identity } = pendingObservations.shift();
				await emit("prose-stream-observation", { ...identity, ...observation,
					timingScope: "worker-stream", displayedToUserAt: null });
			}
		};
		const invoke = stage => async (request, budget, attempt) => {
			options.signal?.throwIfAborted();
			await emit("request-sent", { stage, ...attempt, timingScope: "model-invocation", networkDispatchAt: null });
			const startedAt = Date.now();
			try {
			const observation = { status: "not-observed", firstTextAt: null };
			if (stage === "draft") pendingObservations.push({ stage, ...attempt, observation });
			const result = await complete(stage, request, budget, stage === "draft" ? observation : undefined, async firstTextAt => {
				await emit("first-delta", { ...attempt, firstTextAt, timingScope: "worker-stream" });
			});
			// Return the paid response to StageJob first. A disconnected progress
			// subscriber must not prevent the original response from being saved.
			completedRequests.push({ stage, ...attempt, at: new Date().toISOString(), elapsedMs: Date.now() - startedAt, stopReason: result.stopReason, usage: result.usage });
			return result;
			} catch (error) {
				await emit("request-failed", { stage, ...attempt, elapsedMs: Date.now() - startedAt, code: error.code ?? null });
				throw error;
			}
		};
		try {
			await emit("action-started", { actionStartedAt: new Date().toISOString(), timingScope: "outer-action" });
			// An adopted action is already complete. Continuity may legitimately have
			// advanced since then, so do not re-enter Writer's old input snapshot.
			const acceptedReview = await load(resolve(folder, "review-result.json"));
			const acceptedManifest = await load(resolve(root, "project.json"));
			if (acceptedReview && acceptedManifest?.prose_chapters?.[String(options.chapter)]?.acceptedReviewId === acceptedReview.reviewId) {
				const pointer = await readNovelRevisionDraft(options);
				if (!/^[a-f0-9-]{36}$/u.test(acceptedReview.reviewId)
					|| acceptedReview.reviewPath !== `state/prose-revisions/review-${acceptedReview.reviewId}.json`
					|| hash(await readFile(resolve(root, acceptedReview.reviewPath), "utf8")) !== acceptedReview.artifactSha256
					|| acceptedReview.sha256 !== pointer.sha256 || acceptedReview.version !== pointer.draftVersion
					|| acceptedReview.reviewStatus !== "pass" || acceptedReview.blockingRisks.length || acceptedReview.issues.length) throw new Error("accepted prose action review changed");
				const confirmation = await confirmNovelProseReview({ ...options, reviewId: acceptedReview.reviewId }, async () => false,
					async () => { throw new Error("accepted prose action changed during replay"); });
				if (!confirmation.accepted || !confirmation.idempotent) throw new Error("accepted prose action changed");
				await emit("auto-confirmed", { reviewId: acceptedReview.reviewId, accepted: true, idempotent: true });
				return { ...acceptedReview, runId: options.runId, chapter: options.chapter, savedDraft: await load(resolve(folder, "saved.json")),
					continuityPreparation: await prepareAcceptedLongContinuity(options), continuityUpdated: false, automaticallyConfirmed: true, readyForUserConfirmation: false, confirmation };
			}
			await emit("preparing");
			let prepared = await load(resolve(folder, "preparation.json"));
			if (!prepared) {
				prepared = await prepareNovelProseInput(stageOptions("learning"), invoke("learning"));
				await writeFile(resolve(folder, "preparation.json"), JSON.stringify(prepared), { flag: "wx", mode: 0o600 });
			}
			// The saved preparation is revalidated by generateNovelProse on every resume.
			let generated;
			do {
				options.signal?.throwIfAborted();
				await emit("generating");
				generated = await generateNovelProse({ ...stageOptions("draft"), preparationId: prepared.preparationId }, invoke("draft"));
				// Persist/notify only after the original response and result were saved.
				await flushCompletedRequests();
				await flushObservations();
				await emit(generated.status, { attemptId: generated.attemptId, completedUnits: generated.completedUnits, totalUnits: generated.totalUnits });
			} while (generated.status === "working-segment");
			if (generated.status !== "working-draft") throw new Error("complete working draft required");
			options.signal?.throwIfAborted();
			let saved = await load(resolve(folder, "saved.json"));
			if (!saved) {
				saved = await saveArtifact({ cwd: options.workspaceRoot, projectId: runtime.project_id, artifactType: "chapter_draft",
					chapter: generated.chapter, version: generated.version,
					proseSource: { preparationId: prepared.preparationId, attemptId: generated.attemptId, sha256: generated.sha256 } });
				saved = { ...saved, lengthAudit: generated.lengthAudit };
				await writeFile(resolve(folder, "saved.json"), JSON.stringify(saved), { flag: "wx", mode: 0o600 });
			} else if (!saved.lengthAudit && generated.lengthAudit) {
				saved = { ...saved, lengthAudit: generated.lengthAudit };
				await writeFile(resolve(folder, "saved.json"), JSON.stringify(saved));
			}
			const pointer = await readNovelRevisionDraft(options);
			if (pointer.sha256 !== generated.sha256 || pointer.draftVersion !== generated.version || saved.sha256 !== generated.sha256) throw new Error("saved prose action is no longer current");
			await emit("draft-saved", { path: pointer.path, sha256: pointer.sha256 });
			options.signal?.throwIfAborted();
			const previousReview = await load(resolve(folder, "review-result.json"));
			const currentManifest = await load(resolve(root, "project.json"));
			if (previousReview && currentManifest?.prose_chapters?.[String(options.chapter)]?.acceptedReviewId === previousReview.reviewId) {
				if (previousReview.reviewPath !== `state/prose-revisions/review-${previousReview.reviewId}.json`
					|| !/^[a-f0-9-]{36}$/u.test(previousReview.reviewId)
					|| hash(await readFile(resolve(root, previousReview.reviewPath), "utf8")) !== previousReview.artifactSha256
					|| previousReview.sha256 !== pointer.sha256 || previousReview.version !== pointer.draftVersion
					|| previousReview.reviewStatus !== "pass" || previousReview.blockingRisks.length || previousReview.issues.length) throw new Error("accepted prose action review changed");
				const accepted = await confirmNovelProseReview({ ...options, reviewId: previousReview.reviewId }, async () => false,
					async () => { throw new Error("accepted prose action changed during replay"); });
				if (!accepted.accepted || !accepted.idempotent) throw new Error("accepted prose action changed");
				await emit("auto-confirmed", { reviewId: previousReview.reviewId, accepted: true, idempotent: true });
				return { ...previousReview, runId: options.runId, savedDraft: saved, generationAttemptId: generated.attemptId,
					continuityPreparation: await prepareAcceptedLongContinuity(options), continuityUpdated: false, automaticallyConfirmed: true, readyForUserConfirmation: false, confirmation: accepted };
			}
			const reviewPrepared = await prepareNovelProseReview({ ...options, preparationId: action.reviewPreparationId });
			await emit("reviewing");
			const reviewed = await runNovelProseReview({ ...stageOptions("review"), preparationId: action.reviewPreparationId, prepared: reviewPrepared }, invoke("review"));
			await flushCompletedRequests();
			await writeFile(resolve(folder, "review-result.json"), JSON.stringify({ ...reviewed, generationAttemptId: generated.attemptId }));
			await emit("review-completed", { attemptId: reviewed.attemptId, reviewId: reviewed.reviewId, reviewStatus: reviewed.reviewStatus });
			options.signal?.throwIfAborted();
			const adopted = await adoptLongProseReviewWhenAuthorized(options, reviewed);
			await emit(adopted.automaticallyConfirmed ? "auto-confirmed" : adopted.readyForUserConfirmation ? "awaiting-user" : "review-action-required",
				{ reviewId: reviewed.reviewId, reviewStatus: reviewed.reviewStatus, accepted: adopted.automaticallyConfirmed,
					readyForUserConfirmation: adopted.readyForUserConfirmation });
			return { ...adopted, runId: options.runId, chapter: options.chapter, savedDraft: saved, generationAttemptId: generated.attemptId,
				...(adopted.automaticallyConfirmed ? { continuityPreparation: await prepareAcceptedLongContinuity(options) } : {}), continuityUpdated: false };
		} catch (error) {
			await flushCompletedRequests();
			await flushObservations();
			await emit(options.signal?.aborted ? "cancelled" : "failed", { code: error.code ?? null, message: error.message });
			throw error;
		}
	});
}
