import { chapterRangeBounds } from "./selection.mjs";

function intersects(left, right) {
	return left.start <= right.end && right.start <= left.end;
}

function frequency(values) {
	const counts = new Map();
	for (const value of values.filter(Boolean)) counts.set(value, (counts.get(value) ?? 0) + 1);
	return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).map(([value, count]) => ({ value, count }));
}

function topFrequency(values, limit = 24) {
	return frequency(values).slice(0, limit);
}

function pick(record, fields) {
	return Object.fromEntries(fields.filter((field) => record[field] !== undefined).map((field) => [field, record[field]]));
}

function compactMetadataForLearningContext(metadata) {
	return pick(metadata, [
		"book_id",
		"title",
		"synopsis",
		"chapter_count",
		"learning_scope",
		"primary_category",
		"auxiliary_categories",
		"branch_categories",
		"tags",
	]);
}

export function compactChapterForStage(card) {
	return {
		chapter_id: card.chapter_id,
		chapter_index: card.chapter_index,
		chapter_title: card.chapter_title,
		chapter_function: card.chapter_function,
		focal_character: card.focal_character,
		cause: card.previous_result_cause,
		goal: card.current_goal,
		choice: card.key_choice,
		real_loss: card.real_loss,
		state_before: card.state_transition?.before,
		state_after: card.state_transition?.after,
		goal_change: card.goal_change,
		relationship_change: card.relationship_change,
		information_change: card.information_change,
		resource_change: card.resource_change,
		identity_change: card.identity_status_change,
		risk_change: card.risk_change,
		last_change: card.last_state_change,
		next_driver: card.next_chapter_driver,
		candidate_types: (card.mechanism_case_decisions ?? []).filter((decision) => decision.publish_case).map((decision) => `${decision.knowledge_domain}:${decision.case_kind}`),
	};
}

export function compactSemanticForStage(unit) {
	return {
		chapter_range: unit.chapter_range,
		event_causal_chain: unit.event_causal_chain,
		character_changes: (unit.character_states ?? []).map((state) => ({
			character: state.character,
			goal: state.external_goal,
			choice: state.key_choice,
			cost: state.choice_cost,
			before: state.before_state,
			after: state.after_state,
		})),
		relationship_events: unit.relationship_events,
		information_changes: unit.information_changes,
		resource_changes: unit.resource_changes,
		identity_power_changes: unit.identity_power_changes,
		risk_changes: unit.risk_changes,
		structural_function: unit.structural_function,
		candidate_turns: unit.candidate_turns,
		open_questions: unit.open_questions,
	};
}

export function compactChapterIndex(chapterIndex) {
	return {
		chapter_id: chapterIndex.chapter_id,
		chapter_index: chapterIndex.chapter_index,
		chapter_title: chapterIndex.chapter_title,
		chapter_function: chapterIndex.chapter_function,
		main_goal: chapterIndex.main_goal,
		key_choice: chapterIndex.key_choice,
		direct_result: chapterIndex.direct_result,
		actual_cost: chapterIndex.actual_cost,
		state_change: chapterIndex.state_change,
		reader_emotion: chapterIndex.reader_emotion,
		reader_payoff: chapterIndex.reader_payoff,
		new_information: chapterIndex.new_information,
		remaining_question: chapterIndex.remaining_question,
		next_read_driver: chapterIndex.next_read_driver,
		focus_tags: chapterIndex.focus_tags,
	};
}

export function compactSemanticForArbitration(unit) {
	return {
		r: unit.chapter_range,
		e: unit.event_causal_chain,
		s: unit.structural_function,
	};
}

export function compactChapterIndexForArbitration(chapterIndex) {
	return {
		i: chapterIndex.chapter_index,
		id: chapterIndex.chapter_id,
		t: chapterIndex.chapter_title,
		c: chapterIndex.key_choice,
		r: chapterIndex.direct_result,
		m: (chapterIndex.focus_tags ?? []).map((tag) => `${tag.knowledge_domain}:${tag.case_kind}`),
	};
}

