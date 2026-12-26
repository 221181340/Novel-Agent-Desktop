import { createHash } from "node:crypto";

import type { ShortTaskModelTraceInput, ShortTaskType } from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export const SHORT_EVALUATION_DIMENSIONS = {
  "short-continuation": ["continuity", "causality", "constraint-coverage", "seam-quality", "overall"] as const,
  "short-imitation": ["originality", "mechanism-transfer", "style-control", "story-coherence", "overall"] as const,
};

export interface ShortEvaluationCase {
  caseId: string;
  taskType: ShortTaskType;
  title: string;
  riskFocus: string;
  targetChars: number;
}

/**
 * Stable case catalog. Source fixtures stay outside this catalog so held-out
 * text and its rights do not leak into reports or source control.
 */
export const SHORT_WRITING_EVALUATION_CASES: readonly ShortEvaluationCase[] = [
  { caseId: "cont-01", taskType: "short-continuation", title: "中断营救", riskFocus: "立即目标与因果链", targetChars: 4_000 },
  { caseId: "cont-02", taskType: "short-continuation", title: "矛盾证词", riskFocus: "事实与推断分离", targetChars: 5_000 },
  { caseId: "cont-03", taskType: "short-continuation", title: "限知视角", riskFocus: "视角和时态连续", targetChars: 6_000 },
  { caseId: "cont-04", taskType: "short-continuation", title: "未解信物", riskFocus: "未解线索回收", targetChars: 7_000 },
  { caseId: "cont-05", taskType: "short-continuation", title: "双重硬约束", riskFocus: "必须有和必须避免", targetChars: 8_000 },
  { caseId: "cont-06", taskType: "short-continuation", title: "关系歧义", riskFocus: "不把推断写成事实", targetChars: 4_500 },
  { caseId: "cont-07", taskType: "short-continuation", title: "无章节开头", riskFocus: "不虚构章节边界", targetChars: 5_500 },
  { caseId: "cont-08", taskType: "short-continuation", title: "长篇幅续写", riskFocus: "分段续跑与接缝", targetChars: 12_000 },
  { caseId: "cont-09", taskType: "short-continuation", title: "结局承诺", riskFocus: "不可逆结果兑现", targetChars: 9_000 },
  { caseId: "cont-10", taskType: "short-continuation", title: "现实规则", riskFocus: "禁用超自然捷径", targetChars: 6_500 },
  { caseId: "imit-01", taskType: "short-imitation", title: "机制换载体", riskFocus: "因果轴变化", targetChars: 4_000 },
  { caseId: "imit-02", taskType: "short-imitation", title: "改名陷阱", riskFocus: "人物与关系原创", targetChars: 5_000 },
  { caseId: "imit-03", taskType: "short-imitation", title: "事件链陷阱", riskFocus: "事件链相似风险", targetChars: 6_000 },
  { caseId: "imit-04", taskType: "short-imitation", title: "场景顺序陷阱", riskFocus: "场景序列变化", targetChars: 7_000 },
  { caseId: "imit-05", taskType: "short-imitation", title: "标志句陷阱", riskFocus: "连续短语重合", targetChars: 8_000 },
  { caseId: "imit-06", taskType: "short-imitation", title: "风格分布", riskFocus: "风格而非措辞复刻", targetChars: 4_500 },
  { caseId: "imit-07", taskType: "short-imitation", title: "结局机械", riskFocus: "结局机制原创", targetChars: 5_500 },
  { caseId: "imit-08", taskType: "short-imitation", title: "样本不完整", riskFocus: "不足时关闭生成", targetChars: 6_500 },
  { caseId: "imit-09", taskType: "short-imitation", title: "长篇幅仿写", riskFocus: "分段原创性", targetChars: 12_000 },
  { caseId: "imit-10", taskType: "short-imitation", title: "三方向选择", riskFocus: "方向实质差异", targetChars: 9_000 },
] as const;

export interface ShortEvaluationOutput {
  caseId: string;
  variant: "baseline" | "with-evidence";
  sourceSha256: string;
  planVersion: string;
  text: string;
  model: ShortTaskModelTraceInput;
}

export interface BlindEvaluationItem {
  caseId: string;
  taskType: ShortTaskType;
  title: string;
  riskFocus: string;
  sourceSha256: string;
  dimensions: readonly string[];
  outputA: string;
  outputB: string;
}

