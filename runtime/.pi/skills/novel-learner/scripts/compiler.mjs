import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { RULE_SCHEMA_VERSION } from "./constants.mjs";
import { canonicalSceneId, normalizeEvidenceSpan, validateEvidenceSpan } from "./evidence-span.mjs";
import {
	jsonText,
	jsonlText,
	readJson,
	readJsonl,
	recoverFileTransactions,
	writeFilesTransactionAtomic,
	writeJsonAtomic,
	writeTextAtomic,
} from "./io.mjs";
import { knowledgePaths } from "./paths.mjs";
import { aggregateRulesPrompt } from "./prompts.mjs";
import { prepareSkillIndexSnapshot } from "./retrieval.mjs";
import { applyRuleEvolutionProposal, validateRuleStore } from "./rule-evolution.mjs";
import { validateKnowledgeGap, ValidationError } from "./schemas.mjs";
import {
	CATEGORY_TAXONOMY_VERSION,
	classificationTags,
	normalizeBookClassification,
} from "./taxonomy.mjs";

function completedStateEligibleForRules(state) {
	return state.status === "completed"
		|| (
			state.status === "completed_with_gaps"
			&& state.current_stage === "completed"
			&& state.opening_super_completed === true
			&& state.synthesis_structure_experience_completed === true
			&& state.synthesis_knowledge_compilation_completed === true
			&& state.audit
		);
}

function completedBook(metadata, state) {
	return completedStateEligibleForRules(state)
		&& metadata.learning_mode === "continuous_semantic_focus"
		&& metadata.source_sha256 === state.source_sha256;
}

async function completedBooksByCategory(root) {
	const paths = knowledgePaths(root);
	let bookIds = [];
	try {
		bookIds = await readdir(paths.books);
	} catch (error) {
		if (error && typeof error === "object" && error.code === "ENOENT") return new Map();
		throw error;
	}
	const byCategory = new Map();
	for (const bookId of bookIds.sort()) {
		const bookPaths = knowledgePaths(root, bookId);
		const [metadata, learningState] = await Promise.all([
			readJson(bookPaths.metadata, {}),
			readJson(bookPaths.state, {}),
		]);
		if (!completedBook(metadata, learningState) || !metadata.primary_category) continue;
		const classification = normalizeBookClassification(metadata);
		if (!classification.primary_category) continue;
		const rows = byCategory.get(classification.primary_category) ?? [];
		rows.push({ book_id: bookId, metadata, classification, learning_state: learningState });
		byCategory.set(classification.primary_category, rows);
	}
	return byCategory;
}

function completedMilestoneKeys(state) {
	return new Set(
		(state.completed_milestones ?? [])
			.filter((item) => item.status === "completed")
			.map((item) => `${item.taxonomy_version ?? "legacy"}:${item.category}:${item.book_count}`),
	);
}

export async function reconcileCompletedAggregationStates(root) {
	const paths = knowledgePaths(root);
	const aggregationState = await readJson(paths.aggregationState, { completed_milestones: [] });
	const transactionsByBook = new Map();
	for (const milestone of aggregationState.completed_milestones ?? []) {
		if (milestone.status !== "completed" || !milestone.transaction_id) continue;
		for (const bookId of milestone.cumulative_book_ids ?? []) {
			const transactions = transactionsByBook.get(bookId) ?? [];
			transactions.push({ transaction_id: milestone.transaction_id, completed_at: milestone.completed_at });
			transactionsByBook.set(bookId, transactions);
		}
	}
	const updatedBookIds = [];
	for (const [bookId, transactions] of transactionsByBook) {
		const bookPaths = knowledgePaths(root, bookId);
		const state = await readJson(bookPaths.state, {});
		if (!completedStateEligibleForRules(state)) continue;
		const ordered = transactions.sort((left, right) => String(left.completed_at).localeCompare(String(right.completed_at)));
		const transactionIds = [...new Set(ordered.map((item) => item.transaction_id))];
		const currentIds = state.rule_aggregation?.transaction_ids ?? [];
		if (state.rule_aggregation?.status === "completed" && JSON.stringify(currentIds) === JSON.stringify(transactionIds)) continue;
		const checkedAt = ordered.at(-1)?.completed_at ?? aggregationState.updated_at ?? new Date().toISOString();
		state.rule_aggregation = { status: "completed", transaction_ids: transactionIds, checked_at: checkedAt };
		state.updated_at = checkedAt;
		await writeJsonAtomic(bookPaths.state, state);
		updatedBookIds.push(bookId);
	}
	return updatedBookIds.sort();
}

