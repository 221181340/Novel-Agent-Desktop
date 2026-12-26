const fields = [
	["situation", "本章承接什么局面"],
	["wants", "关键人物此刻想要什么"],
	["events", "本章实际发生的事件、选择或关系变化"],
	["change", "结尾相较开头改变了什么"],
	["constraints", "必须保留的事实、本章范围与不能提前揭示的信息"],
];

/** Mechanical representation only; story meaning and reveal permissions remain authored inputs. */
export function renderLongChapterSemantics(entry, task) {
	if (!entry || typeof entry !== "object") throw new Error("chapter entry is required");
	if (entry.semantics === undefined) return entry; // Existing saved Markdown contracts stay readable.
	if (entry.content !== undefined) throw new Error("chapter must supply semantics or content, not both");
	const semantic = entry.semantics;
	const allowed = new Set(["title", "isStoryFinal", "ending", ...fields.map(([key]) => key)]);
	if (!semantic || typeof semantic !== "object" || Array.isArray(semantic) || Object.keys(semantic).some(key => !allowed.has(key))) throw new Error("unknown chapter semantic field");
	for (const key of allowed) {
		if (key === "isStoryFinal") continue;
		if (typeof semantic[key] !== "string" || !semantic[key].trim()) throw new Error(`chapter semantics missing ${key}`);
	}
	if (/[\r\n]/u.test(semantic.title)) throw new Error("chapter semantic title must be one line");
	if (typeof semantic.isStoryFinal !== "boolean") throw new Error("chapter semantics require isStoryFinal");
	if (![entry.chapter, entry.version, task.volume, task.chapterEnd].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error("invalid chapter semantic metadata");
	const isVolumeFinal = entry.chapter === (task.binding?.volumeChapterEnd ?? task.chapterEnd);
	if (semantic.isStoryFinal && !isVolumeFinal) throw new Error("story final must also be volume final");
	const rows = [...fields, ["ending", semantic.isStoryFinal ? "终章如何兑现与收束" : "读者为什么继续关心"]];
	const content = ["---", "planning_contract_version: long-chapter-plan-v2", `chapter: ${entry.chapter}`, `version: ${entry.version}`,
		`volume: ${task.volume}`, `is_volume_final: ${isVolumeFinal}`, `is_story_final: ${semantic.isStoryFinal}`, "---",
		`# 第${entry.chapter}章：${semantic.title}`, ...rows.map(([key, label]) => `- ${label}：${semantic[key].replace(/\r?\n/gu, "\n  ")}`),
		...(semantic.isStoryFinal ? ["全篇结束，无下一章。"] : []), ""].join("\n");
	return { chapter: entry.chapter, version: entry.version, content, sidecar: entry.sidecar };
}
