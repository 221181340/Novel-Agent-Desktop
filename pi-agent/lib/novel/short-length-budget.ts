import { ShortTaskValidationError } from "./short-task-validators.ts";

/** Same Unicode-code-point count as saved drafts and the unchanged export gates. */
export function countShortText(text: string): number {
  return [...text].length;
}

export function shortLengthBudget(input: {
  totalTarget: number;
  previousText?: string;
  remainingTargets: readonly number[];
  maximumUnitChars: number;
}) {
  const { totalTarget, remainingTargets, maximumUnitChars } = input;
  if (!Number.isSafeInteger(totalTarget) || totalTarget < 1 || !remainingTargets.length
    || remainingTargets.some(value => !Number.isSafeInteger(value) || value < 1)
    || !Number.isSafeInteger(maximumUnitChars) || maximumUnitChars < 1) {
    throw new ShortTaskValidationError("INVALID_LENGTH_BUDGET", "篇幅预算无效，不能猜测或截断正文");
  }
  const previousChars = countShortText(input.previousText ?? "");
  const separatorChars = input.previousText ? 2 : 0;
  const remainingSeparators = Math.max(0, remainingTargets.length - 1) * 2;
  const remaining = totalTarget - previousChars - separatorChars - remainingSeparators;
  if (remaining < remainingTargets.length * 100) {
    throw new ShortTaskValidationError("SAVED_PROSE_NEEDS_LENGTH_REPAIR", "已保存正文占用过多篇幅，请先局部修订已保存章节，再继续；不会截断原文或重写已保存章节");
  }
  const plannedRemaining = remainingTargets.reduce((sum, value) => sum + value, 0);
  const targetChars = Math.min(maximumUnitChars, Math.max(100, Math.round(remaining * remainingTargets[0]! / plannedRemaining)));
  const minimumChars = Math.floor(targetChars * 0.9);
  const maximumChars = Math.min(maximumUnitChars, Math.ceil(targetChars * 1.1));
  const totalMinimum = Math.floor(totalTarget * 0.9);
  const totalMaximum = Math.ceil(totalTarget * 1.1);
  return {
    targetChars, minimumChars, maximumChars, previousChars, totalTarget, totalMinimum, totalMaximum,
    instruction: `篇幅与保存、审查、导出使用同一口径：Unicode 总字符数，汉字、标点、标题、空格和每个换行均计数；不是仅汉字数。整批目标 ${totalTarget} 总字符，允许 ${totalMinimum}—${totalMaximum}。实际已保存前文 ${previousChars} 总字符；本次只输出目标约 ${targetChars} 总字符，控制在 ${minimumChars}—${maximumChars}，已按剩余章节重新分配预算。保留当前章的事件、人物选择、有效表达和情绪转折，避免重复解释；不以截断、删掉必要情节或堆字满足篇幅，不提前兑现未来章节。`,
  };
}
