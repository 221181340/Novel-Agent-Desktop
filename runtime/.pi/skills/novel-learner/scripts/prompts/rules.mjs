import { RULE_RELATIONS, RULE_STATUSES } from "../constants.mjs";
import {
	AGGREGATION_REQUIREMENTS,
	artifactContract,
	FORBIDDEN_FORMAL_KNOWLEDGE,
	GLOBAL_REQUIREMENTS,
	responseContract,
} from "../requirements.mjs";
import { JSON_ONLY } from "./common.mjs";

export function aggregateRulesPrompt({
	category,
	observationSchema,
	observations,
	evidenceSchema,
	evidence,
	currentRules,
	ruleVersions,
	ruleHistory,
	ruleEvidence,
	categoryContext,
}) {
	return `比较同一 primary_category 的累计小说证据，提出跨书规则演化方案。${JSON_ONLY}
模型只提出方案；程序负责版本、引用、状态、谱系、唯一性和事务校验。

类别：${category}
分类层级与本批作品分布：${JSON.stringify(categoryContext)}
本次输入是从第 1 本到当前五本里程碑的全部高价值单书观察，以及这些观察显式引用的全部可追溯证据定位符。程序已经对全量规范证据完成追溯性预检；当前确定性视图保留了每条观察、其核心比较字段和全部证据引用。为避免重复文本，观察与证据使用下方字段顺序固定的元组；不得把数组位置混作字段。不得偏重新一批五本，不得按学习顺序、频率或多数投票直接决定规则。

全局要求：
${GLOBAL_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

跨书比较要求：
${AGGREGATION_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

演化动作只允许：${RULE_RELATIONS.join("、")}。
状态只允许：${RULE_STATUSES.join("、")}。

动作约束：
- support：只给现有规则增加真实证据；proposed_rules 必须为空。
- extend：同一 concept_id 生成连续下一版；supersedes 必须指向当前版本。
- challenge：只增加挑战、失败或边界证据；不得自动废弃；proposed_rules 必须为空。
- split：至少生成两个新 concept_id 的 V1；每条 split_from 必须指向同一真实来源版本，适用条件必须可区分。
- merge：至少引用两个真实当前版本；生成一个新 concept_id 的 V1，merged_from 必须完整列出来源。
- deprecate：只在有多本独立负面证据时提出；proposed_rules 必须为空。
- new：生成全新 concept_id 的 V1，不得引用来源规则。
- 证据不足时不要强选结论，写入 unresolved_conflicts 或 knowledge_gaps。
- 新增、extend、split、merge 的 active 规则必须使用至少五本独立小说的可追溯机制案例。
- proposed_rules.category_tags 必须表达真实适用范围：始终包含主分类；若五本支持证据共同属于同一辅助分支，必须同时包含该分支；只有支持证据没有共同分支时才允许发布为主分类规则。
- 标签只参与检索和条件描述，不得单独作为五本里程碑分类或扩大规则范围。
- evidence.case_id 必须来自下方累计机制证据，不得发明 case_id 或来源规则。evidence_id 是纯技术临时标识，程序会在提交前按事务顺序重写为全局唯一 ID；不得让事实判断依赖其字面值。

禁止进入正式知识：
${FORBIDDEN_FORMAL_KNOWLEDGE.map((item) => `- ${item}`).join("\n")}

${artifactContract("rule_version")}

以下两个产物由程序根据通过校验的方案生成，模型不得直接编造：
${artifactContract("master_rule")}

${artifactContract("rule_history")}

${artifactContract("rule_evidence")}

${artifactContract("unresolved_conflict")}

${artifactContract("knowledge_gap")}

${responseContract("cross_book_rules")}

当前可检索规则完整视图：
${JSON.stringify(currentRules)}

所有不可变规则版本：
${JSON.stringify(ruleVersions)}

既有规则历史：
${JSON.stringify(ruleHistory)}

既有规则证据关系：
${JSON.stringify(ruleEvidence)}

累计高价值单书观察元组字段：
${JSON.stringify(observationSchema)}

累计高价值单书观察元组：
${JSON.stringify(observations)}

观察显式引用的累计证据定位符元组字段：
${JSON.stringify(evidenceSchema)}

观察显式引用的累计证据定位符元组：
${JSON.stringify(evidence)}`;
}
