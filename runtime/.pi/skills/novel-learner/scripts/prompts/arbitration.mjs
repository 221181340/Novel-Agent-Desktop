import { artifactContract, GLOBAL_REQUIREMENTS, responseContract } from "../requirements.mjs";
import { JSON_ONLY } from "./common.mjs";

export function storyFocusArbitrationPrompt({
	bookId,
	semanticUnits,
	chapterIndexes,
	baseBudget,
	overflowLimit,
}) {
	return `${JSON_ONLY}
全局需求真源：
${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

${artifactContract("story_focus_analysis")}

${artifactContract("story_arc_card")}

${responseContract("story_focus_arbitration")}
任务：全文语义学习完成后，一次完成自然故事阶段、主线因果、人物弧、关系弧、读者情绪曲线、阶段兑现和关键章节候选判断。
在 reader_emotion_curve 之后提炼情绪发动机：主角过去真实付出而未获偿还的核心情绪债、最怕失去或最不能接受的核心伤口、过去与现在的最大反差、从付出/承诺到背叛/剥夺、现实损失/公开羞辱、更坏结果、反击和兑现的升级链，以及承载旧关系的具体人物、物件、动作、习惯、称呼、旧承诺、身体记忆或生活细节。没有某一环时据实写缺失，不得编造。
同时列出当前故事使用的常见套路，并至少指出一个真正改变阅读体验的差异化变量：角色关系、利益结构、反转方式、代价、选择或情绪矛盾均可。如果只能概括为常见套路组合，trope_differentiation_variable 写 not_found，freshness_risk 明确标记“题材新鲜度风险”。这不是要求使用新题材，而是避免旧梗、旧走法和旧打脸方式同时出现。
作品：${bookId}。自然阶段必须从第一章连续覆盖到最后一章，不重叠、不遗漏，不套固定幕式。
普通关键章基础预算为 ${baseBudget} 章，前三章不占预算；真正不可替代且不重复的新机制最多额外溢出 ${overflowLimit} 章。focus_candidate_chapter_ids 应提供不少于基础预算的高价值候选；最终名单由本地程序按阶段、知识域、案例类型、证据完整度和机制去重确定，不得缩减既有精拆规模。
不得重新解释每一章，也不得生成 Deep 章节卡。候选理由只能引用轻量索引和语义单元中的事实。
仲裁输入是对完整本地产物的确定性压缩视图，不代表删除或覆盖本地事实。semantic_units 中每项的 r 是章节范围、e 是批次因果链、s 是结构功能；chapter_indexes 中每项的 i 是本地序号、id 是稳定章节身份、t 是标题、c 是关键选择、r 是直接结果、m 是 knowledge_domain:case_kind 标签。压缩视图仍必须覆盖全部章节和全部语义批次；不得凭空补事实或把缺失字段猜成事实。
语义单元压缩视图：${JSON.stringify(semanticUnits)}
轻量章节索引压缩视图：${JSON.stringify(chapterIndexes)}`;
}
