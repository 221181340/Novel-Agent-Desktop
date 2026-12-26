import {
	FOCUS_BUDGET_BASE,
	FOCUS_BUDGET_CHARACTER_UNIT,
	FOCUS_BUDGET_LOG_FACTOR,
	FOCUS_BUDGET_MAXIMUM,
	FOCUS_BUDGET_MINIMUM,
	FOCUS_BUDGET_OVERFLOW,
	FOCUS_SELECTION_VERSION,
} from "./constants.mjs";

function clamp(value, minimum, maximum) {
	return Math.min(maximum, Math.max(minimum, value));
}

function concrete(value) {
	if (typeof value !== "string") return false;
	const normalized = value.trim();
	return normalized.length >= 2 && !/^(?:无|未知|未说明|不适用|没有|none|not_applicable|低)$/iu.test(normalized);
}

function chapterNumber(value) {
	const matches = String(value ?? "").match(/\d+/gu);
	return matches?.length ? Number(matches.at(-1)) : null;
}

export function chapterRangeBounds(value) {
	const numbers = String(value ?? "").match(/\d+/gu)?.map(Number) ?? [];
	if (numbers.length === 0) return null;
	return { start: numbers[0], end: numbers.at(-1) };
}

export function focusChapterBudget(effectiveCharacters, effectiveChapters) {
	const raw = Math.round(
		FOCUS_BUDGET_BASE
		+ FOCUS_BUDGET_LOG_FACTOR * Math.log2(1 + effectiveCharacters / FOCUS_BUDGET_CHARACTER_UNIT),
	);
	return Math.min(effectiveChapters, clamp(raw, FOCUS_BUDGET_MINIMUM, FOCUS_BUDGET_MAXIMUM));
}

