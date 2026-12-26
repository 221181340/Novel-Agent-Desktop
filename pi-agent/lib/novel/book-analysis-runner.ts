import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { streamSimple, type AssistantMessage } from "@earendil-works/pi-ai/compat";
import type { ThinkingLevel, ToolCall } from "@earendil-works/pi-ai";

import { createPiRuntime } from "../pi-runtime.ts";
import {
  assertDeepBookAnalysisReport,
  buildDeepBookAnalysisPrompt,
  DEEP_BOOK_ANALYSIS_SUBMIT_TOOL_NAME,
} from "./book-analysis-deep-contract.ts";
import {
  DEEP_BOOK_ANALYSIS_GRAMMAR_TERMINATOR,
  deepBookAnalysisToolForModel,
} from "./book-analysis-deep-tool.ts";
import {
  readBookAnalysisSource,
  readBookAnalysisState,
  writeBookAnalysisResult,
  writeBookAnalysisState,
  type BookAnalysisState,
  type BookAnalysisUsage,
} from "./book-analysis-runtime.ts";

export interface BookAnalysisModelSelection {
  provider: string;
  modelId: string;
  thinkingLevel?: string;
}

type BookAnalysisCompletion = (
  prompt: string,
  maxTokens: number,
  signal: AbortSignal,
  onProgress?: (progress: {
    activity: "thinking" | "writing";
    generatedCharacters: number;
    currentReportSection: number;
  }) => Promise<void>,
) => Promise<{ result: Record<string, unknown>; usage: BookAnalysisUsage }>;

type BookAnalysisCompletionFactory = (
  selection: BookAnalysisModelSelection,
) => Promise<BookAnalysisCompletion>;

interface RunningJob {
  runId: string;
  controller: AbortController;
  promise: Promise<void>;
}

declare global {
  var __novelBookAnalysisJobs: Map<string, RunningJob> | undefined;
}

const THINKING_LEVELS = new Set<ThinkingLevel>(["minimal", "low", "medium", "high", "xhigh", "max"]);
export const BOOK_ANALYSIS_REQUEST_TIMEOUT_MS = 150_000;
export const BOOK_ANALYSIS_MAX_RETRIES = 0;
const DEEP_REPORT_SECTION_MARKERS = [
  "overview",
  "opening",
  "structureMap",
  "closeReadings",
  "characters",
  "conflictEmotion",
  "informationGaps",
  "echoes",
  "critique",
  "transferableMethods",
] as const;
const WORKFLOW_PATH = path.join(
  "novel-domains",
  "short-form",
  "workflows",
  "SHORT-BOOK-ANALYSIS-MVP.md",
);

function jobs(): Map<string, RunningJob> {
  if (!globalThis.__novelBookAnalysisJobs) globalThis.__novelBookAnalysisJobs = new Map();
  return globalThis.__novelBookAnalysisJobs;
}

function usageFromMessage(message: AssistantMessage, elapsedMs: number): BookAnalysisUsage {
  return {
    provider: message.provider,
    modelId: message.responseModel ?? message.model,
    input: message.usage.input,
    output: message.usage.output,
    cacheRead: message.usage.cacheRead,
    cacheWrite: message.usage.cacheWrite,
    totalTokens: message.usage.totalTokens,
    cost: message.usage.cost.total,
    elapsedMs,
    recordedAt: new Date(message.timestamp).toISOString(),
  };
}

function workspaceRootForProject(projectPath: string): string {
  // <workspace>/data/projects/book-analysis/short/<projectId>
  return path.resolve(projectPath, "..", "..", "..", "..", "..");
}

async function readDeepAnalysisWorkflow(projectPath: string): Promise<string> {
  const workflowPath = path.join(workspaceRootForProject(projectPath), WORKFLOW_PATH);
  const workflow = await readFile(workflowPath, "utf8").catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`缺少短篇深度拆书工作流：${detail}`);
  });
  if (!workflow.trim()) throw new Error("短篇深度拆书工作流为空");
  return workflow;
}

function workTitleFromFileName(fileName: string): string {
  return fileName.replace(/\.txt$/iu, "").trim() || "未命名作品";
}

function analysisScopeForState(state: BookAnalysisState): string {
  if (state.chapters.some((chapter) => chapter.hasReliableHeading)) {
    return `当前提供的完整文本（原文含 ${state.chapters.length} 个章节导航）`;
  }
  return "当前提供的完整文本（原文未识别到可靠章节标题，按全文分析）";
}