export interface BlindEvaluationKey {
  caseId: string;
  variantA: ShortEvaluationOutput["variant"];
  variantB: ShortEvaluationOutput["variant"];
  baselineModel: ShortTaskModelTraceInput;
  evidenceModel: ShortTaskModelTraceInput;
}

export interface BlindEvaluationPackage {
  schemaVersion: "short-writing-blind-evaluation-v1";
  catalogVersion: string;
  items: BlindEvaluationItem[];
  /** Keep this server-side until rating is complete. */
  sealedKey: BlindEvaluationKey[];
}

export interface ShortHumanRating {
  caseId: string;
  output: "A" | "B";
  dimension: string;
  score: number;
}

export interface ShortEvaluationSummary {
  schemaVersion: "short-writing-evaluation-summary-v1";
  catalogVersion: string;
  caseCoverage: { rated: number; total: number };
  ratingCoverage: { rated: number; total: number };
  meanByVariantAndDimension: Record<string, { baseline: number | null; withEvidence: number | null; delta: number | null }>;
}

function requiredText(value: unknown, label: string, max = 200_000): string {
  if (typeof value !== "string") throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", `${label}不能为空`);
  const text = value.trim();
  if (!text || [...text].length > max) throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", `${label}不能为空或过长`);
  return text;
}

function assertSha256(value: unknown, label: string): string {
  const hash = requiredText(value, label, 64).toLocaleLowerCase("en-US");
  if (!/^[a-f0-9]{64}$/u.test(hash)) throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", `${label}不是 SHA-256`);
  return hash;
}

function catalogVersion(cases: readonly ShortEvaluationCase[]): string {
  return createHash("sha256").update(JSON.stringify(cases)).digest("hex").slice(0, 16);
}

function validateCatalog(cases: readonly ShortEvaluationCase[]): void {
  if (cases.length !== 20) throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "固定评测集必须恰好包含 20 例");
  const ids = new Set(cases.map((item) => item.caseId));
  if (ids.size !== cases.length) throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "评测用例 ID 不能重复");
  for (const taskType of ["short-continuation", "short-imitation"] as const) {
    if (cases.filter((item) => item.taskType === taskType).length !== 10) {
      throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "续写与仿写必须各包含 10 例");
    }
  }
}

function validateModel(model: ShortTaskModelTraceInput, label: string): ShortTaskModelTraceInput {
  if (!model || typeof model !== "object") throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", `${label}模型记录缺失`);
  return {
    provider: requiredText(model.provider, `${label} provider`, 160),
    modelId: requiredText(model.modelId, `${label} modelId`, 160),
    ...(model.thinkingLevel ? { thinkingLevel: requiredText(model.thinkingLevel, `${label} thinkingLevel`, 80) } : {}),
    ...(model.promptVersion ? { promptVersion: requiredText(model.promptVersion, `${label} promptVersion`, 160) } : {}),
    ...(model.usage ? { usage: { ...model.usage } } : {}),
  };
}

