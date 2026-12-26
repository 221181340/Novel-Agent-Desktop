export type RuleDomain = "short" | "long" | "shared";
export type RuleKind = "prompt" | "skill" | "workflow" | "reference";

export interface RuleFile {
  path: string;
  title: string;
  domain: RuleDomain;
  kind: RuleKind;
}

export interface RuleDocument extends RuleFile {
  content: string;
  revision: string;
  modifiedAt: string;
  absolutePath: string;
}

export interface RuleHistoryEntry {
  id: string;
  savedAt: string;
}

export const RULE_DOMAIN_LABELS: Record<RuleDomain, string> = { short: "短篇", long: "长篇", shared: "通用" };
export const RULE_KIND_LABELS: Record<RuleKind, string> = { prompt: "提示词", skill: "Skill", workflow: "创作流程", reference: "参考规则" };
