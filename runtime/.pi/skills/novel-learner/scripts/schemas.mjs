import {
	AUXILIARY_CATEGORY_TAGS,
	BRANCH_CATEGORY_TAGS,
	EMOTIONAL_RETRIEVAL_DIMENSIONS,
	EVIDENCE_TYPES,
	FORESHADOWING_OPERATIONS,
	HOOK_EFFECTIVENESS,
	HOOK_POSITIONS,
	KNOWLEDGE_DOMAINS,
	MECHANISM_CASE_KINDS,
	PRIMARY_CATEGORY_TAGS,
	RETRIEVABLE_RULE_STATUSES,
	RULE_RELATIONS,
	RULE_STATUSES,
	STORY_TAGS,
	WRITING_SKILLS,
} from "./constants.mjs";
import { validateEvidenceSpan } from "./evidence-span.mjs";
import { ARTIFACT_SPECS, artifactFieldPaths, PROMPT_RESPONSE_SPECS } from "./requirements.mjs";

export class ValidationError extends Error {}

function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateShape(value, template, path) {
	if (typeof template === "string") {
		if (typeof value !== "string" || !value.trim()) throw new ValidationError(`${path} must be a non-empty string`);
		return;
	}
	if (typeof template === "number") {
		if (typeof value !== "number" || !Number.isFinite(value)) throw new ValidationError(`${path} must be a finite number`);
		return;
	}
	if (typeof template === "boolean") {
		if (typeof value !== "boolean") throw new ValidationError(`${path} must be boolean`);
		return;
	}
	if (Array.isArray(template)) {
		if (!Array.isArray(value)) throw new ValidationError(`${path} must be an array`);
		if (template.length === 1 && isRecord(template[0])) {
			for (let index = 0; index < value.length; index += 1) validateShape(value[index], template[0], `${path}[${index}]`);
		}
		return;
	}
	if (isRecord(template)) {
		if (!isRecord(value)) throw new ValidationError(`${path} must be an object`);
		for (const [key, child] of Object.entries(template)) {
			if (!(key in value)) throw new ValidationError(`${path}.${key} is required`);
			validateShape(value[key], child, `${path}.${key}`);
		}
	}
}

function validateExactOuterKeys(value, template, name) {
	if (!isRecord(value)) throw new ValidationError(`${name} response must be an object`);
	const expected = Object.keys(template).sort();
	const actual = Object.keys(value).sort();
	if (expected.length !== actual.length || expected.some((key, index) => key !== actual[index])) {
		throw new ValidationError(`${name} outer keys must be exactly: ${expected.join(", ")}`);
	}
}