function branchDistribution(books) {
	const counts = new Map();
	for (const book of books) {
		for (const branch of book.classification.branch_categories) {
			counts.set(branch, (counts.get(branch) ?? 0) + 1);
		}
	}
	return Object.fromEntries([...counts].sort(([left], [right]) => left.localeCompare(right)));
}

export async function aggregationJobs(root) {
	const paths = knowledgePaths(root);
	const state = await readJson(paths.aggregationState, { completed_milestones: [] });
	const completed = completedMilestoneKeys(state);
	const byCategory = await completedBooksByCategory(root);
	const jobs = [];
	for (const [category, books] of byCategory) {
		const sortedIds = books.map((item) => item.book_id).sort();
		for (let milestone = 5; milestone <= sortedIds.length; milestone += 5) {
			const milestoneKey = `${CATEGORY_TAXONOMY_VERSION}:${category}:${milestone}`;
			if (completed.has(milestoneKey)) continue;
			const cumulativeBookIds = sortedIds.slice(0, milestone);
			const cumulativeBooks = cumulativeBookIds.map((bookId) => books.find((book) => book.book_id === bookId));
			jobs.push({
				batch_id: `${CATEGORY_TAXONOMY_VERSION}:${category}:cumulative:${milestone}`,
				category,
				taxonomy_version: CATEGORY_TAXONOMY_VERSION,
				book_count: milestone,
				batch_book_ids: cumulativeBookIds.slice(-5),
				cumulative_book_ids: cumulativeBookIds,
				book_ids: cumulativeBookIds,
				category_context: {
					primary_category: category,
					branch_distribution: branchDistribution(cumulativeBooks),
					books: cumulativeBooks.map((book) => ({
						book_id: book.book_id,
						primary_category: book.classification.primary_category,
						auxiliary_categories: book.classification.auxiliary_categories,
						branch_categories: book.classification.branch_categories,
						tags: book.classification.tags,
					})),
				},
			});
		}
	}
	return jobs.sort((left, right) => left.category.localeCompare(right.category) || left.book_count - right.book_count);
}

function sortedRows(rows, identity) {
	return [...rows].sort((left, right) => identity(left).localeCompare(identity(right)));
}

const RULE_COMPILATION_OBSERVATION_FIELDS = Object.freeze([
	"observation_id",
	"book_id",
	"knowledge_domain",
	"primary_skill",
	"target_skills",
	"applicable_tasks",
	"observation_name",
	"writing_problem",
	"goal",
	"conditions",
	"inapplicable_conditions",
	"mechanism_chain",
	"execution_steps",
	"success_signals",
	"failure_boundary",
	"common_misuses",
	"variations",
	"validation_questions",
	"supporting_case_ids",
	"challenge_case_ids",
	"failure_case_ids",
	"boundary_case_ids",
	"category_tags",
	"story_stage",
	"relationship_stage",
	"scene_types",
	"reliability",
]);

const RULE_COMPILATION_EVIDENCE_FIELDS = Object.freeze([
	"case_id",
	"book_id",
	"chapter_id",
	"scene_id",
	"evidence_scope",
	"case_kind",
	"knowledge_domain",
	"mechanism_chain",
	"failure_boundary",
	"source_status",
	"reliability",
	"dimension_quality",
]);

const RULE_COMPILATION_PROMPT_OBSERVATION_FIELDS = Object.freeze([
	"observation_id",
	"book_id",
	"knowledge_domain",
	"primary_skill",
	"observation_name",
	"writing_problem",
	"goal",
	"conditions",
	"inapplicable_conditions",
	"mechanism_chain",
	"failure_boundary",
	"supporting_case_ids",
	"challenge_case_ids",
	"failure_case_ids",
	"boundary_case_ids",
	"category_tags",
	"reliability",
]);