function compactSemanticForSynthesis(unit) {
	return {
		chapter_range: unit.chapter_range,
		event_causal_chain: unit.event_causal_chain,
		structural_function: unit.structural_function,
		candidate_turns: unit.candidate_turns,
		open_questions: unit.open_questions,
	};
}

function compactArcForSynthesis(arc) {
	return {
		arc_id: arc.arc_id,
		chapter_range: arc.chapter_range,
		boundary_reason: arc.boundary_reason,
		start_state: arc.start_state,
		stage_goal: arc.stage_goal,
		core_question: arc.core_question,
		event_chain: arc.event_chain,
		opponent_escalation: arc.opponent_escalation,
		conflict_escalation: arc.conflict_escalation,
		resource_changes: arc.resource_changes,
		identity_changes: arc.identity_changes,
		relationship_changes: arc.relationship_changes,
		information_release_changes: arc.information_release_changes,
		foreshadowing_operations: arc.foreshadowing_operations,
		emotional_curve: arc.emotional_curve,
		emotional_highs: arc.emotional_highs,
		emotional_lows: arc.emotional_lows,
		buffer_chapters: arc.buffer_chapters,
		repeated_emotion_risk: arc.repeated_emotion_risk,
		key_choice: arc.key_choice,
		key_turn: arc.key_turn,
		payoff: arc.payoff,
		cost: arc.cost,
		unsettled_questions: arc.unsettled_questions,
		next_stage_question: arc.next_stage_question,
		story_engine_change: arc.story_engine_change,
		end_state: arc.end_state,
		volume_evidence: arc.volume_evidence,
	};
}

function compactNaturalStageForStructureSynthesis(arc) {
	return pick(arc, [
		"arc_id",
		"chapter_range",
		"boundary_reason",
		"start_state",
		"stage_goal",
		"core_question",
		"event_chain",
		"relationship_changes",
		"information_release_changes",
		"emotional_curve",
		"key_choice",
		"key_turn",
		"payoff",
		"cost",
		"unsettled_questions",
		"next_stage_question",
		"story_engine_change",
		"end_state",
	]);
}

function compactSemanticBoundaryForStructureSynthesis(unit) {
	return pick(unit, [
		"chapter_range",
		"structural_function",
		"candidate_turns",
		"open_questions",
	]);
}

const CHARACTER_ARC_FIELDS = Object.freeze([
	"arc_id",
	"chapter_range",
	"start_state",
	"stage_goal",
	"core_question",
	"resource_changes",
	"identity_changes",
	"relationship_changes",
	"key_choice",
	"key_turn",
	"cost",
	"end_state",
]);

const INFORMATION_ARC_FIELDS = Object.freeze([
	"arc_id",
	"chapter_range",
	"event_chain",
	"information_release_changes",
	"foreshadowing_operations",
	"key_turn",
	"payoff",
	"cost",
	"unsettled_questions",
	"next_stage_question",
	"end_state",
]);

const INFORMATION_CHAPTER_FIELDS = Object.freeze([
	"chapter_id",
	"chapter_index",
	"chapter_title",
	"chapter_function",
	"information_change",
	"risk_change",
	"last_change",
	"next_driver",
]);

const SYNTHESIS_SOURCE_PROFILES = Object.freeze({
	complete: { arcs: "full", evidence: true, selected_chapters: "full", boundary_semantics: true },
	architecture_arc_draft: { arcs: "full", evidence: false, selected_chapters: false, boundary_semantics: false },
	architecture_evidence_refinement: { arcs: false, evidence: true, selected_chapters: false, boundary_semantics: false },
	character_relationship: { arcs: CHARACTER_ARC_FIELDS, evidence: true, selected_chapters: "full", boundary_semantics: false },
	voice_prose: { arcs: false, evidence: true, selected_chapters: "full", boundary_semantics: false },
	information_continuity: { arcs: INFORMATION_ARC_FIELDS, evidence: true, selected_chapters: INFORMATION_CHAPTER_FIELDS, boundary_semantics: false },
	failure_revision: { arcs: false, evidence: true, selected_chapters: "full", boundary_semantics: false },
});

