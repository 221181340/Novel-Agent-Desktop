import React, { useMemo, useState } from "react";
import { authorDisplayMessage, isAuthorVisibleConversationMessage } from "@/lib/author-message-visibility";
import type { AgentMessage, ToolResultMessage } from "@/lib/types";
import { MessageView, formatUsage } from "./MessageView.tsx";
import type { MessageUsage } from "./MessageView.tsx";

interface MessageListProps {
  messages: AgentMessage[];
  entryIds: string[];
  toolResultsMap: Map<string, ToolResultMessage>;
  nextUserIdx: number[];
  nextAssistantIdx: number[];
  isStreaming: boolean;
  streamingMessage: Partial<AgentMessage> | null;
  isNew: boolean;
  agentRunning: boolean;
  forkingEntryId: string | null;
  onFork: (entryId: string) => void;
  onNavigate: (entryId: string) => void;
  onBranchMessage?: (entryId: string) => void;
  onEditContent: (content: string) => void;
  messageRefs: React.MutableRefObject<(HTMLDivElement | null)[]>;
  lastUserMsgRef: React.MutableRefObject<HTMLDivElement | null>;
  modelNames: Record<string, string>;
  activeAgentIndicator?: React.ReactNode;
  authorMode?: boolean;
}

/** A completed assistant turn that contributes to the author-facing summary. */
export interface AuthorUsageRecord {
  messageIndex: number;
  provider: string;
  model: string;
  usage: MessageUsage;
}

export interface AuthorUsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

/**
 * Keep usage aggregation at the message-list boundary so author mode shows a
 * single session-level disclosure instead of one noisy row per answer.
 */
export function collectAuthorUsage(messages: AgentMessage[]): AuthorUsageRecord[] {
  const records: AuthorUsageRecord[] = [];
  messages.forEach((message, messageIndex) => {
    if (message.role !== "assistant" || !message.usage) return;
    records.push({
      messageIndex,
      provider: message.provider,
      model: message.model,
      usage: message.usage,
    });
  });
  return records;
}

