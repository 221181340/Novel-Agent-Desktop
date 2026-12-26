import { ShortTaskValidationError } from "./short-task-validators.ts";

export interface ShortModelCapacity { contextWindow: number; maxTokens: number }

/** Observed Flash/high failures consumed the 6000-token envelope in reasoning
 * during both source analysis and candidates. These are total output allowances,
 * not provider reasoning controls or guarantees about visible tokens.
 * This is an output ceiling, not a provider reasoning setting or a success claim. */
export function planImitationCandidateBudget(selection: { thinkingLevel?: string }) {
  const structuredOutputTokens = 6000;
  const reasoningReserveTokens = selection.thinkingLevel === "high" ? 12000 : 0;
  return { maxTokens: structuredOutputTokens + reasoningReserveTokens, structuredOutputTokens, reasoningReserveTokens };
}

export const planImitationAnalysisBudget = planImitationCandidateBudget;

/** Conservative estimate only; provider tokenizers differ. Never truncate facts to fit it. */
export function estimateShortInputTokens(text: string): number {
  let units = 0;
  for (const character of text) units += character.codePointAt(0)! < 128 ? 0.5 : character.length === 2 ? 4 : 2;
  return Math.ceil(units);
}

export function planShortModelBudget(capacity: ShortModelCapacity, estimatedInputTokens: number, outputCeiling = 20000) {
  if (![capacity.contextWindow, capacity.maxTokens].every((value) => Number.isSafeInteger(value) && value > 0)
    || !Number.isSafeInteger(estimatedInputTokens) || estimatedInputTokens < 0
    || !Number.isSafeInteger(outputCeiling) || outputCeiling < 1024 || outputCeiling > 32000) {
    throw new ShortTaskValidationError("INVALID_MODEL_CAPACITY", "模型容量信息无效，不能猜测生成上限");
  }
  const reserveTokens = Math.max(512, Math.ceil(capacity.contextWindow * 0.02));
  const maxTokens = Math.min(outputCeiling, capacity.maxTokens, capacity.contextWindow - estimatedInputTokens - reserveTokens);
  if (maxTokens < 1024) throw new ShortTaskValidationError("MODEL_CONTEXT_BUDGET_EXCEEDED", "必要事实与前文超过模型上下文余量；请使用更大上下文模型，不能静默截断事实");
  return { ...capacity, estimatedInputTokens, reserveTokens, maxTokens, maximumUnitChars: Math.min(8000, Math.max(1, Math.floor((maxTokens - 512) / 2))) };
}
