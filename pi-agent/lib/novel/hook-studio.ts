import { lstat, readFile } from "node:fs/promises";
import path from "node:path";

import { completeSimple } from "@earendil-works/pi-ai/compat";
import type { ThinkingLevel, Tool, ToolCall } from "@earendil-works/pi-ai";
import { Type } from "typebox";

import { createPiRuntime } from "../pi-runtime.ts";
import { planModelResponseBudget, modelResponseTimeout, MODEL_OUTPUT_LIMIT_MESSAGE } from "../model-response-budget.mjs";
import { estimateShortInputTokens } from "./short-model-budget.ts";
import { resolveNovelWorkspaceRoot } from "./workspace-root.ts";
import { generationSignal } from "./generation-cancellation.ts";

export type HookStudioMode = "setup" | "existing";
export type HookStudioPosition = "opening" | "chapter_end";
export type HookStudioDirection = "balanced" | "stronger" | "restrained" | "new_angle";

export interface HookStudioRequest {
  mode: HookStudioMode;
  position: HookStudioPosition;
  content: string;
  context?: string;
  genre?: string;
  requirements?: string;
  direction: HookStudioDirection;
  provider: string;
  modelId: string;
  thinkingLevel?: string;
}

export interface HookStudioCandidate {
  id: string;
  label: string;
  hookText: string;
  mechanism: string;
  whyEffective: string[];
  readerQuestion: string;
  benefits: string[];
  continuation: string;
  risk: string;
  setupNeeded: string;
}

export interface HookStudioResult {
  position: HookStudioPosition;
  mode: HookStudioMode;
  inputReading: {
    summary: string;
    strengths: string[];
    issues: string[];
  };
  candidates: [HookStudioCandidate, HookStudioCandidate, HookStudioCandidate];
  methodNote: string;
}

export interface HookStudioCompletionSelection {
  provider: string;
  modelId: string;
  thinkingLevel?: string;
}

export type HookStudioCompletion = (
  prompt: string,
  selection: HookStudioCompletionSelection,
) => Promise<unknown>;

export interface GenerateHookStudioOptions {
  knowledge?: string;
  complete?: HookStudioCompletion;
}

const HOOK_STUDIO_TOOL_NAME = "submit_hook_studio_result";
const MAX_CONTENT_LENGTH = 20_000;
const MAX_CONTEXT_LENGTH = 12_000;
const MAX_REQUIREMENTS_LENGTH = 2_000;
const MAX_GENRE_LENGTH = 80;
const HOOK_STUDIO_TIMEOUT_MS = 120_000;
const HOOK_STUDIO_MAX_RETRIES = 0;
const THINKING_LEVELS = new Set<ThinkingLevel>(["minimal", "low", "medium", "high", "xhigh", "max"]);

const text = Type.String();
const textList = Type.Array(Type.String(), { maxItems: 6 });

export function createHookStudioTool(expected: Pick<HookStudioRequest, "position" | "mode">) {
  return {
    name: HOOK_STUDIO_TOOL_NAME,
    description: "提交三个可直接使用的小说开篇或章末钩子候选，并说明每个候选为什么有效。不要输出普通聊天文本。",
    parameters: Type.Object({
      position: Type.Literal(expected.position),
      mode: Type.Literal(expected.mode),
      inputReading: Type.Object({
        summary: text,
        strengths: textList,
        issues: textList,
      }, { additionalProperties: false }),
      candidates: Type.Array(Type.Object({
        id: text,
        label: text,
        hookText: text,
        mechanism: text,
        whyEffective: textList,
        readerQuestion: text,
        benefits: textList,
        continuation: text,
        risk: text,
        setupNeeded: text,
      }, { additionalProperties: false }), { minItems: 3, maxItems: 3 }),
      methodNote: text,
    }, { additionalProperties: false }),
    constrainedSampling: { type: "json_schema", strict: "prefer" },
  } satisfies Tool;
}

