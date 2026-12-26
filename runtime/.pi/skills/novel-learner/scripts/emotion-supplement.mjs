import { randomUUID } from "node:crypto";
import { buildEmotionSupplementStoryContext } from "./context.mjs";
import { normalizeEvidenceSpan, validateEvidenceSpan } from "./evidence-span.mjs";
import { jsonText, jsonlText, readJson, readJsonl, recoverFileTransactions, writeFilesTransactionAtomic } from "./io.mjs";
import { knowledgePaths } from "./paths.mjs";
import { emotionSupplementPrompt } from "./prompts.mjs";
import { validateArtifact, validateMechanismEvidence, validatePromptResponse } from "./schemas.mjs";
import { loadNovelSource } from "./source.mjs";

export const STORY_EMOTION_FIELDS = Object.freeze([
	"core_emotional_debt",
	"core_emotional_wound",
	"maximum_before_after_contrast",
	"dogblood_escalation_chain",
	"core_emotional_carriers",
	"common_tropes",
	"trope_differentiation_variable",
	"freshness_risk",
]);

export const FOCUS_CHAPTER_EMOTION_FIELDS = Object.freeze([
	"primary_private_emotional_trigger",
	"why_event_personally_painful",
	"past_emotional_account",
	"visible_reaction",
	"internal_hit",
	"emotion_driven_change",
	"strongest_before_after_contrast",
	"external_emotion_only",
]);

export const FOCUS_SCENE_EMOTION_FIELDS = Object.freeze([
	"personal_meaning",
	"emotional_debt",
	"inner_outer_gap",
	"emotion_driven_choice",
]);

export const MECHANISM_EMOTION_FIELDS = Object.freeze([
	"emotion_mechanism_applicable",
	"emotion_trigger",
	"personal_meaning",
	"emotional_debt",
	"contrast",
	"internal_hit",
	"visible_reaction",
	"choice_after_hit",
	"cost",
	"reader_payoff",
	"payoff_position",
	"emotional_dimensions",
	"dogblood_assessment",
]);

const SUPPLEMENT_VERSION = "1.0.0";

function now() {
	return new Date().toISOString();
}

function hasFields(record, fields) {
	return fields.every((field) => record?.[field] !== undefined);
}

function mergeMissingFields(record, patch, fields) {
	const merged = structuredClone(record);
	for (const field of fields) {
		if (merged[field] === undefined) merged[field] = structuredClone(patch[field]);
	}
	return merged;
}

function assertExactIds(actual, expected, label) {
	const actualSet = new Set(actual);
	const expectedSet = new Set(expected);
	if (
		actual.length !== actualSet.size
		|| expected.length !== expectedSet.size
		|| actualSet.size !== expectedSet.size
		|| [...expectedSet].some((id) => !actualSet.has(id))
	) throw new Error(`${label} patch coverage mismatch; expected=${[...expectedSet].join(",")}; actual=${[...actualSet].join(",")}`);
}

function caseChapterIds(record) {
	return [...new Set([record.chapter_id, ...(record.chapter_ids ?? [])].filter(Boolean))];
}

function evidenceSummary(record) {
	return {
		case_id: record.case_id,
		chapter_id: record.chapter_id,
		scene_id: record.scene_id,
		evidence_scope: record.evidence_scope,
		chapter_ids: record.chapter_ids,
		scene_ids: record.scene_ids,
		case_kind: record.case_kind,
		knowledge_domain: record.knowledge_domain,
		writing_problem: record.writing_problem,
		conditions: record.conditions,
		trigger: record.trigger,
		mechanism_chain: record.mechanism_chain,
		character_choice: record.character_choice,
		actual_cost: record.actual_cost,
		state_change: record.state_change,
		reader_effect: record.reader_effect,
		failure_boundary: record.failure_boundary,
		evidence_locations: record.evidence_locations,
	};
}

function initialSupplementState(bookId) {
	return {
		version: SUPPLEMENT_VERSION,
		book_id: bookId,
		status: "in_progress",
		story_completed: false,
		completed_focus_batches: [],
		completed_evidence_case_ids: [],
		current_scope: null,
		last_error: null,
		started_at: now(),
		updated_at: now(),
	};
}

async function commitSupplement(paths, state, artifacts = {}) {
	const files = [{ path: paths.emotionSupplementState, content: jsonText({ ...state, updated_at: now() }) }];
	if (artifacts.storyAnalysis) files.push({ path: paths.storyAnalysis, content: jsonText(artifacts.storyAnalysis) });
	if (artifacts.focusChapterCards) files.push({ path: paths.focusChapterCards, content: jsonlText(artifacts.focusChapterCards) });
	if (artifacts.focusSceneCards) files.push({ path: paths.focusSceneCards, content: jsonlText(artifacts.focusSceneCards) });
	if (artifacts.mechanismEvidence) files.push({ path: paths.mechanismEvidence, content: jsonlText(artifacts.mechanismEvidence) });
	await writeFilesTransactionAtomic({
		transactionRoot: paths.emotionSupplementTransactions,
		allowedRoot: paths.bookDirectory,
		transactionId: `EMOTION-${Date.now()}-${randomUUID().slice(0, 8)}`,
		files,
	});
}

