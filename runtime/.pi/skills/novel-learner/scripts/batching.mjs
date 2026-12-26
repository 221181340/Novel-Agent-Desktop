import { createHash } from "node:crypto";
import { BATCH_PLAN_VERSION, PROMPT_VERSION, SCHEMA_VERSION } from "./constants.mjs";
import { chapterBatches } from "./source.mjs";

function now() {
	return new Date().toISOString();
}

function percentile90(values, fallback) {
	if (values.length === 0) return fallback;
	const ordered = [...values].sort((left, right) => left - right);
	return ordered[Math.ceil(ordered.length * 0.9) - 1];
}

function planFingerprint(chapters) {
	return createHash("sha256")
		.update(chapters.map((chapter) => `${chapter.chapter_id}:${chapter.text.length}`).join("|"))
		.digest("hex");
}

function batchRecord(bookId, task, chapters, batchIndex, outputTokensPerCard) {
	const characterCount = chapters.reduce((total, chapter) => total + chapter.text.length, 0);
	return {
		batch_id: `${bookId}:${task}:${batchIndex}`,
		batch_index: batchIndex,
		chapter_ids: chapters.map((chapter) => chapter.chapter_id),
		chapter_titles: chapters.map((chapter) => chapter.chapter_title),
		character_count: characterCount,
		estimated_input_tokens: Math.ceil(characterCount / 1.5),
		input_estimate_basis: "source_characters_only",
		predicted_output_tokens: Math.ceil(outputTokensPerCard * chapters.length),
		p90_output_tokens_per_card: outputTokensPerCard,
	};
}

function records(bookId, task, chapters, startIndex, maximumCharacters, maximumChapters, outputTokensPerCard) {
	return chapterBatches(chapters, maximumCharacters, maximumChapters).map((batch, offset) =>
		batchRecord(bookId, task, batch, startIndex + offset, outputTokensPerCard),
	);
}

export function createFixedBatchPlan({ bookId, task, chapters, sourceSha256, maximumCharacters, maximumChapters }) {
	const createdAt = now();
	return {
		plan_version: BATCH_PLAN_VERSION,
		task,
		book_id: bookId,
		source_sha256: sourceSha256,
		chapter_fingerprint: planFingerprint(chapters),
		prompt_version: PROMPT_VERSION,
		schema_version: SCHEMA_VERSION,
		strategy: "fixed_source_limits",
		configuration: { maximum_characters: maximumCharacters, maximum_chapters: maximumChapters },
		batches: records(bookId, task, chapters, 0, maximumCharacters, maximumChapters, 0),
		created_at: createdAt,
		updated_at: createdAt,
	};
}

export function createAdaptiveChapterBatchPlan({
	bookId,
	chapters,
	sourceSha256,
	maximumCharacters,
	maximumChapters,
	outputTokenBudget,
	initialOutputTokensPerCard,
}) {
	const effectiveMaximumChapters = Math.max(1, Math.min(maximumChapters, Math.floor(outputTokenBudget / initialOutputTokensPerCard)));
	const createdAt = now();
	return {
		plan_version: BATCH_PLAN_VERSION,
		task: "chapter_cards",
		book_id: bookId,
		source_sha256: sourceSha256,
		chapter_fingerprint: planFingerprint(chapters),
		prompt_version: PROMPT_VERSION,
		schema_version: SCHEMA_VERSION,
		strategy: "adaptive_output_budget",
		configuration: {
			maximum_characters: maximumCharacters,
			maximum_chapters: maximumChapters,
			output_token_budget: outputTokenBudget,
			initial_output_tokens_per_card: initialOutputTokensPerCard,
		},
		observations: [],
		revisions: [],
		batches: records(bookId, "chapter_cards", chapters, 0, maximumCharacters, effectiveMaximumChapters, initialOutputTokensPerCard),
		created_at: createdAt,
		updated_at: createdAt,
	};
}

