/**
 * Shared by the desktop task calls and workspace prose stages. These are total
 * provider capacities, not application output quotas. Keep the user's effort
 * unchanged; never retry a paid request merely because the provider truncated it.
 * @param {{contextWindow: number, maxTokens: number, reasoning?: boolean}} model
 * @param {number} estimatedInputTokens
 */
export function planModelResponseBudget(model, estimatedInputTokens = 0) {
  if (![model.contextWindow, model.maxTokens].every(value => Number.isSafeInteger(value) && value > 0)
    || !Number.isSafeInteger(estimatedInputTokens) || estimatedInputTokens < 0) throw new Error("Invalid model response capacity");
  // Leave context room for tokenizer estimation error. The output ceiling itself
  // comes exclusively from the selected model's declared service capacity.
  const contextReserveTokens = Math.max(4096, Math.ceil(model.contextWindow * 0.02));
  const available = Math.min(model.maxTokens, model.contextWindow - estimatedInputTokens - contextReserveTokens);
  if (available < 1024) throw new Error("模型上下文余量不足，无法容纳必要输入和结果；请使用更大上下文模型");
  return {
    estimatedInputTokens, contextReserveTokens, providerMaxTokens: model.maxTokens,
    maxTokens: available,
  };
}

/** @param {string | undefined} thinkingLevel @param {number} baseline */
export function modelResponseTimeout(thinkingLevel, baseline = 180000) {
  return Math.max(baseline, thinkingLevel === "max" || thinkingLevel === "xhigh" ? 900000
    : thinkingLevel === "high" ? 600000 : baseline);
}

export const MODEL_OUTPUT_LIMIT_MESSAGE = "模型服务因输出或上下文容量限制结束响应，生成未完整结束；已有稿件保留，可手动重试或更换模型";
