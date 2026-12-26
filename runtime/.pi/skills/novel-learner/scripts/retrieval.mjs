import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
	ALLOWED_CROSS_SKILL_DEPENDENCIES,
	EMOTIONAL_RETRIEVAL_DIMENSIONS,
	RETRIEVABLE_RULE_STATUSES,
	RULE_SCHEMA_VERSION,
	WRITING_SKILLS,
} from "./constants.mjs";
import {
	appendJsonl,
	jsonText,
	jsonlText,
	readJson,
	readJsonl,
	recoverFileTransactions,
	writeFilesTransactionAtomic,
	writeJsonAtomic,
} from "./io.mjs";
import { knowledgePaths } from "./paths.mjs";
import { validateArtifact } from "./schemas.mjs";
import { normalizeBookClassification } from "./taxonomy.mjs";

function normalize(value) {
	return String(value ?? "").toLocaleLowerCase().replace(/\s+/gu, "");
}

const EMOTIONAL_DIMENSION_TERMS = Object.freeze({
	emotional_debt: ["emotional_debt", "情绪债", "付出", "承诺", "亏欠", "尚未结算"],
	personal_trigger: ["personal_trigger", "personal_meaning", "私人触点", "私人意义", "偏偏刺中"],
	sacrifice_betrayal_contrast: ["sacrifice_betrayal_contrast", "牺牲", "背叛", "剥夺", "前后反差"],
	relationship_wound: ["relationship_wound", "关系伤口", "关系撕裂", "信任", "依赖", "最怕失去"],
	humiliation_payoff: ["humiliation_payoff", "公开羞辱", "尊严", "羞辱兑现", "打脸"],
	regret_payoff: ["regret_payoff", "后悔", "追妻", "迟来补偿", "悔恨兑现"],
	dogblood_escalation: ["dogblood_escalation", "狗血升级", "极端背叛", "更坏结果", "现实损失"],
	inner_outer_conflict: ["inner_outer_conflict", "inner_outer_gap", "内外落差", "表面反应", "internal_hit"],
	emotional_carrier: ["emotional_carrier", "情绪载体", "旧物", "称呼", "身体记忆", "生活细节"],
	emotional_choice: ["emotional_choice", "choice_after_hit", "emotion_driven_choice", "情绪选择", "关系边界", "承担代价"],
});

function terms(request) {
	return [
		request.task,
		request.writing_problem,
		request.story_stage,
		request.relationship_stage,
		request.scene_type,
		request.target_reader_effect,
		...(request.strong_emotion ? request.emotional_dimensions ?? [] : []),
		request.primary_category,
		...(request.auxiliary_categories ?? []),
		...(request.tags ?? []),
		...(request.category_tags ?? []),
	]
		.filter(Boolean)
		.flatMap((value) => normalize(value).split(/[，,、；;：:\s/]+/u))
		.filter((value) => value.length > 1);
}

function validateEmotionalRequest(request) {
	const dimensions = request.emotional_dimensions ?? [];
	const invalid = dimensions.filter((dimension) => !EMOTIONAL_RETRIEVAL_DIMENSIONS.includes(dimension));
	if (invalid.length > 0) throw new Error(`unknown emotional retrieval dimensions: ${invalid.join(", ")}`);
	if (new Set(dimensions).size !== dimensions.length) throw new Error("emotional retrieval dimensions contain duplicates");
}

const PACK_LIMIT_BY_SKILL = Object.freeze({
	"novel-story-director": 10,
	"novel-outline-planner": 10,
	"novel-volume-planner": 8,
	"novel-chapter-planner": 8,
	"novel-prose-writer": 8,
	"novel-editor": 10,
	"novel-reviser": 8,
	"novel-continuity-manager": 8,
});

function entryBookId(entry) {
	return entry.record?.book_id ?? null;
}

function entryGroup(entry) {
	if (entry.kind === "rule") return "rule";
	if (entry.kind === "single_book_observation") return "observation";
	if (entry.kind === "single_book_case" && entry.case_kind === "success") return "success_case";
	if (entry.kind === "single_book_case" && ["failure", "challenge", "boundary", "revision"].includes(entry.case_kind)) return "failure_boundary_case";
	return "other";
}

