import { artifactContract, GLOBAL_REQUIREMENTS, responseContract } from "../requirements.mjs";
import { KNOWLEDGE_DOMAINS, MECHANISM_CASE_KINDS } from "../constants.mjs";
import { JSON_ONLY, sourceBlock } from "./common.mjs";

const SEMANTIC_ENUM_GUARD = `枚举字段最后核对：knowledge_domain 与 case_kind 是两个完全独立的字段。knowledge_domain 只能从 ${KNOWLEDGE_DOMAINS.join("、")} 中选择；case_kind 只能从 ${MECHANISM_CASE_KINDS.join("、")} 中选择。reversal、foreshadowing、emotion 等是 knowledge_domain 值，绝不能作为 case_kind 值；case_kind 绝不能复制 knowledge_domain。若某条证据属于 reversal 领域，必须写成例如 {"knowledge_domain":"reversal","case_kind":"success"} 或 {"knowledge_domain":"reversal","case_kind":"challenge"}，再根据证据实际性质在五个 case_kind 中选择。提交前逐项检查所有 focus_tags，发现 case_kind 为 reversal、foreshadowing、emotion 或任一知识域值时必须改正。`;

const SEMANTIC_STRUCTURE_GUARD = `顶层结构闭合核对：输出对象必须严格套用以下层级模板（省略号仅代表该对象已有字段，不得输出省略号）：
{
  "semantic_unit": { ... },
  "rolling_state": {
    ...,
    "irreversible_events": [ ... ]
  },
  "chapter_indexes": [ ... ]
}
rolling_state 的最后字段是 irreversible_events；写完该数组后必须先立即输出 rolling_state 的闭合括号，再输出逗号和顶层键 chapter_indexes。结构片段必须等价于 ..."irreversible_events":[...]},"chapter_indexes":[...]...，不能把 chapter_indexes 写进 rolling_state。chapter_indexes 数组闭合后还必须再输出唯一最外层对象的闭合括号。顶层最终只能有 semantic_unit、rolling_state、chapter_indexes 三个键；三个键不得互相嵌套，不能把 chapter_indexes 写成 rolling_state 的字段。`;

export function semanticUnitPrompt({ bookId, chapters, previousState }) {
	const expectedChapterIds = chapters.map((chapter) => chapter.chapter_id);
	return `${JSON_ONLY}
全局需求真源：
${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

${artifactContract("semantic_unit")}

${artifactContract("rolling_state")}

${artifactContract("chapter_index")}

${responseContract("semantic_unit")}

任务：执行中文小说全书顺序语义学习。
作品：${bookId}。完整阅读本批正文。上一批状态只用于连续性核对，事实仍以本批正文为准。本层不发布规则。
最终 JSON 必须同时包含且只能包含 semantic_unit、rolling_state、chapter_indexes 三个顶层键；chapter_indexes 数量必须严格等于本批输入章节数。缺少任一顶层键或任一章节索引都属于失败，输出前必须核对。
在同一次阅读中为每个输入章节生成且只生成一条 chapter_indexes 轻量索引，严格按输入顺序，不得遗漏、合并或拆分。轻量索引只保存仲裁所需的事实增量，不能扩写成 Deep 章节卡；后续普通章节不会再次读取原文。
保持完整事实覆盖但压缩重复表达：每个文本字段只写一个简洁句子，每章 focus_tags 只保留 1 至 3 个证据最强且不重复的标签，rolling_state 只保留批次结束时仍成立的当前事实；同一事实不得在 semantic_unit、rolling_state 和 chapter_indexes 中反复扩写。完整 JSON 尽量控制在 14000 个字符以内，绝不能为扩写细节而截断任一数组或外层对象。
chapter_id 是本地稳定身份；chapter_index 是 chapter_id 数字后缀对应的内部连续序号，不是原书标题中可能跳号的印刷章号。
顶层结构必须严格保持为 {"semantic_unit":{...},"rolling_state":{...},"chapter_indexes":[...]}：semantic_unit 对象必须先完整闭合，随后才允许出现 rolling_state；rolling_state 对象必须完整闭合，随后才允许出现 chapter_indexes；chapter_indexes 数组闭合后再闭合唯一的最外层对象。三个顶层键不得互相嵌套，不得遗漏任何一个闭合括号。
chapter_indexes[].focus_tags[] 必须隔离两个枚举：knowledge_domain 表示机制所属知识域，只能严格使用以下 17 个值：${KNOWLEDGE_DOMAINS.join("、")}；case_kind 表示该机制在本章证据中的性质，只能严格使用 success、failure、challenge、boundary、revision 之一。semantic_unit.identity_power_changes、resource_changes、risk_changes 等字段名不是 knowledge_domain，禁止把它们改写成 identity_power、resource、risk 等新枚举；identity_power 不是合法知识域。reversal、foreshadowing、emotion 等知识域绝对不能写入 case_kind。输出前逐项检查所有 focus_tags，发现枚举串位必须改正。
上一批连续状态：${JSON.stringify(previousState ?? {})}
本批正文：
${sourceBlock(chapters)}

${SEMANTIC_ENUM_GUARD}

${SEMANTIC_STRUCTURE_GUARD}

最后一次结构检查只看括号层级：在输出 "chapter_indexes" 之前，最近一个尚未闭合的对象必须是顶层对象，不能是 rolling_state；在输出完 chapter_indexes 数组后，必须再闭合顶层对象。若你已经写出 "irreversible_events":[...]，下一段必须是 },"chapter_indexes":[...]，不能是 ,"chapter_indexes":[...]。

本批次章节边界是硬约束：本次输入章节的唯一、完整、固定顺序为 ${JSON.stringify(expectedChapterIds)}。chapter_indexes 必须恰好输出这组 chapter_id，各输出一次且严格按此顺序；不得补入下一批、上一批或任何未列出的章节，即使根据情节推断它们已经出现也不得输出。`;
}
