import { createHash } from "node:crypto";

export const LONG_PROSE_PROJECTION_VERSION = "source-bound-v3";
export const LONG_WRITER_POLICY_PATH = "novel-domains/long-form/prompts/writer-policy-long-v2.md";

const PLANNED_ROLES = new Set(["current_chapter_outline", "current_chapter_plan", "next_chapter_outline", "next_chapter_plan"]);
const SCOPE_FIELDS = ["entryConditions", "expectedExitState", "eventIds", "dependsOn", "foreshadowActions", "revealPermissions", "carryForward"];
const CONFIRMED_FACT_ROLES = new Set(["confirmed_facts"]);
const PLAN_META_FIELDS = new Set(["schemaVersion", "status", "chapter"]);
const PLAN_ITEM_FIELDS = new Set(["id", "factId", "eventId", "value", "action", "stateBasis", "audience", "level"]);
const MODEL_REPRESENTATION = "sources 的 parts 按顺序拼接：字符串是本源文字，{sourceId,start,end} 是同一请求中另一个完整 source.content 的 UTF-16 切片（end 不含）；只引用完整 source，不产生引用链。";
const INFERRED_CONTINUITY_FIELDS = [
	{ field: "knowledgeBoundary", pattern: /不知道|不知情|尚未知道|未告知|没有告诉|误以为|以为|得知|知情|隐瞒|瞒着/u },
	{ field: "unresolvedObligation", pattern: /答应|承诺|约定|说好|必须|应当|尚未兑现|还没有兑现|未兑现|需要由.+回应|等着.+回应/u },
	{ field: "foreshadow", pattern: /伏笔|风险尚未|尚未发生|即将发生|预示|迟早|留下.+线索/u },
	{ field: "carryForward", pattern: /下一章|后续|接下来|承接|继续|回收|下回/u },
];
const RELATION_STATE_PATTERN = /关系|信任|原谅|和解|疏远|依赖|母女|母子|父女|父子|姐妹|兄妹|夫妻|师徒|朋友|前任|同事/u;
const hash = value => createHash("sha256").update(value).digest("hex");

function sourceSpan(source, needle, offset = 0) {
	if (typeof needle !== "string" || !needle.trim()) return null;
	const start = source.content.indexOf(needle, offset);
	return start < 0 ? null : { sourceId: source.sourceId, start, end: start + needle.length, sha256: source.sha256, text: needle };
}

function scopeValue(value) {
	if (typeof value === "string") return value;
	if (value === null || typeof value === "number" || typeof value === "boolean") return String(value);
	if (value && typeof value === "object") {
		for (const key of ["id", "factId", "eventId", "value", "action", "audience", "level", "stateBasis"]) {
			if (value[key] !== undefined) {
				const text = scopeValue(value[key]);
				if (text) return text;
			}
		}
	}
	return "";
}

function parseStructuredScope(input, binding) {
	if (!["current_chapter_plan", "next_chapter_plan"].includes(input.role)) return [];
	let value;
	try { value = JSON.parse(input.content); } catch { return []; }
	if (!value || typeof value !== "object" || Array.isArray(value)) return [];
	const items = [];
	for (const field of SCOPE_FIELDS) {
		const values = Array.isArray(value[field]) ? value[field] : [];
		for (const item of values) {
			const text = scopeValue(item);
			const evidence = sourceSpan({ ...binding, content: input.content }, text);
			if (!evidence) continue;
			items.push({ role: input.role, field, value: item, status: PLANNED_ROLES.has(input.role) ? "planned" : "confirmed", establishesStoryFacts: false, evidence });
		}
	}
	return items;
}