export function validateBatchPlan(plan, { bookId, task, chapters, sourceSha256 }) {
	if (!plan || plan.plan_version !== BATCH_PLAN_VERSION) throw new Error(`${task} batch plan version mismatch`);
	if (plan.book_id !== bookId || plan.task !== task || plan.source_sha256 !== sourceSha256) throw new Error(`${task} batch plan identity mismatch`);
	if (plan.chapter_fingerprint !== planFingerprint(chapters)) throw new Error(`${task} batch plan chapter fingerprint mismatch`);
	const expectedIds = chapters.map((chapter) => chapter.chapter_id);
	const plannedIds = plan.batches.flatMap((batch) => batch.chapter_ids);
	if (expectedIds.length !== plannedIds.length || expectedIds.some((chapterId, index) => chapterId !== plannedIds[index])) {
		throw new Error(`${task} batch plan does not cover chapters exactly once in source order`);
	}
	return plan;
}

export function chaptersForBatch(planBatch, chapterById) {
	return planBatch.chapter_ids.map((chapterId) => {
		const chapter = chapterById.get(chapterId);
		if (!chapter) throw new Error(`batch plan references missing chapter ${chapterId}`);
		return chapter;
	});
}

export function recordPromptEstimate(plan, batchIndex, promptCharacters) {
	const batch = plan.batches[batchIndex];
	if (!batch) throw new Error(`batch plan has no batch ${batchIndex}`);
	plan.prompt_version = PROMPT_VERSION;
	plan.schema_version = SCHEMA_VERSION;
	batch.prompt_characters = promptCharacters;
	batch.estimated_input_tokens = Math.ceil(promptCharacters / 1.5);
	batch.input_estimate_basis = "complete_prompt_characters";
	plan.updated_at = now();
	return plan;
}

export function recordChapterBatchObservation(plan, chapters, completedBatchIndex, outputTokens) {
	if (!Number.isFinite(outputTokens) || outputTokens <= 0) return plan;
	const completed = plan.batches[completedBatchIndex];
	if (!completed) throw new Error(`chapter batch plan has no completed batch ${completedBatchIndex}`);
	const perCard = outputTokens / completed.chapter_ids.length;
	plan.observations = plan.observations.filter((observation) => observation.batch_id !== completed.batch_id);
	plan.observations.push({
		batch_id: completed.batch_id,
		batch_index: completedBatchIndex,
		chapter_count: completed.chapter_ids.length,
		output_tokens: outputTokens,
		output_tokens_per_card: Number(perCard.toFixed(2)),
		recorded_at: now(),
	});
	const p90 = percentile90(
		plan.observations.map((observation) => observation.output_tokens_per_card),
		plan.configuration.initial_output_tokens_per_card,
	);
	const effectiveMaximumChapters = Math.max(
		1,
		Math.min(plan.configuration.maximum_chapters, Math.floor(plan.configuration.output_token_budget / p90)),
	);
	const completedBatches = plan.batches.slice(0, completedBatchIndex + 1);
	const completedChapterIds = new Set(completedBatches.flatMap((batch) => batch.chapter_ids));
	const remaining = chapters.filter((chapter) => !completedChapterIds.has(chapter.chapter_id));
	const previousFuture = plan.batches.slice(completedBatchIndex + 1);
	const nextFuture = records(
		plan.book_id,
		"chapter_cards",
		remaining,
		completedBatchIndex + 1,
		plan.configuration.maximum_characters,
		effectiveMaximumChapters,
		p90,
	);
	plan.batches = [...completedBatches, ...nextFuture];
	plan.revisions.push({
		after_batch_index: completedBatchIndex,
		observed_p90_output_tokens_per_card: Number(p90.toFixed(2)),
		effective_maximum_chapters: effectiveMaximumChapters,
		previous_future_batch_count: previousFuture.length,
		new_future_batch_count: nextFuture.length,
		updated_at: now(),
	});
	plan.updated_at = now();
	return plan;
}

