import { existsSync } from "node:fs";
import {
	DEFAULT_FOCUS_BATCH_CHARACTERS,
	DEFAULT_FOCUS_BATCH_MAX_CHAPTERS,
	DEFAULT_SEMANTIC_BATCH_CHARACTERS,
	DEFAULT_SEMANTIC_BATCH_MAX_CHAPTERS,
	PIPELINE_STAGES,
	PIPELINE_VERSION,
	SCHEMA_VERSION,
} from "./constants.mjs";
import { compileCrossBookRules } from "./compiler.mjs";
import { canonicalSceneId, normalizeEvidenceSpan, validateEvidenceSpan } from "./evidence-span.mjs";
import {
	chaptersForBatch,
	createFixedBatchPlan,
	recordPromptEstimate,
	validateBatchPlan,
} from "./batching.mjs";
import { buildBookSynthesisContext, buildKnowledgeCompilationContext } from "./context.mjs";
import { ensureDirectory, readJson, readJsonl, upsertJsonl, writeJsonAtomic, writeJsonlAtomic } from "./io.mjs";
import { knowledgePaths } from "./paths.mjs";
import {
	ModelCallTimeoutError,
	ModelResponseError,
	ResponseSchemaValidationError,
} from "./pi-adapter.mjs";
import {
	focusChapterPrompt,
	classificationPrompt,
	knowledgeCompilationPrompt,
	openingBundlePrompt,
	openingChapterPrompt,
	openingEditorPrompt,
	openingEvidencePrompt,
	openingProsePrompt,
	openingScenePrompt,
	semanticUnitPrompt,
	storyFocusArbitrationPrompt,
	structureExperienceSynthesisPrompt,
} from "./prompts.mjs";
import { buildSkillIndexes } from "./retrieval.mjs";
import {
	rejectPlotSummaryEvidence,
	validateArcCard,
	validateArtifact,
	validateChapterIndex,
	validateDeferredFocusCandidate,
	validateFocusSelectionManifest,
	validateMechanismEvidence,
	validateOpeningBundle,
	validateOpeningChapterCard,
	validateOpeningProseCase,
	validateOpeningSceneCard,
	validateSemanticUnit,
	ValidationError,
} from "./schemas.mjs";
import { focusChapterBudget, selectFocusPortfolio, validateFocusSelection } from "./selection.mjs";
import { chapterTitlesEquivalent, loadNovelSource } from "./source.mjs";
import { CATEGORY_TAXONOMY_VERSION, classificationTags, normalizeBookClassification } from "./taxonomy.mjs";
import {
	compactChapterIndexForArbitration,
	compactSemanticForArbitration,
	validateArcCoverage,
} from "./context.mjs";

function now() {
	return new Date().toISOString();
}

async function analyzeValidated(adapter, task, prompt, context, validate) {
	if (typeof adapter.recoverStrictResponses === "function") {
		for (const recovered of await adapter.recoverStrictResponses(task, context)) {
			try {
				const result = validate(recovered.payload);
				adapter.lastResponseRecord = { ...recovered.record, recovered_from_saved_response: true };
				return result;
			} catch {
				// Saved responses are reusable only after current deterministic validation succeeds.
			}
		}
	}
	const payload = await adapter.analyze(task, prompt, { ...context, validationAttempt: 0 });
	try {
		return validate(payload);
	} catch (error) {
		if (typeof adapter.recordTaskValidationError === "function") {
			await adapter.recordTaskValidationError(error);
		}
		throw error;
	}
}

function defaultState(bookId, sourceHash, configuration, modelRouting) {
	return {
		book_id: bookId,
		status: "in_progress",
		learning_mode: "continuous_semantic_focus",
		pipeline_version: PIPELINE_VERSION,
		schema_version: SCHEMA_VERSION,
		source_sha256: sourceHash,
		batch_configuration: configuration,
		model_routing: modelRouting,
		current_stage: PIPELINE_STAGES[0],
		completed_semantic_batches: [],
		completed_focus_batches: [],
		story_focus_arbitration_completed: false,
		focus_selection_completed: false,
		classification_completed: false,
		opening_super_completed: false,
		synthesis_structure_experience_completed: false,
		synthesis_knowledge_compilation_completed: false,
		rule_aggregation: { status: "not_due", transaction_ids: [], checked_at: null },
		completed_synthesis_tasks: [],
		last_error: null,
		updated_at: now(),
	};
}

