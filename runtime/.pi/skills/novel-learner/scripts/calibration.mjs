import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ensureDirectory, readJson, readJsonl, writeJsonAtomic, writeJsonlAtomic } from "./io.mjs";
import { knowledgePaths } from "./paths.mjs";
import { chapterCardsPrompt, mechanismEvidencePrompt, semanticUnitPrompt } from "./prompts.mjs";
import { rejectPlotSummaryEvidence, validateChapterCard, validateMechanismEvidence } from "./schemas.mjs";
import { chapterTitlesEquivalent, loadNovelSource } from "./source.mjs";

const REPRESENTATIVE_SIGNALS = Object.freeze({
	relationship_progression: ["关系", "喜欢", "信任", "牵手", "拥抱", "亲", "告白", "心动"],
	family_crisis: ["家", "父亲", "母亲", "奶奶", "爷爷", "哥哥", "妹妹", "家庭", "病危"],
	business_conflict: ["公司", "项目", "合同", "董事", "股东", "投资", "账户", "竞标", "商业"],
	misunderstanding: ["误会", "误解", "以为", "瞒", "秘密", "解释", "不相信"],
	conflict: ["争吵", "质问", "威胁", "拒绝", "滚", "打", "骂", "冲突"],
	emotion_peak: ["哭", "泪", "绝望", "崩溃", "愤怒", "痛", "害怕", "心碎"],
	reversal: ["原来", "没想到", "竟然", "真相", "却是", "身份", "揭开"],
});

function signalScore(text, signals) {
	return signals.reduce((score, signal) => score + text.split(signal).length - 1, 0);
}

export function selectRepresentativeChapters(chapters) {
	const selectedIds = new Set();
	const selections = [];
	for (const [functionName, signals] of Object.entries(REPRESENTATIVE_SIGNALS)) {
		const ranked = chapters
			.map((chapter) => ({ chapter, score: signalScore(chapter.text, signals) }))
			.sort((left, right) => right.score - left.score || left.chapter.chapter_index - right.chapter.chapter_index);
		const winner = ranked.find(({ chapter }) => !selectedIds.has(chapter.chapter_id)) ?? ranked[0];
		if (!winner) continue;
		selectedIds.add(winner.chapter.chapter_id);
		selections.push({ function: functionName, chapter_id: winner.chapter.chapter_id, chapter_index: winner.chapter.chapter_index, score: winner.score });
	}
	const ending = chapters.at(-1);
	if (ending) selections.push({ function: "ending", chapter_id: ending.chapter_id, chapter_index: ending.chapter_index, score: 1 });
	return selections;
}

export async function auditOpeningCalibration(root, bookId) {
	const paths = knowledgePaths(root, bookId);
	const chapterCards = await readJsonl(paths.openingChapterCards);
	const scenes = await readJsonl(paths.openingSceneCards);
	const prose = await readJsonl(paths.openingProseCases);
	const bundle = await readJson(paths.openingBundle, {});
	const evidence = await readJsonl(paths.openingMechanismEvidence);
	const failures = await readJsonl(paths.openingFailures);
	const revisions = await readJsonl(paths.openingRevisions);
	const observations = await readJsonl(paths.openingObservations);
	const functions = new Set(chapterCards.map((card) => card.unique_function ?? card.chapter_function).filter(Boolean));
	const routedSkills = new Set(
		[...evidence, ...failures, ...revisions, ...observations].flatMap((row) => row.target_skills ?? []),
	);
	const requiredSkills = ["novel-story-director", "novel-chapter-planner", "novel-prose-writer", "novel-editor", "novel-reviser"];
	const checks = {
		three_chapter_functions_distinct: chapterCards.length === 3 && functions.size === 3,
		scene_level_analysis_complete: scenes.length >= 3 && new Set(scenes.map((scene) => scene.chapter_id)).size === 3,
		bundle_causal_analysis_present: Array.isArray(bundle.causal_chain) && bundle.causal_chain.length > 0 && Boolean(bundle.stable_story_engine),
		prose_micro_cases_complete: prose.length === 3 && prose.every((row) => row.program_statistics?.sentence_count > 0),
		mechanism_evidence_not_plot_recap: evidence.length > 0,
		required_skill_routes_present: requiredSkills.every((skill) => routedSkills.has(skill)),
		failures_and_revisions_present: failures.length > 0 && revisions.length > 0,
	};
	for (const row of evidence) {
		try {
			validateMechanismEvidence(row);
			rejectPlotSummaryEvidence(row);
		} catch {
			checks.mechanism_evidence_not_plot_recap = false;
		}
	}
	return { passed: Object.values(checks).every(Boolean), checks, counts: { chapter_cards: chapterCards.length, scenes: scenes.length, prose_cases: prose.length, evidence: evidence.length, failures: failures.length, revisions: revisions.length }, routed_skills: [...routedSkills].sort() };
}