export function validateArtifact(name, record) {
	const selected = ARTIFACT_SPECS[name];
	if (!selected) throw new ValidationError(`unknown artifact: ${name}`);
	validateShape(record, selected.schema, name);
	if ("knowledge_domain" in record && !KNOWLEDGE_DOMAINS.includes(record.knowledge_domain)) {
		throw new ValidationError(`${name}.knowledge_domain contains invalid value ${record.knowledge_domain}; allowed: ${KNOWLEDGE_DOMAINS.join(", ")}`);
	}
	if ("target_skills" in record) {
		const invalidSkills = record.target_skills.filter((skill) => !WRITING_SKILLS[skill]);
		if (record.target_skills.length === 0 || invalidSkills.length > 0) {
			throw new ValidationError(`${name}.target_skills contains invalid values ${invalidSkills.join(", ") || "<empty>"}; allowed: ${Object.keys(WRITING_SKILLS).join(", ")}`);
		}
	}
	if ("primary_skill" in record) {
		if (!WRITING_SKILLS[record.primary_skill]) throw new ValidationError(`${name}.primary_skill is invalid: ${record.primary_skill}`);
		const invalidSecondarySkills = record.secondary_skills.filter((skill) => !WRITING_SKILLS[skill] || skill === record.primary_skill);
		if (invalidSecondarySkills.length > 0) throw new ValidationError(`${name}.secondary_skills contains invalid values: ${invalidSecondarySkills.join(", ")}`);
		if ("target_skills" in record) {
			const routedSkills = new Set([record.primary_skill, ...record.secondary_skills]);
			if (record.target_skills.length !== routedSkills.size || record.target_skills.some((skill) => !routedSkills.has(skill))) {
				throw new ValidationError(`${name}.target_skills must equal primary_skill plus secondary_skills`);
			}
		}
	}
	if (name === "knowledge_gap" && !["cross_book_compilation", "skill_retrieval"].includes(record.trigger)) {
		throw new ValidationError("knowledge_gap.trigger must be cross_book_compilation or skill_retrieval");
	}
	if (name === "classification") {
		const proposals = new Map(record.new_category_proposals.map((item) => [item.category, item.category_type]));
		const allowedProposalTypes = new Set(["primary_category", "auxiliary_category", "tag"]);
		if (record.new_category_proposals.some((item) => !allowedProposalTypes.has(item.category_type))) throw new ValidationError("classification.new_category_proposals contains an invalid category_type");
		if (BRANCH_CATEGORY_TAGS.includes(record.primary_category)) throw new ValidationError("classification.primary_category cannot use a modern-romance branch category");
		if (record.new_category_proposals.some((item) => item.category_type === "primary_category" && BRANCH_CATEGORY_TAGS.includes(item.category))) throw new ValidationError("classification cannot propose a configured branch as primary_category");
		if (!PRIMARY_CATEGORY_TAGS.includes(record.primary_category) && proposals.get(record.primary_category) !== "primary_category") throw new ValidationError("classification.primary_category is neither configured nor proposed as primary_category");
		if (record.auxiliary_categories.some((category) => !AUXILIARY_CATEGORY_TAGS.includes(category) && proposals.get(category) !== "auxiliary_category")) throw new ValidationError("classification.auxiliary_categories contain an unconfigured and unproposed category");
		if (record.tags.some((tag) => !STORY_TAGS.includes(tag) && proposals.get(tag) !== "tag")) throw new ValidationError("classification.tags contain an unconfigured and unproposed tag");
		if (new Set(record.auxiliary_categories).size !== record.auxiliary_categories.length) throw new ValidationError("classification.auxiliary_categories contain duplicates");
		if (new Set(record.tags).size !== record.tags.length) throw new ValidationError("classification.tags contain duplicates");
	}
	if (name === "single_book_observation" && record.knowledge_status !== "single_book_observation") throw new ValidationError("single_book_observation.knowledge_status must remain single_book_observation");
	if (name === "rule_history" && !RULE_RELATIONS.includes(record.action)) throw new ValidationError("rule_history.action is invalid");
	return record;
}

export const SEMANTIC_UNIT_FIELDS = Object.freeze(Object.keys(ARTIFACT_SPECS.semantic_unit.schema));
export const CHAPTER_INDEX_FIELDS = Object.freeze(Object.keys(ARTIFACT_SPECS.chapter_index.schema));
export const CHAPTER_CARD_FIELDS = Object.freeze(Object.keys(ARTIFACT_SPECS.chapter_card.schema));
export const ARC_CARD_FIELDS = Object.freeze(Object.keys(ARTIFACT_SPECS.story_arc_card.schema));
export const MECHANISM_EVIDENCE_FIELDS = Object.freeze(Object.keys(ARTIFACT_SPECS.mechanism_evidence.schema));
export const MASTER_RULE_FIELDS = Object.freeze(Object.keys(ARTIFACT_SPECS.master_rule.schema));
export const RULE_VERSION_FIELDS = Object.freeze(Object.keys(ARTIFACT_SPECS.rule_version.schema));
export const RULE_EVIDENCE_FIELDS = Object.freeze(Object.keys(ARTIFACT_SPECS.rule_evidence.schema));

export function validateRequirementCoverage(name) {
	const paths = artifactFieldPaths(name);
	if (paths.length === 0 || new Set(paths).size !== paths.length) throw new ValidationError(`${name} requirement source has no fields or duplicate paths`);
	return true;
}

export function validateSemanticUnit(record) {
	return validateArtifact("semantic_unit", record);
}