function stratifiedCandidates(ranked, limit = 40) {
	const selected = [];
	const selectedKeys = new Set();
	const add = (item) => {
		const key = `${item.entry.kind}:${item.entry.id}`;
		if (selectedKeys.has(key) || selected.length >= limit) return;
		selectedKeys.add(key);
		selected.push(item);
	};
	for (const group of ["rule", "observation", "success_case", "failure_boundary_case"]) {
		const matches = ranked.filter(({ entry }) => entryGroup(entry) === group).slice(0, 6);
		for (const item of matches) add(item);
	}
	const seenBooks = new Set();
	for (const item of ranked) {
		const bookId = entryBookId(item.entry);
		if (!bookId || seenBooks.has(bookId)) continue;
		seenBooks.add(bookId);
		add(item);
	}
	for (const item of ranked) add(item);
	return selected;
}

function balancedSelection(ranked, preferred, limit) {
	const selected = [];
	const selectedKeys = new Set();
	const preferredByKey = new Map(preferred.map((entry) => [`${entry.kind}:${entry.id}`, entry]));
	const candidates = ranked.map(({ entry }) => entry);
	const add = (entry, fallbackReason) => {
		if (!entry || selected.length >= limit) return;
		const key = `${entry.kind}:${entry.id}`;
		if (selectedKeys.has(key)) return;
		selectedKeys.add(key);
		selected.push({
			...entry,
			selection_reason: preferredByKey.get(key)?.selection_reason ?? fallbackReason,
		});
	};
	for (const group of ["rule", "observation", "success_case", "failure_boundary_case"]) {
		const preferredEntry = preferred.find((entry) => entryGroup(entry) === group);
		const fallbackEntry = candidates.find((entry) => entryGroup(entry) === group);
		add(preferredEntry ?? fallbackEntry, "补足与当前任务相关的规则、观察、成功机制或失败边界证据");
	}
	const selectedBooks = new Set(selected.map(entryBookId).filter(Boolean));
	const availableBooks = new Set(candidates.map(entryBookId).filter(Boolean));
	const targetBookCount = Math.min(3, availableBooks.size);
	for (const entry of candidates) {
		if (selectedBooks.size >= targetBookCount) break;
		const bookId = entryBookId(entry);
		if (!bookId || selectedBooks.has(bookId)) continue;
		add(entry, "补充不同来源作品的相关机制证据，避免知识包被单本书垄断");
		selectedBooks.add(bookId);
	}
	for (const entry of preferred) add(entry, "语义条件匹配");
	for (const entry of candidates) add(entry, "粗召回命中任务、阶段、场景、问题、题材或目标效果");
	return selected;
}

function score(record, queryTerms, request) {
	const searchable = normalize(JSON.stringify(record));
	const lexicalScore = queryTerms.reduce((total, term) => total + (searchable.includes(term) ? Math.min(12, term.length) : 0), 0);
	if (!request.strong_emotion) return lexicalScore;
	const emotionalScore = (request.emotional_dimensions ?? []).reduce((total, dimension) => {
		const signals = EMOTIONAL_DIMENSION_TERMS[dimension] ?? [dimension];
		return total + (signals.some((signal) => searchable.includes(normalize(signal))) ? 18 : 0);
	}, 0);
	return lexicalScore + emotionalScore;
}

async function completedBookIds(root) {
	const paths = knowledgePaths(root);
	try {
		const bookIds = await readdir(paths.books);
		const completed = [];
		for (const bookId of bookIds) {
			const bookPaths = knowledgePaths(root, bookId);
			const [metadata, state] = await Promise.all([
				readJson(bookPaths.metadata, {}),
				readJson(bookPaths.state, {}),
			]);
			if (
				state.status === "completed"
				&& metadata.learning_mode === "continuous_semantic_focus"
				&& metadata.source_sha256 === state.source_sha256
			) completed.push(bookId);
		}
		return completed;
	} catch (error) {
		if (error && typeof error === "object" && error.code === "ENOENT") return [];
		throw error;
	}
}

