import { BRANCH_CATEGORY_TAGS, RETRIEVABLE_RULE_STATUSES, RULE_RELATIONS } from "./constants.mjs";
import {
	validateMasterRule,
	validatePromptResponse,
	validateRuleEvidence,
	validateRuleHistory,
	validateRuleVersion,
	validateUnresolvedConflict,
	ValidationError,
} from "./schemas.mjs";

const NEGATIVE_EVIDENCE_TYPES = new Set(["challenge", "failure", "boundary"]);
const CASE_TO_EVIDENCE_TYPE = Object.freeze({
	success: "support",
	revision: "support",
	challenge: "challenge",
	failure: "failure",
	boundary: "boundary",
});

function clone(value) {
	return structuredClone(value);
}

function uniqueMap(rows, identity, label) {
	const map = new Map();
	for (const row of rows) {
		const id = identity(row);
		if (map.has(id)) throw new ValidationError(`${label} is not globally unique: ${id}`);
		map.set(id, row);
	}
	return map;
}

function sameMembers(left, right) {
	return left.length === right.length && left.every((item) => right.includes(item));
}

function bodyForComparison(rule) {
	const result = { ...rule };
	delete result.status;
	delete result.active;
	delete result.updated_at;
	return result;
}

function assertSameRuleBody(master, snapshot) {
	if (JSON.stringify(bodyForComparison(master)) !== JSON.stringify(bodyForComparison(snapshot))) {
		throw new ValidationError(`master rule body differs from immutable snapshot: ${master.rule_version_id}`);
	}
}

export function deriveRuleStatuses(ruleVersions, ruleHistory) {
	const statuses = new Map(ruleVersions.map((rule) => [rule.rule_version_id, rule.status]));
	for (const event of ruleHistory) {
		for (const change of event.status_changes) {
			if (!statuses.has(change.rule_version_id)) throw new ValidationError(`history references missing rule version: ${change.rule_version_id}`);
			if (statuses.get(change.rule_version_id) !== change.from_status) {
				throw new ValidationError(`history status transition starts from the wrong state: ${change.rule_version_id}`);
			}
			statuses.set(change.rule_version_id, change.to_status);
		}
	}
	return statuses;
}

function validateVersionContinuity(ruleVersions) {
	const byConcept = new Map();
	for (const rule of ruleVersions) {
		const versions = byConcept.get(rule.concept_id) ?? [];
		versions.push(rule.version);
		byConcept.set(rule.concept_id, versions);
	}
	for (const [conceptId, versions] of byConcept) {
		versions.sort((left, right) => left - right);
		for (let index = 0; index < versions.length; index += 1) {
			if (versions[index] !== index + 1) throw new ValidationError(`rule versions are not continuous for ${conceptId}`);
		}
	}
}

function validateLineage(ruleVersions) {
	const versions = uniqueMap(ruleVersions, (rule) => rule.rule_version_id, "rule_version_id");
	const graph = new Map();
	for (const rule of ruleVersions) {
		const sources = [...rule.supersedes, ...rule.split_from, ...rule.merged_from];
		for (const sourceId of sources) {
			if (!versions.has(sourceId)) throw new ValidationError(`rule lineage references missing version: ${sourceId}`);
		}
		graph.set(rule.rule_version_id, sources);
	}
	const visiting = new Set();
	const visited = new Set();
	function visit(ruleVersionId) {
		if (visiting.has(ruleVersionId)) throw new ValidationError(`rule lineage contains a cycle at ${ruleVersionId}`);
		if (visited.has(ruleVersionId)) return;
		visiting.add(ruleVersionId);
		for (const sourceId of graph.get(ruleVersionId) ?? []) visit(sourceId);
		visiting.delete(ruleVersionId);
		visited.add(ruleVersionId);
	}
	for (const ruleVersionId of versions.keys()) visit(ruleVersionId);
}

