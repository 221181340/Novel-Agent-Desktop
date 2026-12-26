export function describeShortReviewLengthIssue(lengthCheck: Record<string, unknown> | null): string | null {
  if (!lengthCheck || lengthCheck.withinTolerance !== false) return null;
  const { actualChars, minimumChars, maximumChars } = lengthCheck;
  if (![actualChars, minimumChars, maximumChars].every(value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0)) return null;
  const actual = actualChars as number;
  const minimum = minimumChars as number;
  const maximum = maximumChars as number;
  if (actual < minimum) return `正文 ${actual.toLocaleString()} 字符，最低 ${minimum.toLocaleString()} 字符，还差 ${(minimum - actual).toLocaleString()} 字符。`;
  if (actual > maximum) return `正文 ${actual.toLocaleString()} 字符，最多 ${maximum.toLocaleString()} 字符，超出 ${(actual - maximum).toLocaleString()} 字符。`;
  return null;
}
