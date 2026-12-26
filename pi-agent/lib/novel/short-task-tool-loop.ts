import type { AssistantMessage, Message, Tool, ToolCall, ToolResultMessage, Usage } from "@earendil-works/pi-ai";
import { ShortIncompleteModelError } from "./short-model-stream.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export interface ShortToolExecutionRecord { toolName: string; callId: string; isError: boolean; argumentsSha256: string; resultSha256: string }

export async function runShortTaskToolLoop(options: {
  prompt: string;
  maxTokens: number;
  maxModelRounds: number;
  maxToolCalls: number;
  tools: Tool[];
  signal: AbortSignal;
  request(messages: Message[], tools: Tool[], maxTokens: number): Promise<AssistantMessage>;
  execute(call: ToolCall, signal: AbortSignal): Promise<ToolResultMessage>;
  onResponse(message: AssistantMessage, round: number, usage: Usage): Promise<void>;
  onToolResult(call: ToolCall, result: ToolResultMessage, round: number): Promise<void>;
}) {
  const messages: Message[] = [{ role: "user", content: options.prompt, timestamp: Date.now() }];
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  let toolCalls = 0;
  function addUsage(current: Usage) {
    for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const) usage[key] += current[key];
    for (const key of ["input", "output", "cacheRead", "cacheWrite", "total"] as const) usage.cost[key] += current.cost[key];
  }
  for (let round = 0; round < options.maxModelRounds; round++) {
    options.signal.throwIfAborted();
    const allowed = round === options.maxModelRounds - 1 || toolCalls >= options.maxToolCalls ? [] : options.tools;
    let response: AssistantMessage;
    try { response = await options.request(messages, allowed, options.maxTokens); }
    catch (error) {
      if (error instanceof ShortIncompleteModelError) {
        addUsage(error.messageSnapshot.usage);
        error.messageSnapshot.usage = { ...usage, cost: { ...usage.cost } };
        throw error;
      }
      throw error;
    }
    addUsage(response.usage);
    await options.onResponse(response, round, { ...usage, cost: { ...usage.cost } });
    if (response.stopReason === "stop") return { message: { ...response, usage }, modelRounds: round + 1, toolCalls };
    const calls = response.content.filter(block => block.type === "toolCall");
    if (response.stopReason !== "toolUse" || !calls.length || !allowed.length) throw new ShortIncompleteModelError({ ...response, usage });
    if (toolCalls + calls.length > options.maxToolCalls) throw new ShortTaskValidationError("SHORT_TOOL_BUDGET_EXCEEDED", "本次资料读取已达到工具调用次数限制，模型响应已保留，未保存不完整正文");
    messages.push(response);
    for (const call of calls) {
      const result = await options.execute(call, options.signal);
      toolCalls++;
      await options.onToolResult(call, result, round);
      messages.push(result);
    }
  }
  throw new ShortTaskValidationError("SHORT_TOOL_BUDGET_EXCEEDED", "资料查证未在本次调用范围内完成，已保留调用记录");
}
