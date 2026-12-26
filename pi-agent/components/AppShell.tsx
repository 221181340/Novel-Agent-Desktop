"use client";

import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SessionSidebar } from "./SessionSidebar";
import { ChatWindow } from "./ChatWindow";
import { FileViewer } from "./FileViewer";
import { TabBar } from "./TabBar";
import { ModelsConfig } from "./ModelsConfig";
import { SkillsConfig } from "./SkillsConfig";
import { BranchNavigator } from "./BranchNavigator";
import { ExtensionsConfigModal } from "./ExtensionsConfigModal";
import { SessionExportModal } from "./SessionExportModal";
import { BranchCloneModal, type BranchCloneMode } from "./BranchCloneModal";
import { useTheme } from "@/hooks/useTheme";
import type { SessionInfo, SessionTreeNode } from "@/lib/types";
import type { ChatInputHandle } from "./ChatInput";
import { usePanelLayout } from "@/hooks/usePanelLayout";
import { useFileTabs } from "@/hooks/useFileTabs";
import { StatsBar } from "./StatsBar";
import { NovelAssistantPane } from "./novel/NovelAssistantPane";
import { NovelCreationGuide } from "./novel/NovelCreationGuide";
import { NovelDocumentEditor } from "./novel/NovelDocumentEditor";
import { NovelWorkspaceSidebar } from "./novel/NovelWorkspaceSidebar";
import { NovelWritingWorkbench } from "./novel/NovelWritingWorkbench";
import { buildNovelWorkspaceSections, flattenNovelWorkspaceItems, newlySavedNovelProse, preferredNovelArtifact } from "@/lib/novel/workspace-structure";
import type { NovelProjectDetail } from "@/lib/novel/project-types";
import { useNovelSessionContext } from "@/hooks/useNovelSessionContext";
import { fetchSession } from "@/hooks/agent-session/session-loader-api";
import { AppIcon } from "@/components/AppIcon";

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function getPathName(path: string | null): string {
  if (!path) return "Pi";
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? "Pi";
}

type NovelModuleType = NonNullable<SessionInfo["moduleType"]>;

function novelCenterHref(moduleType: NovelModuleType | null | undefined): string {
  return moduleType
    ? `/novels?section=${encodeURIComponent(moduleType)}`
    : "/novels";
}

interface PendingSessionNavigation {
  targetSessionId: string | null;
  sourceUrlSessionId: string | null;
}

/**
 * Pick the session that represents the latest navigation intent. An internal
 * sidebar click briefly leaves the old query string in place while
 * `router.replace` settles, so its pending target wins only while the URL is
 * still the URL from which that click started. A different URL change is
 * external (for example browser back/deep-link navigation) and therefore
 * takes authority immediately instead of flashing the old selected session.
 */
function resolveNovelSessionNavigation(
  pending: PendingSessionNavigation | null,
  requestedSessionId: string | null,
  selectedSessionId: string | null,
): string | null {
  if (pending && (
    requestedSessionId === pending.sourceUrlSessionId
    || requestedSessionId === pending.targetSessionId
  )) {
    return pending.targetSessionId;
  }
  return requestedSessionId ?? selectedSessionId;
}