export function validateRuleStore({
	ruleVersions,
	masterRules,
	ruleEvidence,
	ruleHistory,
	unresolvedConflicts,
}) {
	ruleVersions.forEach(validateRuleVersion);
	masterRules.forEach(validateMasterRule);
	ruleEvidence.forEach(validateRuleEvidence);
	ruleHistory.forEach(validateRuleHistory);
	unresolvedConflicts.forEach(validateUnresolvedConflict);
	const versions = uniqueMap(ruleVersions, (rule) => rule.rule_version_id, "rule_version_id");
	uniqueMap(ruleEvidence, (row) => row.evidence_id, "rule evidence ID");
	uniqueMap(ruleHistory, (row) => row.history_id, "rule history ID");
	uniqueMap(unresolvedConflicts, (row) => row.conflict_id, "unresolved conflict ID");
	validateVersionContinuity(ruleVersions);
	validateLineage(ruleVersions);
	const currentConcepts = new Set();
	for (const rule of masterRules) {
		if (currentConcepts.has(rule.concept_id)) throw new ValidationError(`multiple current rules for concept ${rule.concept_id}`);
		currentConcepts.add(rule.concept_id);
		if (!RETRIEVABLE_RULE_STATUSES.includes(rule.status) || !rule.active) {
			throw new ValidationError(`non-retrievable rule entered master_rules: ${rule.rule_version_id}`);
		}
		const snapshot = versions.get(rule.rule_version_id);
		if (!snapshot) throw new ValidationError(`master rule lacks immutable snapshot: ${rule.rule_version_id}`);
		assertSameRuleBody(rule, snapshot);
	}
	const evidenceIds = new Set(ruleEvidence.map((row) => row.evidence_id));
	for (const row of ruleEvidence) {
		const target = versions.get(row.rule_version_id);
		if (!target) throw new ValidationError(`rule evidence references missing version: ${row.rule_version_id}`);
		if (target.concept_id !== row.concept_id) throw new ValidationError(`rule evidence concept mismatch: ${row.evidence_id}`);
	}
	for (const event of ruleHistory) {
		for (const ruleVersionId of [...event.source_rule_version_ids, ...event.result_rule_version_ids]) {
			if (!versions.has(ruleVersionId)) throw new ValidationError(`rule history references missing version: ${ruleVersionId}`);
		}
		for (const evidenceId of event.evidence_ids) {
			if (!evidenceIds.has(evidenceId)) throw new ValidationError(`rule history references missing evidence: ${evidenceId}`);
		}
	}
	const statusByVersion = deriveRuleStatuses(ruleVersions, ruleHistory);
	const currentVersionIds = new Set(masterRules.map((rule) => rule.rule_version_id));
	for (const [ruleVersionId, status] of statusByVersion) {
		if (RETRIEVABLE_RULE_STATUSES.includes(status) !== currentVersionIds.has(ruleVersionId)) {
			throw new ValidationError(`master_rules is inconsistent with derived status for ${ruleVersionId}`);
		}
	}
	for (const rule of masterRules) {
		if (statusByVersion.get(rule.rule_version_id) !== rule.status) {
			throw new ValidationError(`master status does not match rule history: ${rule.rule_version_id}`);
		}
	}
	for (const conflict of unresolvedConflicts) {
		for (const ruleVersionId of conflict.source_rule_version_ids) {
			if (!versions.has(ruleVersionId)) throw new ValidationError(`unresolved conflict references missing rule: ${ruleVersionId}`);
		}
		for (const evidenceId of conflict.evidence_ids) {
			if (!evidenceIds.has(evidenceId)) throw new ValidationError(`unresolved conflict references missing evidence: ${evidenceId}`);
		}
	}
	return true;
}

function assertActionShape(action, sourceRules, proposedRules) {
	if (!RULE_RELATIONS.includes(action.action)) throw new ValidationError(`invalid rule action: ${action.action}`);
	const sourceCount = sourceRules.length;
	const proposedCount = proposedRules.length;
	if (action.action === "support" || action.action === "challenge" || action.action === "deprecate") {
		if (sourceCount < 1 || proposedCount !== 0) throw new ValidationError(`${action.action} requires existing sources and no proposed rule`);
	}
	if (action.action === "extend" && (sourceCount !== 1 || proposedCount !== 1)) {
		throw new ValidationError("extend requires exactly one source and one proposed rule");
	}
	if (action.action === "split" && (sourceCount !== 1 || proposedCount < 2)) {
		throw new ValidationError("split requires one source and at least two proposed rules");
	}
	if (action.action === "merge" && (sourceCount < 2 || proposedCount !== 1)) {
		throw new ValidationError("merge requires at least two sources and one proposed rule");
	}
	if (action.action === "new" && (sourceCount !== 0 || proposedCount !== 1)) {
		throw new ValidationError("new requires no source and exactly one proposed rule");
	}
}

function assertProposedRule(rule, category) {
	if (rule.status !== "active" || !rule.active) throw new ValidationError(`proposed formal rule must be active: ${rule.rule_version_id}`);
	if (rule.knowledge_status !== "cross_book_rule") throw new ValidationError(`proposed rule must be cross_book_rule: ${rule.rule_version_id}`);
	if (!rule.category_tags.includes(category)) throw new ValidationError(`proposed rule lacks aggregation category ${category}`);
}