const RULE_COMPILATION_PROMPT_EVIDENCE_FIELDS = Object.freeze([
	"case_id",
	"book_id",
	"chapter_id",
	"scene_id",
	"evidence_scope",
	"case_kind",
	"knowledge_domain",
	"reliability",
]);

function selectedFields(row, fields) {
	return Object.fromEntries(fields
		.filter((field) => row[field] !== undefined)
		.map((field) => [field, row[field]]));
}

function tupleRows(rows, fields) {
	return rows.map((row) => fields.map((field) => row[field] ?? null));
}

function referencedObservationCaseIds(observations) {
	const caseIds = new Set();
	for (const row of observations) {
		for (const field of ["supporting_case_ids", "challenge_case_ids", "failure_case_ids", "boundary_case_ids"]) {
			for (const caseId of row[field] ?? []) caseIds.add(caseId);
		}
	}
	return caseIds;
}

function legacyOpeningFailureEvidence(row, { knownChapterIds, knownSceneIds }) {
	return normalizeEvidenceSpan({
		...row,
		case_kind: "failure",
		mechanism_chain: [row.symptom, row.why_ineffective, row.reader_impact].filter(Boolean),
		failure_boundary: row.why_ineffective,
	}, { knownChapterIds, knownSceneIds });
}

export function compactRuleCompilationKnowledge({ observations, evidence }) {
	const evidenceById = new Map();
	for (const row of evidence) {
		if (evidenceById.has(row.case_id)) throw new ValidationError(`mechanism case ID is not globally unique: ${row.case_id}`);
		evidenceById.set(row.case_id, row);
	}
	const referencedCaseIds = referencedObservationCaseIds(observations);
	for (const caseId of referencedCaseIds) {
		if (!evidenceById.has(caseId)) throw new ValidationError(`single-book observation references missing mechanism case: ${caseId}`);
	}
	const selectedObservations = sortedRows(
			observations.map((row) => selectedFields(row, RULE_COMPILATION_OBSERVATION_FIELDS)),
			(row) => `${row.book_id}:${row.observation_id}`,
		);
	const selectedEvidence = sortedRows(
			[...referencedCaseIds].map((caseId) => selectedFields(evidenceById.get(caseId), RULE_COMPILATION_EVIDENCE_FIELDS)),
			(row) => `${row.book_id}:${row.case_id}`,
		);
	return {
		observations: selectedObservations,
		evidence: selectedEvidence,
		prompt_observation_schema: RULE_COMPILATION_PROMPT_OBSERVATION_FIELDS,
		prompt_observations: tupleRows(selectedObservations, RULE_COMPILATION_PROMPT_OBSERVATION_FIELDS),
		prompt_evidence_schema: RULE_COMPILATION_PROMPT_EVIDENCE_FIELDS,
		prompt_evidence: tupleRows(selectedEvidence, RULE_COMPILATION_PROMPT_EVIDENCE_FIELDS),
		canonical_observation_count: observations.length,
		canonical_evidence_count: evidence.length,
		referenced_evidence_count: referencedCaseIds.size,
	};
}

export function normalizeProposalEvidenceIds(proposal, transactionId) {
	const normalized = structuredClone(proposal);
	const replacements = new Map();
	let evidenceIndex = 0;
	for (const action of normalized.actions ?? []) {
		for (const row of action.evidence ?? []) {
			evidenceIndex += 1;
			const originalId = row.evidence_id;
			const evidenceId = `${transactionId}:E${String(evidenceIndex).padStart(4, "0")}`;
			row.evidence_id = evidenceId;
			const ids = replacements.get(originalId) ?? [];
			ids.push(evidenceId);
			replacements.set(originalId, ids);
		}
	}
	for (const conflict of normalized.unresolved_conflicts ?? []) {
		conflict.evidence_ids = [...new Set(conflict.evidence_ids.flatMap((evidenceId) => replacements.get(evidenceId) ?? [evidenceId]))];
	}
	return normalized;
}

