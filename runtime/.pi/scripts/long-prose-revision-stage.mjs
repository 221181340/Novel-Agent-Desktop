import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { saveNovelProseRevision } from "../extensions/novel-project.ts";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { reviseNovelProse, readNovelRevisionDraft, snapshotNovelProseRevision, validateNovelProseRevision } from "./novel-prose-revision.mjs";
import { confirmNovelProseReview, prepareNovelProseReview } from "./novel-prose-publication.mjs";
import { runNovelProseReview } from "./novel-prose-review-worker.mjs";
import { canonicalStageJson } from "./novel-stage-job.mjs";
import { withNovelProcessLock } from "./novel-process-lock.mjs";
import { assertNovelTaskModel } from "./novel-task-model-lock.mjs";
import { adoptLongProseReviewWhenAuthorized, LONG_PROSE_REVIEW_INSTRUCTION } from "./long-prose-dispatch.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
async function load(path) {
	try { return JSON.parse(await readFile(path, "utf8")); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

/** One controller action; the original revision, commit and Editor own their contracts. */
export async function runLongProseRevisionStage(options, complete) {
	options.signal?.throwIfAborted();
	const runtime = resolveNovelRuntime(options);
	if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") {
		throw new Error("combined revision requires a ready new long fusion project");
	}
	const root = await realpath(runtime.project_directory);
	await assertNovelTaskModel({ projectDirectory: root, projectId: runtime.project_id, model: options.model });
	// The new action retains the pre-upgrade revision worker identity.
	const revisionRunId = `project-${runtime.project_id}`;
	const binding = { schemaVersion: "long-prose-revision-action-v1", projectId: runtime.project_id, chapter: options.chapter,
		revisionRunId,
		isFinal: options.isFinal, draftVersion: options.draftVersion, draftSha256: options.draftSha256,
		userInstruction: options.userInstruction, revisionMode: options.revisionMode ?? "local", selectedSpans: options.selectedSpans,
		scene: options.scene, sceneConfirmed: options.sceneConfirmed === true,
		previousReviewId: options.previousReviewId, reviewInstruction: options.reviewInstruction ?? LONG_PROSE_REVIEW_INSTRUCTION,
		generationVariantId: options.generationVariantId ?? "default-v1", model: options.model,
		thinkingLevel: options.thinkingLevel, capacity: options.capacity, modelConfigs: options.modelConfigs };
	const bindingSha256 = hash(canonicalStageJson(binding));
	const runId = options.runId ?? `revision-action-${bindingSha256.slice(0, 40)}`;
	// The action is new, but the revision worker is the existing operation. Keep
	// its original default identity so upgrades cannot bypass an unfinished or
	// already-paid revision. Explicit variants still distinguish intentional jobs.
	if (!/^[a-zA-Z0-9_-]{1,120}$/u.test(runId)) throw new Error("stable revision runId required");
	const folder = resolve(root, "state/stage-jobs/actions", runId);
	for (const path of [resolve(root, "state"), resolve(root, "state/stage-jobs"), resolve(root, "state/stage-jobs/actions"), folder]) {
		await mkdir(path, { recursive: true });
		const rel = relative(root, await realpath(path));
		if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("revision action path escapes project");
	}
	return withNovelProcessLock(folder, async () => {
		options.signal?.throwIfAborted();
		const emit = async (phase, detail = {}) => {
			const event = { runId, projectId: runtime.project_id, chapter: options.chapter, phase, at: new Date().toISOString(), ...detail };
			await appendFile(resolve(folder, "events.jsonl"), `${JSON.stringify(event)}\n`, { mode: 0o600 });
			options.onProgress?.(event);
		};
		let action = await load(resolve(folder, "binding.json"));
		if (!action) {
			const initial = await snapshotNovelProseRevision(options);
			if (initial.draft.draftVersion !== options.draftVersion || initial.draft.sha256 !== options.draftSha256) throw new Error("revision draft changed");
			action = { runId, binding, bindingSha256, revisionInputFingerprint: initial.fingerprint, reviewPreparationId: randomUUID() };
			await writeFile(resolve(folder, "binding.json"), JSON.stringify(action), { flag: "wx", mode: 0o600 });
		}
		if (action.bindingSha256 !== bindingSha256 || hash(canonicalStageJson(action.binding)) !== bindingSha256
			|| !/^[a-f0-9]{64}$/u.test(action.revisionInputFingerprint ?? "")) throw new Error("revision action binding changed");
		await emit("action-started", { revisionRunId });
		const stageOptions = stage => ({ ...options, runId: stage === "revision" ? revisionRunId : runId,
			resolveModelOptions: options.resolveStageOptions?.[stage] });
		let working = await load(resolve(folder, "working-revision.json"));
		if (!working) {
			const assertSourceCurrent = async () => {
				if ((await snapshotNovelProseRevision(options)).fingerprint !== action.revisionInputFingerprint) {
					throw new Error("revision action source changed; preserve the original job before starting a new action");
				}
			};
			await assertSourceCurrent();
			working = await reviseNovelProse(stageOptions("revision"), async (request, budget) => {
				options.signal?.throwIfAborted();
				await assertSourceCurrent();
				return complete("revision", request, budget);
			});
			await writeFile(resolve(folder, "working-revision.json"), JSON.stringify(working), { flag: "wx", mode: 0o600 });
		}
		if (working.status !== "working-revision") {
			return { ...working, runId, revisionRunId, chapter: options.chapter, automaticallyConfirmed: false,
				readyForUserConfirmation: false, continuityUpdated: false };
		}
		// Resume from the immutable ticket after a saved revision, never from Writer/reviser.
		const ticket = await validateNovelProseRevision({ ...options, revisionId: working.revisionId });
		if (ticket.chapter !== options.chapter || ticket.isFinal !== options.isFinal || ticket.sha256 !== working.sha256
			|| ticket.parentDraftVersion !== options.draftVersion || ticket.parentDraftSha256 !== options.draftSha256
			|| ticket.userInstruction !== options.userInstruction || ticket.revisionMode !== binding.revisionMode) throw new Error("revision action ticket changed");
		options.signal?.throwIfAborted();
		const saved = await saveNovelProseRevision({ ...options, revisionId: working.revisionId }, async () => options.signal?.throwIfAborted());
		const current = await readNovelRevisionDraft(options);
		if (current.sha256 !== working.sha256 || current.draftVersion !== working.version) throw new Error("saved revision readback changed");
		await emit("revision-saved", { revisionId: working.revisionId });
		options.signal?.throwIfAborted();
		const previousReview = await load(resolve(folder, "review-result.json"));
		const manifest = await load(resolve(root, "project.json"));
		if (previousReview && manifest?.prose_chapters?.[String(options.chapter)]?.acceptedReviewId === previousReview.reviewId) {
			if (!/^[a-f0-9-]{36}$/u.test(previousReview.reviewId)
				|| previousReview.reviewPath !== `state/prose-revisions/review-${previousReview.reviewId}.json`
				|| hash(await readFile(resolve(root, previousReview.reviewPath), "utf8")) !== previousReview.artifactSha256
				|| previousReview.sha256 !== current.sha256 || previousReview.version !== current.draftVersion
				|| previousReview.reviewStatus !== "pass" || previousReview.blockingRisks.length || previousReview.issues.length) throw new Error("accepted revision action review changed");
			const confirmation = await confirmNovelProseReview({ ...options, reviewId: previousReview.reviewId }, async () => false,
				async () => { throw new Error("accepted revision action changed during replay"); });
			if (!confirmation.accepted || !confirmation.idempotent) throw new Error("accepted revision action changed");
			return { ...previousReview, runId, revisionRunId, chapter: options.chapter, revisionId: working.revisionId, savedRevision: saved,
				confirmation, automaticallyConfirmed: true, readyForUserConfirmation: false, continuityUpdated: false };
		}
		const prepared = await prepareNovelProseReview({ ...options, preparationId: action.reviewPreparationId });
		const reviewed = await runNovelProseReview({ ...stageOptions("review"), prepared, preparationId: action.reviewPreparationId,
			reviewInstruction: binding.reviewInstruction, previousReviewId: options.previousReviewId, revisionId: working.revisionId }, (request, budget) => {
			options.signal?.throwIfAborted();
			return complete("review", request, budget);
		});
		await writeFile(resolve(folder, "review-result.json"), JSON.stringify(reviewed), { mode: 0o600 });
		await emit("review-completed", { reviewId: reviewed.reviewId, reviewStatus: reviewed.reviewStatus });
		const adopted = await adoptLongProseReviewWhenAuthorized(options, reviewed);
		return { ...adopted, runId, revisionRunId, chapter: options.chapter, revisionId: working.revisionId, savedRevision: saved,
			continuityUpdated: false };
	});
}