function assertFiveBookEvidence(ruleVersionId, evidenceRows) {
	const sourceBooks = new Set(evidenceRows
		.filter((row) => row.rule_version_id === ruleVersionId && row.evidence_type === "support")
		.map((row) => row.book_id));
	if (sourceBooks.size < 5) throw new ValidationError(`active cross-book rule ${ruleVersionId} requires evidence from five books`);
}

function assertRuleScope(rule, evidenceRows, availableCases, category) {
	const supportingCases = evidenceRows
		.filter((row) => row.rule_version_id === rule.rule_version_id && row.evidence_type === "support")
		.map((row) => availableCases.get(row.case_id));
	if (supportingCases.some((row) => row.book_primary_category && row.book_primary_category !== category)) {
		throw new ValidationError(`rule ${rule.rule_version_id} uses evidence outside primary category ${category}`);
	}
	const declaredBranches = rule.category_tags.filter((tag) => BRANCH_CATEGORY_TAGS.includes(tag));
	for (const branch of declaredBranches) {
		if (supportingCases.some((row) => !(row.book_branch_categories ?? []).includes(branch))) {
			throw new ValidationError(`rule ${rule.rule_version_id} declares branch ${branch} without five-book branch coverage`);
		}
	}
	if (declaredBranches.length === 0 && supportingCases.length > 0) {
		const sharedBranches = (supportingCases[0].book_branch_categories ?? []).filter((branch) =>
			supportingCases.every((row) => (row.book_branch_categories ?? []).includes(branch)));
		if (sharedBranches.length > 0) {
			throw new ValidationError(`rule ${rule.rule_version_id} overstates primary-category scope; shared evidence branches: ${sharedBranches.join(", ")}`);
		}
	}
}

function assertEvidenceReferences(action, targetRules, availableCases, existingEvidenceIds) {
	const targetById = new Map(targetRules.map((rule) => [rule.rule_version_id, rule]));
	const localIds = new Set();
	for (const row of action.evidence) {
		if (existingEvidenceIds.has(row.evidence_id) || localIds.has(row.evidence_id)) throw new ValidationError(`duplicate rule evidence ID: ${row.evidence_id}`);
		localIds.add(row.evidence_id);
		const target = targetById.get(row.rule_version_id);
		if (!target) throw new ValidationError(`evidence target is not part of ${action.action}: ${row.rule_version_id}`);
		if (target.concept_id !== row.concept_id) throw new ValidationError(`evidence concept mismatch: ${row.evidence_id}`);
		const source = availableCases.get(row.case_id);
		if (!source) throw new ValidationError(`evidence references missing mechanism case: ${row.case_id}`);
		if (row.book_id !== source.book_id || row.chapter_id !== source.chapter_id || row.scene_id !== source.scene_id) {
			throw new ValidationError(`evidence location differs from mechanism case: ${row.evidence_id}`);
		}
		const expectedType = CASE_TO_EVIDENCE_TYPE[source.case_kind];
		if (row.evidence_type !== expectedType) throw new ValidationError(`evidence type does not match mechanism case: ${row.evidence_id}`);
	}
}

function statusChange(rule, toStatus) {
	return {
		rule_version_id: rule.rule_version_id,
		from_status: rule.status,
		to_status: toStatus,
	};
}

function addHistory(history, {
	transactionId,
	index,
	action,
	conceptId,
	sourceIds,
	resultIds,
	statusChanges,
	evidenceIds,
	reason,
	timestamp,
}) {
	history.push(validateRuleHistory({
		history_id: `${transactionId}:H${String(index + 1).padStart(3, "0")}`,
		transaction_id: transactionId,
		action,
		concept_id: conceptId,
		source_rule_version_ids: sourceIds,
		result_rule_version_ids: resultIds,
		status_changes: statusChanges,
		evidence_ids: evidenceIds,
		reason,
		created_at: timestamp,
	}));
}