export function validateChapterCard(record) {
	validateArtifact("chapter_card", record);
	if (record.scene_order.length === 0) throw new ValidationError("chapter_card.scene_order requires at least one compressed scene");
	if (record.foreshadowing_operations.some((item) => !FORESHADOWING_OPERATIONS.includes(item.operation))) throw new ValidationError("chapter_card contains an invalid foreshadowing operation");
	if (record.mechanism_case_decisions.length === 0) throw new ValidationError("chapter_card.mechanism_case_decisions must record at least one publish or do-not-publish judgment");
	const invalidKnowledgeDomain = record.mechanism_case_decisions.find((item) => !KNOWLEDGE_DOMAINS.includes(item.knowledge_domain));
	if (invalidKnowledgeDomain) {
		throw new ValidationError(`chapter_card.mechanism_case_decisions contains invalid knowledge_domain ${invalidKnowledgeDomain.knowledge_domain}; allowed: ${KNOWLEDGE_DOMAINS.join(", ")}`);
	}
	const invalidCaseKind = record.mechanism_case_decisions.find((item) => !MECHANISM_CASE_KINDS.includes(item.case_kind));
	if (invalidCaseKind) {
		throw new ValidationError(`chapter_card.mechanism_case_decisions contains invalid case_kind ${invalidCaseKind.case_kind}; allowed: ${MECHANISM_CASE_KINDS.join(", ")}`);
	}
	if (record.state_transition.before === record.state_transition.after) throw new ValidationError("chapter_card.state_transition must identify a concrete changed state");
	return record;
}

export function validateChapterIndex(record) {
	validateArtifact("chapter_index", record);
	if (record.focus_tags.length === 0) throw new ValidationError("chapter_index.focus_tags requires at least one evidence-oriented tag");
	for (const tag of record.focus_tags) {
		if (!KNOWLEDGE_DOMAINS.includes(tag.knowledge_domain)) throw new ValidationError(`chapter_index contains invalid knowledge_domain ${tag.knowledge_domain}`);
		if (!MECHANISM_CASE_KINDS.includes(tag.case_kind)) throw new ValidationError(`chapter_index contains invalid case_kind ${tag.case_kind}`);
		if (!Number.isInteger(tag.evidence_strength) || tag.evidence_strength < 1 || tag.evidence_strength > 5) throw new ValidationError("chapter_index evidence_strength must be an integer from 1 to 5");
	}
	return record;
}

export function validateArcCard(record) {
	validateArtifact("story_arc_card", record);
	if (record.event_chain.length === 0) throw new ValidationError("story_arc_card.event_chain cannot be empty");
	return record;
}

function validateEmotionMechanismPatch(record, name) {
	const invalidEmotionalDimensions = record.emotional_dimensions.filter((dimension) => !EMOTIONAL_RETRIEVAL_DIMENSIONS.includes(dimension));
	if (invalidEmotionalDimensions.length > 0) throw new ValidationError(`${name} contains invalid emotional dimensions: ${invalidEmotionalDimensions.join(", ")}`);
	if (new Set(record.emotional_dimensions).size !== record.emotional_dimensions.length) throw new ValidationError(`${name} emotional_dimensions contains duplicates`);
	const emotionFields = [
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
	];
	if (record.emotion_mechanism_applicable) {
		if (record.emotional_dimensions.length === 0) throw new ValidationError(`${name} requires at least one emotional dimension`);
		if (emotionFields.some((field) => record[field] === "not_applicable")) throw new ValidationError(`${name} cannot use not_applicable when the emotional mechanism applies`);
	} else if (emotionFields.some((field) => record[field] !== "not_applicable")) {
		throw new ValidationError(`${name} must use not_applicable when the emotional mechanism does not apply`);
	}
	if (!record.emotion_mechanism_applicable && record.emotional_dimensions.length > 0) throw new ValidationError(`${name} cannot declare emotional dimensions when the mechanism does not apply`);
	if (record.dogblood_assessment.applicable && !record.emotion_mechanism_applicable) throw new ValidationError(`${name} dogblood assessment requires an applicable emotional mechanism`);
	return record;
}

