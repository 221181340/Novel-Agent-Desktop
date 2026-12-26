import type { ShortTaskType } from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export interface ShortThreadPlan {
  thread: string;
  state: "open" | "must-payoff";
  resolution: string;
  chapterNumber?: number;
}

export function normalizeShortThreadPlans(value: unknown, threads: string[], chapters: readonly number[], required = false): ShortThreadPlan[] | undefined {
  if (value === undefined && !required) return undefined;
  if (!Array.isArray(value) || value.length !== new Set(threads).size) {
    throw new ShortTaskValidationError("INCOMPLETE_THREAD_PLAN", "续写计划必须逐条说明原文线索在本轮回收还是保留，并设计具体兑现方式");
  }
  const seen = new Set<string>();
  return value.map((entry: unknown): ShortThreadPlan => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new ShortTaskValidationError("INVALID_THREAD_PLAN", "线索安排无效");
    const item = entry as Record<string, unknown>;
    if (typeof item.thread !== "string" || !threads.includes(item.thread) || seen.has(item.thread)
      || (item.state !== "open" && item.state !== "must-payoff") || typeof item.resolution !== "string"
      || !item.resolution.trim() || item.resolution.length > 4000) {
      throw new ShortTaskValidationError("INVALID_THREAD_PLAN", "线索必须逐字对应来源，不得重复、漏项或省略回收/保留理由");
    }
    seen.add(item.thread);
    if (item.state === "must-payoff" && (!Number.isSafeInteger(item.chapterNumber) || !chapters.includes(item.chapterNumber as number))) {
      throw new ShortTaskValidationError("INVALID_THREAD_PLAN", "本轮必须回收的线索须绑定已确认章节及具体答案，不能留待正文猜测");
    }
    return { thread: item.thread, state: item.state, resolution: item.resolution.trim(),
      ...(item.state === "must-payoff" ? { chapterNumber: item.chapterNumber as number } : {}) };
  });
}

export interface ShortStoryContract {
  schemaVersion: "short-story-contract-v1";
  taskMode: ShortTaskType;
  completionScope: "continue-source" | "independent-new-story";
  readerPromise: string;
  primaryAxis: string;
  immutableFacts: string[];
  unresolvedThreads: Array<{ thread: string; state: "open" | "must-payoff"; resolution?: string; chapterNumber?: number }>;
  relationshipStates: string[];
  endingObligations: string[];
  excludedMainPlots: string[];
  explicitOverrides: string[];
}

function unique(values: Array<string | undefined>): string[] {
  return [...new Set(values.map((value) => value?.trim() ?? "").filter(Boolean))];
}

export function continuationStoryContract(input: {
  readerPromise: string;
  primaryAxis: string;
  immutableFacts: string[];
  unresolvedThreads: string[];
  threadPlans?: ShortThreadPlan[];
  relationshipStates: string[];
  endingObligations: Array<string | undefined>;
  excludedMainPlots: string[];
  explicitOverrides: Array<string | undefined>;
}): ShortStoryContract {
  return {
    schemaVersion: "short-story-contract-v1",
    taskMode: "short-continuation",
    completionScope: "continue-source",
    readerPromise: input.readerPromise.trim(),
    primaryAxis: input.primaryAxis.trim(),
    immutableFacts: unique(input.immutableFacts),
    unresolvedThreads: unique(input.unresolvedThreads).map((thread) => {
      const planned = input.threadPlans?.find(item => item.thread === thread);
      return planned ? { ...planned } : { thread, state: "open" };
    }),
    relationshipStates: unique(input.relationshipStates),
    endingObligations: unique(input.endingObligations),
    excludedMainPlots: unique(input.excludedMainPlots),
    explicitOverrides: unique(input.explicitOverrides),
  };
}

export function imitationStoryContract(input: {
  readerPromise: string;
  primaryAxis: string;
  relationshipStates: string[];
  endingObligations: string[];
  excludedMainPlots: string[];
  explicitOverrides: Array<string | undefined>;
}): ShortStoryContract {
  return {
    schemaVersion: "short-story-contract-v1",
    taskMode: "short-imitation",
    completionScope: "independent-new-story",
    readerPromise: input.readerPromise.trim(),
    primaryAxis: input.primaryAxis.trim(),
    immutableFacts: [],
    unresolvedThreads: [],
    relationshipStates: unique(input.relationshipStates),
    endingObligations: unique(input.endingObligations),
    excludedMainPlots: unique(input.excludedMainPlots),
    explicitOverrides: unique(input.explicitOverrides),
  };
}