async function assertSupplementEligible(root, bookId) {
	const paths = knowledgePaths(root, bookId);
	const learningState = await readJson(paths.state);
	if (learningState.status !== "completed") throw new Error(`${bookId} must finish normal learning before emotion supplementation`);
	const aggregationState = await readJson(knowledgePaths(root).aggregationState, { completed_milestones: [] });
	const protectedMilestone = (aggregationState.completed_milestones ?? []).find((milestone) =>
		(milestone.cumulative_book_ids ?? []).includes(bookId));
	if (protectedMilestone) {
		throw new Error(`${bookId} is protected because it already participated in rule milestone ${protectedMilestone.batch_id}`);
	}
	return { paths, learningState };
}

export async function auditEmotionSupplement(root, bookId) {
	const paths = knowledgePaths(root, bookId);
	const [storyAnalysis, focusChapterCards, focusSceneCards, mechanismEvidence] = await Promise.all([
		readJson(paths.storyAnalysis, null),
		readJsonl(paths.focusChapterCards),
		readJsonl(paths.focusSceneCards),
		readJsonl(paths.mechanismEvidence),
	]);
	return {
		book_id: bookId,
		story_missing: storyAnalysis ? !hasFields(storyAnalysis, STORY_EMOTION_FIELDS) : true,
		focus_chapter_missing_ids: focusChapterCards.filter((record) => !hasFields(record, FOCUS_CHAPTER_EMOTION_FIELDS)).map((record) => record.chapter_id),
		focus_scene_missing_ids: focusSceneCards.filter((record) => !hasFields(record, FOCUS_SCENE_EMOTION_FIELDS)).map((record) => `${record.chapter_id}:${record.scene_id}`),
		mechanism_evidence_missing_ids: mechanismEvidence.filter((record) => !hasFields(record, MECHANISM_EMOTION_FIELDS)).map((record) => record.case_id),
	};
}

function focusBatches(focusBatchPlan, focusChapterCards) {
	const availableIds = new Set(focusChapterCards.map((record) => record.chapter_id));
	const planned = (focusBatchPlan?.batches ?? [])
		.map((batch) => batch.chapter_ids.filter((chapterId) => availableIds.has(chapterId)))
		.filter((chapterIds) => chapterIds.length > 0);
	if (planned.length > 0) return planned;
	const ids = [...availableIds];
	const batches = [];
	for (let index = 0; index < ids.length; index += 2) batches.push(ids.slice(index, index + 2));
	return batches;
}

function evidenceBatches(records, maximumCases = 6) {
	const batches = [];
	for (let index = 0; index < records.length; index += maximumCases) batches.push(records.slice(index, index + maximumCases));
	return batches;
}

async function analyzeSupplement(adapter, bookId, mode, batchId, context, chapters = []) {
	const payload = await adapter.analyze(
		"emotion_supplement",
		emotionSupplementPrompt({ bookId, mode, context, chapters }),
		{ bookId, batchId, contextView: `existing_artifacts+targeted_source:${mode}`, mode },
	);
	return validatePromptResponse("emotion_supplement", payload);
}

function mergeEvidencePatches(records, patches, evidenceSpanContext) {
	const patchById = new Map(patches.map((patch) => [patch.case_id, patch]));
	return records.map((record) => {
		const patch = patchById.get(record.case_id);
		if (!patch) return record;
		const merged = mergeMissingFields(record, patch, MECHANISM_EMOTION_FIELDS);
		const spanComplete = ["evidence_scope", "chapter_ids", "scene_ids", "anchor_scene_id"]
			.every((field) => merged[field] !== undefined);
		const withSpan = spanComplete ? merged : normalizeEvidenceSpan(merged, evidenceSpanContext);
		validateEvidenceSpan(withSpan, evidenceSpanContext);
		return validateMechanismEvidence(withSpan);
	});
}