function proseStatistics(chapter) {
	const body = chapter.text;
	const sentences = body.split(/[。！？!?]+/u).map((value) => value.trim()).filter(Boolean);
	const paragraphs = body.split(/\r?\n+/u).map((value) => value.trim()).filter(Boolean);
	const sentenceLengths = sentences.map((value) => value.length);
	const paragraphLengths = paragraphs.map((value) => value.length);
	const average = (values) => (values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : 0);
	const distribution = (values) => {
		const ranges = [[0, 10], [11, 20], [21, 40], [41, 80], [81, Number.MAX_SAFE_INTEGER]];
		return ranges.map(([minimum, maximum]) => ({
			minimum,
			maximum,
			count: values.filter((value) => value >= minimum && value <= maximum).length,
		}));
	};
	const dialogueCharacters = [...body.matchAll(/[“"][^”"]*[”"]/gu)].reduce((sum, match) => sum + match[0].length, 0);
	return {
		chapter_id: chapter.chapter_id,
		character_count: body.length,
		sentence_count: sentences.length,
		sentence_length_distribution: distribution(sentenceLengths),
		average_sentence_length: average(sentenceLengths),
		maximum_sentence_length: Math.max(0, ...sentenceLengths),
		paragraph_count: paragraphs.length,
		paragraph_length_distribution: distribution(paragraphLengths),
		average_paragraph_length: average(paragraphLengths),
		maximum_paragraph_length: Math.max(0, ...paragraphLengths),
		dialogue_character_ratio: Number((dialogueCharacters / Math.max(1, body.length)).toFixed(4)),
	};
}

async function saveState(path, state, updates = {}) {
	Object.assign(state, updates, { updated_at: now() });
	await writeJsonAtomic(path, state);
}

function batchConfiguration(options) {
	const legacySemanticCharacters = options.batchCharacters;
	const configuration = {
		semantic: {
			maximum_characters: options.semanticBatchCharacters ?? legacySemanticCharacters ?? DEFAULT_SEMANTIC_BATCH_CHARACTERS,
			maximum_chapters: options.semanticBatchMaxChapters ?? DEFAULT_SEMANTIC_BATCH_MAX_CHAPTERS,
		},
		focus: {
			maximum_characters: options.focusBatchCharacters ?? DEFAULT_FOCUS_BATCH_CHARACTERS,
			maximum_chapters: options.focusBatchMaxChapters ?? DEFAULT_FOCUS_BATCH_MAX_CHAPTERS,
		},
	};
	for (const [name, value] of [
		["semantic.maximum_characters", configuration.semantic.maximum_characters],
		["semantic.maximum_chapters", configuration.semantic.maximum_chapters],
		["focus.maximum_characters", configuration.focus.maximum_characters],
		["focus.maximum_chapters", configuration.focus.maximum_chapters],
	]) {
		if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
	}
	return configuration;
}

async function initialize({
	root,
	sourceFile,
	bookId,
	title,
	synopsis,
	primaryCategory,
	auxiliaryCategories,
	tags,
	chapterLimit,
	configuration,
	modelRouting,
}) {
	if (!bookId?.trim()) throw new Error("book_id is required");
	const source = await loadNovelSource(sourceFile);
	if (chapterLimit) source.chapters = source.chapters.slice(0, chapterLimit);
	const paths = knowledgePaths(root, bookId);
	const existingState = await readJson(paths.state, null);
	const existingMetadata = await readJson(paths.metadata, null);
	if (existingState && existingState.source_sha256 !== source.source_sha256) {
		throw new Error("source changed after learning began; use a new book_id");
	}
	if (
		existingState
		&& (existingState.pipeline_version !== PIPELINE_VERSION || existingState.schema_version !== SCHEMA_VERSION)
	) {
		throw new Error(
			`book ${bookId} belongs to paused legacy pipeline ${existingState.pipeline_version ?? "unknown"}`
			+ ` / schema ${existingState.schema_version ?? "unknown"}; existing artifacts remain untouched and must not be resumed with pipeline ${PIPELINE_VERSION}`,
		);
	}
	const priorSemanticCharacters = existingState?.batch_configuration?.semantic.maximum_characters;
	if (existingState?.completed_semantic_batches?.length && priorSemanticCharacters !== configuration.semantic.maximum_characters) {
		throw new Error("semantic batch size changed after learning began; resume with the recorded semantic plan or use a new book_id");
	}

	await ensureDirectory(paths.bookDirectory);
	const state = {
		...defaultState(bookId, source.source_sha256, configuration, modelRouting),
		...(existingState ?? {}),
		batch_configuration: configuration,
		model_routing: modelRouting,
	};
	const normalizedClassification = normalizeBookClassification({
		primary_category: primaryCategory ?? existingMetadata?.primary_category ?? null,
		auxiliary_categories: auxiliaryCategories ?? existingMetadata?.auxiliary_categories ?? existingMetadata?.compatible_categories ?? [],
		tags: tags ?? existingMetadata?.tags ?? [],
	});
	const metadata = {
		book_id: bookId,
		title: title ?? existingMetadata?.title ?? source.source_name.replace(/\.txt$/iu, ""),
		synopsis: synopsis ?? existingMetadata?.synopsis ?? "",
		source_path: sourceFile,
		source_sha256: source.source_sha256,
		source_encoding: source.encoding,
		chapter_count: source.chapters.length,
		learning_mode: "continuous_semantic_focus",
		learning_scope: chapterLimit ? `calibration_first_${chapterLimit}` : "complete_book",
		batch_configuration: configuration,
		model_routing: modelRouting,
		primary_category: normalizedClassification.primary_category,
		auxiliary_categories: normalizedClassification.auxiliary_categories,
		branch_categories: normalizedClassification.branch_categories,
		tags: normalizedClassification.tags,
		compatible_categories: normalizedClassification.auxiliary_categories,
		classification_taxonomy_version: CATEGORY_TAXONOMY_VERSION,
		pipeline_version: PIPELINE_VERSION,
		schema_version: SCHEMA_VERSION,
		created_at: existingMetadata?.created_at ?? now(),
	};
	await writeJsonAtomic(paths.metadata, metadata);
	await writeJsonlAtomic(paths.chapters, source.chapters);
	if (!existingState) {
		await writeJsonlAtomic(paths.mechanismEvidence, []);
		await writeJsonlAtomic(paths.observations, []);
		await writeJsonlAtomic(paths.bookGaps, []);
	}

	let semanticBatchPlan = await readJson(paths.semanticBatchPlan, null);
	if (!semanticBatchPlan) {
		semanticBatchPlan = createFixedBatchPlan({
			bookId,
			task: "semantic_unit",
			chapters: source.chapters,
			sourceSha256: source.source_sha256,
			maximumCharacters: configuration.semantic.maximum_characters,
			maximumChapters: configuration.semantic.maximum_chapters,
		});
		await writeJsonAtomic(paths.semanticBatchPlan, semanticBatchPlan);
	}
	validateBatchPlan(semanticBatchPlan, {
		bookId,
		task: "semantic_unit",
		chapters: source.chapters,
		sourceSha256: source.source_sha256,
	});
	await saveState(paths.state, state);
	return { source, paths, state, metadata, semanticBatchPlan };
}

function chapterNumber(chapterId) {
	const match = String(chapterId).match(/(\d+)$/u);
	return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

function orderedSemanticUnits(units) {
	return [...units].sort(
		(left, right) => chapterNumber(left.chapter_range?.split("-")[0]) - chapterNumber(right.chapter_range?.split("-")[0]),
	);
}

function orderedChapterIndexes(indexes) {
	return [...indexes].sort((left, right) => left.chapter_index - right.chapter_index);
}

function coversOpeningChapters(rows, openingChapters) {
	const expectedChapterIds = new Set(openingChapters.map((chapter) => chapter.chapter_id));
	const actualChapterIds = new Set(rows.map((row) => row.chapter_id));
	return rows.length >= expectedChapterIds.size && [...expectedChapterIds].every((chapterId) => actualChapterIds.has(chapterId));
}

function validateRows(name, rows) {
	for (const row of rows) validateArtifact(name, row);
	return rows;
}

function validExisting(value, validate) {
	try {
		return validate(value);
	} catch {
		return null;
	}
}

export function advancePastTimedOutFocusBatch(state, batchIndex, error) {
	if (!(error instanceof ModelCallTimeoutError)) return false;
	state.current_batch = batchIndex + 1;
	return true;
}

const MAX_FOCUS_GENERATION_ATTEMPTS = 3;

export function isRetryableFocusFailure(error) {
	if (
		error instanceof ResponseSchemaValidationError
		|| error instanceof ModelResponseError
		|| error instanceof ValidationError
	) return true;
	const message = error instanceof Error ? error.message : String(error);
	if (/model call exited 4294967295/iu.test(message)) return false;
	return /strict JSON protocol failed|model JSON repair failed|model call exited|returned no assistant message_end event|servers are currently overloaded/iu.test(message);
}

export function resumeFocusBatchIndex(state) {
	const focusStageIndex = PIPELINE_STAGES.indexOf("focus_chapter_learning");
	const currentStageIndex = PIPELINE_STAGES.indexOf(state.current_stage);
	if (currentStageIndex > focusStageIndex) return Number.POSITIVE_INFINITY;
	if (state.current_stage === "focus_chapter_learning" && Number.isInteger(state.current_batch)) {
		return state.current_batch;
	}
	return 0;
}

function classificationContext(metadata, storyAnalysis, arcCards, chapterIndexes) {
	const sampleStep = Math.max(1, Math.ceil(chapterIndexes.length / 24));
	return {
		book: {
			book_id: metadata.book_id,
			title: metadata.title,
			synopsis: metadata.synopsis,
			chapter_count: metadata.chapter_count,
		},
		story_focus_analysis: storyAnalysis,
		story_arcs: arcCards.map((arc) => ({
			arc_id: arc.arc_id,
			chapter_range: arc.chapter_range,
			stage_goal: arc.stage_goal,
			core_question: arc.core_question,
			boundary_reason: arc.boundary_reason,
			story_engine_change: arc.story_engine_change,
			payoff: arc.payoff,
		})),
		chapter_signals: chapterIndexes
			.filter((_, index) => index % sampleStep === 0 || index === chapterIndexes.length - 1)
			.map((record) => ({
				chapter_id: record.chapter_id,
				chapter_function: record.chapter_function,
				main_goal: record.main_goal,
				state_change: record.state_change,
				reader_payoff: record.reader_payoff,
				focus_tags: record.focus_tags,
			})),
	};
}

async function ensureBookClassification({
	adapter,
	bookId,
	paths,
	state,
	metadata,
	storyAnalysis,
	arcCards,
	chapterIndexes,
	force = false,
}) {
	if (
		!force
		&& metadata.primary_category
		&& Array.isArray(metadata.auxiliary_categories)
		&& Array.isArray(metadata.tags)
		&& (
			state.classification_completed
			|| (
				metadata.classification?.auxiliary_categories
				&& metadata.classification?.tags
			)
		)
	) {
		const normalized = normalizeBookClassification(metadata);
		metadata.primary_category = normalized.primary_category;
		metadata.auxiliary_categories = normalized.auxiliary_categories;
		metadata.branch_categories = normalized.branch_categories;
		metadata.tags = normalized.tags;
		metadata.compatible_categories = metadata.auxiliary_categories;
		metadata.classification_taxonomy_version = CATEGORY_TAXONOMY_VERSION;
		metadata.classification ??= {
			primary_category: metadata.primary_category,
			auxiliary_categories: metadata.auxiliary_categories,
			tags: metadata.tags,
			new_category_proposals: [],
			source: state.classification_completed ? "persisted_state" : "provided",
			taxonomy_version: CATEGORY_TAXONOMY_VERSION,
			classified_at: now(),
		};
		metadata.classification.primary_category = metadata.primary_category;
		metadata.classification.auxiliary_categories = metadata.auxiliary_categories;
		metadata.classification.tags = metadata.tags;
		metadata.classification.branch_categories = metadata.branch_categories;
		metadata.classification.taxonomy_version = CATEGORY_TAXONOMY_VERSION;
		await writeJsonAtomic(paths.metadata, metadata);
		state.classification_completed = true;
		await saveState(paths.state, state);
		return metadata.classification;
	}
	if (!storyAnalysis || arcCards.length === 0 || chapterIndexes.length === 0) {
		throw new ValidationError("book classification requires validated story analysis, arcs, and chapter indexes");
	}
	await saveState(paths.state, state, { current_stage: "book_classification", current_batch: null });
	const context = classificationContext(metadata, storyAnalysis, arcCards, chapterIndexes);
	const classification = await analyzeValidated(
		adapter,
		"classification",
		classificationPrompt(context),
		{
			bookId,
			batchId: `${bookId}:classification`,
			contextView: "validated_story_focus_arcs+deterministic_chapter_signal_sample",
			...context,
		},
		(payload) => validateArtifact("classification", payload.classification),
	);
	const normalized = normalizeBookClassification(classification);
	metadata.primary_category = normalized.primary_category;
	metadata.auxiliary_categories = normalized.auxiliary_categories;
	metadata.branch_categories = normalized.branch_categories;
	metadata.tags = normalized.tags;
	metadata.compatible_categories = normalized.auxiliary_categories;
	metadata.classification_taxonomy_version = CATEGORY_TAXONOMY_VERSION;
	metadata.classification = {
		...classification,
		primary_category: normalized.primary_category,
		auxiliary_categories: normalized.auxiliary_categories,
		branch_categories: normalized.branch_categories,
		tags: normalized.tags,
		source: "model",
		taxonomy_version: CATEGORY_TAXONOMY_VERSION,
		classified_at: now(),
	};
	await writeJsonAtomic(paths.metadata, metadata);
	state.classification_completed = true;
	await saveState(paths.state, state);
	return metadata.classification;
}

function mechanismRows(payload, bookId, chapters, categoryTags, sourceStage, sceneCards = []) {
	const byChapter = new Map(chapters.map((chapter) => [chapter.chapter_id, chapter]));
	const knownChapterIds = [...byChapter.keys()];
	const knownSceneIds = sceneCards.map((card) => canonicalSceneId(card.chapter_id, card.scene_id));
	return (payload.mechanism_evidence ?? []).map((row, index) => {
		const chapter = byChapter.get(row.chapter_id);
		const normalized = normalizeEvidenceSpan({
			...row,
			case_id: row.case_id || `${bookId}-CASE-${row.chapter_id ?? "BOOK"}-${String(index + 1).padStart(3, "0")}`,
			book_id: bookId,
			scene_id: row.scene_id || "chapter_level",
			category_tags: row.category_tags?.length ? row.category_tags : categoryTags,
			source_status: chapter?.source_status ?? row.source_status ?? "complete",
			source_stage: sourceStage,
		}, { knownChapterIds, knownSceneIds });
		try {
			validateEvidenceSpan(normalized, { knownChapterIds, knownSceneIds });
		} catch (error) {
			throw new ValidationError(error instanceof Error ? error.message : String(error));
		}
		validateMechanismEvidence(normalized);
		rejectPlotSummaryEvidence(normalized);
		return normalized;
	});
}

function validateSemanticBatchResult(payload, {
	bookId,
	batchIndex,
	semanticBatch,
	sourceSha256,
}) {
	const expectedIds = semanticBatch.map((chapter) => chapter.chapter_id);
	const chapterIndexes = (payload.chapter_indexes ?? []).map((record, index) => ({
		...record,
		chapter_id: record.chapter_id || expectedIds[index],
		chapter_index: semanticBatch[index]?.chapter_index,
		chapter_title: semanticBatch[index]?.chapter_title ?? record.chapter_title,
		book_id: bookId,
		source_sha256: sourceSha256,
	}));
	if (
		chapterIndexes.length !== semanticBatch.length
		|| chapterIndexes.some((record, index) =>
			record.chapter_id !== expectedIds[index]
			|| !chapterTitlesEquivalent(record.chapter_title, semanticBatch[index].chapter_title))
	) {
		throw new ValidationError(`semantic batch ${batchIndex} chapter indexes are incomplete, out of order, or mismatched`);
	}
	for (const record of chapterIndexes) validateChapterIndex(record);
	const unit = {
		...validateSemanticUnit({
			...payload.semantic_unit,
			semantic_unit_id: payload.semantic_unit?.semantic_unit_id
				|| `${bookId}-SEM-${String(batchIndex + 1).padStart(3, "0")}`,
			chapter_range: `${semanticBatch[0].chapter_id}-${semanticBatch.at(-1).chapter_id}`,
			book_id: bookId,
			source_sha256: sourceSha256,
		}),
		rolling_state: validateArtifact("rolling_state", payload.rolling_state),
	};
	return { unit, chapterIndexes };
}

async function runOpeningLearning({
	adapter,
	bookId,
	source,
	paths,
	state,
	metadata,
	chapterIndexes,
	categoryTags,
}) {
	if (state.opening_super_completed) return;
	await saveState(paths.state, state, { current_stage: "opening_super_learning", current_batch: null });
	const openingChapters = source.chapters.slice(0, 3);
	const openingIndexes = chapterIndexes.filter((record) =>
		openingChapters.some((chapter) => chapter.chapter_id === record.chapter_id));
	let specialChapterCards = validExisting(await readJsonl(paths.openingChapterCards), (rows) => {
		if (
			rows.length !== openingChapters.length
			|| new Set(rows.map((row) => row.chapter_id)).size !== openingChapters.length
		) throw new ValidationError("stored opening chapter cards are incomplete");
		return rows.map(validateOpeningChapterCard);
	});
	if (!specialChapterCards) {
		specialChapterCards = [];
		for (let openingIndex = 0; openingIndex < openingChapters.length; openingIndex += 1) {
			const chapter = openingChapters[openingIndex];
			const chapterIndex = openingIndexes.find((record) => record.chapter_id === chapter.chapter_id);
			const card = await analyzeValidated(
				adapter,
				"opening_chapter",
				openingChapterPrompt({
					bookId,
					chapterNumber: openingIndex + 1,
					title: metadata.title,
					synopsis: metadata.synopsis,
					chapter,
					chapterIndex,
				}),
				{
					bookId,
					batchId: `${bookId}:opening_chapter:${openingIndex + 1}`,
					contextView: "full_opening_chapter+verified_lightweight_chapter_index",
					chapterNumber: openingIndex + 1,
					chapter,
					chapterIndex,
				},
				(payload) => validateOpeningChapterCard(payload.opening_chapter_card),
			);
			specialChapterCards.push(card);
		}
		await writeJsonlAtomic(paths.openingChapterCards, specialChapterCards);
	}

	let sceneCards = validExisting(await readJsonl(paths.openingSceneCards), (rows) => {
		if (!coversOpeningChapters(rows, openingChapters)) throw new ValidationError("stored opening scene cards are incomplete");
		return rows.map(validateOpeningSceneCard);
	});
	if (!sceneCards) {
		sceneCards = await analyzeValidated(
			adapter,
			"opening_scenes",
			openingScenePrompt({ bookId, chapters: openingChapters, openingChapterCards: specialChapterCards }),
			{
				bookId,
				batchId: `${bookId}:opening_scenes`,
				contextView: "full_opening_chapters+validated_opening_chapter_cards",
				chapters: openingChapters,
				openingChapterCards: specialChapterCards,
			},
			(payload) => {
				const rows = payload.opening_scene_cards ?? [];
				if (!coversOpeningChapters(rows, openingChapters)) throw new ValidationError("opening scene analysis must cover every opening chapter");
				return rows.map(validateOpeningSceneCard);
			},
		);
		await writeJsonlAtomic(paths.openingSceneCards, sceneCards);
	}

	const statistics = openingChapters.map(proseStatistics);
	for (const row of statistics) validateArtifact("opening_prose_statistics", row);
	let proseCases = validExisting(await readJsonl(paths.openingProseCases), (rows) => {
		if (
			rows.length !== openingChapters.length
			|| new Set(rows.map((row) => row.chapter_id)).size !== openingChapters.length
		) throw new ValidationError("stored opening prose cases are incomplete");
		return rows.map((row) => validateOpeningProseCase({
			...row,
			program_statistics: statistics.find((item) => item.chapter_id === row.chapter_id)
				?? row.program_statistics,
		}));
	});
	if (!proseCases) {
		proseCases = await analyzeValidated(
			adapter,
			"opening_prose",
			openingProsePrompt({ bookId, chapters: openingChapters, programStatistics: statistics }),
			{
				bookId,
				batchId: `${bookId}:opening_prose`,
				contextView: "full_opening_chapters+deterministic_prose_statistics",
				chapters: openingChapters,
				proseStatistics: statistics,
			},
			(payload) => {
				const rows = payload.opening_prose_cases ?? [];
				if (
					rows.length !== openingChapters.length
					|| new Set(rows.map((row) => row.chapter_id)).size !== openingChapters.length
				) throw new ValidationError("opening prose analysis must cover every opening chapter");
				return rows.map((row) => validateOpeningProseCase({
					...row,
					program_statistics: statistics.find((item) => item.chapter_id === row.chapter_id)
						?? row.program_statistics,
				}));
			},
		);
		await writeJsonlAtomic(paths.openingProseCases, proseCases);
	}

	let editorReview = validExisting(await readJson(paths.openingEditorReview, null), (review) => {
		const checked = validateArtifact("opening_editor_review", review);
		if (checked.chapter_reviews.length !== openingChapters.length) {
			throw new ValidationError("stored opening editor review must cover every opening chapter");
		}
		return checked;
	});
	if (!editorReview) {
		editorReview = await analyzeValidated(
			adapter,
			"opening_editor",
			openingEditorPrompt({
				bookId,
				chapters: openingChapters,
				chapterCards: specialChapterCards,
				sceneCards,
				proseCases,
			}),
			{
				bookId,
				batchId: `${bookId}:opening_editor`,
				contextView: "full_opening_chapters+validated_opening_cards_scenes_prose",
				chapters: openingChapters,
				chapterCards: specialChapterCards,
				sceneCards,
				proseCases,
			},
			(payload) => {
				const review = validateArtifact("opening_editor_review", payload.opening_editor_review);
				if (review.chapter_reviews.length !== openingChapters.length) {
					throw new ValidationError("opening editor review must cover every opening chapter");
				}
				return review;
			},
		);
		await writeJsonAtomic(paths.openingEditorReview, editorReview);
	}

	let bundle = validExisting(await readJson(paths.openingBundle, null), (record) => {
		const checked = validateOpeningBundle(record);
		if (!checked.causal_chain.length) throw new ValidationError("stored opening bundle lacks causal chain");
		return checked;
	});
	if (!bundle) {
		bundle = await analyzeValidated(
			adapter,
			"opening_bundle",
			openingBundlePrompt({ bookId, chapterCards: specialChapterCards, sceneCards, editorReview }),
			{
				bookId,
				batchId: `${bookId}:opening_bundle`,
				contextView: "validated_opening_chapter_scene_editor_products",
				chapterCards: specialChapterCards,
				sceneCards,
				editorReview,
			},
			(payload) => {
				const checked = validateOpeningBundle(payload.opening_bundle);
				if (!checked.causal_chain.length) throw new ValidationError("opening bundle lacks causal chain");
				return checked;
			},
		);
		await writeJsonAtomic(paths.openingBundle, bundle);
	}

	const openingEvidencePayload = await analyzeValidated(
		adapter,
		"opening_evidence",
		openingEvidencePrompt({
			bookId,
			chapterCards: specialChapterCards,
			sceneCards,
			proseCases,
			editorReview,
			bundle,
			categoryTags,
		}),
		{
			bookId,
			batchId: `${bookId}:opening_evidence`,
			contextView: "validated_opening_products_for_canonical_evidence",
			chapterCards: specialChapterCards,
			sceneCards,
			proseCases,
			editorReview,
			bundle,
		},
		(payload) => {
			const normalized = {
				...payload,
				opening_mechanism_evidence: mechanismRows(
				{ mechanism_evidence: payload.opening_mechanism_evidence ?? [] },
				bookId,
				openingChapters,
				categoryTags,
				"opening_super_learning",
				sceneCards,
			),
				opening_failures: validateRows("failure_case", payload.opening_failures ?? []),
				opening_revisions: validateRows("revision_case", payload.opening_revisions ?? []),
				opening_observations: validateRows("single_book_observation", payload.opening_observations ?? []),
				non_publication_decisions: validateRows(
				"non_publication_decision",
				payload.non_publication_decisions ?? [],
			),
			};
			const evidenceIds = new Set(normalized.opening_mechanism_evidence.map((row) => row.case_id));
			for (const observation of normalized.opening_observations) {
				const referencedIds = new Set([
					...observation.supporting_case_ids,
					...observation.challenge_case_ids,
					...observation.failure_case_ids,
					...observation.boundary_case_ids,
				]);
				if (referencedIds.size < 2 || [...referencedIds].some((id) => !evidenceIds.has(id))) {
					throw new ValidationError("opening observation requires at least two canonical opening mechanism evidence cases");
				}
			}
			return normalized;
		},
	);
	// These opening files preserve the existing super-deep audit products. Only the
	// canonical three JSONL files below are read by cross-book compilation and Skills.
	await writeJsonlAtomic(
		paths.openingMechanismEvidence,
		openingEvidencePayload.opening_mechanism_evidence,
	);
	await writeJsonlAtomic(paths.openingFailures, openingEvidencePayload.opening_failures);
	await writeJsonlAtomic(paths.openingRevisions, openingEvidencePayload.opening_revisions);
	await writeJsonlAtomic(paths.openingObservations, openingEvidencePayload.opening_observations);
	await writeJsonlAtomic(
		paths.openingNonPublicationDecisions,
		openingEvidencePayload.non_publication_decisions,
	);
	await upsertJsonl(
		paths.mechanismEvidence,
		openingEvidencePayload.opening_mechanism_evidence,
		(row) => row.case_id,
	);
	await upsertJsonl(
		paths.observations,
		openingEvidencePayload.opening_observations,
		(row) => row.observation_id,
	);
	state.opening_super_completed = true;
	await saveState(paths.state, state);
}

export async function runLearningPipeline(options) {
	const {
		root,
		sourceFile,
		bookId,
		adapter,
		title,
		synopsis,
		primaryCategory,
		auxiliaryCategories,
		tags,
		stopAfterStage = undefined,
		chapterLimit = undefined,
	} = options;
	if (!adapter?.analyze) throw new Error("learning requires a semantic adapter");
	const configuration = batchConfiguration(options);
	const modelRouting = typeof adapter.routingSnapshot === "function" ? adapter.routingSnapshot() : null;
	const initialized = await initialize({
		root,
		sourceFile,
		bookId,
		title,
		synopsis,
		primaryCategory,
		auxiliaryCategories,
		tags,
		chapterLimit,
		configuration,
		modelRouting,
	});
	const {
		source,
		paths,
		state,
		metadata,
		semanticBatchPlan,
	} = initialized;
	const resumeFocusBatch = resumeFocusBatchIndex(state);
	const chapterById = new Map(source.chapters.map((chapter) => [chapter.chapter_id, chapter]));
	let categoryTags = classificationTags(metadata);

	try {
		await saveState(paths.state, state, { status: "in_progress", last_error: null });
		let semanticUnits = orderedSemanticUnits(await readJsonl(paths.semanticUnits));
		let chapterIndexes = orderedChapterIndexes(await readJsonl(paths.chapterIndexes));
		let rollingState = semanticUnits.at(-1)?.rolling_state ?? {};
		for (let index = 0; index < semanticBatchPlan.batches.length; index += 1) {
			if (state.completed_semantic_batches.includes(index)) continue;
			const semanticBatch = chaptersForBatch(semanticBatchPlan.batches[index], chapterById);
			await saveState(paths.state, state, { current_stage: "semantic_learning", current_batch: index });
			const prompt = semanticUnitPrompt({ bookId, chapters: semanticBatch, previousState: rollingState });
			recordPromptEstimate(semanticBatchPlan, index, prompt.length);
			await writeJsonAtomic(paths.semanticBatchPlan, semanticBatchPlan);
			const result = await analyzeValidated(
				adapter,
				"semantic_unit",
				prompt,
				{
					bookId,
					batchIndex: index,
					batchId: semanticBatchPlan.batches[index].batch_id,
					contextView: "full_current_semantic_batch+verified_previous_rolling_state",
					chapters: semanticBatch,
				},
				(payload) => validateSemanticBatchResult(payload, {
					bookId,
					batchIndex: index,
					semanticBatch,
					sourceSha256: source.source_sha256,
				}),
			);
			await upsertJsonl(paths.semanticUnits, [result.unit], (row) => row.semantic_unit_id);
			await upsertJsonl(paths.chapterIndexes, result.chapterIndexes, (row) => row.chapter_id);
			semanticUnits = orderedSemanticUnits(await readJsonl(paths.semanticUnits));
			chapterIndexes = orderedChapterIndexes(await readJsonl(paths.chapterIndexes));
			rollingState = result.unit.rolling_state;
			state.completed_semantic_batches.push(index);
			await saveState(paths.state, state);
		}
		if (stopAfterStage === "semantic_learning") return { state, paths };

		if (
			chapterIndexes.length !== source.chapters.length
			|| chapterIndexes.some((record, index) => record.chapter_id !== source.chapters[index].chapter_id)
		) throw new ValidationError("lightweight chapter indexes do not cover every chapter in source order");

		let storyAnalysis = await readJson(paths.storyAnalysis, null);
		let arcCards = await readJsonl(paths.arcCards);
		let focusSelectionManifest = await readJson(paths.focusSelectionManifest, null);
		let deferredFocusCandidates = await readJsonl(paths.deferredFocusCandidates);
		if (
			!state.story_focus_arbitration_completed
			|| !state.focus_selection_completed
			|| !storyAnalysis
			|| !focusSelectionManifest
		) {
			await saveState(paths.state, state, {
				current_stage: "story_focus_arbitration",
				current_batch: null,
			});
			const effectiveCharacters = source.chapters.reduce(
				(total, chapter) => total + chapter.text.length,
				0,
			);
			const effectiveFocusChapters = Math.max(
				0,
				source.chapters.length - Math.min(3, source.chapters.length),
			);
			const baseBudget = focusChapterBudget(effectiveCharacters, effectiveFocusChapters);
			const arbitration = await analyzeValidated(
				adapter,
				"story_focus_arbitration",
				storyFocusArbitrationPrompt({
					bookId,
					semanticUnits: semanticUnits.map(compactSemanticForArbitration),
					chapterIndexes: chapterIndexes.map(compactChapterIndexForArbitration),
					baseBudget,
					overflowLimit: 8,
				}),
				{
					bookId,
					batchId: `${bookId}:story_focus_arbitration`,
					contextView: "deterministic_compact_semantic_units+deterministic_compact_chapter_indexes",
					semanticUnits,
					chapterIndexes,
					baseBudget,
				},
				(payload) => {
					const analysis = validateArtifact("story_focus_analysis", payload.analysis);
					const arcs = (payload.arcs ?? []).map((arc) => ({
						...validateArcCard(arc),
						book_id: bookId,
						source_sha256: source.source_sha256,
					}));
					if (arcs.length === 0) throw new ValidationError("story-focus arbitration returned no natural stages");
					validateArcCoverage(arcs, source.chapters);
					const knownIds = new Set(source.chapters.slice(3).map((chapter) => chapter.chapter_id));
					const recommendedIds = [...new Set(analysis.focus_candidate_chapter_ids)];
					if (recommendedIds.some((chapterId) => !knownIds.has(chapterId))) {
						throw new ValidationError("story-focus arbitration recommended an unknown or opening chapter");
					}
					if (recommendedIds.length < Math.min(baseBudget, effectiveFocusChapters)) {
						throw new ValidationError("story-focus arbitration reduced the required key-chapter candidate budget");
					}
					return { analysis, arcs };
				},
			);
			storyAnalysis = arbitration.analysis;
			arcCards = arbitration.arcs;
			const portfolio = selectFocusPortfolio({
				bookId,
				chapters: source.chapters,
				chapterIndexes,
				arcCards,
				sourceSha256: source.source_sha256,
				recommendedChapterIds: storyAnalysis.focus_candidate_chapter_ids,
			});
			focusSelectionManifest = validateFocusSelectionManifest(portfolio.manifest);
			deferredFocusCandidates = portfolio.deferred.map(validateDeferredFocusCandidate);
			validateFocusSelection(
				focusSelectionManifest,
				deferredFocusCandidates,
				source.chapters,
			);
			if (
				focusSelectionManifest.selected_count
				< Math.min(focusSelectionManifest.base_budget, effectiveFocusChapters)
			) throw new ValidationError("local arbitration reduced the required key-chapter precision budget");
			await writeJsonAtomic(paths.storyAnalysis, storyAnalysis);
			await writeJsonlAtomic(paths.arcCards, arcCards);
			await writeJsonAtomic(paths.focusSelectionManifest, focusSelectionManifest);
			await writeJsonlAtomic(paths.deferredFocusCandidates, deferredFocusCandidates);
			state.story_focus_arbitration_completed = true;
			state.focus_selection_completed = true;
			await saveState(paths.state, state);
		}
		validateArcCoverage(arcCards, source.chapters);
		validateFocusSelection(
			focusSelectionManifest,
			deferredFocusCandidates,
			source.chapters,
		);
		await ensureBookClassification({
			adapter,
			bookId,
			paths,
			state,
			metadata,
			storyAnalysis,
			arcCards,
			chapterIndexes,
		});
		categoryTags = classificationTags(metadata);
		if (stopAfterStage === "story_focus_arbitration") return { state, paths };

		const focusChapters = focusSelectionManifest.selected_chapter_ids
			.map((chapterId) => chapterById.get(chapterId))
			.filter(Boolean);
		let focusBatchPlan = await readJson(paths.focusBatchPlan, null);
		if (!focusBatchPlan) {
			focusBatchPlan = createFixedBatchPlan({
				bookId,
				task: "focus_learning",
				chapters: focusChapters,
				sourceSha256: source.source_sha256,
				maximumCharacters: configuration.focus.maximum_characters,
				maximumChapters: configuration.focus.maximum_chapters,
			});
			await writeJsonAtomic(paths.focusBatchPlan, focusBatchPlan);
		}
		validateBatchPlan(focusBatchPlan, {
			bookId,
			task: "focus_learning",
			chapters: focusChapters,
			sourceSha256: source.source_sha256,
		});
		for (let focusIndex = resumeFocusBatch; focusIndex < focusBatchPlan.batches.length; focusIndex += 1) {
			if (state.completed_focus_batches.includes(focusIndex)) continue;
			await saveState(paths.state, state, {
				current_stage: "focus_chapter_learning",
				current_batch: focusIndex,
			});
			const focusBatch = chaptersForBatch(focusBatchPlan.batches[focusIndex], chapterById);
			const batchIndexes = chapterIndexes.filter((record) =>
				focusBatch.some((chapter) => chapter.chapter_id === record.chapter_id));
			const focusPrompt = focusChapterPrompt({
				bookId,
				chapters: focusBatch,
				chapterIndexes: batchIndexes,
				categoryTags,
			});
			recordPromptEstimate(focusBatchPlan, focusIndex, focusPrompt.length);
			await writeJsonAtomic(paths.focusBatchPlan, focusBatchPlan);
			let focusResult;
			let discardFocusBatch = false;
			for (let attempt = 0; attempt < MAX_FOCUS_GENERATION_ATTEMPTS; attempt += 1) {
				const attemptPrompt = attempt === 0
					? focusPrompt
					: `${focusPrompt}\n\n自动重试要求：上一份响应未通过 JSON 或 Schema 校验。请重新依据本批次原文生成完整 JSON，不要修补、复述或沿用上一份响应。只输出一个完整 JSON 对象。`;
				try {
					focusResult = await analyzeValidated(
					adapter,
					"focus_learning",
					attemptPrompt,
					{
						bookId,
						batchIndex: focusIndex,
						batchId: focusBatchPlan.batches[focusIndex].batch_id,
						validationAttempt: attempt,
						contextView: "full_selected_focus_chapters+verified_lightweight_chapter_indexes",
						chapters: focusBatch,
						chapterIndexes: batchIndexes,
					},
					(payload) => {
						const focusChapterCards = validateRows(
							"focus_chapter_card",
							payload.focus_chapter_cards ?? [],
						);
						const focusSceneCards = validateRows(
							"focus_scene_card",
							payload.focus_scene_cards ?? [],
						);
						const mechanismEvidence = mechanismRows(
							payload,
							bookId,
							focusBatch,
							categoryTags,
							"focus_chapter_learning",
							focusSceneCards,
						);
						const expectedIds = new Set(focusBatch.map((chapter) => chapter.chapter_id));
						if (
							focusChapterCards.length !== focusBatch.length
							|| focusChapterCards.some((card) => !expectedIds.has(card.chapter_id))
						) throw new ValidationError("focus chapter cards do not cover every selected chapter");
						if (
							new Set(focusSceneCards.map((card) => card.chapter_id)).size
							!== focusBatch.length
						) throw new ValidationError("focus scene cards do not cover every selected chapter");
						return { focusChapterCards, focusSceneCards, mechanismEvidence };
					},
					);
					break;
				} catch (error) {
					if (advancePastTimedOutFocusBatch(state, focusIndex, error)) {
						discardFocusBatch = true;
					} else if (!isRetryableFocusFailure(error)) {
						throw error;
					} else if (attempt === MAX_FOCUS_GENERATION_ATTEMPTS - 1) {
						state.current_batch = focusIndex + 1;
						discardFocusBatch = true;
					}
					if (discardFocusBatch) {
						await saveState(paths.state, state, { current_batch: focusIndex + 1, last_error: null });
						break;
					}
				}
			}
			if (discardFocusBatch) continue;
			await upsertJsonl(
				paths.focusChapterCards,
				focusResult.focusChapterCards,
				(row) => row.chapter_id,
			);
			await upsertJsonl(
				paths.focusSceneCards,
				focusResult.focusSceneCards,
				(row) => `${row.chapter_id}:${row.scene_id}`,
			);
			await upsertJsonl(
				paths.mechanismEvidence,
				focusResult.mechanismEvidence,
				(row) => row.case_id,
			);
			state.completed_focus_batches.push(focusIndex);
			await saveState(paths.state, state);
		}
		if (stopAfterStage === "focus_chapter_learning") return { state, paths };

		await runOpeningLearning({
			adapter,
			bookId,
			source,
			paths,
			state,
			metadata,
			chapterIndexes,
			categoryTags,
		});
		if (stopAfterStage === "opening_super_learning") return { state, paths };

		const synthesisContext = buildBookSynthesisContext({
			metadata,
			storyAnalysis,
			arcCards,
			semanticUnits,
			chapterIndexes,
			focusChapterCards: await readJsonl(paths.focusChapterCards),
			focusSceneCards: await readJsonl(paths.focusSceneCards),
			openingChapterCards: await readJsonl(paths.openingChapterCards),
			openingSceneCards: await readJsonl(paths.openingSceneCards),
			openingProseCases: await readJsonl(paths.openingProseCases),
			openingEditorReview: await readJson(paths.openingEditorReview, {}),
			openingBundle: await readJson(paths.openingBundle, {}),
			mechanismEvidence: await readJsonl(paths.mechanismEvidence),
		});
		let bookSynthesis = validExisting(
			await readJson(paths.bookSynthesis, null),
			(record) => validateArtifact("book_synthesis", record),
		);
		if (!state.synthesis_structure_experience_completed || !bookSynthesis) {
			await saveState(paths.state, state, {
				current_stage: "synthesis_structure_experience",
				current_batch: null,
			});
			bookSynthesis = await analyzeValidated(
				adapter,
				"synthesis_structure_experience",
				structureExperienceSynthesisPrompt(synthesisContext),
				{ bookId, batchId: `${bookId}:synthesis_structure_experience`, contextView: "deterministic_book_synthesis_context", ...synthesisContext },
				(payload) => validateArtifact("book_synthesis", payload.book_synthesis),
			);
			await writeJsonAtomic(paths.bookSynthesis, bookSynthesis);
			state.synthesis_structure_experience_completed = true;
			state.completed_synthesis_tasks = [
				...new Set([...state.completed_synthesis_tasks, "structure_experience"]),
			];
			await saveState(paths.state, state);
		}
		if (stopAfterStage === "synthesis_structure_experience") return { state, paths };

		if (!state.synthesis_knowledge_compilation_completed) {
			await saveState(paths.state, state, {
				current_stage: "synthesis_knowledge_compilation",
				current_batch: null,
			});
			const mechanismEvidence = await readJsonl(paths.mechanismEvidence);
			const existingObservations = await readJsonl(paths.observations);
			const knowledgeContext = buildKnowledgeCompilationContext({
				metadata,
				bookSynthesis,
				mechanismEvidence,
				existingObservations,
			});
			const evidenceIds = new Set(mechanismEvidence.map((record) => record.case_id));
			const result = await analyzeValidated(
				adapter,
				"synthesis_knowledge_compilation",
				knowledgeCompilationPrompt(knowledgeContext),
				{
					bookId,
					batchId: `${bookId}:synthesis_knowledge_compilation`,
					contextView: "deterministic_knowledge_compilation_context",
					metadata,
					bookSynthesis,
					mechanismEvidence,
					existingObservations,
				},
				(payload) => {
					const observations = (payload.single_book_observations ?? []).map((record) =>
						validateArtifact("single_book_observation", {
							...record,
							book_id: bookId,
							knowledge_status: "single_book_observation",
						}));
					for (const observation of observations) {
						const supportingIds = new Set([
							...observation.supporting_case_ids,
							...observation.challenge_case_ids,
							...observation.failure_case_ids,
							...observation.boundary_case_ids,
						]);
						if (supportingIds.size < 2 || [...supportingIds].some((id) => !evidenceIds.has(id))) {
							throw new ValidationError(
								`single-book observation requires at least two canonical mechanism evidence cases; received=${[...supportingIds].join(",")}; missing=${[...supportingIds].filter((id) => !evidenceIds.has(id)).join(",")}`,
							);
						}
					}
					if ((payload.knowledge_gaps ?? []).length > 0) {
						throw new ValidationError(
							"learning-stage knowledge compilation may not create coverage-driven knowledge gaps",
						);
					}
					return observations;
				},
			);
			await upsertJsonl(paths.observations, result, (row) => row.observation_id);
			state.synthesis_knowledge_compilation_completed = true;
			state.completed_synthesis_tasks = [
				...new Set([...state.completed_synthesis_tasks, "knowledge_compilation"]),
			];
			await saveState(paths.state, state);
		}
		if (stopAfterStage === "synthesis_knowledge_compilation") return { state, paths };

		const audit = {
			primary_category: metadata.primary_category,
			auxiliary_categories: metadata.auxiliary_categories,
			tags: metadata.tags,
			compatible_categories: metadata.auxiliary_categories,
			chapter_count: source.chapters.length,
			semantic_unit_count: (await readJsonl(paths.semanticUnits)).length,
			lightweight_chapter_index_count: (await readJsonl(paths.chapterIndexes)).length,
			arc_count: (await readJsonl(paths.arcCards)).length,
			focus_candidate_count: focusSelectionManifest.candidate_count,
			focus_selected_count: focusSelectionManifest.selected_count,
			focus_deferred_count: (await readJsonl(paths.deferredFocusCandidates)).length,
			focus_base_budget: focusSelectionManifest.base_budget,
			focus_overflow_limit: focusSelectionManifest.overflow_limit,
			focus_chapter_count: (await readJsonl(paths.focusChapterCards)).length,
			focus_scene_count: (await readJsonl(paths.focusSceneCards)).length,
			opening_scene_count: (await readJsonl(paths.openingSceneCards)).length,
			opening_non_publication_decision_count: (await readJsonl(paths.openingNonPublicationDecisions)).length,
			mechanism_evidence_count: (await readJsonl(paths.mechanismEvidence)).length,
			observation_count: (await readJsonl(paths.observations)).length,
			knowledge_gap_count: (await readJsonl(paths.bookGaps)).length,
		};
		if (audit.lightweight_chapter_index_count !== audit.chapter_count) {
			throw new ValidationError("not every chapter has a lightweight index");
		}
		if (audit.focus_chapter_count > audit.focus_selected_count) {
			throw new ValidationError("focus chapter card count exceeds the selected chapter count");
		}
		if (
			!metadata.primary_category
			|| !Array.isArray(metadata.auxiliary_categories)
			|| !Array.isArray(metadata.tags)
			|| !state.classification_completed
		) {
			throw new ValidationError("completed book requires validated primary_category, auxiliary_categories, and tags");
		}
		if (!existsSync(paths.openingNonPublicationDecisions)) {
			throw new ValidationError("opening non-publication decisions artifact was not saved");
		}
		const canonicalEvidenceIds = new Set((await readJsonl(paths.mechanismEvidence)).map((row) => row.case_id));
		const missingOpeningEvidenceIds = (await readJsonl(paths.openingMechanismEvidence))
			.map((row) => row.case_id)
			.filter((caseId) => !canonicalEvidenceIds.has(caseId));
		if (missingOpeningEvidenceIds.length > 0) {
			throw new ValidationError(`opening mechanism evidence missing from canonical truth: ${missingOpeningEvidenceIds.join(",")}`);
		}
		const canonicalObservationIds = new Set((await readJsonl(paths.observations)).map((row) => row.observation_id));
		const missingOpeningObservationIds = (await readJsonl(paths.openingObservations))
			.map((row) => row.observation_id)
			.filter((observationId) => !canonicalObservationIds.has(observationId));
		if (missingOpeningObservationIds.length > 0) {
			throw new ValidationError(`opening observations missing from canonical truth: ${missingOpeningObservationIds.join(",")}`);
		}
		const indexCounts = await buildSkillIndexes(root, { includeBookIds: [bookId] });
		await saveState(paths.state, state, {
			status: "completed",
			current_stage: "completed",
			audit: { ...audit, skill_index_counts: indexCounts },
			current_batch: null,
			completed_at: now(),
		});
		try {
			const aggregationResults = await compileCrossBookRules({ root, adapter });
			await saveState(paths.state, state, {
				rule_aggregation: {
					status: aggregationResults.length > 0 ? "completed" : "not_due",
					transaction_ids: aggregationResults.map((result) => result.transaction_id),
					checked_at: now(),
				},
			});
		} catch (aggregationError) {
			await saveState(paths.state, state, {
				rule_aggregation: {
					status: "pending_review",
					error: aggregationError instanceof Error ? aggregationError.message : String(aggregationError),
					failure_path: aggregationError?.rule_evolution_failure_path ?? null,
					checked_at: now(),
				},
			});
		}
		return { state, paths, audit: state.audit };
	} catch (error) {
		await saveState(paths.state, state, {
			status: "failed",
			last_error: error instanceof Error ? error.message : String(error),
		});
		throw error;
	}
}

export async function getLearningStatus(root, bookId) {
	return readJson(knowledgePaths(root, bookId).state, null);
}

export async function classifyStoredBook({ root, bookId, adapter, force = false }) {
	const paths = knowledgePaths(root, bookId);
	const [metadata, state, storyAnalysis, arcCards, chapterIndexes] = await Promise.all([
		readJson(paths.metadata),
		readJson(paths.state),
		readJson(paths.storyAnalysis, null),
		readJsonl(paths.arcCards),
		readJsonl(paths.chapterIndexes),
	]);
	const priorState = {
		status: state.status,
		current_stage: state.current_stage,
		current_batch: state.current_batch,
	};
	let classification;
	try {
		classification = await ensureBookClassification({
			adapter,
			bookId,
			paths,
			state,
			metadata,
			storyAnalysis,
			arcCards,
			chapterIndexes,
			force,
		});
		return { book_id: bookId, title: metadata.title, ...classification };
	} finally {
		await saveState(paths.state, state, {
			...priorState,
			audit: {
				...(state.audit ?? {}),
				...(classification
					? {
						primary_category: metadata.primary_category,
						auxiliary_categories: metadata.auxiliary_categories,
						tags: metadata.tags,
						compatible_categories: metadata.auxiliary_categories,
					}
					: {}),
			},
		});
	}
}
