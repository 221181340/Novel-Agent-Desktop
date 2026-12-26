import type { ShortRevisionScopeSpan } from "./short-task-revision.ts";

interface LengthCheck { actualChars: number; minimumChars: number; maximumChars: number; withinTolerance: boolean }

/** Evidence locations choose the scope; a literary issue is never silently cleared. */
export function selectShortRepairSpans(text: string, evidence: readonly (string | undefined)[], lengthCheck: LengthCheck) {
  const characters = [...text];
  const ranges: Array<{ start: number; end: number }> = [];
  for (const quote of evidence) {
    if (!quote) continue;
    const offset = text.indexOf(quote);
    if (offset < 0) continue;
    const start = [...text.slice(0, offset)].length;
    const end = start + [...quote].length;
    const candidate = { start: Math.max(0, start - 500), end: Math.min(characters.length, end + 500) };
    const existing = ranges.find(range => candidate.start <= range.end && candidate.end >= range.start
      && Math.max(range.end, candidate.end) - Math.min(range.start, candidate.start) <= 4000);
    if (existing) { existing.start = Math.min(existing.start, candidate.start); existing.end = Math.max(existing.end, candidate.end); }
    else if (ranges.length < 3) ranges.push(candidate);
  }
  if (!lengthCheck.withinTolerance) {
    const width = Math.min(3500, Math.max(100, Math.floor(characters.length / 3)));
    for (const fraction of [0, 0.5, 1]) {
      if (ranges.length >= 3) break;
      const start = Math.round(Math.max(0, characters.length - width) * fraction);
      const candidate = { start, end: Math.min(characters.length, start + width) };
      if (!ranges.some(range => candidate.start < range.end && candidate.end > range.start)) ranges.push(candidate);
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  return ranges.map((range, index) => {
    const expectedText = characters.slice(range.start, range.end).join("");
    const preceding = characters.slice(0, range.start).join("");
    let occurrence = 1;
    let offset = 0;
    for (;;) {
      const found = preceding.indexOf(expectedText, offset);
      if (found < 0) break;
      occurrence++; offset = found + expectedText.length;
    }
    return { spanId: `review-${index + 1}`, expectedText, occurrence };
  });
}

export function shortRepairLengthInstruction(scope: readonly ShortRevisionScopeSpan[], check: LengthCheck): string {
  if (check.withinTolerance) return "";
  const selected = scope.reduce((sum, span) => sum + [...span.expectedText].length, 0);
  const target = check.actualChars > check.maximumChars ? check.maximumChars - 50 : check.minimumChars + 50;
  const delta = target - check.actualChars;
  const targets = scope.map(span => ({ spanId: span.spanId, currentChars: [...span.expectedText].length,
    suggestedReplacementChars: Math.max(100, Math.round([...span.expectedText].length * (1 + delta / Math.max(1, selected)))) }));
  return `篇幅计数包含汉字、标点、标题、空格和换行，必须与导出门禁一致。当前 ${check.actualChars} 总字符，允许 ${check.minimumChars}—${check.maximumChars}；范围外逐字保留，只对当前选区集中调整，建议修订后全稿约 ${target} 总字符。各区预算：${JSON.stringify(targets)}。过长时合并重复确认、重复解释和不推进局面的动作，过短时补真实行动、回应和后果；保留主要事件、因果、人物选择、情绪转折与有效表达，不为达数删掉兑现或牺牲阅读质量。若这些选区不足以安全解决，明确返回未解决，不能假装已通过，也不能改未选文字。`;
}