function parseConfirmedFactScope(input, binding, referencedIds) {
	if (!CONFIRMED_FACT_ROLES.has(input.role) || referencedIds.size === 0) return [];
	let value;
	try { value = JSON.parse(input.content); } catch { return []; }
	if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.facts)) return [];
	return value.facts.flatMap(fact => {
		if (!fact || typeof fact !== "object" || typeof fact.factId !== "string" || !referencedIds.has(fact.factId)) return [];
		const evidence = sourceSpan({ ...binding, content: input.content }, fact.factId);
		return evidence ? [{ role: input.role, field: "confirmedFact", value: fact, status: "confirmed", establishesStoryFacts: true, evidence }] : [];
	});
}

function outlineScope(input, binding) {
	if (input.role !== "current_chapter_outline") return [];
	const labels = ["本章承接什么局面", "关键人物此刻想要什么", "本章实际发生的事件、选择或关系变化", "结尾相较开头改变了什么", "必须保留的事实、本章范围与不能提前揭示的信息", "读者为什么继续关心", "终章如何兑现与收束"];
	return labels.flatMap(field => {
		const match = new RegExp(`^\\s*-\\s*${field}[：:]\\s*(.*)$`, "mu").exec(input.content);
		if (!match || !match[1].trim()) return [];
		const evidence = sourceSpan({ ...binding, content: input.content }, match[1].trim(), (match.index ?? 0));
		return evidence ? [{ role: input.role, field, value: match[1].trim(), status: "planned", establishesStoryFacts: false, evidence }] : [];
	});
}

