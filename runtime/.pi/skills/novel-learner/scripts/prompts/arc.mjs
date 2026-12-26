import { artifactContract, domainContract, GLOBAL_REQUIREMENTS, responseContract } from "../requirements.mjs";
import { JSON_ONLY } from "./common.mjs";

export function storyArcPrompt({ bookId, chapterCards = [], semanticUnits = [], mode = "complete", chapterRange = undefined, provisionalArcs = [] }) {
	return `${JSON_ONLY}
全局需求真源：
${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

${artifactContract("story_arc_card")}

关联知识域真源：
${domainContract(["stage_volume", "emotion", "pacing", "relationship", "foreshadowing"])}

${responseContract("story_arcs")}
arcs 数组每项严格符合 story_arc_card 真源。chapter_range 必须使用 CH0001-CH0080 形式；同一响应中的阶段必须按章节顺序连续覆盖指定范围，不得重叠或遗漏。

任务模式：${mode === "merge" ? "合并相邻窗口的临时阶段，解决窗口重叠并形成全书最终自然阶段" : "依据指定连续窗口的语义单元和全章节 Deep 因果卡生成临时自然故事阶段"}。
作品：${bookId}。指定范围：${chapterRange ?? "全书"}。不强制固定幕式；阶段不得冒充卷。
语义单元：${JSON.stringify(semanticUnits)}
章节卡：${JSON.stringify(chapterCards)}
待合并临时阶段：${JSON.stringify(provisionalArcs)}`;
}