async function cumulativeBookKnowledge(root, bookIds) {
	const observations = [];
	const evidence = [];
	for (const bookId of [...bookIds].sort()) {
		const bookPaths = knowledgePaths(root, bookId);
		const [metadata, bookObservations, mechanismEvidence, openingFailures, chapters, focusScenes, openingScenes] = await Promise.all([
			readJson(bookPaths.metadata, {}),
			readJsonl(bookPaths.observations),
			readJsonl(bookPaths.mechanismEvidence),
			readJsonl(bookPaths.openingFailures),
			readJsonl(bookPaths.chapters),
			readJsonl(bookPaths.focusSceneCards),
			readJsonl(bookPaths.openingSceneCards),
		]);
		const classification = normalizeBookClassification(metadata);
		const knownChapterIds = chapters.map((chapter) => chapter.chapter_id);
		const knownSceneIds = [...focusScenes, ...openingScenes]
			.map((scene) => canonicalSceneId(scene.chapter_id, scene.scene_id));
		const referencedCaseIds = referencedObservationCaseIds(bookObservations);
		const canonicalCaseIds = new Set(mechanismEvidence.map((row) => row.case_id));
		const compilationEvidence = [
			...mechanismEvidence,
			...openingFailures
				.filter((row) => referencedCaseIds.has(row.case_id) && !canonicalCaseIds.has(row.case_id))
				.map((row) => legacyOpeningFailureEvidence(row, { knownChapterIds, knownSceneIds })),
		];
		observations.push(...bookObservations.map((row) => ({
			...row,
			book_primary_category: classification.primary_category,
			book_auxiliary_categories: classification.auxiliary_categories,
			book_branch_categories: classification.branch_categories,
			book_tags: classification.tags,
			category_tags: [...new Set([...classificationTags(classification), ...(row.category_tags ?? [])])],
		})));
		for (const row of compilationEvidence) {
			const normalized = normalizeEvidenceSpan(row, { knownChapterIds, knownSceneIds });
			try {
				validateEvidenceSpan(normalized, { knownChapterIds, knownSceneIds });
			} catch (error) {
				throw new ValidationError(`mechanism evidence ${row.case_id ?? "<unknown>"} failed traceability preflight: ${error instanceof Error ? error.message : String(error)}`);
			}
			evidence.push({
				...normalized,
				book_primary_category: classification.primary_category,
				book_auxiliary_categories: classification.auxiliary_categories,
				book_branch_categories: classification.branch_categories,
				book_tags: classification.tags,
				category_tags: [...new Set([...classificationTags(classification), ...(row.category_tags ?? [])])],
			});
		}
	}
	return {
		observations: sortedRows(observations, (row) => `${row.book_id}:${row.observation_id}`),
		evidence: sortedRows(evidence, (row) => `${row.book_id}:${row.case_id}`),
	};
}

export async function preflightAggregationJob(root, job) {
	const cumulative = await cumulativeBookKnowledge(root, job.cumulative_book_ids);
	const scopeCounts = cumulative.evidence.reduce((counts, row) => ({
		...counts,
		[row.evidence_scope]: (counts[row.evidence_scope] ?? 0) + 1,
	}), {});
	return {
		batch_id: job.batch_id,
		category: job.category,
		taxonomy_version: job.taxonomy_version,
		book_count: job.book_count,
		book_ids: job.cumulative_book_ids,
		observation_count: cumulative.observations.length,
		evidence_count: cumulative.evidence.length,
		evidence_scope_counts: scopeCounts,
		category_context: job.category_context,
	};
}

async function readRuleState(paths) {
	const [ruleVersions, masterRules, ruleEvidence, ruleHistory, unresolvedConflicts] = await Promise.all([
		readJsonl(paths.ruleVersions),
		readJsonl(paths.masterRules),
		readJsonl(paths.ruleEvidence),
		readJsonl(paths.ruleHistory),
		readJsonl(paths.unresolvedConflicts),
	]);
	if (
		masterRules.some((rule) => !rule.rule_version_id || !rule.status)
		|| ruleEvidence.some((row) => !row.rule_version_id)
		|| ruleHistory.some((row) => !row.history_id || !row.action)
		|| (masterRules.length > 0 && ruleVersions.length === 0)
	) {
		throw new ValidationError("legacy rule data requires explicit backed-up migration before aggregation");
	}
	const state = { ruleVersions, masterRules, ruleEvidence, ruleHistory, unresolvedConflicts };
	validateRuleStore(state);
	return state;
}

