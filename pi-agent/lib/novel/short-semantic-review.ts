export type ShortSemanticSeverity = "low" | "medium" | "high";

export interface ShortSemanticFinding {
  detected: boolean;
  severity: ShortSemanticSeverity;
  locations: string[];
  conflict: string;
  minimalSuggestion: string;
}

export interface ShortSemanticReview {
  schemaVersion: "short-semantic-review-v1";
  mode: "shadow";
  blocksExport: false;
  promiseCoverage: number;
  promiseDrift: ShortSemanticFinding;
  carrierTakeover: ShortSemanticFinding;
  conflictLoop: ShortSemanticFinding;
  emotionalSubstitution: ShortSemanticFinding;
}

export interface ShortSemanticContractView {
  readerPromise: string;
  primaryAxis: string;
  excludedMainPlots: string[];
  endingObligations: string[];
}

const SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });
const FUNCTION_WORDS = new Set([
  "一个", "一种", "这个", "那个", "这样", "什么", "已经", "仍然", "最终", "完成", "通过", "之间", "当作", "并且", "以及", "不是", "没有", "就是", "不只", "以后", "自己", "我的", "你的", "他的", "她的", "他们", "她们", "我们", "可以", "必须", "需要", "继续", "进行", "发生", "故事", "主线", "读者",
]);

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function terms(value: string): string[] {
  const result: string[] = [];
  for (const part of SEGMENTER.segment(value.normalize("NFKC").toLocaleLowerCase("zh-CN"))) {
    const term = part.segment.trim();
    if (part.isWordLike && [...term].length >= 2 && !FUNCTION_WORDS.has(term) && !/^\d+$/u.test(term)) result.push(term);
  }
  return unique(result);
}

function round(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

function finding(detected: boolean, severity: ShortSemanticSeverity, locations: string[], conflict: string, minimalSuggestion: string): ShortSemanticFinding {
  return { detected, severity: detected ? severity : "low", locations: detected ? locations : [], conflict: detected ? conflict : "", minimalSuggestion: detected ? minimalSuggestion : "" };
}

function paragraphLocations(paragraphs: string[], needles: string[]): string[] {
  const locations: string[] = [];
  paragraphs.forEach((paragraph, index) => {
    if (needles.some((needle) => paragraph.includes(needle))) locations.push(`P${String(index + 1).padStart(4, "0")}`);
  });
  return locations.slice(0, 12);
}

/**
 * Deterministic shadow signal used alongside, not instead of, model/editor
 * semantic review. It never blocks export and does not reject genres or words.
 */
export function reviewShortStorySemantics(input: {
  contract: ShortSemanticContractView;
  draftText: string;
}): ShortSemanticReview {
  const paragraphs = input.draftText.split(/\n+/u).map((item) => item.trim()).filter(Boolean);
  const promiseTerms = terms([
    input.contract.readerPromise,
    input.contract.primaryAxis,
    ...input.contract.endingObligations,
  ].join("\n"));
  const draftTermSet = new Set(terms(input.draftText));
  const contractTermSet = new Set(promiseTerms);
  const coveredPromiseTerms = promiseTerms.filter((term) => draftTermSet.has(term));
  const promiseCoverage = promiseTerms.length === 0 ? 1 : coveredPromiseTerms.length / promiseTerms.length;

  const paragraphTermCounts = new Map<string, number>();
  for (const paragraph of paragraphs) {
    for (const term of terms(paragraph)) paragraphTermCounts.set(term, (paragraphTermCounts.get(term) ?? 0) + 1);
  }
  const repeated = [...paragraphTermCounts]
    .filter(([term, count]) => [...term].length >= 2
      && !contractTermSet.has(term)
      && count >= (paragraphs.length >= 12 ? 6 : 3))
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], "zh-CN"));
  const repeatedMechanismTerms = repeated.slice(0, 4).map(([term]) => term);
  const conflictLoopDetected = paragraphs.length >= 5 && repeatedMechanismTerms.length >= 1;
  const loopLocations = paragraphLocations(paragraphs, repeatedMechanismTerms);

  const exclusionTerms = terms(input.contract.excludedMainPlots.join("\n"));
  const exclusionHits = exclusionTerms.filter((term) => draftTermSet.has(term));
  const carrierLocations = paragraphLocations(paragraphs, exclusionHits);
  const carrierTakeoverDetected = exclusionTerms.length >= 2
    && exclusionHits.length / exclusionTerms.length >= 0.6
    && carrierLocations.length >= Math.max(3, Math.ceil(paragraphs.length * 0.35))
    && promiseCoverage < 0.65;

  const emotionalTerms = terms(`${input.contract.readerPromise}\n${input.contract.primaryAxis}`)
    .filter((term) => /情|爱|关系|信任|背叛|告别|和解|亲密|亲情|友情/u.test(term));
  const emotionalHits = emotionalTerms.filter((term) => draftTermSet.has(term));
  const emotionalSubstitutionDetected = emotionalTerms.length >= 2
    && emotionalHits.length / emotionalTerms.length < 0.5
    && conflictLoopDetected;
  const promiseDriftDetected = promiseTerms.length >= 4 && promiseCoverage < 0.45;

  return {
    schemaVersion: "short-semantic-review-v1",
    mode: "shadow",
    blocksExport: false,
    promiseCoverage: round(promiseCoverage),
    promiseDrift: finding(
      promiseDriftDetected,
      promiseCoverage < 0.25 ? "high" : "medium",
      ["全文"],
      `正文仅覆盖 ${coveredPromiseTerms.length}/${promiseTerms.length} 个主承诺语义锚点。`,
      "保留现有事件，只在决定性场景补回主承诺对应的人物选择与结尾兑现。",
    ),
    carrierTakeover: finding(
      carrierTakeoverDetected,
      "medium",
      carrierLocations,
      "被限定为非主线的载体占据了多个主要段落，而主承诺覆盖偏低。",
      "压缩重复载体步骤，把篇幅还给会改变人物关系或认知的现场回应。",
    ),
    conflictLoop: finding(
      conflictLoopDetected,
      repeated[0]?.[1] && repeated[0][1] >= 8 ? "high" : "medium",
      loopLocations,
      `多个段落重复同一组推进概念：${repeatedMechanismTerms.join(" / ")}。`,
      "合并只是在重申同一立场的场景，让下一次交锋改变信息、关系或选择，而不是再确认一次。",
    ),
    emotionalSubstitution: finding(
      emotionalSubstitutionDetected,
      "medium",
      loopLocations,
      "主承诺要求情感或关系变化，但正文主要用重复的行动机制代替认知与关系兑现。",
      "不改题材载体，只补足人物看见了什么、因此改变了哪一个关系选择。",
    ),
  };
}