function parseProfileScope(input, binding, activeText) {
	if (input.role !== "story_brief" || typeof activeText !== "string" || !activeText.trim()) return [];
	const profileSection = /^##\s+(?:Character Prose Profiles|人物性格画像)\s*\r?\n([\s\S]*?)(?=^##\s+|$)/mu.exec(input.content)?.[1] ?? "";
	const names = [...profileSection.matchAll(/^###\s+([^\r\n]+?)\s*$/gmu)].map(match => match[1].trim()).filter(Boolean);
	return names.flatMap(name => {
		if (!activeText.includes(name)) return [];
		const evidence = sourceSpan({ ...binding, content: input.content }, name);
		return evidence ? [{ role: input.role, field: "characterProfile", value: name, status: "confirmed", establishesStoryFacts: false, evidence }] : [];
	});
}

function activeEntityNames(inputs, activeText) {
	if (typeof activeText !== "string" || !activeText.trim()) return [];
	const names = new Set();
	for (const input of inputs) {
		if (input.role === "story_brief") {
			const profileSection = /^##\s+(?:Character Prose Profiles|人物性格画像)\s*\r?\n([\s\S]*?)(?=^##\s+|$)/mu.exec(input.content)?.[1] ?? "";
			for (const match of profileSection.matchAll(/^###\s+([^\r\n]+?)\s*$/gmu)) {
				const name = match[1].trim();
				if (name.length >= 2 && activeText.includes(name)) names.add(name);
			}
		}
		if (input.role === "confirmed_facts") {
			try {
				const parsed = JSON.parse(input.content);
				for (const fact of parsed?.facts ?? []) {
					if (typeof fact?.subject === "string" && fact.subject.trim().length >= 2 && activeText.includes(fact.subject.trim())) names.add(fact.subject.trim());
				}
			} catch { /* malformed factual input remains complete and is not used for entity selection */ }
		}
	}
	return [...names].sort();
}

function stablePlanIds(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return [];
	const ids = new Set();
	for (const field of ["entryConditions", "eventIds", "dependsOn", "foreshadowActions", "revealPermissions"]) {
		const values = Array.isArray(value[field]) ? value[field] : [];
		for (const item of values) {
			if (typeof item === "string" && item.trim()) ids.add(item.trim());
			if (item && typeof item === "object" && !Array.isArray(item)) {
				for (const key of ["factId", "eventId", "id"]) {
					if (typeof item[key] === "string" && item[key].trim()) ids.add(item[key].trim());
				}
			}
		}
	}
	return ids;
}

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function inferContinuityField(text) {
	return INFERRED_CONTINUITY_FIELDS.find(rule => rule.pattern.test(text))?.field ?? null;
}

function continuityScope(input, binding, referencedIds, activeEntities) {
	if (input.role !== "continuity" || (referencedIds.size === 0 && activeEntities.length === 0)) return [];
	const items = [];
	let section = "continuityFact";
	for (const line of input.content.matchAll(/[^\r\n]+/gu)) {
		const text = line[0].trim();
		const heading = /^#{1,6}\s+(.+)$/u.exec(text)?.[1]?.trim() ?? "";
		if (heading) {
			if (/信息状态|知情|knowledge/iu.test(heading)) section = "knowledgeBoundary";
			else if (/当前未解决剧情线|未解决|obligation/iu.test(heading)) section = "unresolvedObligation";
			else if (/活跃伏笔|伏笔|foreshadow/iu.test(heading)) section = "foreshadow";
			else if (/下一章必须承接|carry.?forward/iu.test(heading)) section = "carryForward";
			else section = "continuityFact";
			continue;
		}
		const ids = [...referencedIds].filter(id => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(id)}(?![\\p{L}\\p{N}])`, "u").test(text));
		const matchedEntities = activeEntities.filter(entity => text.includes(entity));
		const inferredField = section === "continuityFact" ? inferContinuityField(text) : null;
		const relationRelevant = section === "continuityFact" && RELATION_STATE_PATTERN.test(text);
		const selectedField = inferredField ?? section;
		const entityRelevant = matchedEntities.length > 0 && (inferredField || relationRelevant || ["knowledgeBoundary", "unresolvedObligation", "foreshadow", "carryForward"].includes(section)) && /^[-*]\s+/u.test(text);
		if (ids.length || entityRelevant) {
			const start = (line.index ?? 0) + input.content.slice(line.index ?? 0).search(/\S/u);
			const evidence = sourceSpan({ ...binding, content: input.content }, text, start);
			if (evidence) items.push({ role: input.role, field: selectedField, value: text, referencedIds: ids, ...(matchedEntities.length ? { matchedEntities } : {}), ...(inferredField || relationRelevant ? { selectionBasis: inferredField ? "active-entity-semantic-marker" : "active-entity-relationship-marker" } : {}), status: "confirmed", establishesStoryFacts: true, evidence });
		}
	}
	return items;
}

function planShapeIsBound(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	if (Object.keys(value).some(key => !PLAN_META_FIELDS.has(key) && !SCOPE_FIELDS.includes(key))) return false;
	for (const field of SCOPE_FIELDS) {
		if (value[field] === undefined) continue;
		if (!Array.isArray(value[field])) return false;
		for (const item of value[field]) {
			if (item && typeof item === "object" && !Array.isArray(item) && Object.keys(item).some(key => !PLAN_ITEM_FIELDS.has(key))) return false;
			if (!(item === null || ["string", "number", "boolean"].includes(typeof item) || (item && typeof item === "object" && !Array.isArray(item)))) return false;
		}
	}
	return true;
}

function buildModelSources(inputs, bindings, scopeItems, fullSources) {
	const bySource = new Map(fullSources.map(source => [source.sourceId, source]));
	const byRoleAndSource = new Map();
	for (const item of scopeItems) {
		const key = `${item.role}:${item.evidence.sourceId}`;
		const list = byRoleAndSource.get(key) ?? [];
		list.push(item);
		byRoleAndSource.set(key, list);
	}
	const seen = new Set();
	// Select the previous-chapter binding before deduplicating shared bytes.
	// A source also used as a fact must never be reduced as a planned source.
	const priority = binding => binding.role === "previous_chapter" ? 0 : PLANNED_ROLES.has(binding.role) ? 2 : 1;
	const sourceBindings = [...bindings].sort((left, right) => priority(left) - priority(right)).filter(binding => {
		if (seen.has(binding.sourceId)) return false;
		seen.add(binding.sourceId);
		return true;
	});
	const uncompressedSources = [];
	const completeModelSources = [];
	let compressedCount = 0;
	let modelSources = sourceBindings.flatMap(binding => {
		const full = bySource.get(binding.sourceId);
		if (!full) return [];
		const input = inputs.find(item => item.role === binding.role && item.path === binding.path);
		const items = byRoleAndSource.get(`${binding.role}:${binding.sourceId}`) ?? [];
		let content = full.content;
		let selectionMode = "complete";
		if (["current_chapter_plan", "next_chapter_plan"].includes(binding.role) && items.length) {
			let parsed;
			try { parsed = JSON.parse(input.content); } catch { parsed = null; }
			// A failed span lookup or deduplicated item must not silently drop content.
			const completeSelection = planShapeIsBound(parsed) && SCOPE_FIELDS.every(field =>
				JSON.stringify(parsed[field] ?? []) === JSON.stringify(items.filter(item => item.field === field).map(item => item.value)));
			if (!completeSelection) selectionMode = "complete-fallback";
			else {
				content = JSON.stringify({
					...Object.fromEntries(Object.entries(parsed).filter(([key]) => PLAN_META_FIELDS.has(key))),
					selectedScope: items.map(item => ({ field: item.field, value: item.value })),
				});
				selectionMode = "explicit-scope";
			}
		}
		if (binding.role === "confirmed_facts" && items.length) {
			let parsed;
			try { parsed = JSON.parse(input.content); } catch { parsed = null; }
			const selectedIds = new Set(items.map(item => item.value?.factId).filter(value => typeof value === "string" && value.trim()));
			const selectedFacts = Array.isArray(parsed?.facts) ? parsed.facts.filter(fact => selectedIds.has(fact?.factId)) : [];
			// Plan references establish required evidence, not an exhaustive scope.
			// An unreferenced fact may still constrain knowledge, promises or actions;
			// retain its actual content for the Writer, not only a recovery pointer.
			selectionMode = selectedFacts.length && selectedFacts.length === selectedIds.size
				? "complete-with-scope" : "complete-fallback";
		}
		const sharedWithPlan = bindings.some(other => other.sourceId === binding.sourceId && PLANNED_ROLES.has(other.role));
		if (binding.role === "continuity" && items.length && !sharedWithPlan) selectionMode = "complete-with-scope";
		const uncompressed = { ...binding, content, selectionMode };
		uncompressedSources.push(uncompressed);
		if (binding.role === "previous_chapter" || selectionMode === "explicit-scope") {
			if (binding.role === "previous_chapter") completeModelSources.push({ ...binding, content: full.content });
			return [uncompressed];
		}
		const parts = repeatedParts(content, completeModelSources);
		const compressed = { ...binding, parts, selectionMode: "compressed-exact" };
		if (!parts.some(part => typeof part !== "string") || JSON.stringify(compressed).length >= JSON.stringify(uncompressed).length) {
			completeModelSources.push({ ...binding, content: full.content });
			return [uncompressed];
		}
		compressedCount += 1;
		return [compressed];
	});
	const uncompressedRequestCharacters = [...JSON.stringify({ sources: uncompressedSources })].length;
	let modelRequestCharacters = [...JSON.stringify({ sources: modelSources, ...(compressedCount ? { modelRepresentation: MODEL_REPRESENTATION } : {}) })].length;
	if (modelRequestCharacters >= uncompressedRequestCharacters) {
		modelSources = uncompressedSources;
		compressedCount = 0;
		modelRequestCharacters = uncompressedRequestCharacters;
	}
	return { modelSources, compressedCount, uncompressedRequestCharacters, modelRequestCharacters };
}

function buildScopeSelection(inputs, bindings, sourceById, chapter) {
	const selected = [];
	const activeText = inputs.filter(input => ["current_chapter_outline", "previous_chapter"].includes(input.role)).map(input => input.content).join("\n");
	const activeEntities = activeEntityNames(inputs, activeText);
	const currentPlanReferencedIds = new Set();
	for (const input of inputs) {
		const binding = bindings.find(item => item.role === input.role && item.path === input.path);
		if (!binding) continue;
		selected.push(...parseStructuredScope(input, binding), ...outlineScope(input, binding), ...parseProfileScope(input, binding, activeText));
		if (input.role === "current_chapter_plan") {
			try {
				const parsed = JSON.parse(input.content);
				for (const id of stablePlanIds(parsed)) currentPlanReferencedIds.add(id);
			} catch { /* complete fallback remains the safe behavior for invalid plans */ }
		}
	}
	selected.push(...inputs.flatMap(input => {
		const binding = bindings.find(item => item.role === input.role && item.path === input.path);
		return binding ? continuityScope(input, binding, currentPlanReferencedIds, activeEntities) : [];
	}));
	for (const input of inputs) {
		const binding = bindings.find(item => item.role === input.role && item.path === input.path);
		if (binding) selected.push(...parseConfirmedFactScope(input, binding, currentPlanReferencedIds));
	}
	const unique = new Map();
	for (const item of selected) unique.set(`${item.role}:${item.field}:${item.evidence.sourceId}:${item.evidence.start}:${item.evidence.end}`, item);
	return {
		schemaVersion: "long-scope-selection-v1",
		chapter,
		currentScope: bindings.find(item => item.role === "current_chapter_outline")?.sourceId ?? null,
		referencedStableIds: [...currentPlanReferencedIds].sort(),
		items: [...unique.values()],
		completeSources: bindings.map(item => ({ role: item.role, path: item.path, sourceId: item.sourceId, sha256: item.sha256, complete: typeof sourceById.get(item.sourceId)?.content === "string" })),
		activeEntities,
		policy: "只从已绑定章纲/章计划显式字段、当前章计划引用的连续性稳定ID、当前出场人物档案标题及其对应的知情边界/未解决线/伏笔/承接条目建立范围证据；引用不是完整相关性清单，未引用的已确认事实仍发送原文，无法确定的内容不裁剪。"
	};
}

// Replace only exact repeated line runs with references to a complete source
// already present in this request. No keyword relevance or JSON key whitelist.
function repeatedParts(content, earlier) {
	const lines = [...content.matchAll(/[^\n]*\n|[^\n]+$/gu)];
	const parts = [];
	let literal = "";
	for (let i = 0; i < lines.length;) {
		let best = null;
		for (const source of earlier) {
			if (typeof source.content !== "string") continue;
			let offset = source.content.indexOf(lines[i][0]);
			while (offset >= 0) {
				let end = i + 1, length = lines[i][0].length;
				while (end < lines.length && source.content.startsWith(lines[end][0], offset + length)) length += lines[end++][0].length;
				const ref = { sourceId: source.sourceId, start: offset, end: offset + length };
				if (length >= 160 && JSON.stringify(ref).length + 24 < JSON.stringify(content.slice(lines[i].index, lines[i].index + length)).length
					&& (!best || length > best.length)) best = { ref, length, end };
				offset = source.content.indexOf(lines[i][0], offset + 1);
			}
		}
		if (!best) { literal += lines[i++][0]; continue; }
		if (literal) { parts.push(literal); literal = ""; }
		parts.push(best.ref);
		i = best.end;
	}
	if (literal) parts.push(literal);
	return parts;
}

export function projectLongProseInputs(inputs, chapter) {
	const outline = inputs.find(input => input.role === "current_chapter_outline");
	if (!outline) throw new Error("current long chapter outline is missing");
	const sources = [];
	const sourceByHash = new Map();
	const bindings = inputs.map(input => {
		if (typeof input.content !== "string" || hash(input.content) !== input.sha256) throw new Error("long context source hash mismatch");
		let sourceId = sourceByHash.get(input.sha256);
		if (!sourceId) {
			sourceId = `source-${sources.length + 1}`;
			sources.push({ sourceId, content: input.content, sha256: input.sha256 });
			sourceByHash.set(input.sha256, sourceId);
		}
		return { role: input.role, path: input.path, sha256: input.sha256, sourceId };
	});
	const previousIds = new Set(bindings.filter(item => item.role === "previous_chapter").map(item => item.sourceId));
	// Full previous prose must stay visible even when an earlier input duplicates it.
	sources.sort((a, b) => Number(previousIds.has(b.sourceId)) - Number(previousIds.has(a.sourceId)));
	const originalSize = JSON.stringify(sources).length;
	const fullSources = structuredClone(sources);
	for (let index = 0; index < sources.length; index++) {
		const source = sources[index];
		if (previousIds.has(source.sourceId)) continue;
		const parts = repeatedParts(source.content, sources.slice(0, index));
		const candidate = { sourceId: source.sourceId, parts, sha256: source.sha256 };
		if (parts.some(part => typeof part !== "string") && JSON.stringify(candidate).length < JSON.stringify(source).length) sources[index] = candidate;
	}
	const representation = "parts 按顺序拼接：字符串是原文，{sourceId,start,end} 指本请求完整 content 的 UTF-16 切片（end 不含）；完整事实可恢复，引用不改变所属事实或计划状态。";
	const usesParts = originalSize - JSON.stringify(sources).length > representation.length + 10;
	if (!usesParts) sources.splice(0, sources.length, ...fullSources);
	const facts = bindings.filter(input => !PLANNED_ROLES.has(input.role));
	const planned = bindings.filter(input => PLANNED_ROLES.has(input.role)).map(input => ({ ...input, status: "planned", establishesStoryFacts: false }));
	const sourceById = new Map(fullSources.map(source => [source.sourceId, source]));
	const scopeSelection = buildScopeSelection(inputs, bindings, sourceById, chapter);
	const modelProjection = buildModelSources(inputs, bindings, scopeSelection.items, fullSources);
	const modelSources = modelProjection.modelSources;
	const modelSourceCharacters = modelSources.reduce((total, source) => total + (typeof source.content === "string" ? [...source.content].length : source.parts.reduce((sum, part) => sum + (typeof part === "string" ? [...part].length : 0), 0)), 0);
	const completeSourceCharacters = fullSources.reduce((total, source) => total + [...source.content].length, 0);
	const payload = {
		projectionVersion: LONG_PROSE_PROJECTION_VERSION,
		chapter,
		currentScope: { sourceId: bindings.find(input => input.role === "current_chapter_outline").sourceId, role: "current_chapter_outline", status: "planned" },
		facts,
		planned,
		scopeSelection,
		modelSources,
		...(modelProjection.compressedCount ? { modelRepresentation: MODEL_REPRESENTATION } : {}),
		projectionStats: { completeSourceCharacters, modelSourceCharacters, exactCompressedSourceCount: modelProjection.compressedCount,
			uncompressedRequestCharacters: modelProjection.uncompressedRequestCharacters, modelRequestCharacters: modelProjection.modelRequestCharacters,
			measurement: "Unicode characters of serialized sources plus modelRepresentation; not tokens or full request cost" },
		sources,
		...(usesParts ? { representation } : {}),
		stateSeparation: { background: facts.filter(item => ["story_brief", "premise", "creation_brief"].includes(item.role)), asOfPreviousChapter: facts.filter(item => ["continuity", "confirmed_facts", "story_state", "previous_chapter"].includes(item.role)), authorizedPlans: planned, confirmedCurrentChanges: [] },
		boundaries: ["来源完整保留；重复文字只引用本请求中已提供的完整原文", "planned 是尚待正文实现的授权范围，不能当作过去事实", "相邻章只限制本章不要提前完成其事件"],
	};
	return { ...payload, contextSha256: hash(JSON.stringify(payload)) };
}
