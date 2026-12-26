import {
	artifactContract,
	FORBIDDEN_FORMAL_KNOWLEDGE,
	GLOBAL_REQUIREMENTS,
	responseContract,
} from "../requirements.mjs";
import { JSON_ONLY } from "./common.mjs";

function truthHeader() {
	return `全局需求真源：
${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

禁止进入正式知识：
${FORBIDDEN_FORMAL_KNOWLEDGE.map((item) => `- ${item}`).join("\n")}`;
}

export function structureExperienceSynthesisPrompt(context) {
	return `执行综合A：全书结构与读者体验。${JSON_ONLY}
本任务只调用一次。引用已有阶段、关键章和前三章证据，不在多个子任务中换一种说法重复总结。

${truthHeader()}

${artifactContract("book_synthesis")}

${responseContract("synthesis_structure_experience")}
输出全书核心创意、读者承诺、故事发动机、自然阶段、主线因果、人物弧、关系弧、节奏、读者情绪曲线、阶段兑现、主要反转伏笔和结构缺陷。人物与关系结论必须落到选择、现实代价和状态变化；正文声音只使用关键章与前三章精拆证据，不对普通章节做第二轮分析。
	来源是完整单书产物的综合证据视图；完整语义、章节、关键章、开篇和机制文件仍保存在本书目录，不能因为视图压缩而补写或删改事实：${JSON.stringify(context)}`;
}

export function knowledgeCompilationPrompt(context) {
	const canonicalCaseIds = (context.mechanism_evidence ?? []).map((record) => record.case_id);
	context = {
		...context,
		canonical_case_id_guard: {
			rule: "Hard validation: every value in supporting_case_ids, challenge_case_ids, failure_case_ids, and boundary_case_ids must be copied character-for-character from canonical_case_ids_json.",
			workflow: [
				"Select evidence rows by mechanism and knowledge domain first.",
				"Copy the case_id field from the selected row; do not type or normalize it.",
				"The prefixes ME-, ME-0686-, and NOVEL-0686FA1C6AAB- are opaque parts of the token. Never add, remove, or substitute any prefix.",
				"Before returning JSON, scan every case ID and require exact membership in canonical_case_ids_json.",
			],
			final_check: "Never derive an ID from a chapter number, scene number, domain, book_id, or a similar-looking ID in the source context. If an ID is not an exact member, replace it with an exact member that genuinely supports the observation or omit the observation.",
			output_limit: "Generate only 3 to 6 high-value observations; do not create extra observations for coverage.",
			canonical_case_ids: canonicalCaseIds,
		},
	};
	return `执行综合B：单书知识编译。${JSON_ONLY}
一本书不得发布正式跨书规则。本任务只调用一次，只对本书存在真实高价值机制证据的知识域生成观察，不执行17个知识域逐项覆盖，不为覆盖率生成观察或知识缺口。

${truthHeader()}

${artifactContract("single_book_observation")}

${artifactContract("knowledge_gap")}

${responseContract("synthesis_knowledge_compilation")}
mechanism_evidence.jsonl 已由关键章精拆和前三章专项写入唯一知识真源，本任务不得改写、复述或复制机制证据。只编译尚未存在、且由至少两个可追溯 case_id 支持的单书观察。
学习阶段不得主动制造知识缺口，因此 knowledge_gaps 必须为空数组。知识缺口只允许由五书跨书编译器在确实缺少必要证据时，或由写作 Skill 实际检索时生成。
supporting_case_ids、challenge_case_ids、failure_case_ids、boundary_case_ids 只能逐字引用下列 canonical case_id；不得根据章节号、场景号或机制名称自造 ID，不得引用列表之外的 ID：
${canonicalCaseIds.join("、")}
canonical_case_ids_json（只能逐字复制，禁止改前缀、补 book_id 或按章节重新生成）：${JSON.stringify(canonicalCaseIds)}
来源：${JSON.stringify(context)}`;
}