function unwrapGrammarSubmission(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (!value.endsWith(DEEP_BOOK_ANALYSIS_GRAMMAR_TERMINATOR)) {
    throw new Error("模型提交的拆书报告缺少完整结束标记");
  }
  return value.slice(0, -DEEP_BOOK_ANALYSIS_GRAMMAR_TERMINATOR.length);
}

async function createCompletion(selection: BookAnalysisModelSelection): Promise<BookAnalysisCompletion> {
  const { runtime, registry } = await createPiRuntime();
  const model = registry.find(selection.provider, selection.modelId);
  if (!model) throw new Error(`模型不可用：${selection.provider}/${selection.modelId}`);
  const auth = await runtime.getAuth(model);
  if (!auth?.auth.apiKey) throw new Error(`模型缺少可用凭据：${selection.provider}`);
  const reasoning = selection.thinkingLevel && THINKING_LEVELS.has(selection.thinkingLevel as ThinkingLevel)
    ? selection.thinkingLevel as ThinkingLevel
    : undefined;
  const supportsGrammar = model.compat
    ? "supportsOpenAIGrammarTools" in model.compat && model.compat.supportsOpenAIGrammarTools === true
    : false;
  const submit = deepBookAnalysisToolForModel(supportsGrammar);
  return async (prompt: string, maxTokens: number, signal: AbortSignal, onProgress) => {
    const startedAt = Date.now();
    const submissionPrompt = submit.resultArgument
      ? `${prompt}\n\n<submission_note>请把完整报告 JSON 对象直接写入 ${DEEP_BOOK_ANALYSIS_SUBMIT_TOOL_NAME} 工具的 report 输入；不要把 JSON 再包成字符串字面量，也不要输出普通文本。</submission_note>`
      : prompt;
    const stream = streamSimple(model, {
      messages: [{ role: "user", content: submissionPrompt, timestamp: Date.now() }],
      tools: [submit.tool],
    }, {
      apiKey: auth.auth.apiKey,
      headers: auth.auth.headers,
      signal,
      ...(reasoning ? { reasoning } : {}),
      maxTokens,
      timeoutMs: BOOK_ANALYSIS_REQUEST_TIMEOUT_MS,
      maxRetries: BOOK_ANALYSIS_MAX_RETRIES,
      maxRetryDelayMs: 30_000,
      cacheRetention: "none",
      toolChoice: "auto",
    });
    let lastReportedAt = 0;
    let lastReportedCharacters = -1;
    let lastReportedSection = 0;
    let lastActivity: "thinking" | "writing" | null = null;
    for await (const event of stream) {
      let activity: "thinking" | "writing" | null = null;
      let generatedCharacters = lastReportedCharacters < 0 ? 0 : lastReportedCharacters;
      let currentReportSection = lastReportedSection;
      if (event.type === "thinking_start" || event.type === "thinking_delta") {
        activity = "thinking";
      } else if (event.type === "toolcall_start" || event.type === "toolcall_delta" || event.type === "toolcall_end") {
        activity = "writing";
        const reportCall = event.partial.content.find((block): block is ToolCall => (
          block.type === "toolCall" && block.name === DEEP_BOOK_ANALYSIS_SUBMIT_TOOL_NAME
        ));
        const reportInput = reportCall?.arguments?.report;
        generatedCharacters = typeof reportInput === "string" ? [...reportInput].length : generatedCharacters;
        if (typeof reportInput === "string") {
          currentReportSection = DEEP_REPORT_SECTION_MARKERS.reduce((latest, marker, index) => (
            reportInput.includes(`"${marker}"`) ? index + 1 : latest
          ), 0);
        }
      }
      if (!activity || !onProgress) continue;
      const now = Date.now();
      const activityChanged = activity !== lastActivity;
      const sectionChanged = currentReportSection !== lastReportedSection;
      const enoughText = generatedCharacters - lastReportedCharacters >= 250;
      if (!activityChanged && !sectionChanged && !enoughText && now - lastReportedAt < 1_000) continue;
      await onProgress({ activity, generatedCharacters, currentReportSection });
      lastReportedAt = now;
      lastReportedCharacters = generatedCharacters;
      lastReportedSection = currentReportSection;
      lastActivity = activity;
    }
    const message = await stream.result();
    if (message.stopReason === "error" || message.stopReason === "aborted" || message.stopReason === "length") {
      throw new Error(message.errorMessage ?? `模型调用未完整结束：${message.stopReason}`);
    }
    const toolCall = message.content.find((block): block is ToolCall => (
      block.type === "toolCall" && block.name === DEEP_BOOK_ANALYSIS_SUBMIT_TOOL_NAME
    ));
    if (!toolCall || !toolCall.arguments || typeof toolCall.arguments !== "object" || Array.isArray(toolCall.arguments)) {
      throw new Error("模型没有通过结构化工具提交拆书报告");
    }
    const submittedResult = submit.resultArgument ? toolCall.arguments[submit.resultArgument] : toolCall.arguments;
    const rawResult = submit.resultArgument ? unwrapGrammarSubmission(submittedResult) : submittedResult;
    let result: unknown = rawResult;
    if (typeof rawResult === "string") {
      try {
        result = JSON.parse(rawResult) as unknown;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`模型提交的拆书报告不是完整 JSON：${detail}`);
      }
    }
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new Error("模型提交的拆书报告必须是 JSON 对象");
    }
    return { result: result as Record<string, unknown>, usage: usageFromMessage(message, Date.now() - startedAt) };
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function markPaused(projectPath: string, error?: unknown): Promise<void> {
  const state = await readBookAnalysisState(projectPath);
  const now = new Date().toISOString();
  const aborted = !error || isAbortError(error);
  state.status = "paused";
  state.updatedAt = now;
  state.run = null;
  for (const chapter of state.chapters) {
    if (chapter.status !== "running") continue;
    if (aborted) {
      chapter.status = "pending";
      delete chapter.failedAt;
      delete chapter.error;
    } else {
      chapter.status = "failed";
      chapter.failedAt = now;
      chapter.error = {
        code: "DEEP_ANALYSIS_FAILED",
        message: error instanceof Error ? error.message : String(error),
        retryable: true,
      };
    }
  }
  if (state.summary?.status === "running") {
    state.summary = aborted
      ? { status: "pending", startedAt: state.summary.startedAt }
      : {
          status: "failed",
          startedAt: state.summary.startedAt,
          failedAt: now,
          error: {
            code: "DEEP_ANALYSIS_FAILED",
            message: error instanceof Error ? error.message : String(error),
            retryable: true,
          },
        };
  }
  if (aborted) {
    delete state.lastError;
  } else {
    state.lastError = {
      code: "ANALYSIS_FAILED",
      message: error instanceof Error ? error.message : String(error),
      retryable: true,
    };
  }
  await writeBookAnalysisState(projectPath, state);
}