function uniqueTexts(values) {
	return [...new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

function indexedEntry(kind, id, record, bookClassification = {}) {
	const primarySkill = record.primary_skill;
	const secondarySkills = record.secondary_skills ?? [];
	const targetSkills = record.target_skills ?? [primarySkill, ...secondarySkills].filter(Boolean);
	const primaryCategory = record.primary_category ?? bookClassification.primary_category ?? null;
	const auxiliaryCategories = uniqueTexts([
		...(record.auxiliary_categories ?? record.compatible_categories ?? []),
		...(bookClassification.auxiliary_categories ?? bookClassification.compatible_categories ?? []),
	]).filter((category) => category !== primaryCategory);
	const tags = uniqueTexts([
		...(record.tags ?? []),
		...(bookClassification.tags ?? []),
	]);
	const formalCategoryTags = uniqueTexts([
		primaryCategory,
		...auxiliaryCategories,
		...(kind === "rule" ? record.category_tags ?? [] : []),
	]);
	const categoryTags = uniqueTexts([...formalCategoryTags, ...tags, ...(record.category_tags ?? [])]);
	return {
		kind,
		id,
		concept_id: record.concept_id ?? null,
		rule_version_id: record.rule_version_id ?? null,
		status: record.status ?? "case",
		primary_skill: primarySkill,
		secondary_skills: secondarySkills,
		target_skills: targetSkills,
		knowledge_domain: record.knowledge_domain,
		applicable_tasks: record.applicable_tasks ?? [],
		primary_category: primaryCategory,
		auxiliary_categories: auxiliaryCategories,
		tags,
		compatible_categories: auxiliaryCategories,
		formal_category_tags: formalCategoryTags,
		category_tags: categoryTags,
		story_stage: record.story_stage ?? [],
		relationship_stage: record.relationship_stage ?? [],
		scene_types: record.scene_types ?? [],
		emotion_mechanism_applicable: record.emotion_mechanism_applicable ?? false,
		emotional_dimensions: record.emotional_dimensions ?? [],
		failure_boundary: record.failure_boundary ?? "",
		case_kind: record.case_kind ?? null,
		record: {
			...record,
			book_primary_category: bookClassification.primary_category ?? null,
			book_auxiliary_categories: bookClassification.auxiliary_categories ?? bookClassification.compatible_categories ?? [],
			book_tags: bookClassification.tags ?? [],
			book_compatible_categories: bookClassification.auxiliary_categories ?? bookClassification.compatible_categories ?? [],
		},
	};
}

export async function prepareSkillIndexSnapshot(root, {
	masterRules,
	ruleEvidence,
	includeBookIds = [],
	generation,
	transactionId,
	timestamp,
} = {}) {
	const paths = knowledgePaths(root);
	const storedRules = masterRules ?? await readJsonl(paths.masterRules);
	if (storedRules.some((rule) => !rule.rule_version_id || !rule.status)) {
		throw new Error("legacy master rules require explicit migration before Skill indexes can be rebuilt");
	}
	const rules = storedRules
		.filter((rule) => rule.active && RETRIEVABLE_RULE_STATUSES.includes(rule.status));
	const evidence = ruleEvidence ?? await readJsonl(paths.ruleEvidence);
	const conflictEvidenceByVersion = new Map();
	for (const row of evidence.filter((item) => ["challenge", "failure", "boundary"].includes(item.evidence_type))) {
		const rows = conflictEvidenceByVersion.get(row.rule_version_id) ?? [];
		rows.push(row);
		conflictEvidenceByVersion.set(row.rule_version_id, rows);
	}
	const entriesBySkill = new Map(Object.keys(WRITING_SKILLS).map((skill) => [skill, []]));
	for (const rule of rules) {
		const entry = indexedEntry("rule", rule.rule_version_id, {
			...rule,
			conflict_evidence: rule.status === "challenged" ? conflictEvidenceByVersion.get(rule.rule_version_id) ?? [] : [],
		});
		for (const skill of entry.target_skills) {
			if (!entriesBySkill.has(skill)) continue;
			entriesBySkill.get(skill).push(entry);
		}
	}
	const indexedBookIds = new Set([...(await completedBookIds(root)), ...includeBookIds]);
	for (const bookId of indexedBookIds) {
		const bookPaths = knowledgePaths(root, bookId);
		const metadata = await readJson(bookPaths.metadata, {});
		const normalizedClassification = normalizeBookClassification(metadata);
		const bookClassification = {
			primary_category: normalizedClassification.primary_category,
			auxiliary_categories: normalizedClassification.auxiliary_categories,
			branch_categories: normalizedClassification.branch_categories,
			tags: normalizedClassification.tags,
			compatible_categories: normalizedClassification.auxiliary_categories,
		};
		const rows = [
			...(await readJsonl(bookPaths.observations)).map((record) => indexedEntry("single_book_observation", record.observation_id, record, bookClassification)),
			...(await readJsonl(bookPaths.mechanismEvidence)).map((record) => indexedEntry("single_book_case", record.case_id, record, bookClassification)),
		];
		for (const entry of rows) {
			for (const skill of entry.target_skills) {
				if (!entriesBySkill.has(skill)) continue;
				entriesBySkill.get(skill).push(entry);
			}
		}
	}
	const indexState = {
		schema_version: RULE_SCHEMA_VERSION,
		generation,
		rule_transaction_id: transactionId,
		built_at: timestamp,
	};
	const packCacheState = {
		schema_version: RULE_SCHEMA_VERSION,
		current_generation: generation,
		invalidated_at: timestamp,
		invalidated_by_transaction_id: transactionId,
	};
	const files = [...entriesBySkill].map(([skill, entries]) => ({
		path: join(paths.indexes, `${skill}.jsonl`),
		content: jsonlText(entries),
	}));
	files.push(
		{ path: paths.skillIndexState, content: jsonText(indexState) },
		{ path: paths.packCacheState, content: jsonText(packCacheState) },
	);
	return {
		files,
		indexState,
		packCacheState,
		counts: Object.fromEntries([...entriesBySkill].map(([skill, entries]) => [skill, entries.length])),
	};
}

export async function buildSkillIndexes(root, { includeBookIds = [] } = {}) {
	const paths = knowledgePaths(root);
	await recoverFileTransactions({ transactionRoot: paths.ruleTransactions, allowedRoot: paths.root });
	const currentIndexState = await readJson(paths.skillIndexState, { generation: 0 });
	const currentCacheState = await readJson(paths.packCacheState, { current_generation: 0 });
	const generation = Math.max(currentIndexState.generation ?? 0, currentCacheState.current_generation ?? 0, 1);
	const transactionId = `REINDEX-${Date.now()}-${randomUUID().slice(0, 8)}`;
	const snapshot = await prepareSkillIndexSnapshot(root, {
		includeBookIds,
		generation,
		transactionId,
		timestamp: new Date().toISOString(),
	});
	await writeFilesTransactionAtomic({
		transactionRoot: paths.ruleTransactions,
		allowedRoot: paths.root,
		transactionId,
		files: snapshot.files,
	});
	return snapshot.counts;
}

function validateCrossSkillRequests(targetSkill, requests) {
	const allowed = new Set(ALLOWED_CROSS_SKILL_DEPENDENCIES[targetSkill] ?? []);
	for (const request of requests) {
		if (!request.reason?.trim()) throw new Error("cross-Skill request requires a concrete reason");
		if (WRITING_SKILLS[request.source_skill_or_domain] && !allowed.has(request.source_skill_or_domain)) {
			throw new Error(`${targetSkill} may not read ${request.source_skill_or_domain}`);
		}
	}
}

export async function generateKnowledgePack({ root, request, adapter = undefined, save = true }) {
	if (!WRITING_SKILLS[request.requesting_skill]) throw new Error(`unknown writing Skill: ${request.requesting_skill}`);
	validateEmotionalRequest(request);
	const crossSkillRequests = request.cross_skill_requests ?? [];
	validateCrossSkillRequests(request.requesting_skill, crossSkillRequests);
	const paths = knowledgePaths(root);
	await recoverFileTransactions({ transactionRoot: paths.ruleTransactions, allowedRoot: paths.root });
	const [indexState, cacheState] = await Promise.all([
		readJson(paths.skillIndexState, { generation: 0 }),
		readJson(paths.packCacheState, { current_generation: 0 }),
	]);
	if (!Number.isInteger(indexState.generation) || indexState.generation < 1 || indexState.generation !== cacheState.current_generation) {
		throw new Error("Skill indexes are missing or stale; rebuild indexes before generating a knowledge pack");
	}
	let candidates = await readJsonl(join(paths.indexes, `${request.requesting_skill}.jsonl`));
	for (const crossRequest of crossSkillRequests) {
		if (WRITING_SKILLS[crossRequest.source_skill_or_domain]) {
			candidates.push(...(await readJsonl(join(paths.indexes, `${crossRequest.source_skill_or_domain}.jsonl`))));
		} else {
			candidates.push(
				...(await Promise.all(Object.keys(WRITING_SKILLS).map((skill) => readJsonl(join(paths.indexes, `${skill}.jsonl`))))).flat().filter((entry) => entry.knowledge_domain === crossRequest.source_skill_or_domain),
			);
		}
	}
	candidates = candidates.filter((entry) => entry.kind !== "rule" || RETRIEVABLE_RULE_STATUSES.includes(entry.status));
	const unique = new Map(candidates.map((entry) => [`${entry.kind}:${entry.id}`, entry]));
	const uniqueCandidates = [...unique.values()];
	const queryTerms = terms(request);
	const ranked = uniqueCandidates
		.map((entry) => ({ entry, score: score(entry.record, queryTerms, request) }))
		.filter(({ score: relevance }) => queryTerms.length === 0 || relevance > 0)
		.sort((left, right) => right.score - left.score)
		.slice(0, 120);
	const semanticCandidates = stratifiedCandidates(ranked);
	const packLimit = PACK_LIMIT_BY_SKILL[request.requesting_skill];
	let preferred = semanticCandidates.slice(0, packLimit).map(({ entry }) => ({ ...entry, selection_reason: "粗召回命中任务、阶段、场景、问题、题材或目标效果" }));
	let rejected = [];
	let gaps = [];
	if (adapter?.rerank) {
		const result = validateArtifact("knowledge_selection", await adapter.rerank({ request, candidates: semanticCandidates.map(({ entry }) => entry) }));
		const selectedIds = new Set(result.selected_ids ?? []);
		preferred = semanticCandidates.filter(({ entry }) => selectedIds.has(entry.id)).map(({ entry }) => ({ ...entry, selection_reason: result.reasons?.[entry.id] ?? "语义条件匹配" }));
		rejected = result.rejected ?? [];
		gaps = (result.knowledge_gaps ?? []).map((gap, index) => validateArtifact("knowledge_gap", {
			...gap,
			gap_id: gap.gap_id || `GAP-${Date.now()}-${index + 1}`,
			trigger: "skill_retrieval",
			requesting_skill: request.requesting_skill,
			primary_category: gap.primary_category || request.category_tags?.[0] || "not_specified",
			request_context: gap.request_context || `${request.task}｜${request.writing_problem ?? "not_specified"}`,
			created_at: gap.created_at || new Date().toISOString(),
		}));
	}
	const selected = balancedSelection(semanticCandidates, preferred, packLimit);
	const packId = `PACK-${Date.now()}-${randomUUID().slice(0, 8)}`;
	if (selected.some((entry) => entry.kind === "rule" && !entry.rule_version_id)) {
		throw new Error("Skill index contains a rule without rule_version_id");
	}
	const crossDomainLog = crossSkillRequests.map((crossRequest) => validateArtifact("cross_skill_request_log", {
		requesting_skill: request.requesting_skill,
		source_skill_or_domain: crossRequest.source_skill_or_domain,
		reason: crossRequest.reason,
		selected_rule_version_ids: selected.filter((entry) => entry.kind === "rule").map((entry) => entry.rule_version_id),
		selected_case_ids: selected.filter((entry) => entry.kind !== "rule").map((entry) => entry.id),
	}));
	const selectedRuleVersionIds = selected.filter((entry) => entry.kind === "rule").map((entry) => entry.rule_version_id);
	const pack = {
		schema_version: RULE_SCHEMA_VERSION,
		pack_id: packId,
		index_generation: indexState.generation,
		selected_rule_version_ids: selectedRuleVersionIds,
		request,
		selected_knowledge: selected,
		rejected_knowledge: rejected,
		knowledge_gaps: gaps,
		cross_domain_requests: crossDomainLog,
		anti_copy: "只复用机制链、变量槽和验收问题；禁止复用原作人物、专名、台词、完整事件链与场景顺序。",
		created_at: new Date().toISOString(),
	};
	validateArtifact("knowledge_pack", pack);
	const latestCacheState = await readJson(paths.packCacheState, { current_generation: 0 });
	if (latestCacheState.current_generation !== pack.index_generation) {
		throw new Error("rule state changed while the knowledge pack was being generated; retry with rebuilt indexes");
	}
	if (save) await writeJsonAtomic(join(paths.packs, `${packId}.json`), pack);
	for (const gap of gaps) await appendJsonl(paths.globalGaps, gap);
	await appendJsonl(paths.applicationLog, validateArtifact("knowledge_application_event", {
		application_id: `APP-${Date.now()}-${randomUUID().slice(0, 8)}`,
		event: "knowledge_pack_generated",
		pack_id: packId,
		requesting_skill: request.requesting_skill,
		knowledge_ids: selected.map((entry) => entry.id),
		selected_rule_version_ids: selectedRuleVersionIds,
		selected_case_ids: selected.filter((entry) => entry.kind !== "rule").map((entry) => entry.id),
		reason: "按 Skill、任务、问题、阶段、场景和题材生成知识包",
		result: `selected=${selected.length}; rejected=${rejected.length}; gaps=${gaps.length}`,
		cross_domain_requests: crossDomainLog,
		created_at: pack.created_at,
	}));
	return pack;
}

export async function recordKnowledgeApplication({ root, event }) {
	const allowed = ["selected", "rejected", "instantiated", "applied", "editor_result", "human_feedback"];
	if (!allowed.includes(event.event)) throw new Error(`invalid application event: ${event.event}`);
	if (!event.pack_id || !event.requesting_skill || !Array.isArray(event.knowledge_ids) || event.knowledge_ids.length === 0) throw new Error("application event lacks pack, Skill, or knowledge IDs");
	const paths = knowledgePaths(root);
	const pack = await readJson(join(paths.packs, `${event.pack_id}.json`), null);
	const cacheState = await readJson(paths.packCacheState, { current_generation: 0 });
	if (["selected", "instantiated", "applied", "editor_result"].includes(event.event) && pack?.index_generation !== cacheState.current_generation) {
		throw new Error("knowledge pack is stale because its rule versions were invalidated");
	}
	const selectedById = new Map((pack?.selected_knowledge ?? []).map((entry) => [entry.id, entry]));
	const selectedEntries = event.knowledge_ids.map((id) => selectedById.get(id)).filter(Boolean);
	const selectedRuleVersionIds = selectedEntries
		.filter((entry) => entry.kind === "rule")
		.map((entry) => entry.rule_version_id)
		.filter(Boolean);
	if (selectedEntries.some((entry) => entry.kind === "rule" && !entry.rule_version_id)) {
		throw new Error("legacy knowledge pack lacks rule_version_id and cannot produce a reproducible application log");
	}
	const row = validateArtifact("knowledge_application_event", {
		application_id: `APP-${Date.now()}-${randomUUID().slice(0, 8)}`,
		...event,
		selected_rule_version_ids: selectedRuleVersionIds,
		selected_case_ids: selectedEntries.filter((entry) => entry.kind !== "rule").map((entry) => entry.id),
		reason: event.reason || "not_specified",
		result: event.result || "not_specified",
		created_at: new Date().toISOString(),
	});
	await appendJsonl(paths.applicationLog, row);
	return row;
}