function compactEvidenceForSynthesis(row) {
	return {
		case_id: row.case_id,
		chapter_id: row.chapter_id,
		scene_id: row.scene_id,
		case_kind: row.case_kind,
		knowledge_domain: row.knowledge_domain,
		primary_skill: row.primary_skill,
		secondary_skills: row.secondary_skills,
		applicable_tasks: row.applicable_tasks,
		writing_problem: row.writing_problem,
		conditions: row.conditions,
		trigger: row.trigger,
		mechanism_chain: row.mechanism_chain,
		emotion_mechanism_applicable: row.emotion_mechanism_applicable,
		emotion_trigger: row.emotion_trigger,
		personal_meaning: row.personal_meaning,
		emotional_debt: row.emotional_debt,
		contrast: row.contrast,
		internal_hit: row.internal_hit,
		visible_reaction: row.visible_reaction,
		choice_after_hit: row.choice_after_hit,
		cost: row.cost,
		reader_payoff: row.reader_payoff,
		payoff_position: row.payoff_position,
		emotional_dimensions: row.emotional_dimensions,
		dogblood_assessment: row.dogblood_assessment,
		character_choice: row.character_choice,
		actual_cost: row.actual_cost,
		state_change: row.state_change,
		reader_effect: row.reader_effect,
		success_signals: row.success_signals,
		failure_boundary: row.failure_boundary,
		dimension_quality: row.dimension_quality,
		reliability: row.reliability,
	};
}

function compactEvidenceForStructureSynthesis(row) {
	const common = pick(row, [
		"case_id",
		"chapter_id",
		"scene_id",
		"case_kind",
		"knowledge_domain",
		"writing_problem",
		"mechanism_chain",
		"state_change",
	]);
	const emotional = row.emotion_mechanism_applicable === true
		? pick(row, [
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
	])
		: pick(row, [
		"character_choice",
		"actual_cost",
		"reader_effect",
	]);
	return {
		...common,
		emotion_mechanism_applicable: row.emotion_mechanism_applicable,
		...emotional,
		...(row.dogblood_assessment?.applicable === true ? { dogblood_assessment: row.dogblood_assessment } : {}),
	};
}

function compactEvidenceForKnowledgeCompilation(row) {
	return pick(row, [
		"case_id",
		"case_kind",
		"knowledge_domain",
		"primary_skill",
		"secondary_skills",
		"applicable_tasks",
		"writing_problem",
		"conditions",
		"trigger",
		"mechanism_chain",
		"emotion_mechanism_applicable",
		"emotion_trigger",
		"personal_meaning",
		"emotional_debt",
		"contrast",
		"internal_hit",
		"choice_after_hit",
		"cost",
		"reader_payoff",
		"payoff_position",
		"emotional_dimensions",
		"dogblood_assessment",
		"character_choice",
		"actual_cost",
		"state_change",
		"reader_effect",
		"primary_private_emotional_trigger",
		"why_event_personally_painful",
		"past_emotional_account",
		"visible_reaction",
		"internal_hit",
		"emotion_driven_change",
		"strongest_before_after_contrast",
		"external_emotion_only",
		"success_signals",
		"failure_boundary",
		"reliability",
	]);
}

export function buildKnowledgeCompilationContext({ metadata, bookSynthesis, mechanismEvidence, existingObservations }) {
	return {
		metadata: compactMetadataForLearningContext(metadata),
		book_synthesis: bookSynthesis,
		mechanism_evidence: mechanismEvidence.map(compactEvidenceForKnowledgeCompilation),
		existing_observations: existingObservations,
	};
}