const HOOK_TEXT_FIELDS = Object.freeze([
	"genre_promise",
	"abnormality",
	"character_fit",
	"action_escalation",
	"open_question",
	"payoff_method",
	"failure_reason",
]);

function validateHookAnalysis(record, name) {
	if (!HOOK_POSITIONS.includes(record.position)) throw new ValidationError(`${name} has an invalid hook position`);
	if (!HOOK_EFFECTIVENESS.includes(record.effectiveness) || record.effectiveness === "not_applicable") {
		throw new ValidationError(`${name} must declare effective, ineffective, or mixed`);
	}
	if (record.core_stimuli.length === 0) throw new ValidationError(`${name} requires at least one core stimulus`);
	if (record.prerequisites.length === 0) throw new ValidationError(`${name} requires at least one prerequisite`);
	if (HOOK_TEXT_FIELDS.some((field) => record[field] === "not_applicable")) {
		throw new ValidationError(`${name} must complete the genre promise, abnormality, character fit, action escalation, open question, payoff, and failure analysis`);
	}
	return record;
}

function validateSceneHookAnalysis(record, name) {
	if (record.applicable) return validateHookAnalysis(record, name);
	const textFieldsAreEmpty = [...HOOK_TEXT_FIELDS, "position", "effectiveness"]
		.every((field) => record[field] === "not_applicable");
	if (!textFieldsAreEmpty || record.core_stimuli.length > 0 || record.prerequisites.length > 0) {
		throw new ValidationError(`${name} must use not_applicable and empty arrays when no hook applies`);
	}
	return record;
}

const LEGACY_MECHANISM_HOOK_DEFAULTS = Object.freeze({
	hook_mechanism_applicable: false,
	hook_positions: [],
	hook_effectiveness: "not_applicable",
	hook_genre_promise: "not_applicable",
	hook_core_stimuli: [],
	hook_prerequisites: [],
	hook_abnormality: "not_applicable",
	hook_character_fit: "not_applicable",
	hook_action_escalation: "not_applicable",
	hook_open_question: "not_applicable",
	hook_payoff_method: "not_applicable",
	hook_failure_reason: "not_applicable",
});

function mechanismEvidenceWithHookDefaults(record) {
	return "hook_mechanism_applicable" in record ? record : { ...record, ...LEGACY_MECHANISM_HOOK_DEFAULTS };
}

function validateMechanismHook(record, name) {
	const invalidPositions = record.hook_positions.filter((position) => !HOOK_POSITIONS.includes(position));
	if (invalidPositions.length > 0) throw new ValidationError(`${name} contains invalid hook positions: ${invalidPositions.join(", ")}`);
	if (new Set(record.hook_positions).size !== record.hook_positions.length) throw new ValidationError(`${name} hook_positions contains duplicates`);
	if (!HOOK_EFFECTIVENESS.includes(record.hook_effectiveness)) throw new ValidationError(`${name} has an invalid hook effectiveness`);
	const textFields = [
		"hook_genre_promise",
		"hook_abnormality",
		"hook_character_fit",
		"hook_action_escalation",
		"hook_open_question",
		"hook_payoff_method",
		"hook_failure_reason",
	];
	if (record.hook_mechanism_applicable) {
		if (record.hook_positions.length === 0) throw new ValidationError(`${name} requires at least one hook position`);
		if (record.hook_effectiveness === "not_applicable") throw new ValidationError(`${name} requires a hook effectiveness judgment`);
		if (record.hook_core_stimuli.length === 0) throw new ValidationError(`${name} requires at least one hook core stimulus`);
		if (record.hook_prerequisites.length === 0) throw new ValidationError(`${name} requires at least one hook prerequisite`);
		if (textFields.some((field) => record[field] === "not_applicable")) throw new ValidationError(`${name} requires a complete hook mechanism chain`);
	} else if (
		record.hook_positions.length > 0
		|| record.hook_core_stimuli.length > 0
		|| record.hook_prerequisites.length > 0
		|| record.hook_effectiveness !== "not_applicable"
		|| textFields.some((field) => record[field] !== "not_applicable")
	) {
		throw new ValidationError(`${name} must use not_applicable and empty arrays when the hook mechanism does not apply`);
	}
	return record;
}

