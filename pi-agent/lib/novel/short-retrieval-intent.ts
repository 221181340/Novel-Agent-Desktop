import type { ShortLearningStage } from "./short-task-learning.ts";
import type { ShortTaskType } from "./short-task-types.ts";

export interface ShortRetrievalIntent {
  taskType: ShortTaskType;
  stage: ShortLearningStage;
  readerPromise: string;
  primaryAxis: string;
  currentBeat?: string;
  /** Explicit prose-level problems or desired reader effects; never inferred from a vague AI label. */
  expressionNeeds?: string[];
  positiveNeeds: string[];
  unresolvedAnchors: string[];
  excludedMainPlots: string[];
  sourceRelativePath?: string;
  sourcePrefixCharacters?: number;
}

export interface ShortRetrievalQueryAudit {
  originalCharacters: number;
  emittedCharacters: number;
  maximumCharacters: number;
  wasTruncated: boolean;
  includedFields: string[];
  truncatedFields: string[];
  droppedFields: string[];
}

export interface ShortRetrievalQueryResult {
  query: string;
  audit: ShortRetrievalQueryAudit;
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function splitObjects(value: string): string[] {
  return unique(value
    .replace(/^(?:任何|全部|所有)/u, "")
    .split(/[、，,\/]/u)
    .map((item) => item.replace(/(?:相关)?(?:内容|元素|桥段)$/u, "").trim()));
}

/**
 * Separates the object of a negation from the thing being protected. This is
 * intentionally a small grammar for user constraints, not a genre classifier
 * or a forbidden-word list.
 */
export function parseShortConstraintIntent(constraints: readonly string[]): {
  positiveNeeds: string[];
  excludedMainPlots: string[];
} {
  const positiveNeeds: string[] = [];
  const excludedMainPlots: string[] = [];
  for (const raw of constraints) {
    const value = raw.trim().replace(/[。；;]+$/u, "");
    if (!value) continue;
    const protectedSubject = /^不要(?:再)?(?:忽略|删掉|删除|删去|删|遗漏|省略|放弃)(.+)$/u.exec(value)?.[1]?.trim();
    if (protectedSubject) {
      positiveNeeds.push(...splitObjects(protectedSubject));
      continue;
    }
    const mainPlotExclusion = /^(?:不要|避免|禁止)(.+?)(?:当作|作为|变成|成为|当)(?:全文的?)?(?:唯一)?(?:主线|主要情节|核心冲突)$/u.exec(value)?.[1]?.trim();
    if (mainPlotExclusion) {
      excludedMainPlots.push(...splitObjects(mainPlotExclusion));
      continue;
    }
    const fullExclusion = /^(?:不要|避免|禁止)(.+)$/u.exec(value)?.[1]?.trim();
    if (fullExclusion) {
      excludedMainPlots.push(...splitObjects(fullExclusion));
      continue;
    }
    positiveNeeds.push(value);
  }
  return { positiveNeeds: unique(positiveNeeds), excludedMainPlots: unique(excludedMainPlots) };
}

function characters(value: string): number {
  return [...value].length;
}

function takeCharacters(value: string, limit: number): string {
  return [...value].slice(0, Math.max(0, limit)).join("");
}

/** Builds a positive-only query. Exclusions remain structured metadata. */
export function buildShortRetrievalQuery(intent: ShortRetrievalIntent, maximumCharacters = 950): ShortRetrievalQueryResult {
  if (!Number.isSafeInteger(maximumCharacters) || maximumCharacters < 120) {
    throw new Error("short retrieval query limit must be an integer of at least 120 characters");
  }
  const groups = [
    {
      key: "currentBeat",
      budget: 300,
      fields: intent.currentBeat ? [{ key: "currentBeat", label: "当前局面", value: intent.currentBeat }] : [],
    },
    {
      key: "expressionNeeds",
      budget: 250,
      fields: unique(intent.expressionNeeds ?? []).map((value, index) => ({ key: `expressionNeeds[${index}]`, label: "表达需要", value })),
    },
    {
      key: "primaryAxis",
      budget: 160,
      fields: [{ key: "primaryAxis", label: "故事主轴", value: intent.primaryAxis }],
    },
    {
      key: "readerPromise",
      budget: 120,
      fields: [{ key: "readerPromise", label: "读者承诺", value: intent.readerPromise }],
    },
    {
      key: "otherNeeds",
      budget: 120,
      fields: [
        ...unique(intent.positiveNeeds).map((value, index) => ({ key: `positiveNeeds[${index}]`, label: "其他需要", value })),
        ...unique(intent.unresolvedAnchors).map((value, index) => ({ key: `unresolvedAnchors[${index}]`, label: "当前线索", value })),
      ],
    },
  ].map((group) => ({ ...group, fields: group.fields.filter((field) => field.value.trim()) }));
  const fields = groups.flatMap((group) => group.fields);
  const original = fields.map((field) => `${field.label}：${field.value.trim()}`).join("；");
  const parts: string[] = [];
  const includedFields: string[] = [];
  const truncatedFields: string[] = [];
  const droppedFields: string[] = [];
  const appendGroup = (group: (typeof groups)[number], groupBudget: number) => {
    let groupUsed = 0;
    for (const field of group.fields) {
      const separator = parts.length === 0 ? "" : "；";
      const prefix = `${field.label}：`;
      const overhead = characters(separator) + characters(prefix);
      const remaining = Math.min(groupBudget - groupUsed, maximumCharacters - characters(parts.join(""))) - overhead;
      if (remaining < 1) {
        droppedFields.push(field.key);
        continue;
      }
      const raw = field.value.trim();
      const value = takeCharacters(raw, remaining);
      const rendered = `${separator}${prefix}${value}`;
      parts.push(rendered);
      groupUsed += characters(rendered);
      includedFields.push(field.key);
      if (characters(value) < characters(raw)) truncatedFields.push(field.key);
    }
  };

  const currentGroup = groups[0]!;
  const expressionGroup = groups[1]!;
  const hasCurrent = currentGroup.fields.length > 0;
  const hasExpression = expressionGroup.fields.length > 0;
  const expressionReserve = hasExpression
    ? Math.min(expressionGroup.budget, hasCurrent ? Math.floor(maximumCharacters * (250 / 550)) : maximumCharacters)
    : 0;
  if (hasCurrent) appendGroup(currentGroup, Math.min(currentGroup.budget, maximumCharacters - expressionReserve));
  if (hasExpression) appendGroup(expressionGroup, Math.min(expressionGroup.budget, maximumCharacters - characters(parts.join(""))));
  for (const group of groups.slice(2)) {
    appendGroup(group, Math.min(group.budget, maximumCharacters - characters(parts.join(""))));
  }
  const query = parts.join("");
  return {
    query,
    audit: {
      originalCharacters: characters(original),
      emittedCharacters: characters(query),
      maximumCharacters,
      wasTruncated: truncatedFields.length > 0 || droppedFields.length > 0,
      includedFields,
      truncatedFields,
      droppedFields,
    },
  };
}