export async function supplementEmotionBook({ root, bookId, adapter }) {
	const { paths, learningState } = await assertSupplementEligible(root, bookId);
	await recoverFileTransactions({ transactionRoot: paths.emotionSupplementTransactions, allowedRoot: paths.bookDirectory });
	let supplementState = await readJson(paths.emotionSupplementState, initialSupplementState(bookId));
	if (supplementState.version !== SUPPLEMENT_VERSION) throw new Error(`${bookId} emotion supplement version mismatch`);
	let [metadata, storyAnalysis, bookSynthesis, arcCards, semanticUnits, chapterIndexes, focusBatchPlan, focusChapterCards, focusSceneCards, openingSceneCards, mechanismEvidence] = await Promise.all([
		readJson(paths.metadata),
		readJson(paths.storyAnalysis, null),
		readJson(paths.bookSynthesis, null),
		readJsonl(paths.arcCards),
		readJsonl(paths.semanticUnits),
		readJsonl(paths.chapterIndexes),
		readJson(paths.focusBatchPlan, null),
		readJsonl(paths.focusChapterCards),
		readJsonl(paths.focusSceneCards),
		readJsonl(paths.openingSceneCards),
		readJsonl(paths.mechanismEvidence),
	]);
	if (!storyAnalysis || !bookSynthesis || focusChapterCards.length === 0 || focusSceneCards.length === 0 || mechanismEvidence.length === 0) {
		throw new Error(`${bookId} lacks completed artifacts required for additive emotion supplementation`);
	}
	try {
		if (!hasFields(storyAnalysis, STORY_EMOTION_FIELDS)) {
			supplementState = { ...supplementState, status: "in_progress", current_scope: "story", last_error: null };
			await commitSupplement(paths, supplementState);
			const payload = await analyzeSupplement(adapter, bookId, "story", `${bookId}:emotion_supplement:story`, buildEmotionSupplementStoryContext({
				metadata: {
					title: metadata.title,
					synopsis: metadata.synopsis,
					primary_category: metadata.primary_category,
					auxiliary_categories: metadata.auxiliary_categories,
					tags: metadata.tags,
				},
				storyAnalysis,
				bookSynthesis,
				arcCards,
				semanticUnits,
				chapterIndexes,
				mechanismEvidence,
			}));
			storyAnalysis = validateArtifact("story_focus_analysis", mergeMissingFields(storyAnalysis, payload.story_patch, STORY_EMOTION_FIELDS));
			supplementState = { ...supplementState, story_completed: true, current_scope: null };
			await commitSupplement(paths, supplementState, { storyAnalysis });
		} else if (!supplementState.story_completed) {
			supplementState = { ...supplementState, story_completed: true };
			await commitSupplement(paths, supplementState);
		}

		const sourceRequired = focusChapterCards.some((record) => !hasFields(record, FOCUS_CHAPTER_EMOTION_FIELDS))
			|| focusSceneCards.some((record) => !hasFields(record, FOCUS_SCENE_EMOTION_FIELDS))
			|| mechanismEvidence.some((record) => !hasFields(record, MECHANISM_EMOTION_FIELDS));
		const source = sourceRequired ? await loadNovelSource(metadata.source_path) : null;
		if (source && source.source_sha256 !== learningState.source_sha256) throw new Error(`${bookId} source hash changed; supplementation stopped without writes`);
		const chapterById = new Map((source?.chapters ?? []).map((chapter) => [chapter.chapter_id, chapter]));
		const evidenceSpanContext = {
			knownChapterIds: [...chapterById.keys()],
			knownSceneIds: [...focusSceneCards, ...openingSceneCards].map((record) => record.scene_id),
		};
		const batches = focusBatches(focusBatchPlan, focusChapterCards);
		for (let index = 0; index < batches.length; index += 1) {
			if (supplementState.completed_focus_batches.includes(index)) continue;
			const chapterIds = batches[index];
			const chapterPatchesNeeded = focusChapterCards.filter((record) => chapterIds.includes(record.chapter_id) && !hasFields(record, FOCUS_CHAPTER_EMOTION_FIELDS));
			const scenePatchesNeeded = focusSceneCards.filter((record) => chapterIds.includes(record.chapter_id) && !hasFields(record, FOCUS_SCENE_EMOTION_FIELDS));
			const evidencePatchesNeeded = mechanismEvidence.filter((record) =>
				!hasFields(record, MECHANISM_EMOTION_FIELDS)
				&& chapterIds.includes(record.chapter_id));
			const batchNeedsPatches = chapterPatchesNeeded.length > 0 || scenePatchesNeeded.length > 0 || evidencePatchesNeeded.length > 0;
			if (batchNeedsPatches) {
				const sourceIds = new Set([...chapterIds, ...evidencePatchesNeeded.flatMap(caseChapterIds)]);
				const chapters = [...sourceIds].map((chapterId) => chapterById.get(chapterId)).filter(Boolean);
				if (chapters.length !== sourceIds.size) throw new Error(`${bookId} focus supplement cannot resolve all source chapters`);
				supplementState = { ...supplementState, current_scope: `focus:${index}`, last_error: null };
				await commitSupplement(paths, supplementState);
				const payload = await analyzeSupplement(adapter, bookId, "focus", `${bookId}:emotion_supplement:focus:${index}`, {
					focus_chapter_cards: chapterPatchesNeeded,
					focus_scene_cards: scenePatchesNeeded,
					mechanism_evidence: evidencePatchesNeeded.map(evidenceSummary),
				}, chapters);
				assertExactIds(payload.focus_chapter_patches.map((record) => record.chapter_id), chapterPatchesNeeded.map((record) => record.chapter_id), "focus chapter");
				assertExactIds(payload.focus_scene_patches.map((record) => `${record.chapter_id}:${record.scene_id}`), scenePatchesNeeded.map((record) => `${record.chapter_id}:${record.scene_id}`), "focus scene");
				assertExactIds(payload.mechanism_evidence_patches.map((record) => record.case_id), evidencePatchesNeeded.map((record) => record.case_id), "focus evidence");
				const chapterPatchById = new Map(payload.focus_chapter_patches.map((record) => [record.chapter_id, record]));
				focusChapterCards = focusChapterCards.map((record) => {
					const patch = chapterPatchById.get(record.chapter_id);
					if (!patch) return record;
					const merged = mergeMissingFields(record, patch, FOCUS_CHAPTER_EMOTION_FIELDS);
					if (merged.external_emotion_only && !merged.failure_or_boundary_risks.includes("external_emotion_only")) merged.failure_or_boundary_risks.push("external_emotion_only");
					return merged;
				});
				const scenePatchById = new Map(payload.focus_scene_patches.map((record) => [`${record.chapter_id}:${record.scene_id}`, record]));
				focusSceneCards = focusSceneCards.map((record) => {
					const patch = scenePatchById.get(`${record.chapter_id}:${record.scene_id}`);
					return patch ? mergeMissingFields(record, patch, FOCUS_SCENE_EMOTION_FIELDS) : record;
				});
				mechanismEvidence = mergeEvidencePatches(mechanismEvidence, payload.mechanism_evidence_patches, evidenceSpanContext);
			}
			supplementState = { ...supplementState, completed_focus_batches: [...new Set([...supplementState.completed_focus_batches, index])], current_scope: null };
			await commitSupplement(
				paths,
				supplementState,
				batchNeedsPatches ? { focusChapterCards, focusSceneCards, mechanismEvidence } : {},
			);
		}

		const remainingEvidence = mechanismEvidence
			.filter((record) => !hasFields(record, MECHANISM_EMOTION_FIELDS))
			.map((record) => {
				const spanComplete = ["evidence_scope", "chapter_ids", "scene_ids", "anchor_scene_id"]
					.every((field) => record[field] !== undefined);
				const withSpan = spanComplete ? record : normalizeEvidenceSpan(record, evidenceSpanContext);
				validateEvidenceSpan(withSpan, evidenceSpanContext);
				return withSpan;
			});
		for (const records of evidenceBatches(remainingEvidence)) {
			const caseIds = records.map((record) => record.case_id);
			if (caseIds.every((caseId) => supplementState.completed_evidence_case_ids.includes(caseId))) continue;
			const sourceIds = new Set(records.flatMap(caseChapterIds));
			const chapters = [...sourceIds].map((chapterId) => chapterById.get(chapterId)).filter(Boolean);
			if (chapters.length !== sourceIds.size) throw new Error(`${bookId} evidence supplement cannot resolve all source chapters`);
			supplementState = { ...supplementState, current_scope: `evidence:${caseIds[0]}`, last_error: null };
			await commitSupplement(paths, supplementState);
			const payload = await analyzeSupplement(adapter, bookId, "evidence", `${bookId}:emotion_supplement:evidence:${caseIds[0]}`, {
				mechanism_evidence: records.map(evidenceSummary),
			}, chapters);
			assertExactIds(payload.mechanism_evidence_patches.map((record) => record.case_id), caseIds, "remaining evidence");
			mechanismEvidence = mergeEvidencePatches(mechanismEvidence, payload.mechanism_evidence_patches, evidenceSpanContext);
			supplementState = {
				...supplementState,
				completed_evidence_case_ids: [...new Set([...supplementState.completed_evidence_case_ids, ...caseIds])],
				current_scope: null,
			};
			await commitSupplement(paths, supplementState, { mechanismEvidence });
		}

		const audit = await auditEmotionSupplement(root, bookId);
		if (audit.story_missing || audit.focus_chapter_missing_ids.length > 0 || audit.focus_scene_missing_ids.length > 0 || audit.mechanism_evidence_missing_ids.length > 0) {
			throw new Error(`${bookId} emotion supplement audit still has missing fields`);
		}
		supplementState = { ...supplementState, status: "completed", current_scope: null, last_error: null, completed_at: now(), audit };
		await commitSupplement(paths, supplementState);
		return supplementState;
	} catch (error) {
		supplementState = { ...supplementState, status: "failed", last_error: error instanceof Error ? error.message : String(error) };
		await commitSupplement(paths, supplementState);
		throw error;
	}
}
