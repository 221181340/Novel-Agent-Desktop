import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { readApprovedLongChapterOutline } from "./long-chapter-plan-contract.mjs";
import { assertShortPlanningSourcesCurrent, validateShortPlanningContent } from "./short-planning-contract.mjs";
import { withNovelProseProfileLock } from "./novel-prose-profile.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { assertShortReviewDeliveryCurrent } from "./short-review-contract.mjs";
import { assertLongProseBatchDeliveryCurrent } from "./novel-prose-publication.mjs";
import { readLongContinuityFactProjection } from "./long-continuity-persistence.mjs";

const ACTIVE = "state/prose-batch-confirmation.json";
const hash = value => createHash("sha256").update(value).digest("hex");
const json = value => `${JSON.stringify(value, null, 2)}\n`;

function assertBatchRange(chapterStart, chapterEnd, planningStart, planningEnd) {
	if (![chapterStart, chapterEnd].every(value => Number.isSafeInteger(value) && value > 0)
		|| chapterEnd < chapterStart || chapterEnd - chapterStart >= 1000
		|| chapterStart < planningStart || chapterEnd > planningEnd) throw new Error("batch range must stay within the complete book or whole volume plan");
}

async function source(root, path) {
	const base = await realpath(root), file = await realpath(resolve(root, path));
	const rel = relative(base, file);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("batch source escapes project");
	const content = await readFile(file, "utf8");
	return { path: rel.replaceAll("\\", "/"), sha256: hash(content), content };
}
async function read(root, path) {
	try { return JSON.parse((await source(root, path)).content); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
async function write(root, path, value, immutable = false) {
	const file = resolve(root, path);
	await mkdir(resolve(file, ".."), { recursive: true });
	const folder = await realpath(resolve(file, "..")), rel = relative(await realpath(root), folder);
	if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("batch output escapes project");
	if (immutable) { await writeFile(file, json(value), { flag: "wx", mode: 0o600 }); return; }
	const temp = `${file}.${randomUUID()}.tmp`;
	try { await writeFile(temp, json(value), { flag: "wx", mode: 0o600 }); await rename(temp, file); }
	finally { await rm(temp, { force: true }); }
}
async function latest(root, directory, pattern) {
	const names = (await readdir(resolve(root, directory))).filter(name => pattern.test(name));
	names.sort((a, b) => Number(/-v(\d+)/u.exec(b)?.[1] ?? 0) - Number(/-v(\d+)/u.exec(a)?.[1] ?? 0));
	if (!names.length) throw new Error("complete saved batch outlines are required");
	return source(root, `${directory}/${names[0]}`);
}

/** Bind the authorized range to the completed book/volume plan. */
export async function captureNovelProseBatch(options) {
	const runtime = resolveNovelRuntime(options);
	if (!runtime.runtime_ready) throw new Error("batch runtime is not ready");
	let { chapterStart, chapterEnd } = options;
	const root = runtime.project_directory;
	let planningStart = 1, planningEnd;
	const outlines = [], sources = [];
	if (runtime.story_mode === "short") {
		if (options.volume !== undefined) throw new Error("short batch cannot introduce a volume");
		for (const [directory, pattern] of [["planning", /^full-outline(?:-v\d+)?\.md$/u], ["planning", /^story-lead(?:-v\d+)?\.md$/u]]) sources.push(await latest(root, directory, pattern));
		sources.push(await source(root, "planning/creation-brief.json"), await source(root, "planning/premise-contract.json"));
		const numbers = new Set((await readdir(resolve(root, "planning/chapter-outline"))).flatMap(name => /^chapter-(\d+)-outline(?:-v\d+)?\.md$/u.exec(name)?.slice(1).map(Number) ?? []));
		planningEnd = Math.max(0, ...numbers);
		chapterStart ??= 1;
		chapterEnd ??= planningEnd;
		if (!planningEnd || numbers.size !== planningEnd) throw new Error("complete saved book chapter outlines are required");
		for (let chapter = 1; chapter <= planningEnd; chapter++) {
			const outline = await latest(root, "planning/chapter-outline", new RegExp(`^chapter-${String(chapter).padStart(4, "0")}-outline(?:-v\\d+)?\\.md$`, "u"));
			const contract = validateShortPlanningContent(outline.content, "chapter-outline");
			if (contract.chapter !== chapter || contract.isFinal !== (chapter === planningEnd)) throw new Error("short batch has an incomplete or inconsistent final boundary");
			outlines.push({ chapter, ...outline });
		}
		const paths = runtime.persisted_checkpoint.artifact_paths;
		const primary = await Promise.all(["creation_brief", "premise", "story_lead", "full_outline"].map(async role => ({ role,
			...await source(root, paths[role]) })));
		await assertShortPlanningSourcesCurrent(root, runtime.project_id, primary);
		for (const outline of outlines) await assertShortPlanningSourcesCurrent(root, runtime.project_id, [...primary, { ...outline, role: "current_chapter_outline" }]);
	} else {
		if (!Number.isSafeInteger(options.volume) || options.volume < 1) throw new Error("whole-volume batch needs its confirmed volume; undivided projects retain the original path");
		const plan = await latest(root, "planning/volumes", new RegExp(`^volume-${String(options.volume).padStart(4, "0")}-outline(?:-v\\d+)?\\.md$`, "u"));
		const range = /章节范围\s*[：:]\s*(\d+)\s*[-—至]\s*(\d+)/u.exec(plan.content);
		if (!/^\s*(?:-\s*)?状态\s*[：:]\s*已确认\s*$/mu.test(plan.content) || !range) throw new Error("batch requires the current confirmed whole volume plan");
		planningStart = Number(range[1]); planningEnd = Number(range[2]);
		chapterStart ??= planningStart; chapterEnd ??= planningEnd;
		assertBatchRange(chapterStart, chapterEnd, planningStart, planningEnd);
		sources.push(plan);
		// The confirmed volume sets the story boundary; an explicitly narrower
		// new-flow batch requires complete approved outlines only in its own range.
		const narrowed = runtime.long_configuration?.profile === "short-craft-v1";
		for (let chapter = narrowed ? chapterStart : planningStart; chapter <= (narrowed ? chapterEnd : planningEnd); chapter++) {
			const approved = await readApprovedLongChapterOutline({ projectDirectory: root, chapter });
			if (!approved && runtime.long_configuration?.profile === "legacy") {
				outlines.push({ chapter, ...await latest(root, "planning/chapters", new RegExp(`^chapter-${String(chapter).padStart(4, "0")}-outline(?:-v\\d+)?\\.md$`, "u")) });
				continue;
			}
			if (!approved || approved.invalidation || approved.volume !== options.volume) throw new Error("all requested batch chapter outlines must be approved and current");
			outlines.push({ chapter, ...await source(root, approved.outlinePath) });
			sources.push(await source(root, approved.sidecarPath));
		}
	}
	assertBatchRange(chapterStart, chapterEnd, planningStart, planningEnd);
	const selected = outlines.filter(outline => outline.chapter >= chapterStart && outline.chapter <= chapterEnd);
	// Unselected chapters stay bound as planning sources, never as authorized prose.
	sources.push(...outlines.filter(outline => outline.chapter < chapterStart || outline.chapter > chapterEnd)
		.map(({ chapter, ...entry }) => entry));
	const binding = { projectId: runtime.project_id, mode: runtime.story_mode, chapterStart, chapterEnd, ...(options.volume ? { volume: options.volume } : {}),
		outlines: selected.map(({ content, ...entry }) => entry), sources: sources.map(({ content, ...entry }) => entry) };
	return { runtime, binding, bindingSha256: hash(json(binding)), outlines: selected,
		planningRange: { chapterStart: planningStart, chapterEnd: planningEnd } };
}

async function activeBatch(options) {
	const runtime = resolveNovelRuntime(options), document = await read(runtime.project_directory, ACTIVE);
	if (!document) return null;
	if (document.schemaVersion !== "novel-prose-batch-v1" || !/^[a-f0-9-]{36}$/u.test(document.batchId)
		|| document.binding?.projectId !== runtime.project_id || document.binding.mode !== runtime.story_mode
		|| document.bindingSha256 !== hash(json(document.binding))) throw new Error("invalid prose batch binding");
	return { runtime, document };
}

export async function assertNovelProseBatchChapter(options) {
	const active = await activeBatch(options);
	if (!active) return null; // Existing single-chapter and undivided flows remain unchanged.
	const { runtime, document } = active;
	if (options.allowDelivered === true && document.status === "delivered") return null;
	if (document.status !== "approved" || !document.approvedAt) throw new Error("batch prose requires the actual batch-start confirmation");
	const live = await captureNovelProseBatch({ ...options, ...document.binding });
	if (live.bindingSha256 !== document.bindingSha256) throw new Error("batch outlines changed; present and confirm the complete changed batch again");
	if (options.chapter < document.binding.chapterStart || options.chapter > document.binding.chapterEnd) throw new Error("chapter is outside the confirmed batch");
	if (options.chapter > 1) {
		const previous = await readCommittedProsePointer(runtime.project_directory, runtime.story_mode, options.chapter - 1);
		// Explicit draft-first authorization applies only to generating the bound
		// next chapter. It never adopts prose or turns a failed review into a pass.
		const draftAuthorization = options.generationOnly === true && runtime.story_mode === "short"
			? await read(runtime.project_directory, "state/prose-draft-completion-authorization.json") : null;
		if (previous && draftAuthorization?.schemaVersion === "short-draft-completion-authorization-v1"
			&& draftAuthorization.projectId === runtime.project_id && draftAuthorization.batchId === document.batchId
			&& draftAuthorization.bindingSha256 === document.bindingSha256 && draftAuthorization.nextChapter === options.chapter
			&& draftAuthorization.authorization === "explicit-user-draft-first" && typeof draftAuthorization.userInstruction === "string"
			&& draftAuthorization.userInstruction.trim() && Number.isFinite(Date.parse(draftAuthorization.authorizedAt))
			&& draftAuthorization.previousDraft?.chapter === options.chapter - 1
			&& draftAuthorization.previousDraft.version === previous.version && draftAuthorization.previousDraft.path === previous.path
			&& draftAuthorization.previousDraft.sha256 === previous.sha256) {
			return { batchId: document.batchId, bindingSha256: document.bindingSha256,
				chapterStart: document.binding.chapterStart, chapterEnd: document.binding.chapterEnd, deliveryStatus: "draft-only" };
		}
		if (previous?.reviewStatus !== "reviewed" || previous.exportStatus !== "accepted") throw new Error("preceding batch chapter must complete review and adoption first");
		const review = await source(runtime.project_directory, previous.reviewPath);
		if (review.sha256 !== previous.reviewSha256 || JSON.parse(review.content).blockingRisks?.length) throw new Error("preceding batch review changed or is blocked");
	}
	return { batchId: document.batchId, bindingSha256: document.bindingSha256, chapterStart: document.binding.chapterStart, chapterEnd: document.binding.chapterEnd };
}

export async function confirmNovelProseBatch(options, confirm) {
	options.signal?.throwIfAborted();
	const captured = await captureNovelProseBatch(options), root = captured.runtime.project_directory;
	if (options.conversationConfirmation && options.conversationConfirmation.bindingSha256 !== captured.bindingSha256) {
		throw new Error("batch changed after the conversation confirmation was captured");
	}
	options.assertConversationConfirmationCurrent?.();
	const document = await withNovelProseProfileLock(root, async () => {
		const current = await activeBatch(options);
		if (current?.document.status === "approved" && current.document.bindingSha256 === captured.bindingSha256) return current.document;
		// Approval is journaled before the active-state rename. Recover only that
		// completed, still-bound receipt; a pending dialog alone grants nothing.
		if (current?.document.status === "awaiting-confirmation" && current.document.bindingSha256 === captured.bindingSha256) {
			const receipt = await read(root, `state/prose-batch-confirmations/${current.document.batchId}.json`);
			if (receipt) {
				const expected = { ...current.document, status: "approved", approvedAt: receipt.approvedAt,
					authorization: "interactive-batch-start", humanReviewedGeneratedProse: false,
					...(receipt.confirmation ? { confirmation: receipt.confirmation } : {}) };
				if (typeof receipt.approvedAt !== "string" || !Number.isFinite(Date.parse(receipt.approvedAt))
					|| !isDeepStrictEqual(receipt, expected)) throw new Error("batch approval receipt differs from the pending confirmation");
				options.signal?.throwIfAborted();
				const live = await captureNovelProseBatch(options);
				if (live.bindingSha256 !== captured.bindingSha256) throw new Error("batch changed during confirmation recovery");
				await write(root, ACTIVE, receipt);
				return receipt;
			}
		}
		const pending = { schemaVersion: "novel-prose-batch-v1", batchId: randomUUID(), binding: captured.binding, bindingSha256: captured.bindingSha256, status: "awaiting-confirmation", createdAt: new Date().toISOString() };
		await write(root, ACTIVE, pending);
		return pending;
	});
	const scope = { chapterStart: captured.binding.chapterStart, chapterEnd: captured.binding.chapterEnd,
		firstChapterIsFinal: captured.runtime.story_mode === "short" ? validateShortPlanningContent(captured.outlines[0].content, "chapter-outline").isFinal : false };
	if (document.status === "approved") {
		options.assertConversationConfirmationCurrent?.();
		return { batchId: document.batchId, status: "approved", ...scope, idempotent: true };
	}
	if (await confirm({ ...document, outlines: captured.outlines }) !== true) return { batchId: document.batchId, status: "awaiting-confirmation" };
	return withNovelProseProfileLock(root, async () => {
		options.signal?.throwIfAborted();
		const pending = await activeBatch(options), live = await captureNovelProseBatch(options);
		if (pending?.document.batchId !== document.batchId || live.bindingSha256 !== captured.bindingSha256) throw new Error("batch changed during confirmation");
		options.assertConversationConfirmationCurrent?.();
		const approved = { ...document, status: "approved", approvedAt: new Date().toISOString(), authorization: "interactive-batch-start", humanReviewedGeneratedProse: false,
			...(options.conversationConfirmation ? { confirmation: options.conversationConfirmation } : {}) };
		await write(root, `state/prose-batch-confirmations/${document.batchId}.json`, approved, true);
		await write(root, ACTIVE, approved);
		return { batchId: approved.batchId, status: "approved", bindingSha256: approved.bindingSha256, ...scope };
	});
}

async function deliveryBatch(options) {
 const active = await activeBatch(options);
 if (active?.document.batchId === options.batchId) return active;
 if (!/^[a-f0-9-]{36}$/u.test(options.batchId ?? "")) throw new Error("valid approved prose batch is required");
 const runtime = active?.runtime ?? resolveNovelRuntime(options);
 const document = await read(runtime.project_directory, `state/prose-batch-confirmations/${options.batchId}.json`);
 if (document?.schemaVersion !== "novel-prose-batch-v1" || document.batchId !== options.batchId
  || document.binding?.projectId !== runtime.project_id || document.binding.mode !== runtime.story_mode
  || document.bindingSha256 !== hash(json(document.binding)) || document.status !== "approved"
  || document.authorization !== "interactive-batch-start" || !Number.isFinite(Date.parse(document.approvedAt))) {
  throw new Error("saved approved prose batch is required");
 }
 return { runtime, document };
}

export async function finishNovelProseBatch(options) {
 options.signal?.throwIfAborted();
 const active = await deliveryBatch(options);
	const { runtime, document } = active, root = runtime.project_directory;
	const collect = async () => {
		const live = await captureNovelProseBatch({ ...options, ...document.binding });
		if (live.bindingSha256 !== document.bindingSha256) throw new Error("batch outlines changed before delivery");
		const manifest = await read(root, "project.json"), chapters = [];
		for (let chapter = document.binding.chapterStart; chapter <= document.binding.chapterEnd; chapter++) {
			const entry = manifest.prose_chapters?.[String(chapter)];
			if (entry?.reviewStatus !== "reviewed" || entry.exportStatus !== "accepted") throw new Error("all batch chapters must finish review and adoption before delivery");
			const draft = await source(root, entry.path), review = await source(root, entry.reviewPath), value = JSON.parse(review.content);
			if (draft.sha256 !== entry.sha256 || review.sha256 !== entry.reviewSha256 || value.blockingRisks?.length
				|| value.binding?.sha256 !== entry.sha256 || value.binding.version !== entry.version) throw new Error("batch delivery source or review changed");
			if (runtime.story_mode === "short" && document.status !== "delivered") await assertShortReviewDeliveryCurrent({ workspaceRoot: options.workspaceRoot,
				projectDirectory: root, review: value, draft: draft.content, previousChapter: chapters.at(-1)
					?? (chapter > 1 ? await readCommittedProsePointer(root, runtime.story_mode, chapter - 1) : undefined) });
			chapters.push({ chapter, version: entry.version, sha256: entry.sha256, reviewSha256: entry.reviewSha256, path: entry.path, text: draft.content, advisory: value.advisory });
		}
		if (runtime.story_mode === "long" && document.status !== "delivered") {
			await assertLongProseBatchDeliveryCurrent({ ...options, chapters: chapters.map(entry => entry.chapter) });
			if (runtime.long_configuration?.profile === "short-craft-v1") {
				const facts = await readLongContinuityFactProjection({ projectDirectory: root, chapter: document.binding.chapterEnd });
				if (!facts) throw new Error("long batch continuity must be complete and current before delivery");
			}
		}
		return chapters;
	};
	const chapters = await collect();
	const advisory = chapters.map(({ chapter, advisory }) => ({ chapter, advisory: advisory ?? [] }));
	if (document.status === "delivered") return { batchId: document.batchId, status: "delivered", chapters: document.delivery.chapters, advisory, idempotent: true };
	if (document.status !== "approved" || !document.approvedAt || document.authorization !== "interactive-batch-start") throw new Error("batch was not approved to start");
	return withNovelProseProfileLock(root, async () => {
		options.signal?.throwIfAborted();
  const current = (await deliveryBatch(options)).document;
		if (current?.batchId !== document.batchId || current.bindingSha256 !== document.bindingSha256 || json(await collect()) !== json(chapters)) throw new Error("batch prose changed during delivery");
		if (current.status === "delivered") return { batchId: document.batchId, status: "delivered", chapters: current.delivery.chapters, advisory, idempotent: true };
		if (current.status !== "approved" || current.authorization !== "interactive-batch-start" || !current.approvedAt) throw new Error("batch was not approved to start");
		const receiptPath = `state/prose-batch-confirmations/${document.batchId}-delivery.json`;
		const recorded = await read(root, receiptPath);
		const delivery = { batchId: document.batchId, bindingSha256: document.bindingSha256, deliveredAt: recorded?.deliveredAt ?? new Date().toISOString(),
			deliveryBasis: "batch-start-authorization", humanReviewedGeneratedProse: false, chapters: chapters.map(({ text, advisory, ...entry }) => entry) };
		if (recorded && (typeof recorded.deliveredAt !== "string" || !Number.isFinite(Date.parse(recorded.deliveredAt))
			|| !isDeepStrictEqual(recorded, delivery))) throw new Error("batch delivery receipt differs from the current reviewed chapters");
		if (!recorded) await write(root, receiptPath, delivery, true);
  // Finishing an earlier approved range validates its current prose but must
  // not reactivate that range or replace a later, narrower creation batch.
  if ((await activeBatch(options))?.document.batchId === document.batchId) {
   await write(root, ACTIVE, { ...document, status: "delivered", delivery });
  }
  return { batchId: document.batchId, status: "delivered", chapters: delivery.chapters, advisory, ...(recorded ? { idempotent: true } : {}) };
	});
}

export async function assertNovelProseBatchDelivery(root, pointer, chapter) {
	if (!pointer.proseBatchId) return;
	if (!/^[a-f0-9-]{36}$/u.test(pointer.proseBatchId)) throw new Error("invalid adopted batch id");
	const delivery = await read(root, `state/prose-batch-confirmations/${pointer.proseBatchId}-delivery.json`);
	const accepted = delivery?.chapters?.find(entry => entry.chapter === chapter);
	if (delivery?.batchId === pointer.proseBatchId && accepted?.version === pointer.version && accepted.sha256 === pointer.sha256
		&& accepted.reviewSha256 === pointer.reviewSha256) return;
	// A later outline confirmation can retain an unchanged, already accepted
	// chapter, including a long volume narrowed after the user asks to stop.
	// Its adoption stays immutable; only a completed current batch delivery can
	// authorize exporting that exact saved version.
	const active = await read(root, ACTIVE);
	if (active?.status === "delivered" && ["short", "long"].includes(active.binding?.mode) && /^[a-f0-9-]{36}$/u.test(active.batchId)
		&& active.authorization === "interactive-batch-start" && active.approvedAt
		&& active.bindingSha256 === hash(json(active.binding))
		&& chapter >= active.binding.chapterStart && chapter <= active.binding.chapterEnd) {
		const current = await read(root, `state/prose-batch-confirmations/${active.batchId}-delivery.json`);
		const retained = current?.chapters?.find(entry => entry.chapter === chapter);
		if (current?.batchId === active.batchId && current.bindingSha256 === active.bindingSha256
			&& current.deliveryBasis === "batch-start-authorization" && json(current) === json(active.delivery)
			&& retained?.version === pointer.version && retained.path === pointer.path && retained.sha256 === pointer.sha256
			&& retained.reviewSha256 === pointer.reviewSha256) return;
	}
	// A completed narrowed batch remains evidence after a later batch starts.
	// Validate its saved approval and exact delivered version without changing
	// the current creation scope or pretending the original larger batch ended.
	const manifest = await read(root, "project.json");
	let names;
	try { names = await readdir(resolve(root, "state/prose-batch-confirmations")); }
	catch (error) { if (error.code !== "ENOENT") throw error; names = []; }
	for (const name of names) {
		const id = /^([a-f0-9-]{36})-delivery\.json$/u.exec(name)?.[1];
		if (!id || id === pointer.proseBatchId || id === active?.batchId) continue;
		const approved = await read(root, `state/prose-batch-confirmations/${id}.json`);
		if (approved?.schemaVersion !== "novel-prose-batch-v1" || approved.batchId !== id || approved.status !== "approved"
			|| approved.authorization !== "interactive-batch-start" || !Number.isFinite(Date.parse(approved.approvedAt))
			|| approved.binding?.projectId !== manifest?.project_id || approved.binding.mode !== (manifest.story_mode ?? "long")
			|| approved.bindingSha256 !== hash(json(approved.binding))
			|| !Number.isSafeInteger(approved.binding.chapterStart) || !Number.isSafeInteger(approved.binding.chapterEnd)
			|| chapter < approved.binding.chapterStart || chapter > approved.binding.chapterEnd) continue;
		const completed = await read(root, `state/prose-batch-confirmations/${name}`);
		if (completed?.batchId !== id || completed.bindingSha256 !== approved.bindingSha256
			|| completed.deliveryBasis !== "batch-start-authorization" || !Number.isFinite(Date.parse(completed.deliveredAt))
			|| !Array.isArray(completed.chapters) || completed.chapters.length !== approved.binding.chapterEnd - approved.binding.chapterStart + 1
			|| completed.chapters.some((entry, index) => entry.chapter !== approved.binding.chapterStart + index)) continue;
		const retained = completed.chapters.find(entry => entry.chapter === chapter);
		if (retained?.version === pointer.version && retained.path === pointer.path && retained.sha256 === pointer.sha256
			&& retained.reviewSha256 === pointer.reviewSha256) return;
	}
	throw new Error("batch prose awaits validated current-version delivery");
}
