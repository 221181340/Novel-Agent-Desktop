import type { AgentMessage } from "./types.ts";
import { novelUserError } from "./novel/user-facing-error.ts";

/** Author mode renders prose-bearing assistant turns, never internal-only rows. */
export function isAuthorVisibleConversationMessage(message: AgentMessage): boolean {
  if (message.role !== "assistant") return true;
  if (message.stopReason === "error") return true;
  return message.content.some((block) => block.type === "text" && block.text.trim().length > 0);
}

/** Display provider failures without mutating the persisted model response. */
export function authorDisplayMessage(message: AgentMessage): AgentMessage {
  if (message.role !== "assistant" || message.stopReason !== "error") return message;
  const reason = novelUserError(message.errorMessage, "模型请求失败，请检查连接后从当前进度继续。");
  return { ...message, content: [...message.content,
    { type: "text", text: `生成已中断：${reason}\n已保存的内容仍可使用，请从当前进度继续。` }] };
}