export function validateMechanismEvidence(record) {
	const recordForValidation = mechanismEvidenceWithHookDefaults(record);
	validateArtifact("mechanism_evidence", recordForValidation);
	try {
		validateEvidenceSpan(record);
	} catch (error) {
		throw new ValidationError(error instanceof Error ? error.message : String(error));
	}
	if (!MECHANISM_CASE_KINDS.includes(record.case_kind)) throw new ValidationError("mechanism evidence has an invalid case_kind");
	if (record.mechanism_chain.length < 2) throw new ValidationError("mechanism chain is too short");
	if (record.applicable_tasks.length === 0) throw new ValidationError("mechanism evidence needs applicable tasks");
	if (record.validation_questions.length === 0) throw new ValidationError("mechanism evidence needs validation questions");
	validateMechanismHook(recordForValidation, "mechanism evidence");
	validateEmotionMechanismPatch(recordForValidation, "mechanism evidence");
	return record;
}

export function validateOpeningChapterCard(record) {
	return validateArtifact("opening_chapter_card", record);
}

export function validateOpeningSceneCard(record) {
	return validateArtifact("opening_scene_card", record);
}

export function validateOpeningProseCase(record) {
	return validateArtifact("opening_prose_case", record);
}

export function validateOpeningBundle(record) {
	return validateArtifact("opening_bundle", record);
}

function validateRuleIdentity(record, name) {
	if (!Number.isInteger(record.version) || record.version < 1) throw new ValidationError(`${name}.version must be a positive integer`);
	if (record.rule_version_id !== `${record.concept_id}:V${record.version}`) {
		throw new ValidationError(`${name}.rule_version_id must equal concept_id:V<version>`);
	}
	if (!RULE_STATUSES.includes(record.status)) throw new ValidationError(`${name}.status is invalid`);
	const shouldBeActive = RETRIEVABLE_RULE_STATUSES.includes(record.status);
	if (record.active !== shouldBeActive) throw new ValidationError(`${name}.active is inconsistent with status ${record.status}`);
	return record;
}

export function validateRuleVersion(record) {
	validateArtifact("rule_version", record);
	validateRuleIdentity(record, "rule_version");
	if (!WRITING_SKILLS[record.primary_skill]) throw new ValidationError(`unknown primary Skill: ${record.primary_skill}`);
	return record;
}

export function validateMasterRule(record) {
	validateArtifact("master_rule", record);
	validateRuleIdentity(record, "master_rule");
	if (!RETRIEVABLE_RULE_STATUSES.includes(record.status)) throw new ValidationError("master_rule must be active or challenged");
	if (!WRITING_SKILLS[record.primary_skill]) throw new ValidationError(`unknown primary Skill: ${record.primary_skill}`);
	return record;
}

export function validateRuleEvidence(record) {
	validateArtifact("rule_evidence", record);
	if (!EVIDENCE_TYPES.includes(record.evidence_type)) throw new ValidationError(`invalid evidence type: ${record.evidence_type}`);
	return record;
}

export function validateRuleHistory(record) {
	validateArtifact("rule_history", record);
	if (!RULE_RELATIONS.includes(record.action)) throw new ValidationError("rule_history.action is invalid");
	for (const change of record.status_changes) {
		if (!RULE_STATUSES.includes(change.from_status) || !RULE_STATUSES.includes(change.to_status)) {
			throw new ValidationError("rule_history contains an invalid status transition");
		}
	}
	return record;
}

export function validateUnresolvedConflict(record) {
	return validateArtifact("unresolved_conflict", record);
}

export function validateKnowledgeGap(record) {
	return validateArtifact("knowledge_gap", record);
}

