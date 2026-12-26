import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import { reportShortModelOutput } from "./short-task-progress.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";
import { MODEL_OUTPUT_LIMIT_MESSAGE } from "../model-response-budget.mjs";

const count = (text: string) => text.replace(/\s/gu, "").length;

export class ShortIncompleteModelError extends ShortTaskValidationError {
  readonly messageSnapshot: AssistantMessage;
  readonly failureCode: string;

  constructor(message: AssistantMessage) {
    // Provider text can contain credentials or echoed input. Retain a useful,
    // fixed diagnostic without copying arbitrary provider text into UI/traces.
    const detail = message.errorMessage ?? "";
    const failure = message.stopReason === "length" ? ["MODEL_OUTPUT_LIMIT", MODEL_OUTPUT_LIMIT_MESSAGE]
      : /timeout|timed out|ETIMEDOUT/iu.test(detail) ? ["MODEL_TIMEOUT", "模型响应超时，未收到完整结果；可稍后重试或手动调整推理强度"]
      : /fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket|network|connection|TLS|certificate/iu.test(detail) ? ["MODEL_NETWORK_ERROR", "模型连接失败，请检查网络和代理"]
      : /401|403|unauthori[sz]ed|authentication|token.*expired|accountId/iu.test(detail) ? ["MODEL_AUTH_ERROR", "模型登录凭据无效或已过期，请重新登录"]
      : /429|rate.?limit/iu.test(detail) ? ["MODEL_RATE_LIMIT", "请求暂时限流，请稍后重新生成；项目和已保存稿件保留"]
      : /402|usage.?limit|quota|billing|balance/iu.test(detail) ? ["MODEL_USAGE_LIMIT", "模型额度不足，请检查账号额度"]
      : /context.*length|context.*window|too many tokens|input.*too long/iu.test(detail) ? ["MODEL_CONTEXT_LIMIT", "输入超过模型上下文上限"]
      : /invalid.*(?:tool|schema|parameter)|unsupported|not supported|400|422/iu.test(detail) ? ["MODEL_REQUEST_REJECTED", "模型拒绝请求参数或工具定义"]
      : ["MODEL_CALL_INCOMPLETE", `模型调用未完整结束或未返回正文：${message.stopReason}`];
    super("MODEL_CALL_INCOMPLETE", failure[1]);
    this.failureCode = failure[0];
    this.messageSnapshot = { role: "assistant", api: message.api, provider: message.provider, model: message.model,
      ...(message.responseModel ? { responseModel: message.responseModel } : {}),
      content: message.content.filter(block => block.type === "text"), usage: message.usage,
      stopReason: message.stopReason, timestamp: message.timestamp };
  }
}

/** Consume SDK output without forwarding prose, tool calls or private reasoning to progress clients. */
export async function consumeShortModelStream(events: AsyncIterable<AssistantMessageEvent>, now = Date.now, allowToolCalls = false): Promise<AssistantMessage> {
  const blocks = new Map<number, number>();
  let outputChars = 0;
  let lastReport = -Infinity;
  let reportedText = false;
  const report = (thinking = false, force = false) => {
    const time = now();
    if (force || time - lastReport >= 200 || (outputChars > 0 && !reportedText)) {
      reportShortModelOutput(outputChars, thinking);
      lastReport = time;
      reportedText ||= outputChars > 0;
    }
  };
  for await (const event of events) {
    if (event.type === "text_delta" || event.type === "text_end") {
      const before = blocks.get(event.contentIndex) ?? 0;
      const after = event.type === "text_delta" ? before + count(event.delta) : count(event.content);
      blocks.set(event.contentIndex, after);
      outputChars += after - before;
      report();
    } else if (event.type === "thinking_start" || event.type === "thinking_delta") {
      report(true);
    } else if (event.type === "done" || event.type === "error") {
      const message = event.type === "done" ? event.message : event.error;
      outputChars = message.content.reduce((sum, block) => sum + (block.type === "text" ? count(block.text) : 0), 0);
      report(false, true);
      if (allowToolCalls && message.stopReason === "toolUse" && message.content.some(block => block.type === "toolCall")) return message;
      if (message.stopReason === "error" || message.stopReason === "aborted" || message.stopReason === "length"
        || message.stopReason === "toolUse"
        || !message.content.some(block => block.type === "text" && block.text.trim())) {
        throw new ShortIncompleteModelError(message);
      }
      return message;
    }
  }
  throw new ShortTaskValidationError("MODEL_CALL_INCOMPLETE", "模型输出连接中断，未收到完成回执");
}