export function buildEmotionSupplementStoryContext({ metadata, storyAnalysis, bookSynthesis, arcCards, semanticUnits, chapterIndexes, mechanismEvidence }) {
	return {
		metadata,
		story_analysis: storyAnalysis,
		book_synthesis: bookSynthesis,
		natural_stages: arcCards.map((arc) => pick(arc, [
			"arc_id", "chapter_range", "stage_goal", "emotional_curve", "emotional_highs", "emotional_lows",
			"repeated_emotion_risk", "key_choice", "key_turn", "payoff", "cost", "relationship_changes", "story_engine_change",
		])),
		source_coverage: {
			semantic_unit_count: semanticUnits.length,
			chapter_index_count: chapterIndexes.length,
			mechanism_evidence_count: mechanismEvidence.length,
			lineage: "作品层情绪补学使用已完成的全书分析、综合产物和全部阶段情绪视图；不重新读取全文。",
		},
	};
}

function compactFocusChapterForSynthesis(card) {
	return pick(card, [
		"chapter_id",
		"selection_reasons",
		"chapter_function",
		"focal_goal",
		"opponent_goal",
		"key_choice",
		"actual_cost",
		"personal_meaning",
		"emotional_debt",
		"inner_outer_gap",
		"emotion_driven_choice",
		"direct_result",
		"hidden_cost",
		"after_state",
		"reader_effect",
		"failure_or_boundary_risks",
	]);
}

function compactFocusSceneForSynthesis(card) {
	return pick(card, [
		"chapter_id",
		"scene_id",
		"key_choice",
		"actual_cost",
		"exit_state",
		"state_change_proof",
	]);
}

function compactOpeningChapterForSynthesis(card) {
	return pick(card, [
		"chapter_id",
		"chapter_number",
		"core_relationship_first_position",
		"first_conflict",
		"first_small_payoff",
		"core_promise_proven",
		"conflict_expansion",
		"new_actual_loss",
		"protagonist_agency_change",
		"new_relationship_fact",
		"new_risk",
		"new_secret",
		"first_effective_choice",
		"first_meaningful_failure",
		"first_payoff",
		"story_engine_running",
		"first_effective_reversal",
		"first_emotional_release",
		"later_stage_goal",
		"last_state_change",
		"chapter_hook",
	]);
}

function compactOpeningSceneForSynthesis(card) {
	return pick(card, [
		"chapter_id",
		"scene_id",
		"scene_order",
		"scene_task",
		"key_choice",
		"actual_cost",
		"relationship_change",
		"exit_state",
		"state_change_proof",
	]);
}

function compactOpeningProseForSynthesis(caseRecord) {
	return pick(caseRecord, [
		"chapter_id",
		"sentence_length_effect",
		"paragraph_mobile_readability",
		"long_short_switch",
		"dialogue_narration_switch",
		"paragraph_end_functions",
		"transitions",
		"first_sentence_effect",
		"first_paragraph_effect",
		"first_screen_effect",
		"last_sentence_effect",
		"dialogue_goal_control",
		"positive_micro_cases",
		"failure_micro_cases",
		"revision_micro_cases",
	]);
}

function compactChapterIndexForSynthesis(index) {
	return pick(index, [
		"chapter_id",
		"chapter_index",
		"chapter_function",
		"main_goal",
		"key_choice",
		"direct_result",
		"actual_cost",
		"state_change",
		"next_read_driver",
	]);
}

function compactOpeningEditorForSynthesis(review) {
	return {
		chapter_reviews: (review.chapter_reviews ?? []).map((chapterReview) => pick(chapterReview, [
			"chapter_id",
			"confirmed_problems",
			"strengths_with_boundaries",
			"publication_risk",
		])),
		bundle_rejection_risk: review.bundle_rejection_risk,
		highest_priority_revision: review.highest_priority_revision,
		editor_decision: review.editor_decision,
	};
}

