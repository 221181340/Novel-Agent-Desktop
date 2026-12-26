export type ShortReaderRiskSeverity = "low" | "medium" | "high";

export type ShortReaderRiskCode =
  | "PARAGRAPH_EXPANSION"
  | "DIALOGUE_COLLAPSE"
  | "EXPLANATORY_DRIFT"
  | "PROCEDURAL_DRIFT";

export interface ShortNarrativeStyleMetrics {
  characterCount: number;
  paragraphCount: number;
  averageParagraphChars: number;
  medianParagraphChars: number;
  dialogueCharRatio: number;
  explanatoryConnectorCount: number;
  explanatoryConnectorsPerThousand: number;
  proceduralTermCount: number;
  proceduralTermsPerThousand: number;
}

export interface ShortReaderExperienceSignal {
  code: ShortReaderRiskCode;
  severity: ShortReaderRiskSeverity;
  description: string;
  evidence: string;
}

export interface ShortReaderExperienceReport {
  source: ShortNarrativeStyleMetrics;
  draft: ShortNarrativeStyleMetrics;
  signals: ShortReaderExperienceSignal[];
  hasBlockingRisk: boolean;
}

const EXPLANATORY_CONNECTORS = ["因为", "所以", "因此", "于是", "随后", "之后", "从而", "继而"] as const;
const PROCEDURAL_TERMS = [
  "材料", "文件", "账户", "证明", "扫描件", "签收", "记录", "提交", "声明", "银行",
  "密码", "核验", "原件", "回执", "申请", "手续", "底单", "授权", "贷款", "资料",
] as const;

function round(value: number, digits = 3): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function countTerms(text: string, terms: readonly string[]): number {
  return terms.reduce((total, term) => total + (text.match(new RegExp(term, "gu"))?.length ?? 0), 0);
}

function dialogueCharacterCount(text: string): number {
  let total = 0;
  // Match paired delimiters as whole spans so nested quotations are counted once.
  for (const match of text.matchAll(/“([^”]*)”|"([^"]*)"|「([^」]*)」|『([^』]*)』|＂([^＂]*)＂/gu)) {
    const content = match.slice(1).find((value) => value !== undefined) ?? "";
    total += [...content].filter((character) => !/\s/u.test(character)).length;
  }
  return total;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 0 ? ((ordered[middle - 1] ?? 0) + (ordered[middle] ?? 0)) / 2 : (ordered[middle] ?? 0);
}

export function measureShortNarrativeStyle(text: string): ShortNarrativeStyleMetrics {
  const compact = [...text].filter((character) => !/\s/u.test(character)).join("");
  const paragraphs = text.split(/\n+/u).map((paragraph) => paragraph.trim()).filter(Boolean);
  const paragraphLengths = paragraphs.map((paragraph) => [...paragraph].filter((character) => !/\s/u.test(character)).length);
  const characterCount = [...compact].length;
  const explanatoryConnectorCount = countTerms(compact, EXPLANATORY_CONNECTORS);
  const proceduralTermCount = countTerms(compact, PROCEDURAL_TERMS);
  const perThousand = (count: number) => characterCount === 0 ? 0 : count * 1_000 / characterCount;
  return {
    characterCount,
    paragraphCount: paragraphs.length,
    averageParagraphChars: round(characterCount / Math.max(1, paragraphs.length), 1),
    medianParagraphChars: round(median(paragraphLengths), 1),
    dialogueCharRatio: characterCount === 0 ? 0 : round(dialogueCharacterCount(text) / characterCount, 6),
    explanatoryConnectorCount,
    explanatoryConnectorsPerThousand: round(perThousand(explanatoryConnectorCount), 1),
    proceduralTermCount,
    proceduralTermsPerThousand: round(perThousand(proceduralTermCount), 1),
  };
}

export function compareShortNarrativeExperience(sourceText: string, draftText: string): ShortReaderExperienceReport {
  const source = measureShortNarrativeStyle(sourceText);
  const draft = measureShortNarrativeStyle(draftText);
  const signals: ShortReaderExperienceSignal[] = [];

  if (source.medianParagraphChars > 0 && draft.medianParagraphChars > Math.max(80, source.medianParagraphChars * 3)) {
    signals.push({
      code: "PARAGRAPH_EXPANSION",
      severity: "high",
      description: "成稿段落明显膨胀，容易把场景写成连续说明。",
      evidence: `原文段落中位数 ${source.medianParagraphChars} 字，成稿 ${draft.medianParagraphChars} 字`,
    });
  }

  if (source.dialogueCharRatio >= 0.1 && draft.dialogueCharRatio < Math.max(0.03, source.dialogueCharRatio * 0.35)) {
    signals.push({
      code: "DIALOGUE_COLLAPSE",
      severity: "high",
      description: "原文依靠对白和人物反应推进，成稿却退化为叙述者概括。",
      evidence: `原文对白占比 ${(source.dialogueCharRatio * 100).toFixed(1)}%，成稿 ${(draft.dialogueCharRatio * 100).toFixed(1)}%`,
    });
  }

  if (draft.explanatoryConnectorsPerThousand > Math.max(8, source.explanatoryConnectorsPerThousand * 3)) {
    signals.push({
      code: "EXPLANATORY_DRIFT",
      severity: draft.explanatoryConnectorsPerThousand > Math.max(16, source.explanatoryConnectorsPerThousand * 5) ? "high" : "medium",
      description: "因果连接词密度明显高于原文，正文可能在解释剧情而不是演出剧情。",
      evidence: `原文每千字 ${source.explanatoryConnectorsPerThousand} 次，成稿 ${draft.explanatoryConnectorsPerThousand} 次`,
    });
  }

  if (draft.proceduralTermsPerThousand > Math.max(10, source.proceduralTermsPerThousand * 3)) {
    signals.push({
      code: "PROCEDURAL_DRIFT",
      severity: "high",
      description: "程序、材料和手续词汇相对原文激增，故事可能被办事流程吞没。",
      evidence: `原文每千字 ${source.proceduralTermsPerThousand} 次，成稿 ${draft.proceduralTermsPerThousand} 次`,
    });
  }

  return {
    source,
    draft,
    signals,
    // Kept for historical report readers; distribution heuristics are advisory.
    hasBlockingRisk: false,
  };
}