export async function runRepresentativeCalibration({ root, sourceFile, bookId, adapter }) {
	const source = await loadNovelSource(sourceFile);
	const selections = selectRepresentativeChapters(source.chapters);
	const selectedChapters = [...new Map(selections.map((selection) => [selection.chapter_id, source.chapters[selection.chapter_index - 1]])).values()].sort((left, right) => left.chapter_index - right.chapter_index);
	const outputDirectory = resolve(root, "calibration", "representative", bookId);
	await ensureDirectory(outputDirectory);
	const semanticPayload = await adapter.analyze("semantic_unit", semanticUnitPrompt({ bookId, chapters: selectedChapters, previousState: { calibration_scope: "non_contiguous_representative_chapters" } }), { bookId, batchIndex: 0, contextView: "representative_full_chapters+explicit_calibration_state", chapters: selectedChapters });
	const cardPayload = await adapter.analyze("chapter_cards", chapterCardsPrompt({ bookId, chapters: selectedChapters, semanticState: semanticPayload.rolling_state ?? {} }), { bookId, batchIndex: 0, contextView: "representative_full_chapters+validated_semantic_state", chapters: selectedChapters });
	const cards = (cardPayload.cards ?? []).map((card) => ({ ...card, book_id: bookId, source_sha256: source.source_sha256 }));
	for (const card of cards) validateChapterCard(card);
	const evidencePayload = await adapter.analyze("mechanism_evidence", mechanismEvidencePrompt({ bookId, chapters: selectedChapters, chapterCards: cards, focus: "representative calibration" }), { bookId, batchIndex: 0, contextView: "representative_full_chapters+validated_chapter_cards", chapters: selectedChapters, chapterCards: cards });
	const evidence = (evidencePayload.evidence ?? []).map((row) => ({ ...row, book_id: bookId, source_status: row.source_status ?? "complete" }));
	for (const row of evidence) {
		validateMechanismEvidence(row);
		rejectPlotSummaryEvidence(row);
	}
	const coveredChapters = new Set(evidence.map((row) => row.chapter_id));
	const functionCoverage = Object.fromEntries(selections.map((selection) => [selection.function, coveredChapters.has(selection.chapter_id)]));
	const qualityChecks = {
		selected_all_required_functions: Object.keys(functionCoverage).length === 8,
		all_selected_chapters_have_deep_cards: cards.length === selectedChapters.length,
		mechanism_evidence_has_complete_quality_fields: evidence.length > 0,
		function_coverage: functionCoverage,
	};
	const audit = { passed: qualityChecks.selected_all_required_functions && qualityChecks.all_selected_chapters_have_deep_cards && qualityChecks.mechanism_evidence_has_complete_quality_fields && Object.values(functionCoverage).every(Boolean), selections, quality_checks: qualityChecks, evidence_count: evidence.length };
	await writeJsonAtomic(join(outputDirectory, "selection.json"), selections);
	await writeJsonAtomic(join(outputDirectory, "semantic_unit.json"), semanticPayload.semantic_unit ?? {});
	await writeJsonlAtomic(join(outputDirectory, "deep_chapter_cards.jsonl"), cards);
	await writeJsonlAtomic(join(outputDirectory, "mechanism_evidence.jsonl"), evidence);
	await writeJsonAtomic(join(outputDirectory, "audit.json"), audit);
	return { output_directory: outputDirectory, audit };
}

function stringsIn(value) {
	if (typeof value === "string") return [value];
	if (Array.isArray(value)) return value.flatMap(stringsIn);
	if (value && typeof value === "object") return Object.values(value).flatMap(stringsIn);
	return [];
}

function validateCalibratedCards(cards, chapters) {
	if (cards.length !== chapters.length) throw new Error("chapter batching calibration returned the wrong card count");
	for (let index = 0; index < cards.length; index += 1) {
		const card = cards[index];
		const chapter = chapters[index];
		validateChapterCard(card);
		if (card.chapter_id !== chapter.chapter_id || card.chapter_index !== chapter.chapter_index || !chapterTitlesEquivalent(card.chapter_title, chapter.chapter_title)) {
			throw new Error(`chapter batching calibration identity mismatch at ${chapter.chapter_id}`);
		}
		card.chapter_title = chapter.chapter_title;
	}
	return cards;
}

function hasCrossChapterIdentity(card, chapters) {
	const content = JSON.stringify(card);
	return chapters.some((chapter) => chapter.chapter_id !== card.chapter_id && content.includes(chapter.chapter_id));
}

function hasLongVerbatimCopy(card, chapter) {
	return stringsIn(card).some((value) => value.length >= 200 && chapter.text.includes(value));
}

