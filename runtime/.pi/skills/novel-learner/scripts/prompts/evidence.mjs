import {
	artifactContract,
	domainContract,
	FORBIDDEN_FORMAL_KNOWLEDGE,
	GLOBAL_REQUIREMENTS,
	KNOWLEDGE_REQUIREMENTS,
	responseContract,
} from "../requirements.mjs";
import { WRITING_SKILLS } from "../constants.mjs";
import { JSON_ONLY, sourceBlock } from "./common.mjs";

export function mechanismEvidencePrompt({ bookId, chapters, chapterCards, focus = "all" }) {
	return `${JSON_ONLY}
全局需求真源：
${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

${artifactContract("mechanism_evidence")}

${artifactContract("knowledge_gap")}

全部知识域真源：
${domainContract(Object.keys(KNOWLEDGE_REQUIREMENTS))}

禁止进入正式知识：
${FORBIDDEN_FORMAL_KNOWLEDGE.map((item) => `- ${item}`).join("\n")}

target_skills 只能使用：${Object.keys(WRITING_SKILLS).join("、")}。
${responseContract("mechanism_evidence")}
evidence 每项严格符合 mechanism_evidence，knowledge_gaps 每项严格符合 knowledge_gap。
任务：从具体章节或场景提取可迁移机制证据。
涉及强情绪、背叛、复仇、追妻、关系决裂、爽点或虐点时，额外提取具体刺激、私人意义、前置情绪债、过去现在反差、真实内在击中点、可见反应、击中后的选择、现实代价、读者回报和兑现位置；学习情绪如何改变行动，不学习心理描写篇幅。普通案例将 emotion_mechanism_applicable 与 dogblood_assessment.applicable 设为 false，十个情绪文本字段统一写 not_applicable，emotional_dimensions 与 dogblood_assessment 的数组字段留空。
狗血案例必须判断冲击是否来自真实付出、精准背叛、现实损失、关系撕裂和延迟兑现，并说明人物智力与既有动机为何仍成立。无原因出轨、反派突然变蠢、连续辱骂、单纯提高音量、凭空出现更坏的人、不断增加隐藏马甲、没有前置付出的惨、没有现实代价的背叛或强行巧合，只能作为 failure、challenge、boundary 或 revision，不能当成功狗血机制。
作品：${bookId}；范围：${focus}。每章允许零条或多条；先判断价值，再 publish 或 do_not_publish，不为覆盖率凑案例。
章节卡：${JSON.stringify(chapterCards)}
正文：
${sourceBlock(chapters)}`;
}

export function observationPrompt({ bookId, domain, domains = undefined, evidence, synthesis }) {
	const selectedDomains = domains ?? [domain];
	return `${JSON_ONLY}
一本书不得发布跨书规则。对每个指定知识域，只总结本书内重复出现且有明确案例证据的机制；证据不足时不得凑观察，必须输出对应 knowledge_gap。每个指定知识域必须至少出现在 observations 或 knowledge_gaps 之一。

知识域真源：
${domainContract(selectedDomains)}

单书观察真源：
${artifactContract("single_book_observation")}

知识缺口真源：
${artifactContract("knowledge_gap")}

${responseContract("observation_group")}
作品：${bookId}。指定知识域：${selectedDomains.join("、")}。
证据：${JSON.stringify(evidence)}
单书综合：${JSON.stringify(synthesis)}`;
}