async function setRunPhase(projectPath: string, runId: string, phase: "reading" | "analyzing" | "saving"): Promise<void> {
  const state = await readBookAnalysisState(projectPath);
  if (state.run?.runId !== runId) throw new DOMException("Aborted", "AbortError");
  const now = new Date().toISOString();
  state.run.phase = phase;
  state.run.progressPercent = phase === "reading" ? 18 : phase === "analyzing" ? 22 : 94;
  if (phase === "analyzing") state.run.activity = "thinking";
  state.run.updatedAt = now;
  state.updatedAt = now;
  await writeBookAnalysisState(projectPath, state);
}

async function setRunProgress(
  projectPath: string,
  runId: string,
  progress: {
    activity: "thinking" | "writing";
    generatedCharacters: number;
    currentReportSection: number;
  },
): Promise<void> {
  const state = await readBookAnalysisState(projectPath);
  if (state.run?.runId !== runId) throw new DOMException("Aborted", "AbortError");
  const now = new Date().toISOString();
  state.run.activity = progress.activity;
  state.run.generatedCharacters = progress.generatedCharacters;
  state.run.currentReportSection = progress.currentReportSection;
  state.run.progressPercent = progress.activity === "thinking"
    ? 24
    : Math.min(90, 30 + (progress.currentReportSection * 6));
  state.run.updatedAt = now;
  state.updatedAt = now;
  await writeBookAnalysisState(projectPath, state);
}