function normalizedText(value) {
	return String(value ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function shingles(value) {
	const normalized = normalizedText(value);
	if (normalized.length < 2) return new Set(normalized ? [normalized] : []);
	const result = new Set();
	for (let index = 0; index < normalized.length - 1; index += 1) result.add(normalized.slice(index, index + 2));
	return result;
}

function jaccard(left, right) {
	if (left.size === 0 || right.size === 0) return 0;
	let intersection = 0;
	for (const value of left) if (right.has(value)) intersection += 1;
	return intersection / (left.size + right.size - intersection);
}

function candidateSimilarity(left, right) {
	const compatible = left.knowledge_domains.some((domain) => right.knowledge_domains.includes(domain))
		&& left.case_kinds.some((kind) => right.case_kinds.includes(kind));
	return compatible ? jaccard(left.shingles, right.shingles) : 0;
}

function stageForIndex(chapterIndex, arcCards) {
	for (const arc of arcCards) {
		const bounds = chapterRangeBounds(arc.chapter_range);
		if (bounds && chapterIndex.chapter_index >= bounds.start && chapterIndex.chapter_index <= bounds.end) return arc.arc_id;
	}
	return "unmapped_stage";
}

function structuralRoles(chapterIndex, arcCards, chapterCount) {
	const roles = [];
	const stage = arcCards.find((arc) => {
		const bounds = chapterRangeBounds(arc.chapter_range);
		return bounds && chapterIndex.chapter_index >= bounds.start && chapterIndex.chapter_index <= bounds.end;
	});
	const bounds = chapterRangeBounds(stage?.chapter_range);
	if (bounds?.start === chapterIndex.chapter_index) roles.push("stage_entry");
	if (bounds?.end === chapterIndex.chapter_index) roles.push("stage_settlement_or_turn");
	if (chapterIndex.chapter_index === chapterCount) roles.push("book_ending");
	if (/(?:高潮|最低谷|转折|反转|结局|终章|不可逆|确认关系|公开身份)/u.test(`${chapterIndex.chapter_title} ${chapterIndex.chapter_function}`)) roles.push("declared_structural_turn");
	return roles;
}

function evidenceScore(chapterIndex, recommended) {
	const checks = [
		concrete(chapterIndex.key_choice),
		concrete(chapterIndex.actual_cost),
		concrete(chapterIndex.state_change),
		concrete(chapterIndex.reader_payoff),
		concrete(chapterIndex.new_information?.join("")),
		concrete(chapterIndex.next_read_driver),
		recommended || chapterIndex.focus_tags.some((tag) => tag.evidence_strength >= 4 && concrete(tag.mechanism_hint)),
	];
	return checks.filter(Boolean).length;
}

function candidateFromIndex(chapterIndex, arcCards, chapterCount, recommendedChapterIds) {
	const tags = chapterIndex.focus_tags ?? [];
	if (chapterIndex.chapter_index <= 3 || tags.length === 0) return null;
	const storyStage = stageForIndex(chapterIndex, arcCards);
	const roles = structuralRoles(chapterIndex, arcCards, chapterCount);
	const mechanismSummary = tags
		.map((tag) => `${tag.knowledge_domain}:${tag.case_kind}:${tag.mechanism_hint}`)
		.join("｜");
	const signatureSource = [
		mechanismSummary,
		chapterIndex.chapter_function,
		chapterIndex.key_choice,
		chapterIndex.actual_cost,
		chapterIndex.state_change,
		chapterIndex.reader_payoff,
	].join("｜");
	const recommended = recommendedChapterIds.has(chapterIndex.chapter_id);
	return {
		candidate_id: `${chapterIndex.chapter_id}-FOCUS-CANDIDATE`,
		chapter_id: chapterIndex.chapter_id,
		chapter_index: chapterIndex.chapter_index,
		chapter_title: chapterIndex.chapter_title,
		knowledge_domains: [...new Set(tags.map((tag) => tag.knowledge_domain))],
		case_kinds: [...new Set(tags.map((tag) => tag.case_kind))],
		mechanism_summary: mechanismSummary,
		story_stage: storyStage,
		structural_roles: roles,
		evidence_score: evidenceScore(chapterIndex, recommended),
		recommended,
		evidence_locations: [`${chapterIndex.chapter_id}:lightweight_chapter_index`],
		shingles: shingles(signatureSource),
	};
}

function maximumSimilarity(candidate, selected) {
	let best = { score: 0, chapter_id: null };
	for (const prior of selected) {
		const score = candidateSimilarity(candidate, prior);
		if (score > best.score) best = { score, chapter_id: prior.chapter_id };
	}
	return best;
}

function selectionUtility(candidate, selected, covered) {
	const similarity = maximumSimilarity(candidate, selected).score;
	const newDomains = candidate.knowledge_domains.filter((domain) => !covered.domains.has(domain)).length;
	const newKinds = candidate.case_kinds.filter((kind) => !covered.kinds.has(kind)).length;
	const newStage = covered.stages.has(candidate.story_stage) ? 0 : 1;
	const structural = candidate.structural_roles.length > 0 ? 1 : 0;
	const arbitrationRecommendation = candidate.recommended ? 5 : 0;
	return newDomains * 8 + newKinds * 7 + newStage * 6 + structural * 4 + candidate.evidence_score * 2 + (1 - similarity) * 5 + arbitrationRecommendation;
}

function addCandidate(selected, candidate, covered) {
	selected.push(candidate);
	for (const domain of candidate.knowledge_domains) covered.domains.add(domain);
	for (const kind of candidate.case_kinds) covered.kinds.add(kind);
	covered.stages.add(candidate.story_stage);
}

function serializedCandidate(candidate, selectionStatus, additions = {}) {
	return {
		candidate_id: candidate.candidate_id,
		chapter_id: candidate.chapter_id,
		chapter_index: candidate.chapter_index,
		chapter_title: candidate.chapter_title,
		knowledge_domains: candidate.knowledge_domains,
		case_kinds: candidate.case_kinds,
		mechanism_summary: candidate.mechanism_summary,
		story_stage: candidate.story_stage,
		structural_roles: candidate.structural_roles,
		evidence_score: candidate.evidence_score,
		selection_status: selectionStatus,
		evidence_locations: candidate.evidence_locations,
		...additions,
	};
}

export function selectFocusPortfolio({
	bookId,
	chapters,
	chapterIndexes,
	arcCards,
	sourceSha256,
	recommendedChapterIds = [],
}) {
	const effectiveCharacters = chapters.reduce((total, chapter) => total + chapter.text.length, 0);
	const effectiveChapters = Math.max(0, chapters.length - Math.min(3, chapters.length));
	const baseBudget = focusChapterBudget(effectiveCharacters, effectiveChapters);
	const recommended = new Set(recommendedChapterIds);
	const candidates = chapterIndexes
		.map((chapterIndex) => candidateFromIndex(chapterIndex, arcCards, chapters.length, recommended))
		.filter(Boolean);
	const selected = [];
	const covered = { domains: new Set(), kinds: new Set(), stages: new Set() };
	for (const stage of new Set(candidates.map((candidate) => candidate.story_stage))) {
		const winner = candidates
			.filter((candidate) => candidate.story_stage === stage)
			.sort((left, right) => right.evidence_score - left.evidence_score || right.structural_roles.length - left.structural_roles.length || left.chapter_index - right.chapter_index)[0];
		if (winner && selected.length < baseBudget) addCandidate(selected, winner, covered);
	}
	while (selected.length < Math.min(baseBudget, candidates.length)) {
		const remaining = candidates.filter((candidate) => !selected.includes(candidate));
		if (remaining.length === 0) break;
		remaining.sort((left, right) => selectionUtility(right, selected, covered) - selectionUtility(left, selected, covered) || left.chapter_index - right.chapter_index);
		addCandidate(selected, remaining[0], covered);
	}
	const overflow = candidates
		.filter((candidate) => !selected.includes(candidate))
		.filter((candidate) => candidate.evidence_score >= 6 && maximumSimilarity(candidate, selected).score < 0.28)
		.sort((left, right) => right.evidence_score - left.evidence_score || right.structural_roles.length - left.structural_roles.length || left.chapter_index - right.chapter_index)
		.slice(0, FOCUS_BUDGET_OVERFLOW);
	for (const candidate of overflow) addCandidate(selected, candidate, covered);
	selected.sort((left, right) => left.chapter_index - right.chapter_index);
	const selectedRecords = selected.map((candidate) => serializedCandidate(candidate, "selected", {
		selection_reasons: [
			candidate.structural_roles.length ? `结构角色：${candidate.structural_roles.join("、")}` : "补充机制证据组合",
			`证据完整度 ${candidate.evidence_score}/7`,
			`覆盖 ${candidate.knowledge_domains.join("、")}／${candidate.case_kinds.join("、")}`,
		],
		deferred_reason: "not_applicable",
		duplicate_of: "not_applicable",
		promotion_conditions: ["already_selected"],
	}));
	const deferred = candidates
		.filter((candidate) => !selected.includes(candidate))
		.map((candidate) => {
			const duplicate = maximumSimilarity(candidate, selected);
			return serializedCandidate(candidate, "deferred", {
				selection_reasons: ["轻量章节索引保留本地候选判断，但本轮不重复精拆"],
				deferred_reason: duplicate.score >= 0.55 ? `与已选章节机制高度重复，相似度 ${duplicate.score.toFixed(2)}` : "已达到按作品规模计算的精拆预算",
				duplicate_of: duplicate.score >= 0.55 ? duplicate.chapter_id : "not_confirmed_duplicate",
				promotion_conditions: ["后续单书观察或五书规则出现对应知识缺口", "当前证据组合缺少该机制的失败、挑战或边界案例", "写作Skill提出可追溯的定向知识缺口"],
			});
		});
	const manifest = {
		selection_version: FOCUS_SELECTION_VERSION,
		book_id: bookId,
		source_sha256: sourceSha256,
		effective_character_count: effectiveCharacters,
		effective_chapter_count: chapters.length,
		budget_formula: "round(6 + 8 * log2(1 + effective_characters / 100000)); clamp 8..48; opening chapters excluded",
		base_budget: baseBudget,
		overflow_limit: FOCUS_BUDGET_OVERFLOW,
		candidate_count: candidates.length,
		selected_count: selectedRecords.length,
		selected_chapter_ids: selectedRecords.map((record) => record.chapter_id),
		coverage: {
			story_stages: [...covered.stages].sort(),
			knowledge_domains: [...covered.domains].sort(),
			case_kinds: [...covered.kinds].sort(),
		},
		decisions: [...selectedRecords, ...deferred].sort((left, right) => left.chapter_index - right.chapter_index),
		created_at: new Date().toISOString(),
	};
	return { manifest, selected: selectedRecords, deferred };
}

export function validateFocusSelection(manifest, deferred, chapters) {
	const knownIds = new Set(chapters.map((chapter) => chapter.chapter_id));
	if (manifest.selection_version !== FOCUS_SELECTION_VERSION) throw new Error("focus selection version mismatch");
	if (manifest.selected_count !== manifest.selected_chapter_ids.length) throw new Error("focus selection count mismatch");
	if (new Set(manifest.selected_chapter_ids).size !== manifest.selected_chapter_ids.length) throw new Error("focus selection contains duplicate chapters");
	if (manifest.selected_chapter_ids.some((chapterId) => !knownIds.has(chapterId))) throw new Error("focus selection references a missing chapter");
	if (manifest.selected_count > manifest.base_budget + manifest.overflow_limit) throw new Error("focus selection exceeds its recorded budget");
	if (deferred.some((candidate) => candidate.selection_status !== "deferred" || !knownIds.has(candidate.chapter_id))) throw new Error("deferred focus pool contains an invalid record");
	return true;
}
