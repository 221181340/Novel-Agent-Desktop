import type { AgentMessage, AssistantMessage } from "./types";
import type { AgentPhase } from "../hooks/agent-session/agent-phase.ts";

export function splitActiveThinking(streamingMessage: Partial<AgentMessage> | null) {
  if (!streamingMessage || streamingMessage.role !== "assistant") {
    return { activeThinking: "", visibleStreamingMessage: streamingMessage };
  }

  const content = (streamingMessage as Partial<AssistantMessage>).content ?? [];
  const activeThinking = content
    .filter((block) => block.type === "thinking")
    .map((block) => block.thinking)
    .join("\n\n");
  const visibleContent = content.filter((block) => block.type !== "thinking");
  const visibleStreamingMessage = visibleContent.length > 0
    ? ({ ...streamingMessage, content: visibleContent } as Partial<AgentMessage>)
    : null;

  return { activeThinking, visibleStreamingMessage };
}

/** Keep the thinking attached to an executing tool visible after message_end. */
export function resolveActiveThinking(
  streamingMessage: Partial<AgentMessage> | null,
  messages: readonly AgentMessage[],
  phase: AgentPhase,
) {
  const current = splitActiveThinking(streamingMessage);
  if (current.activeThinking.trim()) return { ...current, thinkingSource: "live" as const };
  if (phase?.kind === "running_tools") {
    const activeIds = new Set(phase.tools.map(tool => tool.id));
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index];
      if (message.role === "user") break;
      if (message.role !== "assistant" || !message.content.some(block => block.type === "toolCall" && activeIds.has(block.toolCallId))) continue;
      const prior = splitActiveThinking(message);
      if (prior.activeThinking.trim()) return { ...current, activeThinking: prior.activeThinking, thinkingSource: "tool-preparation" as const };
    }
  }
  return { ...current, thinkingSource: null };
}