export async function runChapterBatchingCalibration({ root, sourceFile, bookId, adapter, outputTokenBudget = 18_000, singlePayloadPath = undefined }) {
	const source = await loadNovelSource(sourceFile);
	if (source.chapters.length < 10) throw new Error("chapter batching calibration requires at least ten chapters");
	const chapters = source.chapters.slice(0, 10);
	const semanticUnits = await readJsonl(knowledgePaths(root, bookId).semanticUnits);
	const semanticState = semanticUnits.find((unit) => {
		const end = Number(String(unit.chapter_range ?? "").match(/(\d+)$/u)?.[1] ?? 0);
		return end >= chapters.at(-1).chapter_index;
	})?.rolling_state ?? semanticUnits.at(-1)?.rolling_state ?? {};
	const outputDirectory = resolve(root, "calibration", "chapter-batching", bookId);
	await ensureDirectory(outputDirectory);

	let singlePayload;
	let singleRecord;
	if (singlePayloadPath) {
		singlePayload = JSON.parse(await readFile(singlePayloadPath, "utf8"));
		singleRecord = await readJson(singlePayloadPath.replace(/\.raw\.txt$/u, ".json"), null);
	} else {
		singlePayload = await adapter.analyze(
			"chapter_cards",
			chapterCardsPrompt({ bookId, chapters: [chapters[0]], semanticState }),
			{ bookId, batchId: `${bookId}:chapter_batching_calibration:single`, batchIndex: 0, contextView: "single_full_chapter+validated_semantic_state", chapters: [chapters[0]] },
		);
		singleRecord = adapter.lastResponseRecord ? structuredClone(adapter.lastResponseRecord) : null;
	}
	const singleCards = validateCalibratedCards(singlePayload.cards ?? [], [chapters[0]]);
	await writeJsonAtomic(join(outputDirectory, "single_chapter_cards.json"), singlePayload);

	const batchPayload = await adapter.analyze(
		"chapter_cards",
		chapterCardsPrompt({ bookId, chapters, semanticState }),
		{ bookId, batchId: `${bookId}:chapter_batching_calibration:ten`, batchIndex: 1, contextView: "ten_full_chapters+validated_semantic_state", chapters },
	);
	const batchRecord = adapter.lastResponseRecord ? structuredClone(adapter.lastResponseRecord) : null;
	const batchCards = validateCalibratedCards(batchPayload.cards ?? [], chapters);
	await writeJsonAtomic(join(outputDirectory, "ten_chapter_cards.json"), batchPayload);
	const lengths = batchCards.map((card) => JSON.stringify(card).length).sort((left, right) => left - right);
	const medianLength = lengths[Math.floor(lengths.length / 2)];
	const p90Length = lengths[Math.ceil(lengths.length * 0.9) - 1];
	const singleFirstLength = JSON.stringify(singleCards[0]).length;
	const batchFirstLength = JSON.stringify(batchCards[0]).length;
	const lastLength = JSON.stringify(batchCards.at(-1)).length;
	const recordedOutputTokens = Number(batchRecord?.output_tokens);
	const outputTokensPerCard = recordedOutputTokens / batchCards.length;
	const checks = {
		single_json_schema_and_identity: singleCards.length === 1,
		ten_json_schema_and_identity: batchCards.length === 10,
		all_cards_have_candidate_judgments: batchCards.every((card) => card.mechanism_case_decisions.length > 0),
		all_cards_have_concrete_state_change: batchCards.every((card) => card.state_transition.before !== card.state_transition.after),
		all_cards_have_causal_cost_and_driver: batchCards.every((card) => Boolean(card.key_choice && card.real_loss && card.hidden_cost && card.next_chapter_driver)),
		no_cross_chapter_id_contamination: batchCards.every((card) => !hasCrossChapterIdentity(card, chapters)),
		no_long_verbatim_copy: batchCards.every((card, index) => !hasLongVerbatimCopy(card, chapters[index])),
		first_card_information_density_preserved: batchFirstLength >= singleFirstLength * 0.55,
		last_card_has_no_material_tail_degradation: lastLength >= medianLength * 0.65,
		ten_batch_finished_normally: batchRecord?.finish_reason === "stop",
		ten_batch_within_output_budget: Number.isFinite(recordedOutputTokens) && recordedOutputTokens > 0 && recordedOutputTokens <= outputTokenBudget,
		compact_output_p90: p90Length <= 4_000,
		output_tokens_per_card_target: Number.isFinite(outputTokensPerCard) && outputTokensPerCard > 0 && outputTokensPerCard <= 1_600,
	};
	const audit = {
		passed: Object.values(checks).every(Boolean),
		checks,
		metrics: {
			single_first_card_characters: singleFirstLength,
			ten_batch_first_card_characters: batchFirstLength,
			ten_batch_median_card_characters: medianLength,
			ten_batch_p90_card_characters: p90Length,
			ten_batch_last_card_characters: lastLength,
			single_response_input_tokens: singleRecord?.input_tokens ?? null,
			single_response_output_tokens: singleRecord?.output_tokens ?? null,
			ten_response_input_tokens: batchRecord?.input_tokens ?? null,
			ten_response_output_tokens: batchRecord?.output_tokens ?? null,
			output_tokens_per_card: Number.isFinite(outputTokensPerCard) ? Number(outputTokensPerCard.toFixed(2)) : null,
		},
		response_records: { single: singleRecord, ten: batchRecord },
	};
	await writeJsonAtomic(join(outputDirectory, "audit.json"), audit);
	return { output_directory: outputDirectory, audit };
}
