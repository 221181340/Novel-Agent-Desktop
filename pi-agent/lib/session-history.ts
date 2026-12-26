import type { AgentMessage, FlatSessionTreeNode, SessionContext, SessionEntry, SessionHistoryPage, SessionTreeNode, SessionUsage } from "./types.ts";

export function calculateHistoryUsage(messages: readonly AgentMessage[]): SessionUsage | null {
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let cost = 0;
  for (const message of messages) {
    if (message.role !== "assistant" || !message.usage) continue;
    tokens.input += message.usage.input ?? 0;
    tokens.output += message.usage.output ?? 0;
    tokens.cacheRead += message.usage.cacheRead ?? 0;
    tokens.cacheWrite += message.usage.cacheWrite ?? 0;
    cost += message.usage.cost?.total ?? 0;
  }
  return Object.values(tokens).some(value => value > 0) ? { tokens, cost } : null;
}

/** Navigation only: never duplicate message bodies, images or tool arguments. */
export function flattenSessionTree(entries: SessionEntry[]): FlatSessionTreeNode[] {
  const labels = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type === "label") {
      if (entry.label) labels.set(entry.targetId, entry.label);
      else labels.delete(entry.targetId);
    }
  }
  return entries.filter(entry => typeof entry.id === "string" && "parentId" in entry).map(entry => {
    const message = entry.type === "message" ? entry.message : null;
    const content = message?.content;
    const preview = typeof content === "string" ? content.slice(0, 40)
      : Array.isArray(content) ? content.map(block => block.type === "text" ? block.text : "").join(" ").slice(0, 40) : undefined;
    return {
      entry: { id: entry.id, parentId: entry.parentId, type: entry.type, timestamp: entry.timestamp,
        ...(preview ? { preview } : {}), ...(message ? { role: message.role } : {}) },
      ...(labels.has(entry.id) ? { label: labels.get(entry.id) } : {}),
    };
  });
}

/** Browser-only shape reconstruction, iterative and cycle-safe. */
export function buildNavigationTree(flat: FlatSessionTreeNode[]): SessionTreeNode[] {
  const nodes = new Map(flat.map(node => [node.entry.id, { ...node, children: [] } as SessionTreeNode]));
  const checked = new Set<string>();
  const cycleEdges = new Set<string>();
  for (const id of nodes.keys()) {
    const chain = new Set<string>();
    let cursor: string | null = id;
    while (cursor && nodes.has(cursor) && !checked.has(cursor)) {
      if (chain.has(cursor)) { cycleEdges.add(cursor); break; }
      chain.add(cursor);
      cursor = nodes.get(cursor)!.entry.parentId;
    }
    for (const visited of chain) checked.add(visited);
  }
  const roots: SessionTreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.entry.parentId && !cycleEdges.has(node.entry.id) ? nodes.get(node.entry.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  for (const node of nodes.values()) node.children.sort((a, b) => Date.parse(a.entry.timestamp) - Date.parse(b.entry.timestamp));
  return roots;
}

export function pageSessionTranscript(context: SessionContext, leafId: string | null, params: URLSearchParams): {
  context: SessionContext; historyPage: SessionHistoryPage;
} {
  const limitValue = params.get("limit") ?? "100";
  const beforeValue = params.get("before") ?? String(context.messages.length);
  if (!/^\d+$/.test(limitValue) || !/^\d+$/.test(beforeValue)) throw new Error("Invalid history pagination");
  const limit = Number(limitValue);
  const end = Number(beforeValue);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(end) || end > context.messages.length) throw new Error("Invalid history pagination");
  let start = Math.max(0, end - limit);
  // Keep a tool result with its assistant tool call. Walk to a turn boundary;
  // a single oversized turn remains intact rather than breaking associations.
  while (start > 0 && context.messages[start]?.role === "toolResult") start -= 1;
  return {
    context: { ...context, messages: context.messages.slice(start, end), entryIds: context.entryIds.slice(start, end) },
    historyPage: { before: start || null, totalMessages: context.messages.length, leafId,
      earlierUsage: calculateHistoryUsage(context.messages.slice(0, start)) },
  };
}
