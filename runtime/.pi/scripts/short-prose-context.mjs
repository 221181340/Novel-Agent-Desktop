import { isShortPlanningV2, validateShortPlanningContent } from "./short-planning-contract.mjs";
import { SHORT_REQUIREMENT_POLICY } from "./short-requirement-policy.mjs";

export const SHORT_PROSE_PROJECTION_VERSION = "short-prose-context-v2.14";
export const SHORT_WRITER_POLICY_PATH = "novel-domains/short-form/prompts/writer-policy-short-v3.md";

// These are explicitly labelled editor sections, not banned story vocabulary.
function storySections(content) {
	let omittedDepth = null;
	return content.split(/\r?\n/u).filter((line) => {
		const heading = /^(#{1,6})\s+(.+)$/u.exec(line);
		if (heading && omittedDepth !== null && heading[1].length <= omittedDepth) omittedDepth = null;
		if (heading && /^(?:编辑说明|后台说明|设计说明|创新理由|来源比较|来源映射|评分|审核过程|创作检查|学习记录)(?:[：:\s]|$)/u.test(heading[2])) omittedDepth = heading[1].length;
		return omittedDepth === null;
	}).join("\n").trim();
}

function section(content, heading) {
	const chunks = storySections(content).split(/^##\s+/mu).slice(1);
	const selected = chunks.find((chunk) => heading.test(chunk.split("\n")[0].trim()));
	return selected ? selected.slice(selected.indexOf("\n") + 1).trim() : "";
}

function chapterScope(content, chapter) {
	const cleaned = storySections(content);
	const title = /^#\s+(.+)$/mu.exec(cleaned)?.[1] ?? `第${chapter}章`;
	if (!isShortPlanningV2(cleaned)) {
		// Historical drafts remain readable. New v2 plans use the precise fields below.
		return { chapter, title, confirmedLegacyScope: cleaned, isFinal: cleaned.includes("全篇结束，无下一章") };
	}
	const contract = validateShortPlanningContent(cleaned, "chapter-outline");
	// Contract validation checks presence; projection must preserve the complete
	// confirmed field, including each person's wishes and all scope boundaries.
	const fieldNames = [...Object.keys(contract.fields), "终章如何兑现与收束", "读者为什么继续关心"];
	const lines = cleaned.split(/\r?\n/u);
	const fieldLine = line => line.trim().replace(/^[-*]\s+/u, "").replace(/\*\*/gu, "");
	const startsField = (line, key) => fieldLine(line).startsWith(`${key}：`) || fieldLine(line).startsWith(`${key}:`);
	const readField = key => {
		const start = lines.findIndex(line => startsField(line, key));
		if (start < 0) return contract.fields[key];
		const values = [fieldLine(lines[start]).slice(key.length + 1).trim()];
		for (const line of lines.slice(start + 1)) {
			if (/^\s*#/u.test(line) || fieldNames.some(name => startsField(line, name))) break;
			if (line.trim()) values.push(line.trim());
		}
		return values.filter(Boolean).join("\n");
	};
	return { chapter: contract.chapter, title, isFinal: contract.isFinal,
		startingSituation: readField("本章承接什么局面"),
		characterState: readField("关键人物此刻想要什么"),
		events: readField("本章实际发生的事件、选择或关系变化"),
		outcome: readField("结尾相较开头改变了什么"),
		...(readField("读者为什么继续关心") ? { readerQuestion: readField("读者为什么继续关心") } : {}),
		boundaries: readField("必须保留的事实、本章范围与不能提前揭示的信息"),
		...(contract.isFinal ? { closure: readField("终章如何兑现与收束") } : {}),
	};
}

/** Assign each confirmed event once. Opaque oversized scenes return to planning before any writer call. */
export function buildShortGenerationUnits({ generationUnitId, chapter, targetChars, maximumUnitChars, currentScope }) {
	if (![targetChars, maximumUnitChars, chapter].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error("invalid generation unit capacity");
	const source = currentScope.sceneEvents ?? currentScope.events ?? currentScope.confirmedLegacyScope ?? "";
	const lines = Array.isArray(source) ? source : String(source).split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
	// A prose paragraph is indivisible here. Only a declared list gives explicit event boundaries.
	const list = Array.isArray(source) || (lines.length > 1 && lines.slice(1).every(line => /^(?:[-*•]\s+|\d+[.、)）]\s*)/u.test(line)));
	const events = (list ? lines.map(line => line.replace(/^(?:[-*•]\s+|\d+[.、)）]\s*)/u, "")) : [String(source)]).filter(Boolean);
	if (!events.length) events.push(currentScope.startingSituation ?? currentScope.mainScene ?? "已确认本章范围");
	const count = Math.ceil(targetChars / maximumUnitChars);
	if (events.length < count) throw new Error("CONFIRMED_EVENT_BOUNDARIES_REQUIRED: 当前容量需要多个单元，但确认章纲缺少可分配的事件边界；先按真实事件整理并确认章纲，不重复生成整章或按句号猜分场。");
	let remaining = targetChars;
	return Array.from({ length: count }, (_, index) => {
		const start = Math.ceil(index * events.length / count);
		const end = Math.ceil((index + 1) * events.length / count);
		const rest = count - index - 1;
		const unitChars = Math.max(remaining - rest * maximumUnitChars,
			Math.min(maximumUnitChars, remaining - rest, Math.round(targetChars * (end - start) / events.length)));
		remaining -= unitChars;
		return { generationUnitId: `${generationUnitId}-unit-${index + 1}`, chapterNumber: chapter,
			unitIndexWithinChapter: index + 1, unitCountWithinChapter: count,
			targetChars: unitChars,
			sceneRange: { confirmedScene: currentScope.mainScene ?? currentScope.startingSituation ?? currentScope.title ?? "",
				confirmedEvents: events.slice(start, end), eventStartIndex: start, eventEndIndex: end - 1,
				startProgress: 0, endProgress: 1, mayCloseChapter: index === count - 1 } };
	});
}

/** Keep a chapter's stopping point distinct from the story ending, including the last technical unit. */
export function buildShortGenerationHandoff({ currentScope, continuity }, unit) {
	const mayReachChapterEnd = unit.sceneRange.mayCloseChapter;
	return {
		chapter: currentScope.chapter,
		chapterStartingSituation: currentScope.startingSituation ?? currentScope.confirmedLegacyScope ?? "",
		entryState: { ...(unit.unitIndexWithinChapter === 1
			? { situation: currentScope.startingSituation ?? currentScope.confirmedLegacyScope ?? "" }
			: { resumeFromAcceptedText: true }), characterIntent: currentScope.characterState ?? "" },
		allowedEvents: unit.sceneRange.confirmedEvents,
		requiredChapterEndState: currentScope.outcome ?? currentScope.confirmedLegacyScope ?? "",
		boundaries: currentScope.boundaries ?? currentScope.confirmedLegacyScope ?? "",
		reservedNextChapter: continuity?.future?.nextChapter ?? null,
		closingPermission: { mayReachChapterEnd, mayEndStory: currentScope.isFinal === true && mayReachChapterEnd },
	};
}

/** Deterministic projection from bound, confirmed inputs. No model invents a second plan. */
export function projectShortProseInputs(inputs, chapter, { includePlanningOriginals = false } = {}) {
	const byRole = new Map(inputs.map((input) => [input.role, input.content]));
	const brief = JSON.parse(byRole.get("creation_brief"));
	const premise = JSON.parse(byRole.get("premise"));
	const selected = premise.candidate_directions.find((item) => item.candidate_id === premise.selected_candidate_id);
	if (!selected) throw new Error("confirmed premise direction is missing");
	const selectedFacts = Object.fromEntries(["title", "story_direction", "characters", "setting", "world_rules", "required_events", "ending"]
		.filter((key) => selected[key] !== undefined).map((key) => [key, selected[key]]));
	const facts = [
		{ role: "creation_brief", content: JSON.stringify({ requirements: brief.requirements }) },
		{ role: "premise", content: JSON.stringify({ user_input: premise.user_input,
			...Object.fromEntries(["world_rules", "characters", "setting", "confirmed_facts", "required_events"].filter((key) => premise[key] !== undefined).map((key) => [key, premise[key]])) }) },
	];
	const full = byRole.get("full_outline") ?? "";
	for (const [role, heading] of [
		["relationships", /^(?:三、)?人物关系$/u],
	]) {
		const content = section(full, heading);
		if (content) facts.push({ role, content });
	}
	// Confirmed rules may be a Markdown subsection or a bold heading inside
	// the main outline. Preserve the rules verbatim without importing later plot.
	const outlineLines = storySections(full).split(/\r?\n/u);
	const ruleSections = [];
	let ruleLines = null;
	for (const line of outlineLines) {
		const heading = /^(?:#{2,6}\s+(.+)|\*\*(.+?)\*\*(?:[（(].*[）)])?)\s*$/u.exec(line);
		if (heading) {
			if (ruleLines?.length) ruleSections.push(ruleLines.join("\n").trim());
			const title = (heading[1] ?? heading[2]).replace(/^[一二三四五六七八九十]+、/u, "").replace(/[（(].*$/u, "").trim();
			ruleLines = /^(?:已确认事实与规则|必保事实|世界规则|已确认事实|贯穿全篇的能力规则)$/u.test(title) ? [] : null;
		} else if (ruleLines) ruleLines.push(line);
	}
	if (ruleLines?.length) ruleSections.push(ruleLines.join("\n").trim());
	if (ruleSections.some(Boolean)) facts.push({ role: "world_rules", content: ruleSections.filter(Boolean).join("\n\n") });
	const mainline = section(full, /^(?:四、)?主线大纲$/u);
	// Labelled rules already arrive verbatim in facts; don't send them twice.
	const plannedMainline = ruleSections.filter(Boolean).reduce((text, rules) => text.replace(rules, ""), mainline).trim();
	const next = byRole.get("next_chapter_outline");
	return {
		currentScope: chapterScope(byRole.get("current_chapter_outline"), chapter), facts,
		requirementPolicy: SHORT_REQUIREMENT_POLICY,
		...(includePlanningOriginals ? { planningOriginals: inputs
			.filter(input => ["full_outline", "current_chapter_outline", "next_chapter_outline"].includes(input.role))
			.map(input => ({ role: input.role, content: storySections(input.content)
				.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, "").trim() })) } : {}),
		continuity: { future: {
			storyDirection: selectedFacts,
			// Inline background/rules also occur in the confirmed mainline. Keep
			// that complete reference as a plan, never as already-happened events.
			confirmedMainline: plannedMainline,
			nextChapter: next ? chapterScope(next, chapter + 1) : null,
			endingDirection: section(full, /^(?:六、)?结局(?:兑现|方向)$/u),
		}, revealOnlyCurrentScope: true, futureIsNotEstablishedState: true },
		expressionReference: { text: storySections(byRole.get("story_lead") ?? ""), usage: "voice-and-promise", establishesPastEvents: false },
		...(byRole.has("previous_chapter") ? { previousText: byRole.get("previous_chapter") } : {}),
	};
}