export function validateModelResponseMetadata(record) {
	validateArtifact("model_response_metadata", record);
	if (!["ordinary", "critical"].includes(record.reasoning_class)) {
		throw new ValidationError("model_response_metadata.reasoning_class is invalid");
	}
	if (!["passed", "rejected"].includes(record.context_check_status)) {
		throw new ValidationError("model_response_metadata.context_check_status is invalid");
	}
	if (record.finish_reason === "stop") {
		if (record.provider !== record.requested_provider || record.model !== record.requested_model) {
			throw new ValidationError("successful model response does not match the requested task route");
		}
	}
	return record;
}

export function validateFocusSelectionManifest(record) {
	validateArtifact("focus_selection_manifest", record);
	if (record.selected_count !== record.selected_chapter_ids.length) throw new ValidationError("focus_selection_manifest selected count mismatch");
	if (record.selected_count > record.base_budget + record.overflow_limit) throw new ValidationError("focus_selection_manifest exceeds its budget");
	return record;
}

export function validateDeferredFocusCandidate(record) {
	validateArtifact("deferred_focus_candidate", record);
	if (record.selection_status !== "deferred") throw new ValidationError("deferred_focus_candidate.selection_status must be deferred");
	if (record.promotion_conditions.length === 0) throw new ValidationError("deferred_focus_candidate requires promotion conditions");
	return record;
}

export function validatePromptResponse(name, response) {
	const template = PROMPT_RESPONSE_SPECS[name];
	if (!template) throw new ValidationError(`unknown prompt response: ${name}`);
	validateExactOuterKeys(response, template, name);
	validateShape(response, template, name);
	if (name === "classification") validateArtifact("classification", response.classification);
	if (name === "semantic_unit") {
		validateSemanticUnit(response.semantic_unit);
		validateArtifact("rolling_state", response.rolling_state);
		response.chapter_indexes.forEach(validateChapterIndex);
	}
	if (name === "chapter_cards") response.cards.forEach(validateChapterCard);
	if (name === "story_arcs") response.arcs.forEach(validateArcCard);
	if (name === "story_focus_arbitration") {
		validateArtifact("story_focus_analysis", response.analysis);
		response.arcs.forEach(validateArcCard);
	}
	if (name === "mechanism_evidence") {
		response.evidence.forEach(validateMechanismEvidence);
		response.knowledge_gaps.forEach(validateKnowledgeGap);
	}
	if (name === "focus_learning") {
		response.focus_chapter_cards.forEach((record) => {
			validateArtifact("focus_chapter_card", record);
			if (record.hook_mechanisms.length === 0) throw new ValidationError("focus_chapter_card requires at least one hook analysis");
			record.hook_mechanisms.forEach((hook, index) => validateHookAnalysis(hook, `focus_chapter_card.hook_mechanisms[${index}]`));
			if (record.external_emotion_only && !record.failure_or_boundary_risks.includes("external_emotion_only")) {
				throw new ValidationError("focus_chapter_card.external_emotion_only requires the external_emotion_only risk marker");
			}
		});
		response.focus_scene_cards.forEach((record) => {
			validateArtifact("focus_scene_card", record);
			validateSceneHookAnalysis(record.hook_analysis, `focus_scene_card ${record.scene_id} hook_analysis`);
		});
		response.mechanism_evidence.forEach(validateMechanismEvidence);
	}
	if (name === "emotion_supplement") {
		const chapterIds = response.focus_chapter_patches.map((record) => record.chapter_id);
		const sceneIds = response.focus_scene_patches.map((record) => `${record.chapter_id}:${record.scene_id}`);
		const caseIds = response.mechanism_evidence_patches.map((record) => record.case_id);
		if (new Set(chapterIds).size !== chapterIds.length) throw new ValidationError("emotion_supplement focus chapter patches contain duplicate chapter IDs");
		if (new Set(sceneIds).size !== sceneIds.length) throw new ValidationError("emotion_supplement focus scene patches contain duplicate scene IDs");
		if (new Set(caseIds).size !== caseIds.length) throw new ValidationError("emotion_supplement mechanism patches contain duplicate case IDs");
		response.mechanism_evidence_patches.forEach((record) => validateEmotionMechanismPatch(record, `emotion_supplement mechanism patch ${record.case_id}`));
	}
	if (name === "opening_chapter") validateOpeningChapterCard(response.opening_chapter_card);
	if (name === "opening_scenes") response.opening_scene_cards.forEach(validateOpeningSceneCard);
	if (name === "opening_prose") response.opening_prose_cases.forEach(validateOpeningProseCase);
	if (name === "opening_editor") validateArtifact("opening_editor_review", response.opening_editor_review);
	if (name === "opening_bundle") validateOpeningBundle(response.opening_bundle);
	if (name === "opening_evidence") {
		response.opening_mechanism_evidence.forEach(validateMechanismEvidence);
		response.opening_failures.forEach((record) => validateArtifact("failure_case", record));
		response.opening_revisions.forEach((record) => validateArtifact("revision_case", record));
		response.opening_observations.forEach((record) => validateArtifact("single_book_observation", record));
		response.non_publication_decisions.forEach((record) => validateArtifact("non_publication_decision", record));
	}
	if (name === "observation_group") {
		response.observations.forEach((record) => validateArtifact("single_book_observation", record));
		response.knowledge_gaps.forEach(validateKnowledgeGap);
	}
	if (name === "synthesis_structure_experience") validateArtifact("book_synthesis", response.book_synthesis);
	if (name === "synthesis_knowledge_compilation") {
		response.single_book_observations.forEach((record) => validateArtifact("single_book_observation", record));
		response.knowledge_gaps.forEach(validateKnowledgeGap);
	}
	if (name === "cross_book_rules") {
		const actionTemplate = PROMPT_RESPONSE_SPECS.cross_book_rules.actions[0];
		for (const action of response.actions) {
			validateExactOuterKeys(action, actionTemplate, "cross_book_rules.actions[]");
			if (!RULE_RELATIONS.includes(action.action)) throw new ValidationError(`invalid rule action: ${action.action}`);
			action.proposed_rules.forEach(validateRuleVersion);
			action.evidence.forEach(validateRuleEvidence);
		}
		response.unresolved_conflicts.forEach(validateUnresolvedConflict);
		response.knowledge_gaps.forEach(validateKnowledgeGap);
	}
	return response;
}

