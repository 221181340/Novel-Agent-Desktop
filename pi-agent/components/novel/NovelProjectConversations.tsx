"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { BranchCloneModal, type BranchCloneMode } from "@/components/BranchCloneModal";
import { SessionExportModal } from "@/components/SessionExportModal";
import { SessionTreeItem } from "@/components/session-sidebar/SessionTree";
import { buildSessionTree } from "@/components/session-sidebar/helpers";
import type { SessionInfo } from "@/lib/types";
import type { NovelModuleType } from "@/lib/novel/project-types";
import { novelUserError, redactNovelLocalPaths } from "@/lib/novel/user-facing-error";
import { createInFlightRequestDeduper } from "@/lib/client-request-deduper";
import {
  invalidateNovelSessionContext,
  loadNovelSessionContext,
} from "@/lib/novel/session-context-cache";
import styles from "./NovelProjectConversations.module.css";

const dedupeConversationRequest = createInFlightRequestDeduper();

function projectConversationsEndpoint(projectId: string, moduleType: NovelModuleType): string {
  return `/api/novel/projects/${encodeURIComponent(projectId)}/conversations?moduleType=${encodeURIComponent(moduleType)}`;
}

/**
 * Resolve the conversation that backs a novel project, creating the first one
 * when the project has not been opened before. Keeping this in one place makes
 * the project library and the detail view enter the same workbench contract.
 */
