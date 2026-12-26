import { WRITING_SKILLS } from "../constants.mjs";
import { artifactContract, domainContract, GLOBAL_REQUIREMENTS, responseContract } from "../requirements.mjs";
import { JSON_ONLY as BASE_JSON_ONLY, sourceBlock } from "./common.mjs";

export function focusChapterPrompt({ bookId, chapters, chapterIndexes, categoryTags = [] }) {
	const strictJsonGuard = `STRICT JSON FORMAT GUARD:
- Return exactly one JSON object and nothing else; no Markdown fences, comments, or explanatory text.
- Use double quotes for every key and string value. Do not use trailing commas before } or ].
- Do not emit single quotes, JavaScript values such as undefined or NaN, or placeholder syntax outside JSON strings.
- Before sending, validate the complete response with a strict JSON.parse-equivalent check; repair formatting internally without changing facts.`;
	const JSON_ONLY = `${BASE_JSON_ONLY}\n\n${strictJsonGuard}`;
	return `对全书候选仲裁最终选中的关键章节重新读取完整原文，在同一次分析中完成逐场景精拆和机制证据。${JSON_ONLY}

全局需求真源：
${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

${artifactContract("focus_chapter_card")}

${artifactContract("focus_scene_card")}

${artifactContract("mechanism_evidence")}

关联知识域真源：
${domainContract(["chapter", "scene", "conflict", "information_gap", "reversal", "foreshadowing", "emotion", "prose_expression", "character_voice", "human_texture", "failure_revision"])}

target_skills 只能使用以下当前项目真实 Skill ID：${Object.keys(WRITING_SKILLS).join("、")}。
严禁输出任何不在上述列表中的旧 Skill、虚构 Skill 或别名；特别禁止 novel-scene-planner。场景相关知识只能路由到 novel-chapter-planner、novel-prose-writer、novel-editor 或 novel-reviser（按实际职责选择）。
${responseContract("focus_learning")}
每个输入章节恰好一张 focus_chapter_card，并至少一张 focus_scene_card。mechanism_evidence 只发布达到质量门槛的成功、失败、挑战、边界或修订案例；没有足够价值时允许零条。知识缺口不在本阶段生成。场景卡和机制证据不得重复复述同一剧情。
章节总卡必须识别本章最重要的私人情绪触点：当前事件为何偏偏刺痛这个人物，调用了过去哪次付出、承诺、亏欠、牺牲、羞辱、欲望、依赖、恐惧或遗憾；区分表面反应与真正被击中的地方，并判断触动是否改变说话、行动、判断、选择、关系边界或承担代价的方式。不要因此要求大段心理描写，重点是“事件如何击中人物”。若只有哭、怒、冷笑、发抖或脸色变化，没有私人意义和选择变化，external_emotion_only 必须为 true，并在 failure_or_boundary_risks 加入 external_emotion_only。
逐场景额外判断 personal_meaning、emotional_debt、inner_outer_gap、emotion_driven_choice。普通非情绪场景可据实写 not_applicable；只有外部反应而无私人意义、也不影响行动的场景，不得认定为高价值情绪场景。
涉及强情绪、背叛、复仇、追妻、关系决裂、爽点或虐点的机制证据，必须按“外部刺激→私人旧账被击中→短促内在触动→行动改变→现实代价→情绪兑现”填写情绪机制字段。若涉及狗血，dogblood_assessment 必须区分由高价值付出、极端背叛/剥夺、前后反差、现实损失、关系撕裂、读者预期和最终结算形成的有效机制，与无原因出轨、反派降智、连续辱骂、凭空加坏人、不断加马甲、无前置付出的惨、无现实代价的背叛或强行巧合。
重点章节必须小幅增加钩子机制学习，不建立独立钩子流程。hook_mechanisms 逐项标明 opening、scene、chapter_end 或 stage，并分析：本钩子提前兑现复仇、追妻、重生、豪门、悬疑、甜宠等哪项题材承诺；核心刺激是背叛、反差、羞辱、秘密、危险、欲望、异常、损失、关系越界、身份错位或其他具体刺激；此前建立了什么信息、关系或规则；哪里违反正常预期；人物为何会按其人设作出这个反应；该反应如何升级行动；读者此刻最想知道什么；何时以什么事件兑现并怎样产生下一轮期待；以及钩子可能因何失效。
好钩子不是一句炸裂台词，而是“题材期待＋反常事件＋符合人设的人物反应＋新的未完成问题”。钩子必须具体、可视、与关系或现实后果相连；普通日常、背景介绍、常规离婚、普通争吵、只提高语言强度或只宣布出事，不能仅凭后文精彩被认定为有效钩子。复仇、追妻、背叛类章节优先判断是否让读者亲眼看见关系为何不可挽回，而不是只收到作者结论。
每张重点章节卡至少分析一个真实有效钩子或明显失效的钩子机会；每张场景卡据实填写 hook_analysis，无钩子时使用不适用默认值。兑现位置不在本次完整原文或已验证索引中时，不得猜测具体章节，必须写明证据边界和可验证的兑现条件。钩子相关 mechanism_evidence 将 hook_mechanism_applicable 设为 true 并完整填写 hook_* 字段；非钩子证据保持 false、空数组和 not_applicable。发布钩子证据时必须同时说明成功信号、失效边界、可替换变量和反抄袭约束。
机制证据按真实跨度定位：单场景用 single_scene；同章多场景用 multi_scene 并列出全部 scene_ids；整章结构用 chapter；跨输入章节用 cross_chapter。scene_id 必须等于 anchor_scene_id，且锚点必须是本次 focus_scene_cards 中的一个真实 scene_id；不得把 S01-S03、S01+S03 或“某场结尾”写进单值 scene_id。

作品：${bookId}。作品分类：${categoryTags.join("、") || "未分类"}。前三章由更高等级专项处理，本任务只处理全书候选仲裁最终选中的章节。不得把动作数量或剧情复述长度当作精拆深度。
轻量章节索引：${JSON.stringify(chapterIndexes)}
关键章节完整原文：
${sourceBlock(chapters)}`;
}
