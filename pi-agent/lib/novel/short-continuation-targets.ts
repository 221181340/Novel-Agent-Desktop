export const MAX_CONTINUATION_CHAPTERS = 50;

/** Shared form/server validation; an omitted chapter goal supports older clients. */
export function continuationTargetError(targetChars: unknown, targetChapters?: unknown): string | null {
  if (!Number.isSafeInteger(targetChars) || (targetChars as number) < 100 || (targetChars as number) > 200_000) {
    return "本轮总字数须为 100 到 200000 的整数";
  }
  if (targetChapters === undefined) return null;
  if (!Number.isSafeInteger(targetChapters) || (targetChapters as number) < 1 || (targetChapters as number) > MAX_CONTINUATION_CHAPTERS) {
    return `续写章数须为 1 到 ${MAX_CONTINUATION_CHAPTERS} 的整数`;
  }
  const chapters = targetChapters as number;
  if ((targetChars as number) < chapters * 100 || (targetChars as number) > chapters * 10_000) {
    return `${chapters} 章的总字数应在 ${chapters * 100} 到 ${chapters * 10_000} 之间（每章 100～10000 字）`;
  }
  return null;
}