export function summarizeAuthorUsage(records: AuthorUsageRecord[]): AuthorUsageTotals {
  return records.reduce<AuthorUsageTotals>(
    (totals, record) => ({
      input: totals.input + record.usage.input,
      output: totals.output + record.usage.output,
      cacheRead: totals.cacheRead + record.usage.cacheRead,
      cacheWrite: totals.cacheWrite + record.usage.cacheWrite,
      cost: totals.cost + (record.usage.cost?.total ?? 0),
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
  );
}

function modelKey(message: AgentMessage): string | null {
  if (message.role !== "assistant") return null;
  return `${message.provider ?? ""}:${message.model ?? ""}`;
}

function formatUsageCount(value: number): string {
  return Number.isFinite(value) ? Math.max(0, value).toLocaleString() : "0";
}

function formatUsageCost(value: number): string {
  return Number.isFinite(value) ? `$${Math.max(0, value).toFixed(4)}` : "$0.0000";
}

function AuthorUsageSummary({
  records,
  modelNames,
}: {
  records: AuthorUsageRecord[];
  modelNames: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const totals = useMemo(() => summarizeAuthorUsage(records), [records]);
  const totalTokens = totals.input + totals.output;
  const compactParts = [`${records.length} 次调用`];
  if (totalTokens > 0) compactParts.push(`${formatUsageCount(totalTokens)} tokens`);
  if (totals.cost > 0) compactParts.push(formatUsageCost(totals.cost));

  return (
    <details
      data-author-usage-summary="true"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="mb-3 overflow-hidden rounded-panel border border-border bg-bg-subtle text-[12px] text-text-muted"
    >
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2.5 text-text-muted transition-colors hover:bg-bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <span className="font-medium text-text">本次用量</span>
        <span className="ml-auto truncate text-[11px] tabular-nums text-text-dim">
          {compactParts.join(" · ")}
        </span>
      </summary>
      <div hidden={!open} className="border-t border-border">
        <div className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-2 text-[11px] text-text-dim">
          <span>输入 {formatUsageCount(totals.input)}</span>
          <span>输出 {formatUsageCount(totals.output)}</span>
          <span>缓存读取 {formatUsageCount(totals.cacheRead)}</span>
          <span>缓存写入 {formatUsageCount(totals.cacheWrite)}</span>
          <span>费用 {formatUsageCost(totals.cost)}</span>
        </div>
        <div className="divide-y divide-border border-t border-border">
          {records.map((record, index) => {
            const model =
              modelNames[`${record.provider}:${record.model}`]
              ?? modelNames[record.model]
              ?? record.model
              ?? "AI";
            const detail = formatUsage(record.usage, { includeCacheWrite: true }) || "—";
            return (
              <div
                key={`${record.messageIndex}-${record.provider}-${record.model}-${index}`}
                className="flex min-w-0 items-center gap-3 px-3 py-2"
              >
                <span className="min-w-0 flex-1 truncate text-text-muted" title={model}>
                  {model}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-text-dim">{detail}</span>
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}

export const MessageList = React.memo(function MessageList({
  messages, entryIds, toolResultsMap, nextUserIdx, nextAssistantIdx,
  isStreaming, streamingMessage, isNew, agentRunning, forkingEntryId,
  onFork, onNavigate, onBranchMessage, onEditContent, messageRefs, lastUserMsgRef,
  modelNames, activeAgentIndicator, authorMode = false,
}: MessageListProps) {
  const lastUserIdx = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") return i;
    }
    return -1;
  }, [messages]);

  const showAuthorUsageSummary = authorMode && !isStreaming && !agentRunning;
  const authorUsage = useMemo(
    () => (showAuthorUsageSummary ? collectAuthorUsage(messages) : []),
    [messages, showAuthorUsageSummary],
  );
  const authorModelLabels = useMemo(() => {
    const labels: boolean[] = [];
    let previousModel: string | null = null;
    messages.forEach((message) => {
      if (message.role !== "assistant" || (authorMode && !isAuthorVisibleConversationMessage(message))) {
        labels.push(false);
        return;
      }
      const currentModel = modelKey(message);
      labels.push(currentModel !== previousModel);
      previousModel = currentModel;
    });
    return labels;
  }, [authorMode, messages]);

  let refIdx = 0;
  return (
    <>
      {messages.map((msg, idx) => {
        if (authorMode && !isAuthorVisibleConversationMessage(msg)) return null;
        const isFirstUserMessage = idx === 0 && msg.role === "user";
        const canFork = !agentRunning && !isNew && !isFirstUserMessage;
        const canNavigate = !agentRunning;
        const isUserOrAssistant = msg.role === "user" || msg.role === "assistant";
        const showTimestamp = msg.role !== "assistant"
          || nextUserIdx[idx] !== -1
          || nextAssistantIdx[idx] === -1;
        const finalShowTimestamp = showTimestamp && !(isStreaming && idx === messages.length - 1);
        const prevAssistantEntryId = msg.role === "user" && idx > 0 && messages[idx - 1].role === "assistant"
          ? entryIds[idx - 1]
          : undefined;
        const prevTimestamp = idx > 0
          ? (messages[idx - 1] as AgentMessage & { timestamp?: number }).timestamp
          : undefined;

        const view = (
          <MessageView
            key={entryIds[idx] ?? `idx-${idx}`}
            message={authorMode ? authorDisplayMessage(msg) : msg}
            toolResults={toolResultsMap}
            modelNames={modelNames}
            entryId={entryIds[idx]}
            onFork={canFork ? onFork : undefined}
            forking={forkingEntryId === entryIds[idx]}
            onNavigate={canNavigate ? onNavigate : undefined}
            onBranchMessage={canNavigate ? onBranchMessage : undefined}
            prevAssistantEntryId={prevAssistantEntryId}
            onEditContent={onEditContent}
            showTimestamp={finalShowTimestamp}
            prevTimestamp={prevTimestamp}
            authorMode={authorMode}
            showModelLabel={!authorMode || authorModelLabels[idx]}
          />
        );

        if (!isUserOrAssistant) return view;
        const currentRefIdx = refIdx++;
        const messageKey = entryIds[idx] ?? `idx-${idx}`;
        const messageRow = (
          <div
            ref={(el) => {
              messageRefs.current[currentRefIdx] = el;
              if (idx === lastUserIdx) lastUserMsgRef.current = el;
            }}
            style={idx < lastUserIdx ? { contentVisibility: "auto", containIntrinsicSize: "auto 150px" } : undefined}
          >
            {view}
          </div>
        );

        if (idx === lastUserIdx && activeAgentIndicator) {
          return (
            <React.Fragment key={messageKey}>
              {messageRow}
              <div data-active-agent-indicator="true" className="mb-[18px]">
                {activeAgentIndicator}
              </div>
            </React.Fragment>
          );
        }
        return <React.Fragment key={messageKey}>{messageRow}</React.Fragment>;
      })}
      {lastUserIdx === -1 && activeAgentIndicator && (
        <div data-active-agent-indicator="true" className="mb-[18px]">
          {activeAgentIndicator}
        </div>
      )}
      {authorUsage.length > 0 && (
        <AuthorUsageSummary records={authorUsage} modelNames={modelNames} />
      )}
      {isStreaming && streamingMessage && (!authorMode || isAuthorVisibleConversationMessage(streamingMessage as AgentMessage)) && (
        <MessageView message={authorMode ? authorDisplayMessage(streamingMessage as AgentMessage) : streamingMessage as AgentMessage} isStreaming modelNames={modelNames} authorMode={authorMode} />
      )}
    </>
  );
});