export function applyRuleEvolutionProposal({
	current,
	proposal,
	availableMechanismEvidence,
	category,
	transactionId,
	timestamp,
}) {
	validatePromptResponse("cross_book_rules", proposal);
	validateRuleStore(current);
	const initialVersions = clone(current.ruleVersions);
	const ruleVersions = clone(current.ruleVersions);
	const masterRules = clone(current.masterRules);
	const ruleEvidence = clone(current.ruleEvidence);
	const ruleHistory = clone(current.ruleHistory);
	const unresolvedConflicts = clone(current.unresolvedConflicts);
	const initialVersionMap = new Map(ruleVersions.map((rule) => [rule.rule_version_id, rule]));
	const initialMasterMap = new Map(masterRules.map((rule) => [rule.rule_version_id, rule]));
	const masterMap = new Map(masterRules.map((rule) => [rule.rule_version_id, rule]));
	const conceptIds = new Set(ruleVersions.map((rule) => rule.concept_id));
	const availableCases = uniqueMap(availableMechanismEvidence, (row) => row.case_id, "mechanism case ID");
	const evidenceIds = new Set(ruleEvidence.map((row) => row.evidence_id));
	const actionIds = new Set();
	const touchedSources = new Set();
	const proposedVersionIds = new Set();
	const proposedConceptIds = new Set();

	for (const action of proposal.actions) {
		if (actionIds.has(action.action_id)) throw new ValidationError(`duplicate action_id: ${action.action_id}`);
		actionIds.add(action.action_id);
		for (const rule of action.proposed_rules) {
			if (initialVersionMap.has(rule.rule_version_id) || proposedVersionIds.has(rule.rule_version_id)) {
				throw new ValidationError(`rule_version_id is not globally unique: ${rule.rule_version_id}`);
			}
			proposedVersionIds.add(rule.rule_version_id);
			if (proposedConceptIds.has(rule.concept_id) && action.action !== "extend") {
				throw new ValidationError(`proposed concept_id is not unique: ${rule.concept_id}`);
			}
			proposedConceptIds.add(rule.concept_id);
		}
	}

	for (let actionIndex = 0; actionIndex < proposal.actions.length; actionIndex += 1) {
		const action = proposal.actions[actionIndex];
		const sourceRules = action.source_rule_version_ids.map((id) => {
			const rule = initialMasterMap.get(id);
			if (!rule) throw new ValidationError(`action references missing or non-current source rule: ${id}`);
			if (touchedSources.has(id)) throw new ValidationError(`source rule is modified by multiple actions: ${id}`);
			touchedSources.add(id);
			return rule;
		});
		const proposedRules = action.proposed_rules.map((rule) => {
			assertProposedRule(rule, category);
			return rule;
		});
		assertActionShape(action, sourceRules, proposedRules);
		const evidenceTargets = proposedRules.length > 0 ? proposedRules : sourceRules;
		assertEvidenceReferences(action, evidenceTargets, availableCases, evidenceIds);
		for (const row of action.evidence) evidenceIds.add(row.evidence_id);

		if (action.action === "support") {
			if (!action.evidence.some((row) => row.evidence_type === "support")) throw new ValidationError("support requires support evidence");
		}
		if (action.action === "challenge") {
			if (action.evidence.length === 0 || action.evidence.some((row) => !NEGATIVE_EVIDENCE_TYPES.has(row.evidence_type))) {
				throw new ValidationError("challenge requires only challenge, failure, or boundary evidence");
			}
			for (const source of sourceRules) masterMap.set(source.rule_version_id, { ...source, status: "challenged", active: true, updated_at: timestamp });
		}
		if (action.action === "deprecate") {
			const negativeRows = action.evidence.filter((row) => NEGATIVE_EVIDENCE_TYPES.has(row.evidence_type));
			const negativeBooks = new Set(negativeRows.map((row) => row.book_id));
			const negativeTypes = new Set(negativeRows.map((row) => row.evidence_type));
			if (negativeBooks.size < 3 || negativeTypes.size < 2) {
				throw new ValidationError("deprecate requires negative evidence from at least three books and two negative evidence types");
			}
			for (const source of sourceRules) masterMap.delete(source.rule_version_id);
		}
		if (action.action === "extend") {
			const source = sourceRules[0];
			const next = proposedRules[0];
			const conceptVersions = ruleVersions.filter((rule) => rule.concept_id === source.concept_id);
			const expectedVersion = Math.max(...conceptVersions.map((rule) => rule.version)) + 1;
			if (next.concept_id !== source.concept_id || next.version !== expectedVersion) throw new ValidationError("extend must use the same concept and continuous next version");
			if (!sameMembers(next.supersedes, [source.rule_version_id]) || next.split_from.length > 0 || next.merged_from.length > 0) {
				throw new ValidationError("extend lineage is invalid");
			}
			assertFiveBookEvidence(next.rule_version_id, action.evidence);
			assertRuleScope(next, action.evidence, availableCases, category);
			masterMap.delete(source.rule_version_id);
			masterMap.set(next.rule_version_id, next);
		}
		if (action.action === "new") {
			const next = proposedRules[0];
			if (conceptIds.has(next.concept_id) || next.version !== 1 || next.supersedes.length + next.split_from.length + next.merged_from.length > 0) {
				throw new ValidationError("new requires an unused concept_id, V1, and no lineage");
			}
			assertFiveBookEvidence(next.rule_version_id, action.evidence);
			assertRuleScope(next, action.evidence, availableCases, category);
			conceptIds.add(next.concept_id);
			masterMap.set(next.rule_version_id, next);
		}
		if (action.action === "split") {
			const source = sourceRules[0];
			const conditionSignatures = new Set();
			for (const next of proposedRules) {
				if (conceptIds.has(next.concept_id) || next.version !== 1 || !sameMembers(next.split_from, [source.rule_version_id]) || next.supersedes.length + next.merged_from.length > 0) {
					throw new ValidationError("split children require new concepts, V1, and exact split_from lineage");
				}
				const signature = JSON.stringify([next.conditions, next.inapplicable_conditions]);
				if (conditionSignatures.has(signature)) throw new ValidationError("split children must have distinct conditions");
				conditionSignatures.add(signature);
				assertFiveBookEvidence(next.rule_version_id, action.evidence);
				assertRuleScope(next, action.evidence, availableCases, category);
				conceptIds.add(next.concept_id);
				masterMap.set(next.rule_version_id, next);
			}
			masterMap.delete(source.rule_version_id);
		}
		if (action.action === "merge") {
			const next = proposedRules[0];
			const sourceIds = sourceRules.map((rule) => rule.rule_version_id);
			if (conceptIds.has(next.concept_id) || next.version !== 1 || !sameMembers(next.merged_from, sourceIds) || next.supersedes.length + next.split_from.length > 0) {
				throw new ValidationError("merge requires a new concept, V1, and every source in merged_from");
			}
			assertFiveBookEvidence(next.rule_version_id, action.evidence);
			assertRuleScope(next, action.evidence, availableCases, category);
			for (const source of sourceRules) masterMap.delete(source.rule_version_id);
			conceptIds.add(next.concept_id);
			masterMap.set(next.rule_version_id, next);
		}

		ruleVersions.push(...proposedRules);
		ruleEvidence.push(...action.evidence);
		const statusChanges = [];
		if (action.action === "extend" || action.action === "split") statusChanges.push(...sourceRules.map((rule) => statusChange(rule, "superseded")));
		if (action.action === "merge") statusChanges.push(...sourceRules.map((rule) => statusChange(rule, "merged")));
		if (action.action === "deprecate") statusChanges.push(...sourceRules.map((rule) => statusChange(rule, "deprecated")));
		if (action.action === "challenge") statusChanges.push(...sourceRules.filter((rule) => rule.status !== "challenged").map((rule) => statusChange(rule, "challenged")));
		addHistory(ruleHistory, {
			transactionId,
			index: actionIndex,
			action: action.action,
			conceptId: proposedRules[0]?.concept_id ?? sourceRules[0].concept_id,
			sourceIds: sourceRules.map((rule) => rule.rule_version_id),
			resultIds: proposedRules.map((rule) => rule.rule_version_id),
			statusChanges,
			evidenceIds: action.evidence.map((row) => row.evidence_id),
			reason: action.reason,
			timestamp,
		});
	}

	const finalEvidenceIds = new Set(ruleEvidence.map((row) => row.evidence_id));
	const finalVersionIds = new Set(ruleVersions.map((row) => row.rule_version_id));
	for (const conflict of proposal.unresolved_conflicts) {
		for (const ruleVersionId of conflict.source_rule_version_ids) {
			if (!finalVersionIds.has(ruleVersionId)) throw new ValidationError(`unresolved conflict references missing rule: ${ruleVersionId}`);
		}
		for (const evidenceId of conflict.evidence_ids) {
			if (!finalEvidenceIds.has(evidenceId)) throw new ValidationError(`unresolved conflict references missing evidence: ${evidenceId}`);
		}
		unresolvedConflicts.push(conflict);
	}

	const result = {
		ruleVersions,
		masterRules: [...masterMap.values()],
		ruleEvidence,
		ruleHistory,
		unresolvedConflicts,
		knowledgeGaps: proposal.knowledge_gaps,
	};
	for (let index = 0; index < initialVersions.length; index += 1) {
		if (JSON.stringify(initialVersions[index]) !== JSON.stringify(result.ruleVersions[index])) {
			throw new ValidationError(`immutable rule version was modified: ${initialVersions[index].rule_version_id}`);
		}
	}
	validateRuleStore(result);
	return result;
}
