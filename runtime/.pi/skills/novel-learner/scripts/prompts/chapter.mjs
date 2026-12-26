import { artifactContract, domainContract, GLOBAL_REQUIREMENTS, responseContract } from "../requirements.mjs";
import { JSON_ONLY, sourceBlock } from "./common.mjs";

export function chapterCardsPrompt({ bookId, chapters, semanticState }) {
	return `${JSON_ONLY}
全局需求真源：
${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

${artifactContract("chapter_card")}

关联知识域真源：
${domainContract(["chapter", "scene", "conflict", "information_gap", "reversal", "foreshadowing", "emotion"])}

${responseContract("chapter_cards")}
cards 数组必须与输入章节一一对应，每项严格符合 chapter_card 真源。
mechanism_case_decisions 每章至少一项：publish_case=true 只表示“进入全书候选仲裁”，不表示已经取得精拆资格；publish_case=false 表示已经判断但没有可追溯候选。case_kind 无论 publish_case 为 true 或 false 都必须严格使用 success、failure、challenge、boundary、revision 之一；false 时填写本章被评估机制最接近的类型，绝对不得填写 none、not_selected、do_not_publish 或中文值。只有存在明确的成功、失败、挑战、边界或修订价值时才能设为 true；不得为覆盖率凑候选。全书仲裁会按有效字数预算、自然阶段覆盖、证据完整度和机制去重决定最终精拆章节。
mechanism_case_decisions[].knowledge_domain 必须严格使用 story_architecture、character、relationship、stage_volume、chapter、scene、conflict、information_gap、reversal、foreshadowing、emotion、prose_expression、character_voice、human_texture、pacing、failure_revision、continuity 之一。success、failure、challenge、boundary、revision 只属于 case_kind，绝对不能写入 knowledge_domain；发现二者串位时必须在输出前自行改正。
worldbuilding、world_rules、setting、plot、dialogue 都不是合法 knowledge_domain，绝对不得作为占位值输出。涉及世界设定时：学习规则一致性、当前事实状态或连续性风险使用 continuity；设定直接构成核心矛盾、读者承诺或故事发动机时使用 story_architecture；两者都不成立时不要新增该条 decision。publish_case=false 也不能输出非法 knowledge_domain，reason 中声明“该值不合法”不能使非法值合法。输出前逐项核对 knowledge_domain 是否精确属于上述 17 个值；不属于时必须改为语义匹配的合法值或删除该条，但每章仍至少保留一条合法 decision。

紧凑输出纪律：所有字段必须保留，但每个字符串只写一个可核对事实或判断，通常使用 5 至 45 个汉字；数组通常保留 1 至 3 个真正不同的增量。相同的选择、代价或状态变化不得换词复制到多个字段。scene_order 和 compressed_scene_chain 只保留改变局面的压缩链。单卡目标为 2500 至 3500 个 JSON 字符；章节确有多条独立状态变化时可以超过，但不得用剧情复述填充。

任务：生成全章节 Deep 因果卡。
作品：${bookId}。每个章节区块必须且只能生成一张卡，不得遗漏。普通章节只保留压缩场景链，禁止逐动作复述。
连续语义状态：${JSON.stringify(semanticState ?? {})}
章节正文：
${sourceBlock(chapters)}`;
}
