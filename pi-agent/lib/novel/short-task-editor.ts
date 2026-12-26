import { ShortTaskValidationError } from "./short-task-validators.ts";
import { compareShortNarrativeExperience } from "./short-reader-experience.ts";
import { reviewShortStorySemantics, type ShortSemanticContractView } from "./short-semantic-review.ts";

export interface ShortTaskEditorReview {
  reviewText: string;
  blockingRisks: Array<{ kind: "source" | "continuity" | "user-constraint" | "copying" | "reader-experience"; description: string; evidence: string; repairRoute?: "local" | "plan" }>;
  advisory: string[];
}

export function normalizeShortTaskEditorReview(value: unknown, draft: string): ShortTaskEditorReview | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ShortTaskValidationError("INVALID_EDITOR_REVIEW", "独立审稿结果无效");
  const result = value as Record<string, unknown>;
  if (typeof result.reviewText !== "string" || !result.reviewText.trim() || result.reviewText.length > 20_000
    || !Array.isArray(result.blockingRisks) || result.blockingRisks.length > 50
    || !Array.isArray(result.advisory) || result.advisory.length > 50
    || result.advisory.some(item => typeof item !== "string" || !item.trim())) throw new ShortTaskValidationError("INVALID_EDITOR_REVIEW", "独立审稿诊断缺失或格式无效");
  const blockingRisks = result.blockingRisks.map((item): ShortTaskEditorReview["blockingRisks"][number] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new ShortTaskValidationError("INVALID_EDITOR_REVIEW", "审稿阻断项无效");
    const risk = item as Record<string, unknown>;
    if ((risk.kind !== "source" && risk.kind !== "continuity" && risk.kind !== "user-constraint" && risk.kind !== "copying" && risk.kind !== "reader-experience")
      || typeof risk.description !== "string" || !risk.description.trim() || typeof risk.evidence !== "string"
      || !risk.evidence.trim() || !draft.includes(risk.evidence)) throw new ShortTaskValidationError("INVALID_EDITOR_EVIDENCE", "审稿阻断证据必须逐字来自当前正文的连续片段");
    if (risk.repairRoute !== undefined && risk.repairRoute !== "local" && risk.repairRoute !== "plan") throw new ShortTaskValidationError("INVALID_EDITOR_REVIEW", "审稿修复路径无效");
    return { kind: risk.kind, description: risk.description, evidence: risk.evidence, ...(risk.repairRoute ? { repairRoute: risk.repairRoute } : {}) };
  });
  return { reviewText: result.reviewText, blockingRisks, advisory: result.advisory as string[] };
}

export const SHORT_TASK_EDITOR_OUTPUT = "在原有审查字段之外，必须同时返回 editorReview:{reviewText,blockingRisks:[{kind,description,evidence,repairRoute}],advisory:[]}。按独立短篇Editor职责检查当前完整稿的事实、因果、人物表达、情绪感染力、节奏和已确认要求。blockingRisks.kind 只允许 source、continuity、user-constraint、copying、reader-experience；evidence 必须逐字复制当前稿的一个连续片段，不拼接、不加省略号。明确影响阅读的重复交锋、情绪被总结替代、冲突停滞或事务流程挤占主要情节，列 reader-experience，说明具体场景、重复功能及对人物选择和阅读期待的影响，不以词频、对白比例或题材本身定罪。每个阻断项 repairRoute 为 local（已确认计划内可局部修复）或 plan（必须改变已确认事件、设定、结局或方向）；不要用局部润色冒充计划修复。reviewText 说明实际阅读效果，对提示信号给出采纳或排除理由；没有提示信号仍需独立判断。普通措辞和文学建议写入字符串数组 advisory，不为零建议反复润色。续写沿用授权原文的人物和设定不等于抄袭外部学习案例；仿写仍须检查参考样文的实体、表达、事件链和场景顺序。只诊断，不改稿，不代替用户确认。";

export function shortEditorDiagnosticInput(sourceText: string, draftText: string, contract: ShortSemanticContractView): string {
  return [
    "以下是待核实的程序提示，可能误报或漏报，不是审稿结论。即使提示为 high 也不能直接阻断或要求修改。对照完整正文和本篇要求判断，调查、材料或手续可以是合理情节；关键是场景是否产生新的选择、回应和后果。",
    "<advisory_diagnostics>",
    JSON.stringify({ readerExperience: compareShortNarrativeExperience(sourceText, draftText), semanticReview: reviewShortStorySemantics({ contract, draftText }) }),
    "</advisory_diagnostics>",
  ].join("\n");
}