function compactOpeningBundleForSynthesis(bundle) {
	return pick(bundle, [
		"chapter_1_core_question",
		"chapter_2_expansion",
		"chapter_3_payoff_and_upgrade",
		"causal_chain",
		"goal_change_chain",
		"relationship_change_chain",
		"conflict_escalation_chain",
		"emotion_escalation_chain",
		"information_release_chain",
		"protagonist_agency_change",
		"genre_promise_proof",
		"repeated_functions",
		"stable_story_engine",
		"long_term_direction",
		"editor_continue_reason",
		"editor_reject_reason",
		"reader_follow_reason",
		"highest_priority_revision",
	]);
}

export function storyStageWindowContext(window, chapterCards, semanticUnits) {
	const range = { start: window[0].chapter_index, end: window.at(-1).chapter_index };
	return {
		chapter_range: `${window[0].chapter_id}-${window.at(-1).chapter_id}`,
		semantic_units: semanticUnits
			.filter((unit) => {
				const bounds = chapterRangeBounds(unit.chapter_range);
				return bounds && intersects(bounds, range);
			})
			.map(compactSemanticForStage),
		chapter_cards: chapterCards
			.filter((card) => card.chapter_index >= range.start && card.chapter_index <= range.end)
			.map(compactChapterForStage),
	};
}

export function validateArcCoverage(arcs, chapters) {
	if (chapters.length === 0) return true;
	const ranges = arcs.map((arc) => ({ arc, bounds: chapterRangeBounds(arc.chapter_range) }));
	if (ranges.some((entry) => !entry.bounds)) throw new Error("story arc has an unreadable chapter_range");
	ranges.sort((left, right) => left.bounds.start - right.bounds.start || left.bounds.end - right.bounds.end);
	if (ranges[0].bounds.start !== chapters[0].chapter_index) throw new Error("story arcs do not start at the first required chapter");
	let expectedStart = chapters[0].chapter_index;
	for (const { bounds } of ranges) {
		if (bounds.start !== expectedStart || bounds.end < bounds.start) throw new Error("story arcs are overlapping, out of order, or leave a chapter gap");
		expectedStart = bounds.end + 1;
	}
	if (expectedStart - 1 !== chapters.at(-1).chapter_index) throw new Error("story arcs do not end at the final required chapter");
	return true;
}