export async function resolveNovelProjectSession(
  projectId: string,
  moduleType: NovelModuleType,
): Promise<SessionInfo> {
  const endpoint = projectConversationsEndpoint(projectId, moduleType);
  const listed = await dedupeConversationRequest(endpoint, async () => {
    const response = await fetch(endpoint, { cache: "no-store" });
    const result = await response.json().catch(() => ({})) as { sessions?: SessionInfo[]; error?: string };
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    return result;
  });
  const latestSession = listed.sessions?.[0];
  if (latestSession) {
    // The project conversation endpoint has just revalidated the current
    // binding. Drop any older client snapshot before the caller starts its
    // hand-off prefetch/navigation.
    invalidateNovelSessionContext(latestSession.id);
    return latestSession;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const result = await response.json().catch(() => ({})) as { session?: SessionInfo; error?: string };
  if (!response.ok || !result.session) throw new Error(result.error || `HTTP ${response.status}`);
  // The POST route creates and binds this session. Invalidate defensively in
  // case a generated id ever collides with a snapshot from an earlier route.
  invalidateNovelSessionContext(result.session.id);
  return result.session;
}

export function NovelProjectConversations({
  projectId,
  moduleType,
}: {
  projectId: string;
  moduleType: NovelModuleType;
}) {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportSessionId, setExportSessionId] = useState<string | null>(null);
  const [branchClone, setBranchClone] = useState<{
    open: boolean;
    mode: BranchCloneMode;
    session: SessionInfo | null;
    targetEntryId?: string;
  }>({ open: false, mode: "branch", session: null });
  const prefetchedSessionIds = useRef(new Set<string>());
  const loadRequestSequence = useRef(0);
  // A conversation creation can outlive this project card when the author
  // switches modules. Invalidate the completion path on unmount/scope change
  // so a delayed response cannot navigate into the previous project.
  const createRequestSequence = useRef(0);

  useEffect(() => {
    const requestScope = ++createRequestSequence.current;
    return () => {
      if (createRequestSequence.current === requestScope) {
        createRequestSequence.current += 1;
      }
    };
  }, [projectId, moduleType]);

  const endpoint = projectConversationsEndpoint(projectId, moduleType);
  const load = useCallback(async (silent = false, signal?: AbortSignal) => {
    const requestSequence = ++loadRequestSequence.current;
    if (!silent) setLoading(true);
    try {
      const body = await dedupeConversationRequest(endpoint, async () => {
        const response = await fetch(endpoint, { cache: "no-store" });
        const result = await response.json().catch(() => ({})) as { sessions?: SessionInfo[]; error?: string };
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        return result;
      });
      // The deduper deliberately shares the underlying fetch. The caller's
      // abort signal and sequence guard prevent a response for a previous
      // project/module from painting the current view.
      if (signal?.aborted || requestSequence !== loadRequestSequence.current) return;
      setSessions(body.sessions ?? []);
      setError(null);
    } catch (cause) {
      if (signal?.aborted || requestSequence !== loadRequestSequence.current) return;
      setError(novelUserError(cause, "项目对话暂时无法读取，请稍后再试。"));
    } finally {
      if (!signal?.aborted && requestSequence === loadRequestSequence.current) setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    // Do not leave the previous project's conversation tree actionable while
    // the new project is loading. This closes the small window where
    // "继续写作" could otherwise navigate to a session from the old module.
    setSessions([]);
    setError(null);
    prefetchedSessionIds.current.clear();
    void load(false, controller.signal);
    return () => {
      controller.abort();
      // Invalidate a response that resolves after the project/module changes.
      loadRequestSequence.current += 1;
    };
  }, [load]);
  const tree = useMemo(() => buildSessionTree(sessions), [sessions]);
  const latestSession = sessions[0] ?? null;

  useEffect(() => {
    const sessionId = latestSession?.id;
    if (!sessionId || prefetchedSessionIds.current.has(sessionId)) return;
    prefetchedSessionIds.current.add(sessionId);
    void loadNovelSessionContext(sessionId).catch(() => {
      // The writing page performs its own authoritative lookup after navigation.
    });
  }, [latestSession?.id]);
  const latestSessionLabel = latestSession
    ? redactNovelLocalPaths(latestSession.name || latestSession.firstMessage || "小说创作")
    : null;

  const createConversation = async () => {
    if (creating) return;
    const requestSequence = createRequestSequence.current;
    setCreating(true);
    setError(null);
    try {
      const session = await resolveNovelProjectSession(projectId, moduleType);
      if (requestSequence !== createRequestSequence.current) return;
      router.push(`/?session=${encodeURIComponent(session.id)}`);
    } catch (cause) {
      if (requestSequence === createRequestSequence.current) {
        setError(novelUserError(cause, "新对话暂时无法创建，请稍后再试。"));
      }
    } finally {
      if (requestSequence === createRequestSequence.current) setCreating(false);
    }
  };

  const enterWriting = () => {
    if (latestSession) {
      router.push(`/?session=${encodeURIComponent(latestSession.id)}`);
      return;
    }
    void createConversation();
  };

  const openBranch = async (session: SessionInfo) => {
    let targetEntryId = session.leafEntryId;
    if (!targetEntryId) {
      const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}`);
      if (response.ok) {
        const body = await response.json() as { context?: { entryIds?: string[] } };
        targetEntryId = body.context?.entryIds?.at(-1);
      }
    }
    setBranchClone({ open: true, mode: "branch", session, targetEntryId });
  };

  return (
    <section className={styles.conversations}>
      <div className={styles.conversationsHeader}>
        <div className="flex items-start gap-4">
          <span className={styles.conversationsMark} aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-[15px] font-semibold text-text-strong">{latestSession ? "继续写作" : "开始写作"}</h2>
            <p className="m-0 mt-1 text-[12px] leading-5 text-text-muted">
              {latestSession ? `回到“${latestSessionLabel}”继续` : "建立首个项目对话，进入完整的 AI 创作工作台"}
            </p>
          </div>
        </div>
        <div className={styles.conversationsActions}>
          <button
            type="button"
            onClick={enterWriting}
            disabled={loading || creating}
            className={styles.primaryAction}
          >
            {creating ? "正在准备工作台…" : latestSession ? "继续写作" : "开始写作"}
          </button>
          {latestSession && (
            <button
              type="button"
              onClick={() => void createConversation()}
              disabled={creating}
            className={styles.secondaryAction}
            >
              新建对话
            </button>
          )}
        </div>
      </div>
      {error && <div className={styles.error}>{error}</div>}
      <div className={styles.conversationsList}>
        {loading ? (
          <div className="px-4 py-6 text-center text-[12px] text-text-muted">正在读取项目对话…</div>
        ) : tree.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12px] leading-5 text-text-muted">还没有项目对话。上方“开始写作”会为这个项目建立一个。</div>
        ) : tree.map((node) => (
          <SessionTreeItem
            key={node.session.id}
            node={node}
            selectedSessionId={null}
            onSelectSession={(session) => router.push(`/?session=${encodeURIComponent(session.id)}`)}
            onRenamed={() => void load(true)}
            onSessionDeleted={() => void load(true)}
            onBranchSession={(session) => void openBranch(session)}
            onCloneSession={(session) => setBranchClone({ open: true, mode: "clone", session })}
            onExportSession={(session) => setExportSessionId(session.id)}
            depth={0}
            authorMode={true}
          />
        ))}
      </div>
      <SessionExportModal isOpen={Boolean(exportSessionId)} sessionId={exportSessionId} onClose={() => setExportSessionId(null)} authorMode={true} />
      <BranchCloneModal
        isOpen={branchClone.open}
        mode={branchClone.mode}
        sessionId={branchClone.session?.id ?? null}
        targetEntryId={branchClone.targetEntryId}
        cwd={branchClone.session?.cwd}
        onClose={() => setBranchClone((current) => ({ ...current, open: false }))}
        onSuccess={() => void load(true)}
        authorMode={true}
      />
    </section>
  );
}
