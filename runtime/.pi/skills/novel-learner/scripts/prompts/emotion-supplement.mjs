import { responseContract } from "../requirements.mjs";
import { JSON_ONLY, sourceBlock } from "./common.mjs";

const PRINCIPLES = `这是既有学习产物的增量补充，不是重新学习。
- 只分析情绪债、私人触点、前后反差、情绪导致的选择与代价、狗血有效性和旧梗差异化。
- 不改写、不纠正、不复述既有结构、分类、重点章选择、场景划分、机制结论或规则。
- 不增加大段心理分析；判断事件为何偏偏击中人物，以及击中后行动如何改变。
- 没有情绪机制时明确使用 false、not_applicable 和空数组，不得凑强情绪。
- 有效狗血来自真实付出、精准背叛或剥夺、前后反差、现实损失、关系撕裂、读者期待和最终结算；降智、连续辱骂、无代价背叛和强行巧合只能记入 invalid_shortcuts。
- 所有 patch 只能使用输入中已有的 chapter_id、scene_id 或 case_id。`;

export function emotionSupplementPrompt({ bookId, mode, context, chapters = [] }) {
	return `${JSON_ONLY}
${PRINCIPLES}

${responseContract("emotion_supplement")}

作品：${bookId}
补充模式：${mode}
已有产物：${JSON.stringify(context)}
${chapters.length > 0 ? `仅供本次补充核对的既有相关章节原文：\n${sourceBlock(chapters)}` : "本模式不重新读取全书原文，只依据已经完成的全书学习产物补充作品层字段。"}

输出要求：
- mode=story 时只填写 story_patch，其他三个 patch 数组必须为空。
- mode=focus 时 story_patch 全部使用 not_applicable/空数组；对每个输入重点章、重点场景和待补机制证据各返回一条 patch。
- mode=evidence 时 story_patch 全部使用 not_applicable/空数组，重点章与重点场景数组为空，只对每个待补 case_id 返回一条机制证据 patch。
- external_emotion_only 仅在只有哭、怒、冷笑、发抖、脸色变化等外部反应，且没有私人意义和选择变化时为 true。
- emotional_dimensions 只能使用 emotional_debt、personal_trigger、sacrifice_betrayal_contrast、relationship_wound、humiliation_payoff、regret_payoff、dogblood_escalation、inner_outer_conflict、emotional_carrier、emotional_choice。`;
}