function relevantRuleContext(state, category) {
	const versions = state.ruleVersions.filter((rule) => rule.category_tags.includes(category));
	const versionIds = new Set(versions.map((rule) => rule.rule_version_id));
	return {
		currentRules: state.masterRules.filter((rule) => versionIds.has(rule.rule_version_id)),
		ruleVersions: versions,
		ruleHistory: state.ruleHistory.filter((row) =>
			row.source_rule_version_ids.some((id) => versionIds.has(id))
			|| row.result_rule_version_ids.some((id) => versionIds.has(id))),
		ruleEvidence: state.ruleEvidence.filter((row) => versionIds.has(row.rule_version_id)),
	};
}

function knowledgeMarkdownContent(masterRules, ruleEvidence) {
	const evidenceByVersion = new Map();
	for (const row of ruleEvidence) {
		const rows = evidenceByVersion.get(row.rule_version_id) ?? [];
		rows.push(row);
		evidenceByVersion.set(row.rule_version_id, rows);
	}
	const lines = [
		"# Novel Agent Knowledge",
		"",
		"此文件由当前 master_rules.jsonl、不可变 rule_versions.jsonl 和 rule_evidence.jsonl 自动生成，不是真实来源。",
		"",
	];
	for (const rule of [...masterRules].sort((left, right) => left.rule_version_id.localeCompare(right.rule_version_id))) {
		const evidence = evidenceByVersion.get(rule.rule_version_id) ?? [];
		const conflicts = evidence.filter((row) => ["challenge", "failure", "boundary"].includes(row.evidence_type));
		lines.push(
			`## ${rule.rule_version_id} ${rule.rule_name}`,
			"",
			`- 状态：${rule.status}`,
			`- 知识域：${rule.knowledge_domain}`,
			`- 主 Skill：${rule.primary_skill}`,
			`- 问题：${rule.writing_problem}`,
			`- 机制：${rule.mechanism_chain.join(" → ")}`,
			`- 条件：${rule.conditions.join("；")}`,
			`- 失效边界：${rule.failure_boundary}`,
			`- 验收：${rule.validation_questions.join("；")}`,
			`- 证据：${evidence.map((item) => `${item.evidence_type}:${item.book_id}/${item.chapter_id}`).join("；") || "无"}`,
			`- 冲突与边界：${conflicts.map((item) => `${item.evidence_type}:${item.applicable_boundary}`).join("；") || "无"}`,
			"",
		);
	}
	return `${lines.join("\n")}\n`;
}

async function saveEvolutionFailure(paths, {
	job,
	transactionId,
	modelResponse,
	error,
	timestamp,
}) {
	const failureId = `${job.batch_id.replaceAll(/[^a-zA-Z0-9_-]/gu, "_")}-${transactionId}`;
	const failurePath = join(paths.ruleEvolutionFailures, `${failureId}.json`);
	await writeJsonAtomic(failurePath, {
		schema_version: RULE_SCHEMA_VERSION,
		failure_id: failureId,
		transaction_id: transactionId,
		job,
		raw_model_response: modelResponse,
		error: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : { message: String(error) },
		status: "pending_review",
		created_at: timestamp,
	});
	return failurePath;
}