export function validateSemanticContentQuality(response, expectedChapterIds = []) {
	validatePromptResponse("semantic_unit", response);
	const semantic = response.semantic_unit;
	if (semantic.event_causal_chain.length === 0) throw new ValidationError("semantic_unit.event_causal_chain cannot be empty");
	if (semantic.character_states.length === 0) throw new ValidationError("semantic_unit.character_states cannot be empty");
	const evidence = new Set(semantic.evidence_chapters);
	for (const chapterId of expectedChapterIds) {
		if (![...evidence].some((location) => location === chapterId || location.startsWith(`${chapterId}｜`) || location.startsWith(`${chapterId}:`))) {
			throw new ValidationError(`semantic_unit.evidence_chapters is missing a traceable location for ${chapterId}`);
		}
	}
	if (semantic.event_causal_chain.length < 2) throw new ValidationError("semantic response lacks a multi-step causal chain");
	const materialChoice = semantic.character_states.some((state) =>
		!/(未说明|不适用|未知)/u.test(state.key_choice)
		&& !/(未说明|不适用|未知)/u.test(state.choice_cost)
		&& state.before_state !== state.after_state,
	);
	if (!materialChoice) throw new ValidationError("semantic response lacks a concrete choice, cost, and changed character state");
	return response;
}

export function rejectPlotSummaryEvidence(record) {
	const combined = [record.writing_problem, ...record.mechanism_chain, record.character_choice, record.actual_cost, record.state_change, record.reader_effect].join(" ");
	const requiredLists = [record.variable_slots, record.adaptable_part, record.anti_copy, record.validation_questions, record.evidence_locations];
	if (
		combined.length < 100
		|| record.mechanism_chain.length < 2
		|| requiredLists.some((items) => !Array.isArray(items) || items.length === 0)
	) {
		throw new ValidationError("mechanism evidence is a plot summary or lacks mechanism, cost, state change, reusable variables, anti-copy, or validation structure");
	}
	return record;
}
