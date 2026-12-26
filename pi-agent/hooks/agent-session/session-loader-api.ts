import type { SessionData } from "./use-session-loader";
import type { AgentMessage, FlatSessionTreeNode, SessionHistoryPage } from "@/lib/types";
import { buildNavigationTree } from "../../lib/session-history.ts";
import { createInFlightRequestDeduper } from "../../lib/client-request-deduper.ts";

const dedupeSessionRead = createInFlightRequestDeduper();

export async function fetchSession(sid: string, includeState = false): Promise<SessionData | null> {
  const url = includeState
    ? `/api/sessions/${encodeURIComponent(sid)}?includeState`
    : `/api/sessions/${encodeURIComponent(sid)}`;
  return dedupeSessionRead(url, async () => {
    const res = await fetch(url);
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const payload = await res.json() as Omit<SessionData, "tree"> & { tree: FlatSessionTreeNode[] };
    return { ...payload, tree: buildNavigationTree(payload.tree ?? []) };
  });
}

export async function fetchContext(sid: string, leafId: string | null, before?: number): Promise<{ context: { messages: AgentMessage[]; entryIds: string[] }; historyPage?: SessionHistoryPage }> {
  let url = leafId
    ? `/api/sessions/${encodeURIComponent(sid)}/context?leafId=${encodeURIComponent(leafId)}`
    : `/api/sessions/${encodeURIComponent(sid)}/context`;
  if (before !== undefined) url += `${url.includes("?") ? "&" : "?"}before=${before}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}