const FALLBACK_KNOWLEDGE = `
开篇要从故事开始运动的附近进入：第一屏尽快出现具体异常、人物当前目标和必须处理的问题。
开篇不能只靠背景介绍、标签、神秘名词或作者宣布；要让人物通过压力下的选择与行动证明故事承诺。
章末先结算本章主要承诺，再由已经出现的事实、关系变化、选择或后果抛出一个具体、明确、暂未回答的问题。
电话、陌生人、事故、通知和神秘消息不能作为临时救场；除非它们由前文因果建立，并且下一章会处理人物回应。
每个钩子都必须回答：读者此刻具体想确认什么，下一段或下一章如何兑现，为什么符合当前人物。
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim();
}

function optionalText(value: unknown, label: string, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${label}格式无效`);
  const result = value.trim();
  if (result.length > maxLength) throw new Error(`${label}不能超过 ${maxLength} 个字符`);
  return result || undefined;
}

function stringList(value: unknown, label: string, allowEmpty = true): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
    throw new Error(`${label}格式无效`);
  }
  const result = value.map((item) => item.trim());
  if (!allowEmpty && result.length === 0) throw new Error(`${label}不能为空`);
  return result;
}

export function assertHookStudioRequest(value: unknown): HookStudioRequest {
  if (!isRecord(value)) throw new Error("请求格式无效");
  const mode = value.mode;
  if (mode !== "setup" && mode !== "existing") throw new Error("模式无效");
  const position = value.position;
  if (position !== "opening" && position !== "chapter_end") throw new Error("钩子位置无效");
  const direction = value.direction === undefined ? "balanced" : value.direction;
  if (direction !== "balanced" && direction !== "stronger" && direction !== "restrained" && direction !== "new_angle") {
    throw new Error("强化方向无效");
  }
  const content = requiredText(value.content, "输入内容");
  if (content.length > MAX_CONTENT_LENGTH) throw new Error(`输入内容不能超过 ${MAX_CONTENT_LENGTH} 个字符`);
  const provider = requiredText(value.provider, "模型选择");
  const modelId = requiredText(value.modelId, "模型选择");
  const context = optionalText(value.context, "补充上下文", MAX_CONTEXT_LENGTH);
  const genre = optionalText(value.genre, "题材", MAX_GENRE_LENGTH);
  const requirements = optionalText(value.requirements, "额外要求", MAX_REQUIREMENTS_LENGTH);
  const thinkingLevel = optionalText(value.thinkingLevel, "推理强度", 24);
  if (thinkingLevel && thinkingLevel !== "off" && !THINKING_LEVELS.has(thinkingLevel as ThinkingLevel)) throw new Error("推理强度无效");
  return {
    mode,
    position,
    content,
    direction,
    provider,
    modelId,
    ...(context ? { context } : {}),
    ...(genre ? { genre } : {}),
    ...(requirements ? { requirements } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
  };
}

function directionInstruction(direction: HookStudioDirection): string {
  switch (direction) {
    case "stronger": return "在不凭空增加设定的前提下，提高第一屏的压力、动作和不可逆感。";
    case "restrained": return "减少夸张解释和大词，用更克制、更具体的动作或细节制造问题。";
    case "new_angle": return "保留故事事实，换一个与常规方案明显不同的切入角度。";
    default: return "在抓力、人物可信度和后续可兑现性之间保持平衡。";
  }
}

export function buildHookStudioPrompt(input: Omit<HookStudioRequest, "provider" | "modelId" | "thinkingLevel"> & { knowledge: string }): string {
  const positionLabel = input.position === "opening" ? "章节开篇钩子" : "章末钩子";
  const modeLabel = input.mode === "setup" ? "用户只有设定，帮助用户直接写出正文" : "用户已有一段文字，先判断问题，再给出可替换的正文";
  const context = input.context ? `\n<additional_context>\n${input.context}\n</additional_context>` : "";
  const genre = input.genre ? `\n<genre>${input.genre}</genre>` : "";
  const requirements = input.requirements ? `\n<user_requirements>\n${input.requirements}\n</user_requirements>` : "";
  const lengthRule = input.position === "opening"
    ? "开篇正文通常写 120 到 320 个中文字符，必须像小说正文，不要写成大纲。"
    : "章末正文通常写 60 到 180 个中文字符，必须像可直接放入章末的小说正文。";

  return `你是小说钩子编辑，不是泛泛而谈的灵感聊天机器人。
本次任务：${positionLabel}；${modeLabel}。
本次请求固定字段：position="${input.position}"；mode="${input.mode}"。输出必须原样使用，不得根据素材重新判断或改写。
强化方向：${directionInstruction(input.direction)}

<hook_method_knowledge>
${input.knowledge}
</hook_method_knowledge>

<user_material>
${input.content}
</user_material>${context}${genre}${requirements}

严格遵守：
1. 严格返回 3 个候选方案，三个方案的主导机制或切入角度要有真实差异，不能只是同义改写。
2. 每个候选必须给出可直接使用的 hookText、为什么有效、读者会追问什么和具体好处。
3. ${lengthRule}
4. 只使用用户材料中已成立的事实；可以补充局部动作、感官和表达，但不要凭空创造会改变剧情的关键人物、规则或事故。无法确定时写入 setupNeeded。
5. 不要使用作者宣布式假 Hook，例如“她不知道的是”“真正的麻烦才刚刚开始”“这一切远没有结束”。
6. 不要为了制造刺激临时添加电话、陌生人、系统通知、事故或新规则；除非用户材料已经建立它们的因果。
7. 章末钩子必须先让本章已有承诺或局部结果成立，再留下具体问题；不能只截断高潮。
8. 输出中的 methodNote 只总结本次采用的写法，不要引用或复制任何学习案例原句。
9. 所有文本直接写给作者看，不要出现 JSON 之外的解释、Markdown 代码块或前后客套话。`;
}

export const HOOK_STUDIO_POLICY_PATH = "novel-domains/shared/prompts/hook-studio.md";

export async function loadHookStudioKnowledge(workspaceRoot?: string | null): Promise<string> {
  const root = workspaceRoot ?? await resolveNovelWorkspaceRoot();
  if (!root) return FALLBACK_KNOWLEDGE.trim();
  const target = path.join(root, HOOK_STUDIO_POLICY_PATH);
  const state = await lstat(target).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  if (!state?.isFile() || state.isSymbolicLink() || state.size > 64_000) throw new Error("钩子工坊专属规则缺失或无效，请修复运行资源");
  const policy = (await readFile(target, "utf8")).trim();
  if (!policy) throw new Error("钩子工坊专属规则为空");
  return policy;
}

function normalizeCandidate(value: unknown, index: number): HookStudioCandidate {
  if (!isRecord(value)) throw new Error(`第 ${index + 1} 个候选方案格式无效`);
  return {
    id: requiredText(value.id, `第 ${index + 1} 个候选方案 ID`),
    label: requiredText(value.label, `第 ${index + 1} 个候选方案名称`),
    hookText: requiredText(value.hookText, `第 ${index + 1} 个候选方案正文`),
    mechanism: requiredText(value.mechanism, `第 ${index + 1} 个候选方案机制`),
    whyEffective: stringList(value.whyEffective, `第 ${index + 1} 个候选方案的有效原因`, false),
    readerQuestion: requiredText(value.readerQuestion, `第 ${index + 1} 个候选方案的读者问题`),
    benefits: stringList(value.benefits, `第 ${index + 1} 个候选方案的好处`, false),
    continuation: requiredText(value.continuation, `第 ${index + 1} 个候选方案的后续承接`),
    risk: requiredText(value.risk, `第 ${index + 1} 个候选方案的风险`),
    setupNeeded: requiredText(value.setupNeeded, `第 ${index + 1} 个候选方案的前置条件`),
  };
}

export function normalizeHookStudioResult(value: unknown, expected?: Pick<HookStudioRequest, "position" | "mode">): HookStudioResult {
  if (!isRecord(value)) throw new Error("模型返回的钩子结果格式无效");
  const position = value.position;
  const mode = value.mode;
  if (position !== "opening" && position !== "chapter_end") throw new Error("模型返回的钩子位置无效");
  if (mode !== "setup" && mode !== "existing") throw new Error("模型返回的钩子模式无效");
  if (expected && position !== expected.position) {
    throw new Error(`模型返回的钩子位置与本次选择不一致：请求 ${expected.position}，返回 ${position}`);
  }
  if (expected && mode !== expected.mode) {
    throw new Error(`模型返回的钩子输入模式与本次选择不一致：请求 ${expected.mode}，返回 ${mode}`);
  }
  if (!isRecord(value.inputReading)) throw new Error("模型没有返回输入判断");
  if (!Array.isArray(value.candidates) || value.candidates.length !== 3) throw new Error("必须正好有 3 个候选方案");
  const candidates = value.candidates.map((candidate, index) => normalizeCandidate(candidate, index)) as [HookStudioCandidate, HookStudioCandidate, HookStudioCandidate];
  return {
    position,
    mode,
    inputReading: {
      summary: requiredText(value.inputReading.summary, "输入判断"),
      strengths: stringList(value.inputReading.strengths, "输入优势"),
      issues: stringList(value.inputReading.issues, "输入问题"),
    },
    candidates,
    methodNote: requiredText(value.methodNote, "方法说明"),
  };
}

function parseTextResult(textValue: string): unknown {
  const trimmed = textValue.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    throw new Error("模型没有返回可读取的钩子结果");
  }
}