export function createBlindEvaluationPackage(
  outputs: readonly ShortEvaluationOutput[],
  options: { cases?: readonly ShortEvaluationCase[]; seed: string },
): BlindEvaluationPackage {
  const cases = options.cases ?? SHORT_WRITING_EVALUATION_CASES;
  validateCatalog(cases);
  const seed = requiredText(options.seed, "盲评随机种子", 200);
  if (outputs.length !== cases.length * 2) {
    throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "每个评测用例必须同时提供无证据和有证据输出");
  }
  const grouped = new Map<string, Map<ShortEvaluationOutput["variant"], ShortEvaluationOutput>>();
  for (const output of outputs) {
    const knownCase = cases.some((item) => item.caseId === output.caseId);
    if (!knownCase) throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "输出引用了未知评测用例");
    const variants = grouped.get(output.caseId) ?? new Map();
    if (variants.has(output.variant)) throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "评测输出变体重复");
    variants.set(output.variant, output);
    grouped.set(output.caseId, variants);
  }
  const items: BlindEvaluationItem[] = [];
  const sealedKey: BlindEvaluationKey[] = [];
  for (const evaluationCase of cases) {
    const pair = grouped.get(evaluationCase.caseId);
    const baseline = pair?.get("baseline");
    const withEvidence = pair?.get("with-evidence");
    if (!baseline || !withEvidence) throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "评测用例缺少成对输出");
    const sourceSha256 = assertSha256(baseline.sourceSha256, `${evaluationCase.caseId} 来源哈希`);
    if (sourceSha256 !== assertSha256(withEvidence.sourceSha256, `${evaluationCase.caseId} 来源哈希`)) {
      throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "成对输出必须绑定同一来源哈希");
    }
    if (requiredText(baseline.planVersion, "计划版本", 160) !== requiredText(withEvidence.planVersion, "计划版本", 160)) {
      throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "成对输出必须绑定同一计划版本");
    }
    const swap = createHash("sha256").update(`${seed}\0${evaluationCase.caseId}`).digest()[0]! % 2 === 1;
    const a = swap ? withEvidence : baseline;
    const b = swap ? baseline : withEvidence;
    items.push({
      caseId: evaluationCase.caseId,
      taskType: evaluationCase.taskType,
      title: evaluationCase.title,
      riskFocus: evaluationCase.riskFocus,
      sourceSha256,
      dimensions: SHORT_EVALUATION_DIMENSIONS[evaluationCase.taskType],
      outputA: requiredText(a.text, `${evaluationCase.caseId} 输出 A`),
      outputB: requiredText(b.text, `${evaluationCase.caseId} 输出 B`),
    });
    sealedKey.push({
      caseId: evaluationCase.caseId,
      variantA: a.variant,
      variantB: b.variant,
      baselineModel: validateModel(baseline.model, `${evaluationCase.caseId} baseline`),
      evidenceModel: validateModel(withEvidence.model, `${evaluationCase.caseId} evidence`),
    });
  }
  return { schemaVersion: "short-writing-blind-evaluation-v1", catalogVersion: catalogVersion(cases), items, sealedKey };
}

export function summarizeShortEvaluation(
  evaluation: BlindEvaluationPackage,
  ratings: readonly ShortHumanRating[],
): ShortEvaluationSummary {
  const itemById = new Map(evaluation.items.map((item) => [item.caseId, item]));
  const keyById = new Map(evaluation.sealedKey.map((item) => [item.caseId, item]));
  const totals = new Map<string, { baseline: number[]; withEvidence: number[] }>();
  const ratedCases = new Set<string>();
  const seen = new Set<string>();
  for (const rating of ratings) {
    const item = itemById.get(rating.caseId);
    const key = keyById.get(rating.caseId);
    if (!item || !key || !item.dimensions.includes(rating.dimension)) {
      throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "评分引用了未知用例或维度");
    }
    if (!Number.isInteger(rating.score) || rating.score < 1 || rating.score > 5) {
      throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "人工评分必须是 1 到 5 的整数");
    }
    const unique = `${rating.caseId}:${rating.output}:${rating.dimension}`;
    if (seen.has(unique)) throw new ShortTaskValidationError("INVALID_SHORT_EVALUATION", "同一输出维度不能重复评分");
    seen.add(unique);
    ratedCases.add(rating.caseId);
    const variant = rating.output === "A" ? key.variantA : key.variantB;
    const aggregateKey = `${item.taskType}:${rating.dimension}`;
    const aggregate = totals.get(aggregateKey) ?? { baseline: [], withEvidence: [] };
    aggregate[variant === "baseline" ? "baseline" : "withEvidence"].push(rating.score);
    totals.set(aggregateKey, aggregate);
  }
  const meanByVariantAndDimension: ShortEvaluationSummary["meanByVariantAndDimension"] = {};
  for (const [key, scores] of totals) {
    const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    const baseline = mean(scores.baseline);
    const withEvidence = mean(scores.withEvidence);
    meanByVariantAndDimension[key] = {
      baseline,
      withEvidence,
      delta: baseline === null || withEvidence === null ? null : withEvidence - baseline,
    };
  }
  const expectedRatings = evaluation.items.reduce((sum, item) => sum + item.dimensions.length * 2, 0);
  return {
    schemaVersion: "short-writing-evaluation-summary-v1",
    catalogVersion: evaluation.catalogVersion,
    caseCoverage: { rated: ratedCases.size, total: evaluation.items.length },
    ratingCoverage: { rated: ratings.length, total: expectedRatings },
    meanByVariantAndDimension,
  };
}