export function salvagePartialChapterBatch(plan, chapters, batchIndex, acceptedCardCount, outputTokens) {
	const current = plan.batches[batchIndex];
	if (!current) throw new Error(`chapter batch plan has no partial batch ${batchIndex}`);
	if (!Number.isInteger(acceptedCardCount) || acceptedCardCount <= 0 || acceptedCardCount >= current.chapter_ids.length) {
		throw new Error("partial chapter salvage requires a non-empty proper prefix");
	}
	const chapterById = new Map(chapters.map((chapter) => [chapter.chapter_id, chapter]));
	const acceptedChapters = current.chapter_ids.slice(0, acceptedCardCount).map((chapterId) => {
		const chapter = chapterById.get(chapterId);
		if (!chapter) throw new Error(`partial chapter salvage references missing chapter ${chapterId}`);
		return chapter;
	});
	const priorMaximum = plan.configuration.maximum_chapters;
	const nextMaximum = Math.max(acceptedCardCount, Math.min(10, acceptedCardCount * 2, priorMaximum));
	const outputTokensPerCard = Number.isFinite(outputTokens) && outputTokens > 0
		? outputTokens / acceptedCardCount
		: plan.configuration.initial_output_tokens_per_card;
	const acceptedBatch = batchRecord(plan.book_id, "chapter_cards", acceptedChapters, batchIndex, outputTokensPerCard);
	acceptedBatch.recovered_from_partial_response = true;
	acceptedBatch.original_requested_chapter_count = current.chapter_ids.length;
	plan.batches[batchIndex] = acceptedBatch;
	plan.configuration.maximum_chapters = nextMaximum;
	recordChapterBatchObservation(plan, chapters, batchIndex, outputTokens);
	const revision = plan.revisions.at(-1);
	if (revision) {
		revision.revision_type = "partial_prefix_salvage";
		revision.accepted_prefix_chapters = acceptedCardCount;
		revision.original_requested_chapters = current.chapter_ids.length;
		revision.previous_maximum_chapters = priorMaximum;
		revision.new_maximum_chapters = nextMaximum;
	}
	return plan;
}

export function reconfigureAdaptiveChapterBatchPlan(plan, chapters, completedBatchIndexes, configuration) {
	const completed = [...new Set(completedBatchIndexes)].sort((left, right) => left - right);
	if (completed.some((value, index) => value !== index)) throw new Error("completed chapter batches must be contiguous before plan reconfiguration");
	const completedBatchCount = completed.length;
	const completedBatches = plan.batches.slice(0, completedBatchCount);
	const previousFutureBatchCount = Math.max(0, plan.batches.length - completedBatchCount);
	const completedChapterIds = new Set(completedBatches.flatMap((batch) => batch.chapter_ids));
	const remaining = chapters.filter((chapter) => !completedChapterIds.has(chapter.chapter_id));
	const effectiveMaximumChapters = Math.max(
		1,
		Math.min(configuration.maximum_chapters, Math.floor(configuration.output_token_budget / configuration.initial_output_tokens_per_card)),
	);
	const archivedObservations = [...(plan.archived_observations ?? []), ...(plan.observations ?? [])];
	plan.configuration = {
		maximum_characters: configuration.maximum_characters,
		maximum_chapters: configuration.maximum_chapters,
		output_token_budget: configuration.output_token_budget,
		initial_output_tokens_per_card: configuration.initial_output_tokens_per_card,
	};
	plan.prompt_version = PROMPT_VERSION;
	plan.schema_version = SCHEMA_VERSION;
	plan.archived_observations = archivedObservations;
	plan.observations = [];
	plan.batches = [
		...completedBatches,
		...records(plan.book_id, "chapter_cards", remaining, completedBatchCount, configuration.maximum_characters, effectiveMaximumChapters, configuration.initial_output_tokens_per_card),
	];
	plan.revisions.push({
		after_batch_index: completedBatchCount - 1,
		revision_type: "configuration_change",
		observed_p90_output_tokens_per_card: configuration.initial_output_tokens_per_card,
		effective_maximum_chapters: effectiveMaximumChapters,
		previous_future_batch_count: previousFutureBatchCount,
		new_future_batch_count: plan.batches.length - completedBatchCount,
		updated_at: now(),
	});
	plan.updated_at = now();
	return plan;
}

export function createOverlappingChapterWindows(chapters, maximumChapters, overlapChapters) {
	if (!Number.isInteger(maximumChapters) || maximumChapters <= 0) throw new Error("maximumChapters must be a positive integer");
	if (!Number.isInteger(overlapChapters) || overlapChapters < 0 || overlapChapters >= maximumChapters) throw new Error("overlapChapters must be between zero and maximumChapters - 1");
	if (chapters.length === 0) return [];
	const windows = [];
	const step = maximumChapters - overlapChapters;
	for (let start = 0; start < chapters.length; start += step) {
		const window = chapters.slice(start, start + maximumChapters);
		if (window.length === 0) break;
		windows.push(window);
		if (start + maximumChapters >= chapters.length) break;
	}
	return windows;
}