async function createModelCompletion(selection: HookStudioCompletionSelection & Pick<HookStudioRequest, "position" | "mode">): Promise<HookStudioCompletion> {
  const { registry } = await createPiRuntime();
  const model = registry.find(selection.provider, selection.modelId);
  if (!model) throw new Error(`模型不可用：${selection.provider}/${selection.modelId}`);
  const auth = await registry.getApiKeyAndHeaders(model);
  if (!auth.ok) throw new Error(auth.error);
  if (!auth.apiKey) throw new Error(`模型缺少可用凭据：${selection.provider}`);
  const reasoning = selection.thinkingLevel && THINKING_LEVELS.has(selection.thinkingLevel as ThinkingLevel)
    ? selection.thinkingLevel as ThinkingLevel
    : undefined;

  return async (prompt) => {
    const signal = generationSignal();
    signal?.throwIfAborted();
    const tool = createHookStudioTool(selection);
    const budget = planModelResponseBudget(model, estimateShortInputTokens(prompt + JSON.stringify(tool)));
    const message = await completeSimple(model, {
      messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
      tools: [tool],
    }, {
      apiKey: auth.apiKey,
      signal,
      headers: auth.headers,
      ...(reasoning ? { reasoning } : {}),
      maxTokens: budget.maxTokens,
      timeoutMs: modelResponseTimeout(selection.thinkingLevel, HOOK_STUDIO_TIMEOUT_MS),
      maxRetries: HOOK_STUDIO_MAX_RETRIES,
      cacheRetention: "none",
      toolChoice: "auto",
    });
    signal?.throwIfAborted();
    if (message.stopReason === "length") throw new Error(MODEL_OUTPUT_LIMIT_MESSAGE);
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      throw new Error(message.errorMessage ?? `模型调用未完整结束：${message.stopReason}`);
    }
    const toolCall = message.content.find((block): block is ToolCall => (
      block.type === "toolCall" && block.name === HOOK_STUDIO_TOOL_NAME
    ));
    if (toolCall?.arguments && typeof toolCall.arguments === "object" && !Array.isArray(toolCall.arguments)) {
      return toolCall.arguments;
    }
    const textContent = message.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");
    if (textContent) return parseTextResult(textContent);
    throw new Error("模型没有提交钩子结果");
  };
}

export async function generateHookStudio(
  rawInput: unknown,
  options: GenerateHookStudioOptions = {},
): Promise<HookStudioResult> {
  const input = assertHookStudioRequest(rawInput);
  const knowledge = options.knowledge?.trim() || await loadHookStudioKnowledge();
  const prompt = buildHookStudioPrompt({ ...input, knowledge });
  const completion = options.complete ?? await createModelCompletion(input);
  const result = await completion(prompt, input);
  return normalizeHookStudioResult(result, input);
}
