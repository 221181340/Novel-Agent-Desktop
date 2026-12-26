/** Request projection only. Persisted Skills retain the legacy branch. */
export function projectLongFusionSkill(text) {
	if (typeof text !== "string") throw new Error("long Skill text must be a string");
	const start = "<!-- long-fusion:legacy-start -->", end = "<!-- long-fusion:legacy-end -->";
	if (text.split(start).length !== text.split(end).length) throw new Error("incomplete long Skill read; reload the complete resource");
	return text.replace(/<!-- long-fusion:legacy-start -->[\s\S]*?<!-- long-fusion:legacy-end -->\r?\n?/gu, "");
}

/** Compile the original Editor duties for its independent, no-tools worker.
 * Outer workflow and mechanical output instructions remain in the full Skill. */
export function projectLongFusionEditorPolicy(text) {
	const projected = projectLongFusionSkill(text);
	const inputStart = "<!-- long-fusion:editor-input-start -->", inputEnd = "<!-- long-fusion:editor-input-end -->";
	const input = /<!-- long-fusion:editor-input-start -->([\s\S]*?)<!-- long-fusion:editor-input-end -->/u.exec(projected)?.[1]?.trim();
	if (!input || projected.split(inputStart).length !== 2 || projected.split(inputEnd).length !== 2) throw new Error("incomplete Editor input responsibilities; reread the full Skill");
	const mechanicsStart = "<!-- long-fusion:editor-mechanics-start -->", mechanicsEnd = "<!-- long-fusion:editor-mechanics-end -->";
	if (projected.split(mechanicsStart).length !== projected.split(mechanicsEnd).length) throw new Error("incomplete Editor mechanics markers; reread the full Skill");
	const review = projected.replace(/<!-- long-fusion:editor-mechanics-start -->[\s\S]*?<!-- long-fusion:editor-mechanics-end -->\r?\n?/gu, "");
	if (review.includes(mechanicsStart) || review.includes(mechanicsEnd)) throw new Error("invalid Editor mechanics markers");
	const headings = [...review.matchAll(/^## ([^\r\n]+)[ \t]*\r?$/gmu)];
	const sections = new Map();
	for (let index = 0; index < headings.length; index++) {
		const title = headings[index][1].trim();
		if (sections.has(title)) throw new Error(`duplicate Editor responsibility section: ${title}`);
		sections.set(title, review.slice(headings[index].index, headings[index + 1]?.index ?? review.length).trim());
	}
	const responsibilities = ["核心职责", "固定 ANTI-AI / VOICE SPECIFICITY 审查轴", "先做三分流", "冲突强度诊断", "情绪强度诊断",
		"假冲突、过度自知与人性阴影", "生活表层、高潮与跨章强度", "多模式 Hook 诊断", "标题、开篇与连续性", "Review Contract", "防止循环返工"];
	for (const title of responsibilities) if (!sections.has(title)) throw new Error(`missing Editor responsibility section: ${title}`);
	const outer = ["short-craft-v1 有效分支", "领域门禁", "进入本阶段的第一组工具调用", "输入解析与来源身份", "固定知识边界", "项目保存"];
	for (const title of sections.keys()) if (!responsibilities.includes(title) && !outer.includes(title)) throw new Error(`unclassified Editor responsibility section: ${title}`);
	return ["# Novel Editor 独立审稿政策", input, ...responsibilities.map(title => sections.get(title))].join("\n\n");
}