export function buildSynthesisContext({
	bookId,
	metadata,
	semanticUnits,
	chapterCards,
	arcCards,
	evidence,
	selectedChapterIds,
	evidenceDomains,
	sourceProfile = "complete",
	draftSynthesis = undefined,
}) {
	const profile = SYNTHESIS_SOURCE_PROFILES[sourceProfile];
	if (!profile) throw new Error(`unknown synthesis source profile: ${sourceProfile}`);
	const selectedIds = new Set(selectedChapterIds);
	for (const card of chapterCards.slice(0, 3)) selectedIds.add(card.chapter_id);
	const boundaryIndexes = new Set(arcCards.flatMap((arc) => {
		const bounds = chapterRangeBounds(arc.chapter_range);
		return bounds ? [bounds.start, bounds.end] : [];
	}));
	const boundarySemantics = semanticUnits.filter((unit) => {
		const bounds = chapterRangeBounds(unit.chapter_range);
		return bounds && [...boundaryIndexes].some((index) => index >= bounds.start && index <= bounds.end);
	});
	const allowedEvidenceDomains = evidenceDomains ? new Set(evidenceDomains) : null;
	const routedEvidence = allowedEvidenceDomains ? evidence.filter((row) => allowedEvidenceDomains.has(row.knowledge_domain)) : evidence;
	const compactArcs = arcCards.map(compactArcForSynthesis);
	const compactSelectedChapters = chapterCards.filter((card) => selectedIds.has(card.chapter_id)).map(compactChapterForStage);
	const includedArcs = profile.arcs === "full"
		? compactArcs
		: Array.isArray(profile.arcs)
			? compactArcs.map((arc) => pick(arc, profile.arcs))
			: [];
	const includedSelectedChapters = profile.selected_chapters === "full"
		? compactSelectedChapters
		: Array.isArray(profile.selected_chapters)
			? compactSelectedChapters.map((card) => pick(card, profile.selected_chapters))
			: [];
	return {
		bookId,
		metadata,
		sourceProfile,
		sourceCoverage: {
			full_book_chapter_count: chapterCards.length,
			full_book_semantic_unit_count: semanticUnits.length,
			full_book_story_arc_count: arcCards.length,
			full_book_evidence_count: evidence.length,
			included_story_arc_count: includedArcs.length,
			included_selected_chapter_count: includedSelectedChapters.length,
			included_boundary_semantic_unit_count: profile.boundary_semantics ? boundarySemantics.length : 0,
			included_evidence_count: profile.evidence ? routedEvidence.length : 0,
			lineage: "全书语义单元与全章节 Deep 卡已先编译为完整自然故事阶段卡；综合阶段按职责读取阶段卡、重点章节卡和机制证据，原始产物保持完整。",
		},
		arcCards: includedArcs,
		evidence: profile.evidence ? routedEvidence.map(compactEvidenceForSynthesis) : [],
		selectedChapterCards: includedSelectedChapters,
		boundarySemanticUnits: profile.boundary_semantics ? boundarySemantics.map(compactSemanticForSynthesis) : [],
		...(draftSynthesis === undefined ? {} : { draftSynthesis }),
		chapterMetrics: {
			chapter_count: chapterCards.length,
			chapter_function_distribution: topFrequency(chapterCards.map((card) => card.chapter_function)),
			hook_type_distribution: topFrequency(chapterCards.map((card) => card.chapter_hook?.type)),
			static_scene_risks: topFrequency(chapterCards.map((card) => card.static_scene_risk)),
			repeated_function_risks: topFrequency(chapterCards.map((card) => card.repeated_function_risk)),
			candidate_domain_distribution: topFrequency(chapterCards.flatMap((card) => (card.mechanism_case_decisions ?? []).filter((decision) => decision.publish_case).map((decision) => decision.knowledge_domain))),
			candidate_kind_distribution: topFrequency(chapterCards.flatMap((card) => (card.mechanism_case_decisions ?? []).filter((decision) => decision.publish_case).map((decision) => decision.case_kind))),
		},
	};
}

export function buildBookSynthesisContext({
	metadata,
	storyAnalysis,
	arcCards,
	semanticUnits,
	chapterIndexes,
	focusChapterCards,
	focusSceneCards,
	openingChapterCards,
	openingSceneCards,
	openingProseCases,
	openingEditorReview,
	openingBundle,
	mechanismEvidence,
}) {
	return {
		metadata: compactMetadataForLearningContext(metadata),
		story_analysis: storyAnalysis,
		natural_stages: arcCards.map(compactNaturalStageForStructureSynthesis),
		focus_chapter_cards: focusChapterCards.map(compactFocusChapterForSynthesis),
		opening_chapter_cards: openingChapterCards.map(compactOpeningChapterForSynthesis),
		opening_scene_cards: openingSceneCards.map(compactOpeningSceneForSynthesis),
		opening_prose_cases: openingProseCases.map(compactOpeningProseForSynthesis),
		opening_editor_review: compactOpeningEditorForSynthesis(openingEditorReview),
		opening_bundle: compactOpeningBundleForSynthesis(openingBundle),
		mechanism_evidence: mechanismEvidence.map(compactEvidenceForStructureSynthesis),
		source_coverage: {
			full_book_chapter_count: chapterIndexes.length,
			full_book_semantic_unit_count: semanticUnits.length,
			natural_stage_count: arcCards.length,
			focus_chapter_count: focusChapterCards.length,
			opening_chapter_count: openingChapterCards.length,
			mechanism_evidence_count: mechanismEvidence.length,
			lineage: "连续语义单元和轻量章节索引覆盖全书；只有仲裁入选关键章与前三章重新读取完整原文。",
		},
	};
}