async function executeJob(options: {
  projectPath: string;
  runId: string;
  selection: BookAnalysisModelSelection;
  signal: AbortSignal;
  completionFactory?: BookAnalysisCompletionFactory;
}): Promise<void> {
  try {
    let state = await readBookAnalysisState(options.projectPath);
    const startedAt = new Date().toISOString();
    for (const chapter of state.chapters) {
      chapter.status = "running";
      chapter.attempts += 1;
      chapter.startedAt = startedAt;
      delete chapter.completedAt;
      delete chapter.failedAt;
      delete chapter.error;
    }
    state.summary = { status: "running", startedAt };
    state.updatedAt = startedAt;
    if (state.run?.runId === options.runId) {
      state.run.phase = "reading";
      delete state.run.currentChapterId;
      state.run.updatedAt = startedAt;
    }
    await writeBookAnalysisState(options.projectPath, state);

    const [complete, sourceText, workflow] = await Promise.all([
      (options.completionFactory ?? createCompletion)(options.selection),
      readBookAnalysisSource(options.projectPath),
      readDeepAnalysisWorkflow(options.projectPath),
    ]);
    if (options.signal.aborted) throw new DOMException("Aborted", "AbortError");
    await setRunPhase(options.projectPath, options.runId, "analyzing");

    state = await readBookAnalysisState(options.projectPath);
    if (!state.source) throw new Error("请先导入 TXT 原文");
    const completion = await complete(buildDeepBookAnalysisPrompt({
      workflow,
      workTitle: workTitleFromFileName(state.source.originalFileName),
      originalFileName: state.source.originalFileName,
      analysisScope: analysisScopeForState(state),
      chapters: state.chapters.map((chapter) => ({
        ordinal: chapter.ordinal,
        title: chapter.title,
        hasReliableHeading: chapter.hasReliableHeading,
      })),
      sourceText,
    }), 8_000, options.signal, async (progress) => {
      await setRunProgress(options.projectPath, options.runId, progress);
    });
    if (options.signal.aborted) throw new DOMException("Aborted", "AbortError");
    const report = assertDeepBookAnalysisReport(completion.result);
    await setRunPhase(options.projectPath, options.runId, "saving");
    await writeBookAnalysisResult(options.projectPath, "book-summary.json", {
      kind: "book-summary",
      result: report,
      usage: completion.usage,
    });

    state = await readBookAnalysisState(options.projectPath);
    const completedAt = new Date().toISOString();
    for (const chapter of state.chapters) {
      chapter.status = "completed";
      chapter.completedAt = completedAt;
      chapter.resultPath = "results/book-summary.json";
      delete chapter.failedAt;
      delete chapter.error;
      delete chapter.usage;
    }
    state.status = "completed";
    state.updatedAt = completedAt;
    state.run = null;
    state.summary = {
      status: "completed",
      startedAt: state.summary?.startedAt,
      completedAt,
      usage: completion.usage,
    };
    delete state.lastError;
    await writeBookAnalysisState(options.projectPath, state);
  } catch (error) {
    await markPaused(options.projectPath, options.signal.aborted ? undefined : error).catch(() => undefined);
  }
}

export async function startBookAnalysisJob(options: {
  projectPath: string;
  selection: BookAnalysisModelSelection;
  chapterIds?: string[];
  completionFactory?: BookAnalysisCompletionFactory;
}): Promise<BookAnalysisState> {
  const projectPath = options.projectPath;
  if (jobs().has(projectPath)) throw new Error("分析任务已经在运行");
  const state = await readBookAnalysisState(projectPath);
  if (!state.source) throw new Error("请先导入 TXT 原文");
  if (options.chapterIds !== undefined) {
    throw new Error("新版深度拆书以整本为分析单位，章节仅用于原文导航");
  }
  const now = new Date().toISOString();
  const runId = randomUUID();
  state.status = "running";
  state.updatedAt = now;
  state.run = {
    runId,
    provider: options.selection.provider,
    modelId: options.selection.modelId,
    ...(options.selection.thinkingLevel ? { thinkingLevel: options.selection.thinkingLevel } : {}),
    chapterIds: state.chapters.map((chapter) => chapter.chapterId),
    phase: "queued",
    progressPercent: 5,
    generatedCharacters: 0,
    startedAt: now,
    updatedAt: now,
  };
  state.summary = null;
  delete state.lastError;
  await writeBookAnalysisState(projectPath, state);
  const controller = new AbortController();
  const promise = executeJob({
    projectPath,
    runId,
    selection: options.selection,
    signal: controller.signal,
    ...(options.completionFactory ? { completionFactory: options.completionFactory } : {}),
  }).finally(() => {
    if (jobs().get(projectPath)?.runId === runId) jobs().delete(projectPath);
  });
  jobs().set(projectPath, { runId, controller, promise });
  return state;
}

export async function stopBookAnalysisJob(projectPath: string): Promise<BookAnalysisState> {
  const job = jobs().get(projectPath);
  if (job) {
    job.controller.abort();
    await job.promise;
    return readBookAnalysisState(projectPath);
  }
  const state = await readBookAnalysisState(projectPath);
  if (state.status === "running") {
    await markPaused(projectPath);
    return readBookAnalysisState(projectPath);
  }
  return state;
}

export function isBookAnalysisJobActive(projectPath: string): boolean {
  return jobs().has(projectPath);
}