export async function compileCrossBookRules({
	root,
	adapter,
	injectFailureAfterReplacements = undefined,
}) {
	const paths = knowledgePaths(root);
	await recoverFileTransactions({ transactionRoot: paths.ruleTransactions, allowedRoot: paths.root });
	await reconcileCompletedAggregationStates(root);
	const jobs = await aggregationJobs(root);
	const results = [];
	for (const job of jobs) {
		const timestamp = new Date().toISOString();
		const transactionId = `RULE-${job.book_count}-${randomUUID()}`;
		let modelResponse = null;
		try {
			const cumulative = await cumulativeBookKnowledge(root, job.cumulative_book_ids);
			const compilerView = compactRuleCompilationKnowledge(cumulative);
			const current = await readRuleState(paths);
			const context = relevantRuleContext(current, job.category);
			modelResponse = await adapter.analyze(
				"cross_book_rules",
				aggregateRulesPrompt({
					category: job.category,
					categoryContext: job.category_context,
					observationSchema: compilerView.prompt_observation_schema,
					observations: compilerView.prompt_observations,
					evidenceSchema: compilerView.prompt_evidence_schema,
					evidence: compilerView.prompt_evidence,
					...context,
				}),
				{
					...job,
					contextView: "all_single_book_observations_compact_tuples+all_referenced_evidence_locators+complete_rule_versions",
					observation_count: cumulative.observations.length,
					evidence_count: cumulative.evidence.length,
					prompt_evidence_count: compilerView.referenced_evidence_count,
					current_rule_count: context.currentRules.length,
					rule_version_count: context.ruleVersions.length,
				},
			);
			const evolved = applyRuleEvolutionProposal({
				current,
				proposal: normalizeProposalEvidenceIds(modelResponse, transactionId),
				availableMechanismEvidence: cumulative.evidence,
				category: job.category,
				transactionId,
				timestamp,
			});
			const currentIndexState = await readJson(paths.skillIndexState, { generation: 0 });
			const currentCacheState = await readJson(paths.packCacheState, { current_generation: 0 });
			const generation = Math.max(currentIndexState.generation ?? 0, currentCacheState.current_generation ?? 0) + 1;
			const indexSnapshot = await prepareSkillIndexSnapshot(root, {
				masterRules: evolved.masterRules,
				ruleEvidence: evolved.ruleEvidence,
				generation,
				transactionId,
				timestamp,
			});
			const globalGaps = await readJsonl(paths.globalGaps);
			const knowledgeGaps = evolved.knowledgeGaps.map((gap) => validateKnowledgeGap(gap));
			const aggregationState = await readJson(paths.aggregationState, { completed_milestones: [] });
			const completedMilestones = aggregationState.completed_milestones ?? [];
			const nextAggregationState = {
				schema_version: RULE_SCHEMA_VERSION,
				completed_milestones: [
					...completedMilestones,
					{
						batch_id: job.batch_id,
						category: job.category,
						taxonomy_version: job.taxonomy_version,
						book_count: job.book_count,
						cumulative_book_ids: job.cumulative_book_ids,
						transaction_id: transactionId,
						status: "completed",
						completed_at: timestamp,
					},
				],
				last_transaction_id: transactionId,
				updated_at: timestamp,
			};
			const files = [
				{ path: paths.ruleVersions, content: jsonlText(evolved.ruleVersions) },
				{ path: paths.masterRules, content: jsonlText(evolved.masterRules) },
				{ path: paths.ruleEvidence, content: jsonlText(evolved.ruleEvidence) },
				{ path: paths.ruleHistory, content: jsonlText(evolved.ruleHistory) },
				{ path: paths.unresolvedConflicts, content: jsonlText(evolved.unresolvedConflicts) },
				{ path: paths.globalGaps, content: jsonlText([...globalGaps, ...knowledgeGaps]) },
				{ path: paths.aggregationState, content: jsonText(nextAggregationState) },
				{ path: paths.knowledgeMarkdown, content: knowledgeMarkdownContent(evolved.masterRules, evolved.ruleEvidence) },
				...indexSnapshot.files,
			];
			await writeFilesTransactionAtomic({
				transactionRoot: paths.ruleTransactions,
				allowedRoot: paths.root,
				transactionId,
				files,
				injectFailureAfterReplacements,
			});
			results.push({
				...job,
				transaction_id: transactionId,
				actions: modelResponse.actions.length,
				unresolved_conflicts: modelResponse.unresolved_conflicts.length,
				index_generation: generation,
			});
		} catch (error) {
			const failurePath = await saveEvolutionFailure(paths, { job, transactionId, modelResponse, error, timestamp });
			if (error && typeof error === "object") error.rule_evolution_failure_path = failurePath;
			throw error;
		}
	}
	await reconcileCompletedAggregationStates(root);
	return results;
}

export async function renderKnowledgeMarkdown(root) {
	const paths = knowledgePaths(root);
	const [rules, evidence] = await Promise.all([
		readJsonl(paths.masterRules),
		readJsonl(paths.ruleEvidence),
	]);
	await writeTextAtomic(paths.knowledgeMarkdown, knowledgeMarkdownContent(rules, evidence));
}