export function AppShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Read the URL synchronously so a deep link can start restoring its novel
  // context on the first render instead of waiting for the effect below.
  const requestedSessionId = searchParams.get("session")?.trim() || null;
  const { isDark, toggleTheme } = useTheme();
  const [selectedSession, setSelectedSession] = useState<SessionInfo | null>(null);
  // Keep an internal selection authoritative during the tiny interval before
  // Next updates the query string, while still allowing an external URL
  // change to replace the old selected session on the very next render.
  const [pendingSessionNavigation, setPendingSessionNavigation] = useState<PendingSessionNavigation | null>(null);
  const pendingSessionNavigationRef = useRef<PendingSessionNavigation | null>(null);
  const requestedSessionIdRef = useRef(requestedSessionId);
  requestedSessionIdRef.current = requestedSessionId;

  const publishSessionNavigation = useCallback((targetSessionId: string | null) => {
    const pending = {
      targetSessionId,
      sourceUrlSessionId: requestedSessionIdRef.current,
    } satisfies PendingSessionNavigation;
    pendingSessionNavigationRef.current = pending;
    setPendingSessionNavigation(pending);
  }, []);

  const clearPendingSessionNavigation = useCallback(() => {
    pendingSessionNavigationRef.current = null;
    setPendingSessionNavigation(null);
  }, []);

  useEffect(() => {
    const pending = pendingSessionNavigationRef.current;
    if (!pending) return;
    const reachedTarget = requestedSessionId === pending.targetSessionId;
    const externalUrlChange = requestedSessionId !== pending.sourceUrlSessionId && !reachedTarget;
    if (!reachedTarget && !externalUrlChange) return;
    pendingSessionNavigationRef.current = null;
    setPendingSessionNavigation((current) => current === pending ? null : current);
  }, [pendingSessionNavigation, requestedSessionId]);
  // When user clicks +, we only store the cwd — no fake session id
  const [newSessionCwd, setNewSessionCwd] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sessionKey, setSessionKey] = useState(0);
  const [explorerRefreshKey, setExplorerRefreshKey] = useState(0);
  const [novelEditorBusy, setNovelEditorBusy] = useState(false);
  const [modelsConfigOpen, setModelsConfigOpen] = useState(false);
  const [modelsRefreshKey, setModelsRefreshKey] = useState(0);
  const [skillsConfigOpen, setSkillsConfigOpen] = useState(false);
  const [extensionsModalOpen, setExtensionsModalOpen] = useState(false);
  const [novelFocusMode, setNovelFocusMode] = useState(false);
  // The assistant belongs to the novel project, not the generic file panel.
  // File-tab changes and narrow-window resizing must not silently hide it.
  const [novelAssistantOpen, setNovelAssistantOpen] = useState(true);
  const [novelGuideDismissed, setNovelGuideDismissed] = useState(false);
  const [shellMenuOpen, setShellMenuOpen] = useState(false);
  const shellMenuRef = useRef<HTMLDivElement>(null);
  const shellMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportSessionId, setExportSessionId] = useState<string | null>(null);
  const [branchCloneModal, setBranchCloneModal] = useState<{
    isOpen: boolean;
    mode: BranchCloneMode;
    sessionId: string | null;
    targetEntryId?: string;
  }>({ isOpen: false, mode: "branch", sessionId: null });
  const chatInputRef = useRef<ChatInputHandle | null>(null);
  const topBarRef = useRef<HTMLDivElement>(null);
  const {
    sidebarOpen,
    setSidebarOpen,
    rightPanelOpen,
    setRightPanelOpen,
    panelWidths,
    resizingSide,
    beginPanelResize,
  } = usePanelLayout();
  const {
    sidebarOpen: novelSidebarOpen,
    setSidebarOpen: setNovelSidebarOpen,
    panelWidths: novelPanelWidths,
    resizingSide: novelResizingSide,
    beginPanelResize: beginNovelPanelResize,
  } = usePanelLayout("novel");

  const {
    fileTabs,
    activeFileTabId,
    setActiveFileTabId,
    handleOpenFile,
    handleCloseFileTab,
  } = useFileTabs(
    () => setRightPanelOpen(true),
    () => setRightPanelOpen(false)
  );

  // Branch navigator state — populated by ChatWindow via onBranchDataChange
  const [branchTree, setBranchTree] = useState<SessionTreeNode[]>([]);
  const [branchActiveLeafId, setBranchActiveLeafId] = useState<string | null>(null);
  const branchLeafChangeFnRef = useRef<((leafId: string | null) => void) | null>(null);

  const handleBranchDataChange = useCallback(
    (tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null) => void) => {
      setBranchTree(tree);
      setBranchActiveLeafId(activeLeafId);
      branchLeafChangeFnRef.current = onLeafChange;
    },
    []
  );

  const handleBranchLeafChange = useCallback((leafId: string | null) => {
    branchLeafChangeFnRef.current?.(leafId);
  }, []);

  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);

  const handleSystemPromptChange = useCallback((prompt: string | null) => {
    setSystemPrompt(prompt);
  }, []);

  const [sessionStats, setSessionStats] = useState<{
    tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
    cost?: number;
  } | null>(null);
  const [contextUsage, setContextUsage] = useState<{
    percent: number | null;
    contextWindow: number;
    tokens: number | null;
  } | null>(null);

  const handleSessionStatsChange = useCallback(
    (stats: { tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }; cost?: number } | null) => {
      setSessionStats(stats);
    },
    []
  );

  const handleContextUsageChange = useCallback(
    (usage: { percent: number | null; contextWindow: number; tokens: number | null } | null) => {
      setContextUsage(usage);
    },
    []
  );

  // Single active panel — only one dropdown open at a time
  const [activeTopPanel, setActiveTopPanel] = useState<"branches" | "system" | null>(null);
  const [topPanelPos, setTopPanelPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const toggleTopPanel = useCallback((panel: "branches" | "system") => {
    setActiveTopPanel((cur) => (cur === panel ? null : panel));
  }, []);

  useEffect(() => {
    const closeShellMenu = (event: PointerEvent) => {
      if (shellMenuRef.current && !shellMenuRef.current.contains(event.target as Node)) {
        setShellMenuOpen(false);
      }
    };
    const closeShellMenuWithKeyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !shellMenuOpen) return;
      event.preventDefault();
      setShellMenuOpen(false);
      shellMenuButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeShellMenu);
    document.addEventListener("keydown", closeShellMenuWithKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeShellMenu);
      document.removeEventListener("keydown", closeShellMenuWithKeyboard);
    };
  }, [shellMenuOpen]);

  useEffect(() => {
    if (!activeTopPanel || !topBarRef.current) return;
    const update = () => {
      const rect = topBarRef.current!.getBoundingClientRect();
      setTopPanelPos({ top: rect.bottom, left: rect.left, width: rect.width });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(topBarRef.current);
    return () => ro.disconnect();
  }, [activeTopPanel]);

  const [initialSessionId, setInitialSessionId] = useState<string | null>(null);
  const [initialSessionRestored, setInitialSessionRestored] = useState(false);
  const [directNovelSessionFallback, setDirectNovelSessionFallback] = useState(false);
  const [activeCwd, setActiveCwd] = useState<string | null>(null);
  // A deep link already contains the authoritative session id. Resolve the
  // novel context immediately instead of waiting for the hidden sidebar to
  // enumerate and parse every session in the workspace.
  const novelContextSessionId = resolveNovelSessionNavigation(
    pendingSessionNavigationRef.current,
    requestedSessionId,
    selectedSession?.id ?? null,
  );
  const {
    context: novelContext,
    contextSessionId: novelContextSessionIdResolved,
    loading: novelContextLoading,
    error: novelContextError,
  } = useNovelSessionContext(novelContextSessionId, explorerRefreshKey);

  // The context hook deliberately retains its last good value while a new
  // session is loading. Treat that value as displayable only after its owner
  // matches the currently selected session; every derived document/tree value
  // below must use this same gate to avoid opening a stale project's file for
  // a single render during a project or module switch.
  const novelContextBelongsToSelectedSession = Boolean(
    novelContext
    && novelContextSessionIdResolved === novelContextSessionId
    && selectedSession?.moduleType
    && selectedSession.projectId
    && novelContext.binding.moduleType === selectedSession.moduleType
    && novelContext.binding.projectId === selectedSession.projectId,
  );
  const novelSessionSwitching = Boolean(
    (novelContext && !novelContextBelongsToSelectedSession)
    || (
      novelContextSessionId
      && selectedSession?.id
      && selectedSession.id !== novelContextSessionId
    ),
  );
  const activeNovelContext = novelContextBelongsToSelectedSession ? novelContext : null;
  const novelBooting = Boolean(
    (requestedSessionId && !initialSessionRestored)
    || novelSessionSwitching,
  );

  // The guide is an onboarding affordance for the current novel session, not
  // global chat state. Reset it whenever navigation resolves a different
  // session so a dismissal in one project cannot hide another project's guide.
  useEffect(() => {
    setNovelGuideDismissed(false);
  }, [novelContextSessionId]);

  useEffect(() => {
    const s = requestedSessionId;
    if (s) {
      setInitialSessionId(s);
      // A client-side deep-link can arrive after a previously restored
      // session. Only enter the boot state when the requested session is not
      // already the one selected in the shell.
      if (selectedSession?.id !== s) setInitialSessionRestored(false);
    } else {
      setInitialSessionId(null);
      setInitialSessionRestored(true);
    }
  }, [requestedSessionId, selectedSession?.id]);

  const novelModeSessionRef = useRef<string | null>(null);
  // Keep the last authoritative module binding so an error screen can return
  // to the same library even when the context request itself failed.
  const novelBindingModuleRef = useRef<{ sessionId: string; moduleType: NovelModuleType } | null>(null);

  useEffect(() => {
    const sessionId = novelContextSessionId;
    const moduleType = activeNovelContext?.binding.moduleType
      ?? (selectedSession?.id === sessionId ? selectedSession.moduleType : undefined);
    if (!sessionId || !moduleType) return;
    novelBindingModuleRef.current = { sessionId, moduleType };
  }, [activeNovelContext, novelContextSessionId, selectedSession?.id, selectedSession?.moduleType]);

  // Restore the assistant before the first visible frame of a project entry.
  // Context refreshes within the same session still respect a manual close.
  useLayoutEffect(() => {
    if (!activeNovelContext || !novelContextSessionId) {
      novelModeSessionRef.current = null;
      return;
    }
    if (novelModeSessionRef.current !== novelContextSessionId) {
      novelModeSessionRef.current = novelContextSessionId;
      setNovelAssistantOpen(true);
      setNovelFocusMode(false);
    }
  }, [activeNovelContext, novelContextSessionId]);

  const handleCwdChange = useCallback((cwd: string | null) => {
    setActiveCwd(cwd);
    setExplorerRefreshKey((k) => k + 1);
  }, []);

  const handleSelectSession = useCallback(
    (session: SessionInfo, isRestore?: boolean) => {
      if (isRestore) clearPendingSessionNavigation();
      else publishSessionNavigation(session.id);
      setSelectedSession(session);
      setNewSessionCwd(null);
      setSessionKey((k) => k + 1);
      setBranchTree([]);
      setBranchActiveLeafId(null);
      setSystemPrompt(null);
      setActiveTopPanel(null);
      setNovelFocusMode(false);

      if (session.cwd && session.cwd !== activeCwd) {
        setActiveCwd(session.cwd);
        // The restore path mounts a fresh novel directory/explorer. Bumping
        // the shared refresh key here would refetch the already-resolved
        // novel context before the workbench is visible.
        if (!isRestore) setExplorerRefreshKey((k) => k + 1);
      }

      if (!isRestore) {
        router.replace(`/?session=${encodeURIComponent(session.id)}`, { scroll: false });
      }
      setInitialSessionRestored(true);
    },
    [activeCwd, clearPendingSessionNavigation, publishSessionNavigation, router]
  );

  // Restore a deep link from its own session record. The session sidebar is
  // kept as a fallback only, so a full /api/sessions scan cannot block the
  // first paint on the normal path.
  const directNovelSessionRestore = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedSessionId) {
      setDirectNovelSessionFallback(false);
      return;
    }
    if (selectedSession?.id === requestedSessionId) return;
    if (directNovelSessionRestore.current === requestedSessionId) return;
    directNovelSessionRestore.current = requestedSessionId;
    setDirectNovelSessionFallback(false);
    let cancelled = false;
    void fetchSession(requestedSessionId, false)
      .then((data) => {
        const pending = pendingSessionNavigationRef.current;
        const stillAuthoritative = !cancelled
          && requestedSessionIdRef.current === requestedSessionId
          && (!pending || pending.targetSessionId === requestedSessionId);
        if (!stillAuthoritative) {
          // A user selection superseded this deep-link restore while the
          // request was in flight. Do not let the late response replace the
          // newer project/session intent.
          if (!cancelled) directNovelSessionRestore.current = null;
          return;
        }
        if (data?.info) {
          handleSelectSession(data.info, true);
          return;
        }
        // Keep the existing sidebar fallback for an invalid or stale id.
        directNovelSessionRestore.current = null;
        setDirectNovelSessionFallback(true);
      })
      .catch(() => {
        const pending = pendingSessionNavigationRef.current;
        if (!cancelled
          && requestedSessionIdRef.current === requestedSessionId
          && (!pending || pending.targetSessionId === requestedSessionId)) {
          directNovelSessionRestore.current = null;
          setDirectNovelSessionFallback(true);
        }
      });
    return () => {
      cancelled = true;
      // React StrictMode mounts effects twice in development. Clear the
      // marker during cleanup so the second mount can own the same in-flight
      // request instead of leaving the shell in the boot state forever.
      if (directNovelSessionRestore.current === requestedSessionId) {
        directNovelSessionRestore.current = null;
      }
    };
  }, [handleSelectSession, requestedSessionId, selectedSession?.id]);

  const handleNewSession = useCallback(
    (tempId: string, cwd: string) => {
      publishSessionNavigation(null);
      setSelectedSession(null);
      setNewSessionCwd(cwd);
      setSessionKey((k) => k + 1);
      setBranchTree([]);
      setBranchActiveLeafId(null);
      setSystemPrompt(null);
      setActiveTopPanel(null);
      setNovelFocusMode(false);

      if (cwd !== activeCwd) {
        setActiveCwd(cwd);
        setExplorerRefreshKey((k) => k + 1);
      }

      router.replace("/", { scroll: false });
    },
    [activeCwd, publishSessionNavigation, router]
  );

  const handleSessionCreated = useCallback((session: SessionInfo) => {
    publishSessionNavigation(session.id);
    setNovelFocusMode(false);
    setRefreshKey((k) => k + 1);
    router.replace(`/?session=${encodeURIComponent(session.id)}`, { scroll: false });
  }, [publishSessionNavigation, router]);


  const handleSessionForked = useCallback(
    (newId: string) => {
      setRefreshKey((k) => k + 1);
      void (async () => {
        try {
          const { resolveForkedSession } = await import("@/lib/fork-session-wait");
          const found = await resolveForkedSession(
            newId,
            async () => {
              const res = await fetch("/api/sessions");
              if (!res.ok) return [];
              const data = (await res.json()) as { sessions: SessionInfo[] };
              return data.sessions;
            },
            async (id) => {
              const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
              if (!res.ok) return null;
              const data = (await res.json()) as { info?: SessionInfo | null };
              return data.info ?? null;
            }
          );
          if (found) handleSelectSession(found, false);
        } catch {
          // ignore
        }
      })();
    },
    [handleSelectSession]
  );

  const handleAgentEnd = useCallback(() => {
    setRefreshKey((k) => k + 1);
    setExplorerRefreshKey((k) => k + 1);
  }, []);

  const handleNovelArtifactsChanged = useCallback(() => {
    setExplorerRefreshKey(key => key + 1);
  }, []);

  const handleAtMention = useCallback((relativePath: string) => {
    chatInputRef.current?.insertText(`@${relativePath}`);
  }, []);

  const handleInitialRestoreDone = useCallback(() => {
    setInitialSessionRestored(true);
  }, []);

  const handleSessionDeleted = useCallback(
    (sessionId: string) => {
      setRefreshKey((k) => k + 1);
      if (selectedSession?.id === sessionId) {
        publishSessionNavigation(null);
        const cwd = selectedSession.cwd;
        setSelectedSession(null);
        setNewSessionCwd(cwd ?? null);
        setSessionKey((k) => k + 1);
        setBranchTree([]);
        setBranchActiveLeafId(null);
        setSystemPrompt(null);
        setActiveTopPanel(null);
        setNovelFocusMode(false);
        router.replace("/", { scroll: false });
      }
    },
    [publishSessionNavigation, selectedSession, router]
  );


  // Keyboard shortcuts: Windows-oriented app commands.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !e.ctrlKey || e.metaKey || isEditableTarget(e.target)) return;
      const key = e.key.toLowerCase();

      if (e.altKey && !e.shiftKey && key === "b") {
        e.preventDefault();
        if (activeNovelContext) setNovelAssistantOpen((v) => !v);
        else setRightPanelOpen((v) => !v);
        return;
      }
      if (e.altKey) return;

      if (!e.shiftKey && key === "b") {
        e.preventDefault();
        if (activeNovelContext) setNovelSidebarOpen((v) => !v);
        else setSidebarOpen((v) => !v);
        return;
      }
      if (e.shiftKey && key === "b") {
        e.preventDefault();
        if (activeNovelContext) setNovelAssistantOpen((v) => !v);
        else setRightPanelOpen((v) => !v);
        return;
      }
      if (e.shiftKey && key === "m") {
        e.preventDefault();
        setModelsConfigOpen(true);
        return;
      }
      if (e.shiftKey && key === "s") {
        const cwd = activeCwd ?? selectedSession?.cwd ?? newSessionCwd;
        if (!cwd) return;
        e.preventDefault();
        setSkillsConfigOpen(true);
        return;
      }
      if (e.shiftKey && key === "t") {
        e.preventDefault();
        toggleTheme();
        return;
      }
      if (e.shiftKey && key === "f") {
        e.preventDefault();
        if (activeNovelContext) setNovelFocusMode((value) => !value);
        else setRightPanelOpen(true);
        return;
      }
      if (!e.shiftKey && key === "n") {
        // Ctrl+N in a novel workbench must not escape to the generic session
        // creator. Novel projects have their own guarded creation flow from
        // the project centre; keeping this shortcut inert here prevents an
        // accidental cross-module jump while the cursor is in a rail.
        if (activeNovelContext) {
          e.preventDefault();
          return;
        }
        const cwd = activeCwd ?? selectedSession?.cwd ?? newSessionCwd;
        if (!cwd) return;
        e.preventDefault();
        handleNewSession("", cwd);
      }
    };
    
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
    };
  }, [activeCwd, activeNovelContext, handleNewSession, newSessionCwd, selectedSession?.cwd, toggleTheme, setRightPanelOpen, setSidebarOpen, setNovelSidebarOpen]);

  const effectiveNewSessionCwd = newSessionCwd ?? (selectedSession === null && activeCwd ? activeCwd : null);
  const showChat = selectedSession !== null || effectiveNewSessionCwd !== null;
  const showPlaceholder = initialSessionRestored && !showChat;
  const activeFileTab = fileTabs.find((t) => t.id === activeFileTabId) ?? null;
  const novelStructureEntries = useMemo(() => {
    if (!activeNovelContext) return [];
    return buildNovelWorkspaceSections(activeNovelContext.project).flatMap((section) => (
      flattenNovelWorkspaceItems(section.items)
    ));
  }, [activeNovelContext]);
  const novelArtifactPaths = useMemo(() => new Set(novelStructureEntries.flatMap((entry) => (
    entry.artifact ? [entry.artifact.absolutePath] : []
  ))), [novelStructureEntries]);
  const novelActiveFileTab = activeFileTab?.filePath && novelArtifactPaths.has(activeFileTab.filePath)
    ? activeFileTab
    : null;
  const novelActiveArtifact = novelActiveFileTab
    ? novelStructureEntries.find((entry) => entry.artifact?.absolutePath === novelActiveFileTab.filePath)?.artifact ?? null
    : null;
  const novelDefaultDocumentRef = useRef<string | null>(null);
  const previousNovelProjectRef = useRef<NovelProjectDetail | null>(null);

  useEffect(() => {
    if (!activeNovelContext) { previousNovelProjectRef.current = null; return; }
    if (novelEditorBusy) return;
    const project = activeNovelContext.project;
    const previous = previousNovelProjectRef.current;
    previousNovelProjectRef.current = project;
    const artifact = newlySavedNovelProse(previous?.projectId === project.projectId ? previous : null,
      project, novelActiveFileTab?.filePath ?? null);
    if (artifact && artifact.absolutePath !== novelActiveFileTab?.filePath) {
      handleOpenFile(artifact.absolutePath, artifact.type === "full_text" ? "整本文稿" : "正文");
    }
  }, [activeNovelContext, handleOpenFile, novelActiveFileTab, novelEditorBusy]);

  useEffect(() => {
    if (!activeNovelContext || !novelContextSessionId || novelActiveFileTab) return;
    const artifact = preferredNovelArtifact(activeNovelContext.project);
    if (!artifact) return;
    const identity = `${novelContextSessionId}:${artifact.absolutePath}`;
    if (novelDefaultDocumentRef.current === identity) return;
    novelDefaultDocumentRef.current = identity;
    const label = novelStructureEntries.find((entry) => entry.artifact?.absolutePath === artifact.absolutePath)?.label ?? "小说文档";
    handleOpenFile(artifact.absolutePath, label);
  }, [activeNovelContext, handleOpenFile, novelActiveFileTab, novelContextSessionId, novelStructureEntries]);

  const sidebarContent = (
    <>
      <SessionSidebar
        selectedSessionId={selectedSession?.id ?? null}
        onSelectSession={handleSelectSession}
        onNewSession={handleNewSession}
        initialSessionId={initialSessionId}
        onInitialRestoreDone={handleInitialRestoreDone}
        refreshKey={refreshKey}
        onSessionDeleted={handleSessionDeleted}
        onBranchSession={async (s) => {
          let targetEntryId = s.leafEntryId;
          if (!targetEntryId && s.id === selectedSession?.id) {
            targetEntryId = selectedSession.leafEntryId ?? branchActiveLeafId ?? undefined;
          }
          if (!targetEntryId) {
            try {
              const res = await fetch(`/api/sessions/${encodeURIComponent(s.id)}`);
              if (res.ok) {
                const data = (await res.json()) as { context?: { entryIds?: string[] } };
                if (data.context?.entryIds?.length) {
                  targetEntryId = data.context.entryIds[data.context.entryIds.length - 1];
                }
              }
            } catch {}
          }
          setBranchCloneModal({
            isOpen: true,
            mode: "branch",
            sessionId: s.id,
            targetEntryId,
          });
        }}
        onCloneSession={(s) => setBranchCloneModal({ isOpen: true, mode: "clone", sessionId: s.id })}
        onExportSession={(s) => { setExportSessionId(s.id); setExportModalOpen(true); }}
        selectedCwd={activeCwd ?? selectedSession?.cwd ?? newSessionCwd ?? null}
        onCwdChange={handleCwdChange}
        onOpenFile={handleOpenFile}
        explorerRefreshKey={explorerRefreshKey}
        onAtMention={handleAtMention}
      />
      <div className="p-2 shrink-0 flex justify-between gap-1">
        {(
          [
            {
              label: "Models",
              onClick: () => setModelsConfigOpen(true),
              disabled: false,
              icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="4" y="4" width="16" height="16" rx="2" />
                  <rect x="9" y="9" width="6" height="6" />
                  <line x1="9" y1="1" x2="9" y2="4" />
                  <line x1="15" y1="1" x2="15" y2="4" />
                  <line x1="9" y1="20" x2="9" y2="23" />
                  <line x1="15" y1="20" x2="15" y2="23" />
                  <line x1="20" y1="9" x2="23" y2="9" />
                  <line x1="20" y1="14" x2="23" y2="14" />
                  <line x1="1" y1="9" x2="4" y2="9" />
                  <line x1="1" y1="14" x2="4" y2="14" />
                </svg>
              ),
            },
            {
              label: "Skills",
              onClick: () => setSkillsConfigOpen(true),
              disabled: !activeCwd && !selectedSession?.cwd && !newSessionCwd,
              icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2L2 7l10 5 10-5-10-5z" />
                  <path d="M2 17l10 5 10-5" />
                  <path d="M2 12l10 5 10-5" />
                </svg>
              ),
            },
          ] as { label: string; onClick: () => void; disabled: boolean; icon: React.ReactNode }[]
        ).map(({ label, onClick, disabled, icon }) => (
          <button
            key={label}
            onClick={onClick}
            disabled={disabled}
            title={label}
            aria-label={label}
            className={`flex-1 flex items-center justify-center gap-1.5 h-control-height p-0 bg-transparent border-none rounded-control text-[12px] transition-[background-color,color,opacity,transform] duration-150 ${
              disabled
                ? "cursor-default opacity-35 text-text-muted"
                : "cursor-pointer text-text-muted hover:bg-bg-hover hover:text-text active:scale-95"
            }`}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>
    </>
  );

  // Keep contextual returns on the module that owns this session. A failed
  // short-fiction context must not silently land on the long-fiction default.
  // Use the same pending/URL selection used by the context hook. This keeps a
  // direct deep-link or browser-back error from falling through to the
  // previous selected session's module.
  const novelErrorSessionId = novelContextSessionId;
  const novelErrorModule = (
    selectedSession?.id === novelErrorSessionId ? selectedSession.moduleType : undefined
  ) ?? (
    novelBindingModuleRef.current?.sessionId === novelErrorSessionId
      ? novelBindingModuleRef.current.moduleType
      : undefined
  );
  const novelErrorReturnHref = novelCenterHref(novelErrorModule);
  const novelGuideVisible = Boolean(
    activeNovelContext
    && activeNovelContext.project.stage === "not_started"
    && !novelGuideDismissed,
  );

  const novelWorkbench = activeNovelContext && showChat ? (
    <NovelWritingWorkbench
      focusMode={novelFocusMode}
      sidebarOpen={novelSidebarOpen}
      assistantOpen={novelAssistantOpen}
      sidebarWidth={novelPanelWidths.left}
      assistantWidth={novelPanelWidths.right}
      resizingSide={novelResizingSide}
      onCloseSidebar={() => setNovelSidebarOpen(false)}
      onBeginResize={beginNovelPanelResize}
      directory={(
        <NovelWorkspaceSidebar
          project={activeNovelContext.project}
          activePath={novelActiveFileTab?.filePath ?? null}
          onOpenArtifact={(artifact, label) => handleOpenFile(artifact.absolutePath, label)}
          onBack={() => router.push(`/novels?section=${encodeURIComponent(activeNovelContext.binding.moduleType)}`)}
          onRefresh={() => setExplorerRefreshKey((key) => key + 1)}
          onClose={() => setNovelSidebarOpen(false)}
        />
      )}
      editor={(
        <NovelDocumentEditor
          onEditingChange={setNovelEditorBusy}
          project={activeNovelContext.project}
          onRestoredDocument={path => { handleOpenFile(path, novelActiveFileTab?.label ?? "恢复的正文"); setExplorerRefreshKey(key => key + 1); }}
          filePath={novelActiveFileTab?.filePath ?? null}
          documentTitle={novelActiveFileTab?.label ?? null}
          artifactType={novelActiveArtifact?.type ?? null}
          projectTitle={activeNovelContext.project.title}
          refreshKey={explorerRefreshKey}
          sidebarOpen={novelSidebarOpen}
          assistantOpen={novelAssistantOpen}
          focusMode={novelFocusMode}
          onToggleFocus={() => setNovelFocusMode((value) => !value)}
          onToggleSidebar={() => setNovelSidebarOpen((open) => !open)}
          onToggleAssistant={() => setNovelAssistantOpen((open) => !open)}
          onAskAi={(prompt) => {
            setNovelFocusMode(false);
            setNovelAssistantOpen(true);
            window.setTimeout(() => chatInputRef.current?.insertText(prompt), 0);
          }}
        />
      )}
      assistant={(
        <NovelAssistantPane
          sessionLabel={selectedSession?.name || selectedSession?.firstMessage || "小说创作助手"}
          branchTree={branchTree}
          activeLeafId={branchActiveLeafId}
          hasSession={Boolean(selectedSession)}
          onLeafChange={handleBranchLeafChange}
          onBranch={() => {
            if (!selectedSession) return;
            setBranchCloneModal({
              isOpen: true,
              mode: "branch",
              sessionId: selectedSession.id,
              targetEntryId: branchActiveLeafId ?? undefined,
            });
          }}
          onClone={() => {
            if (!selectedSession) return;
            setBranchCloneModal({ isOpen: true, mode: "clone", sessionId: selectedSession.id });
          }}
          onSkills={() => setSkillsConfigOpen(true)}
          onClose={() => setNovelAssistantOpen(false)}
        >
          <ChatWindow
            key={sessionKey}
            session={selectedSession}
            newSessionCwd={effectiveNewSessionCwd}
            onAgentEnd={handleAgentEnd}
            onArtifactsChanged={handleNovelArtifactsChanged}
            onSessionCreated={handleSessionCreated}
            onSessionForked={handleSessionForked}
            modelsRefreshKey={modelsRefreshKey}
            chatInputRef={chatInputRef}
            onBranchDataChange={handleBranchDataChange}
            onSystemPromptChange={handleSystemPromptChange}
            onSessionStatsChange={handleSessionStatsChange}
            onContextUsageChange={handleContextUsageChange}
            authorMode={true}
            emptyGuideVisible={novelGuideVisible}
            emptyGuide={novelGuideVisible ? (
              <NovelCreationGuide
                storyMode={activeNovelContext.project.storyMode}
                onPrompt={(prompt) => chatInputRef.current?.insertText(prompt)}
                onDismiss={() => {
                  setNovelGuideDismissed(true);
                  window.requestAnimationFrame(() => chatInputRef.current?.focus());
                }}
              />
            ) : undefined}
          />
        </NovelAssistantPane>
      )}
    />
  ) : null;

  // Use the targeted session read for the normal path. Only mount the hidden
  // sidebar as a fallback when that read cannot resolve a stale/invalid deep
  // link; otherwise its full /api/sessions scan would block the first paint.
  // Let the direct session restore finish before showing a context error. It
  // carries the persisted moduleType needed to return a failed short-fiction
  // session to the short-fiction library.
  const novelSessionRestorePreloader = novelBooting && directNovelSessionFallback ? (
    <div className="hidden" aria-hidden="true">
      {sidebarContent}
    </div>
  ) : null;

  return (
    <>
      {novelContextSessionId && novelContextError && !novelSessionSwitching && (!requestedSessionId || initialSessionRestored || directNovelSessionFallback) ? (
        <div className="flex h-screen flex-col items-center justify-center gap-3 bg-bg px-6 text-center">
          <div className="text-[14px] font-semibold text-text">小说工作台没有正常打开</div>
          <div className="max-w-lg text-[11px] leading-5 text-danger">{novelContextError}</div>
           <button type="button" onClick={() => router.push(novelErrorReturnHref)} className="h-8 rounded-control border border-border bg-bg-elevated px-3 text-[11px] text-text hover:bg-bg-hover">
            返回小说项目中心
          </button>
        </div>
      ) : novelBooting || (novelContextSessionId && novelContextLoading) ? (
        <>
          {novelSessionRestorePreloader}
          <div className="flex h-screen items-center justify-center bg-bg text-[12px] text-text-muted">
            正在打开小说工作区…
          </div>
        </>
      ) : novelWorkbench ?? (
      <div className="flex h-screen overflow-hidden bg-bg">
        {/* Mobile overlay backdrop */}
        <div
          className="sidebar-overlay-backdrop fixed inset-0 z-[199] bg-black/40 transition-opacity duration-250 ease-in-out"
          onClick={() => setSidebarOpen(false)}
          style={{
            opacity: sidebarOpen ? 1 : 0,
            pointerEvents: sidebarOpen ? "auto" : "none",
          }}
        />

        {/* Left sidebar */}
        <div
          className={`sidebar-container${sidebarOpen ? " sidebar-open" : " sidebar-closed"}${resizingSide === "left" ? " is-resizing" : ""} material-sidebar border-r border-divider flex flex-col shrink-0 z-[200]`}
          style={{
            width: sidebarOpen ? panelWidths.left : 0,
            minWidth: sidebarOpen ? panelWidths.left : 0,
          }}
        >
          {sidebarContent}
          {sidebarOpen && (
            <div
              className="panel-resize-handle panel-resize-handle-left"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onPointerDown={(e) => beginPanelResize("left", e)}
            />
          )}
        </div>

        {/* Center: chat */}
        <div className="relative flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Top bar with sidebar toggle */}
          <div ref={topBarRef} className="material-toolbar flex items-center shrink-0 border-b border-divider h-toolbar-height [-webkit-app-region:drag]">
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
              aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
              className="flex items-center justify-center w-9 h-full p-0 bg-transparent border-none border-r border-divider text-text-muted hover:text-text cursor-pointer shrink-0 transition-colors duration-150 [-webkit-app-region:no-drag]"
            >
              {sidebarOpen ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <line x1="9" y1="3" x2="9" y2="21" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              )}
            </button>
            <div className="hidden min-w-0 items-center gap-1.5 px-3 text-[11px] select-none md:flex">
              <span className="max-w-36 truncate font-medium text-text">{getPathName(activeCwd)}</span>
              {showChat && (
                <>
                  <span className="text-text-dim">/</span>
                  <span className="max-w-52 truncate text-text-muted">
                    {selectedSession?.name || selectedSession?.firstMessage || "New session"}
                  </span>
                </>
              )}
            </div>
            {showChat && (
              <div className="flex items-stretch h-full [-webkit-app-region:no-drag]">
                <BranchNavigator
                  tree={branchTree}
                  activeLeafId={branchActiveLeafId}
                  onLeafChange={handleBranchLeafChange}
                  onBranch={() => {
                    if (selectedSession) {
                      setBranchCloneModal({
                        isOpen: true,
                        mode: "branch",
                        sessionId: selectedSession.id,
                        targetEntryId: branchActiveLeafId ?? undefined,
                      });
                    }
                  }}
                  onClone={() => {
                    if (selectedSession) {
                      setBranchCloneModal({
                        isOpen: true,
                        mode: "clone",
                        sessionId: selectedSession.id,
                      });
                    }
                  }}
                  inline
                  containerRef={topBarRef}
                  open={activeTopPanel === "branches"}
                  onToggle={() => toggleTopPanel("branches")}
                  hasSession={!!selectedSession}
                />

              </div>
            )}
            <div className="flex-1" />
            <StatsBar showChat={showChat} sessionStats={sessionStats} contextUsage={contextUsage} />
            <div ref={shellMenuRef} className="relative h-full [-webkit-app-region:no-drag]">
              <button
                ref={shellMenuButtonRef}
                type="button"
                onClick={() => setShellMenuOpen((open) => !open)}
                aria-label="Workbench menu"
                aria-haspopup="menu"
                aria-controls="workbench-menu"
                aria-expanded={shellMenuOpen}
                className="flex h-full w-9 items-center justify-center border-none border-l border-divider bg-transparent text-text-muted transition-colors duration-150 hover:text-text"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" />
                </svg>
              </button>
              {shellMenuOpen && (
              <div
                id="workbench-menu"
                role="menu"
                className="t-dropdown is-open material-popover absolute right-1 top-[calc(100%+6px)] z-[700] w-52 rounded-panel border border-border p-1.5 shadow-popover"
                data-origin="top-right"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setShellMenuOpen(false);
                    toggleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
                  }}
                  className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[12px] text-text hover:bg-bg-hover"
                >
                  <span className="grid w-4 place-items-center"><AppIcon name={isDark ? "sun" : "moon"} size={15} /></span>
                  {isDark ? "Light appearance" : "Dark appearance"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShellMenuOpen(false);
                     router.push(novelCenterHref(novelContext?.binding.moduleType ?? selectedSession?.moduleType));
                  }}
                  className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[12px] text-text hover:bg-bg-hover"
                >
                  <span className="grid w-4 place-items-center text-accent"><AppIcon name="workspace" size={15} /></span>
                  小说项目中心
                </button>
                {showChat && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setShellMenuOpen(false); toggleTopPanel("system"); }}
                    className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[12px] text-text hover:bg-bg-hover"
                  >
                    <span className={`grid w-4 place-items-center ${systemPrompt ? "text-accent" : "text-text-dim"}`}><AppIcon name="command" size={15} /></span> System prompt
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setShellMenuOpen(false); setExtensionsModalOpen(true); }}
                  className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[12px] text-text hover:bg-bg-hover"
                >
                  <span className="grid w-4 place-items-center"><AppIcon name="puzzle" size={15} /></span> Extensions & MCP
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!selectedSession}
                  onClick={() => {
                    setShellMenuOpen(false);
                    setExportSessionId(selectedSession?.id ?? null);
                    setExportModalOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[12px] text-text hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <span className="grid w-4 place-items-center"><AppIcon name="download" size={15} /></span> Export session
                </button>
              </div>
              )}
            </div>
            {!rightPanelOpen && (
              <>
                <button
                  onClick={() => setRightPanelOpen(true)}
                  title="Show file panel"
                  aria-label="Show file panel"
                  className="flex items-center justify-center w-9 h-full p-0 bg-transparent border-none border-l border-divider text-text-muted hover:text-text cursor-pointer shrink-0 transition-colors duration-150 [-webkit-app-region:no-drag]"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <line x1="15" y1="3" x2="15" y2="21" />
                  </svg>
                </button>
                <div className="w-titlebar shrink-0" />
              </>
            )}
            {/* Top panel dropdown — shared, only one active at a time */}
            {activeTopPanel && topPanelPos && (
              <div
                className="fixed z-[500]"
                style={{
                  top: topPanelPos.top,
                  left: topPanelPos.left,
                  width: topPanelPos.width,
                }}
              >
                {activeTopPanel === "system" && (
                  <div className="t-dropdown is-open material-popover border-b border-divider shadow-popover" data-origin="top-center">
                    {systemPrompt ? (
                      <div className="max-h-[min(600px,75vh)] overflow-y-auto px-4 py-3 text-text-muted text-[12px] leading-[1.6] whitespace-pre-wrap font-mono">
                        {systemPrompt}
                      </div>
                    ) : systemPrompt === "" ? (
                      <div className="px-4 py-2.5 text-[12px] text-text-muted italic">
                        System prompt is empty (tools are disabled)
                      </div>
                    ) : (
                      <div className="px-4 py-2.5 text-[12px] text-text-muted italic">
                        Send a message to load the system prompt
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Chat content */}
          <div className="flex-1 overflow-hidden relative">
            {showChat ? (
              <ChatWindow
                key={sessionKey}
                session={selectedSession}
                newSessionCwd={effectiveNewSessionCwd}
                onAgentEnd={handleAgentEnd}
                onSessionCreated={handleSessionCreated}
                onSessionForked={handleSessionForked}
                modelsRefreshKey={modelsRefreshKey}
                chatInputRef={chatInputRef}
                onBranchDataChange={handleBranchDataChange}
                onSystemPromptChange={handleSystemPromptChange}
                onSessionStatsChange={handleSessionStatsChange}
                onContextUsageChange={handleContextUsageChange}
              />
            ) : showPlaceholder ? (
              activeCwd ? (
                <div className="h-full flex items-center justify-center text-text-muted text-[15px]">
                  Select a session from the sidebar
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center px-6 text-center select-none">
                  <div className="mb-3 grid h-10 w-10 place-items-center rounded-[13px] border border-border bg-bg-elevated font-mono text-[21px] font-semibold text-text-strong shadow-input">
                    π
                  </div>
                  <div className="text-[15px] font-medium text-text">Open a project</div>
                  <div className="mt-1 max-w-64 text-[12px] leading-[1.6] text-text-muted">
                    Choose a directory from the sidebar to start a session with Pi.
                  </div>
                </div>
              )
            ) : null}
          </div>

        </div>

        {/* Right panel: file viewer — always mounted, width animated via CSS */}
        <div
          className={`right-panel-container${rightPanelOpen ? " right-panel-open" : " right-panel-closed"}${resizingSide === "right" ? " is-resizing" : ""} flex flex-col border-l border-divider bg-bg relative`}
          style={{
            width: rightPanelOpen ? panelWidths.right : 0,
            minWidth: rightPanelOpen ? panelWidths.right : 0,
          }}
        >
          {rightPanelOpen && (
            <div
              className="panel-resize-handle panel-resize-handle-right"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize file panel"
              onPointerDown={(e) => beginPanelResize("right", e)}
            />
          )}
          {/* Right panel tab bar */}
          <div className="material-toolbar flex items-center shrink-0 border-b border-divider h-toolbar-height [-webkit-app-region:drag]">
            <div className="flex-1 overflow-hidden [-webkit-app-region:no-drag]">
              <TabBar
                tabs={fileTabs}
                activeTabId={activeFileTabId ?? ""}
                onSelectTab={setActiveFileTabId}
                onCloseTab={handleCloseFileTab}
              />
            </div>
            <button
              onClick={() => setRightPanelOpen(false)}
              title="Hide file panel"
              aria-label="Hide file panel"
              className="flex items-center justify-center w-9 h-full p-0 bg-transparent border-none border-l border-divider text-text hover:text-text cursor-pointer shrink-0 transition-colors duration-150 [-webkit-app-region:no-drag]"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <line x1="15" y1="3" x2="15" y2="21" />
              </svg>
            </button>
            <div className="w-titlebar shrink-0" />
          </div>

          {/* File content */}
          <div className="flex-1 overflow-hidden">
            {activeFileTab?.filePath ? (
              <FileViewer filePath={activeFileTab.filePath} cwd={activeCwd ?? undefined} />
            ) : (
              <div className="h-full flex items-center justify-center text-text-dim text-[12px]">No file open</div>
            )}
          </div>
        </div>
      </div>
      )}

      {modelsConfigOpen && (
        <ModelsConfig
          authorMode={Boolean(novelContext)}
          onClose={() => {
            setModelsConfigOpen(false);
            setModelsRefreshKey((k) => k + 1);
          }}
        />
      )}
      {skillsConfigOpen && (activeCwd ?? selectedSession?.cwd ?? newSessionCwd) && (
        <SkillsConfig
          cwd={(activeCwd ?? selectedSession?.cwd ?? newSessionCwd)!}
          onClose={() => setSkillsConfigOpen(false)}
          authorMode={Boolean(novelContext)}
        />
      )}
      {/* Wave 2 Modals */}
      <ExtensionsConfigModal
        isOpen={extensionsModalOpen}
        onClose={() => setExtensionsModalOpen(false)}
        cwd={activeCwd ?? selectedSession?.cwd ?? newSessionCwd ?? undefined}
        authorMode={Boolean(novelContext)}
      />
      <SessionExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        sessionId={exportSessionId ?? selectedSession?.id ?? null}
        authorMode={Boolean(novelContext)}
      />
      <BranchCloneModal
        isOpen={branchCloneModal.isOpen}
        onClose={() => setBranchCloneModal((prev) => ({ ...prev, isOpen: false }))}
        mode={branchCloneModal.mode}
        sessionId={branchCloneModal.sessionId}
        targetEntryId={branchCloneModal.targetEntryId}
        cwd={activeCwd ?? selectedSession?.cwd ?? undefined}
        onSuccess={(newId) => handleSessionForked(newId)}
        authorMode={Boolean(novelContext)}
      />
    </>
  );
}
