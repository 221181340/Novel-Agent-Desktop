import { artifactContract, RETRIEVAL_SELECTION_REQUIREMENTS } from "../requirements.mjs";
import { JSON_ONLY } from "./common.mjs";

export function knowledgeSelectionPrompt({ request, candidates }) {
	return `为写作 Skill 语义复核粗召回结果。${JSON_ONLY}
只选择职责、任务、成立条件、阶段、关系阶段、场景任务、写作问题、读者效果、主分类、辅助分类和标签均匹配的少量知识；不得因为可能有帮助而全选。
当 request.strong_emotion 为 true 时，再按 request.emotional_dimensions 提高情绪债、私人触点、牺牲背叛反差、关系伤口、羞辱/后悔兑现、狗血升级、内外落差、情绪载体和情绪选择的相关性；不得因此增加选择数量或塞入无关知识。
在相关性成立的前提下，优先让结果同时包含正式规则、单书观察、成功机制案例、失败/挑战/边界/修订案例，并尽量来自不同作品。某类没有相关候选时不得硬凑。

最终知识选择条件真源：
${RETRIEVAL_SELECTION_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

${artifactContract("knowledge_selection")}

只有当前写作任务确实缺少必要规则、案例、失败边界或验收问题时才输出 knowledge_gaps；trigger 必须为 skill_retrieval，并绑定 requesting_skill 与当前 request_context。不得为了知识域覆盖率生成缺口。

只输出符合真源的 knowledge_selection 对象，不增加外层包装。
请求：${JSON.stringify(request)}
候选：${JSON.stringify(candidates)}`;
}
