"use client";
import { AppTooltip } from "../ui/AppTooltip";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";

import { ExtensionsConfigModal } from "@/components/ExtensionsConfigModal";
import { ModelsConfig } from "@/components/ModelsConfig";
import { usePanelLayout } from "@/hooks/usePanelLayout";
import { useTheme } from "@/hooks/useTheme";
import {
  formatCharacterCount,
  formatProjectDate,
  projectProgressPercent,
} from "@/lib/novel/project-library";
import { novelUserError } from "@/lib/novel/user-facing-error";
import { createInFlightRequestDeduper } from "@/lib/client-request-deduper";
import {
  clearNovelSessionContextCache,
  loadNovelSessionContext,
} from "@/lib/novel/session-context-cache";
import { AppIcon, getNovelProjectIcon, getNovelSectionIcon } from "@/components/AppIcon";
import { AppDialog } from "../ui/AppDialog";
import type { BookAnalysisProjectSummary } from "@/lib/novel/book-analysis-projects";
import type {
  NovelArtifactDescriptor,
  NovelModuleType,
  NovelProjectIndexDiagnostic,
  NovelProjectDetail,
  NovelProjectStage,
} from "@/lib/novel/project-types";
import styles from "./NovelProjectCenter.module.css";
import { CreateNovelProjectDialog, type NovelWorkspaceModule } from "./CreateNovelProjectDialog";
import { NovelProjectConversations, resolveNovelProjectSession } from "./NovelProjectConversations";
import { BookAnalysisWorkspace } from "./BookAnalysisWorkspace";
import { NovelModuleLibrary } from "./NovelModuleLibrary";
import { NovelNotesLibrary } from "./NovelNotesLibrary";
import { NovelResourceLibrary } from "./NovelResourceLibrary";
import { NovelSubmissionGuideLibrary } from "./NovelSubmissionGuideLibrary";
import { NovelHookStudio } from "./NovelHookStudio";
import { ShortTaskWorkbench } from "./ShortTaskWorkbench";
import { NovelRuleEditor } from "./NovelRuleEditor";

interface NovelLibraryResponse {
  workspaceRoot: string;
  projects: NovelProjectDetail[];
  bookAnalysisProjects: BookAnalysisProjectSummary[];
  diagnostics: NovelProjectIndexDiagnostic[];
  error?: string;
}

const STAGE_LABELS: Record<NovelProjectStage, string> = {
  not_started: "等待开始",
  premise: "核心设定",
  outlining: "全书大纲",
  chapter_planning: "章节规划",
  chapter_drafting: "正文创作",
  completed: "已完成",
};

const EMPTY_PROJECTS: NovelProjectDetail[] = [];
const EMPTY_ANALYSIS_PROJECTS: BookAnalysisProjectSummary[] = [];
const dedupeNovelCenterRequest = createInFlightRequestDeduper();

type NovelCenterSection = NovelWorkspaceModule | "short-continuation" | "short-imitation" | "resource-library" | "notes" | "submission-guides" | "hook-studio";

interface DeleteTarget {
  projectId: string;
  title: string;
  moduleType: NovelWorkspaceModule;
}

interface RenameTarget {
  projectId: string;
  title: string;
  moduleType: NovelWorkspaceModule;
}

interface WorkspaceRecentProject {
  projectId: string;
  title: string;
  updatedAt: string;
  moduleType: NovelWorkspaceModule;
  progress: number;
}

const WORKSPACE_SECTIONS: Array<{
  value: NovelCenterSection;
  label: string;
  hint: string;
  group: "创作" | "学习" | "工具";
}> = [
  { value: "long-fiction", label: "长篇小说", hint: "分卷、章节与正文", group: "创作" },
  { value: "short-fiction", label: "短篇小说", hint: "独立短篇创作链路", group: "创作" },
  { value: "short-continuation", label: "短篇续写", hint: "承接开篇，先确认剧情", group: "创作" },
  { value: "short-imitation", label: "短篇仿写", hint: "抽象机制，改造为新故事", group: "创作" },
  { value: "book-analysis", label: "拆书分析", hint: "导入全文，整本拆解", group: "工具" },
  { value: "hook-studio", label: "钩子工坊", hint: "开篇与章末钩子", group: "工具" },
  { value: "notes", label: "笔记库", hint: "灵感、草稿与创作思路", group: "工具" },
  { value: "resource-library", label: "小说资源库", hint: "按题材阅读长篇与短篇", group: "学习" },
  { value: "submission-guides", label: "投稿攻略", hint: "投稿流程与官方公告", group: "学习" },
];

function isNovelCenterSection(value: string | null): value is NovelCenterSection {
  return value !== null && WORKSPACE_SECTIONS.some((section) => section.value === value);
}

function novelCenterSectionIcon(section: NovelCenterSection) {
  if (section === "short-continuation") return "short-fiction" as const;
  if (section === "short-imitation") return "sparkles" as const;
  return getNovelSectionIcon(section);
}

function novelModuleForSection(section: NovelCenterSection): NovelModuleType | null {
  return section === "long-fiction" || section === "short-fiction" ? section : null;
}

function projectModuleForSection(section: NovelCenterSection): NovelWorkspaceModule | null {
  return section === "long-fiction" || section === "short-fiction" || section === "book-analysis"
    ? section
    : null;
}

const MODULE_TITLES: Record<NovelCenterSection, string> = {
  "long-fiction": "长篇小说",
  "short-fiction": "短篇小说",
  "short-continuation": "短篇续写",
  "short-imitation": "短篇仿写",
  "book-analysis": "拆书分析",
  "resource-library": "小说资源库",
  notes: "笔记库",
  "submission-guides": "投稿攻略",
  "hook-studio": "钩子工坊",
};

const SECTION_CONTEXT_HINTS: Record<NovelCenterSection, string> = {
  "long-fiction": "从这里选择一个入口，开始创作",
  "short-fiction": "从这里选择一个入口，完成一篇短篇",
  "short-continuation": "导入开篇，确认剧情计划后继续写",
  "short-imitation": "导入完整样文，抽象机制后写新故事",
  "book-analysis": "导入完整小说，通读全文后拆解写法",
  "resource-library": "阅读原著，建立自己的故事判断",
  notes: "整理灵感、草稿与创作素材",
  "submission-guides": "查找平台规则与投稿流程",
  "hook-studio": "把设定或已有文字磨成具体钩子",
};

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function artifactDisplayLabel(artifact: NovelArtifactDescriptor): string {
  switch (artifact.type) {
    case "premise": return "核心设定";
    case "story_lead": return "故事导语";
    case "internal_outline": return "全文大纲";
    case "volume_outline": return artifact.volume ? `第 ${artifact.volume} 卷卷纲` : "卷纲";
    case "chapter_outline": return artifact.chapter ? `第 ${artifact.chapter} 章 · 章纲` : "章节大纲";
    case "chapter_draft": return artifact.chapter ? `第 ${artifact.chapter} 章 · 正文草稿` : "正文草稿";
    case "chapter_final": return artifact.chapter ? `第 ${artifact.chapter} 章 · 正文定稿` : "正文定稿";
    case "full_text": return "整本文稿";
    case "continuity": return "写作进度";
    default: return "写作内容";
  }
}

/** Internal continuity records are for the agent, not for the author workspace. */
function isAuthorVisibleArtifact(artifact: NovelArtifactDescriptor): boolean {
  return artifact.type !== "continuity";
}

function chapterContentLabel(chapter: NovelProjectDetail["chapters"][number]): string {
  if (chapter.final) return "正文已定稿";
  if (chapter.prose) return "正文已生成";
  if (chapter.outline) return "章纲已生成";
  return "等待准备";
}

function NovelProjectLibraryLoading() {
  return (
    <div className={styles.libraryLoading} role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">正在读取小说项目…</span>
      <div className={styles.libraryLoadingHero} aria-hidden="true">
        <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingEyebrow}`} />
        <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingTitle}`} />
        <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingSubtitle}`} />
      </div>
      <div className={styles.libraryLoadingToolbar} aria-hidden="true">
        <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingSectionTitle}`} />
        <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingSearch}`} />
        <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingButton}`} />
      </div>
      <div className={`${styles.libraryLoadingList} ${styles.libraryLoadingSkeleton}`} aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => (
          <div className={styles.libraryLoadingRow} key={index}>
            <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingIcon}`} />
            <span className={styles.libraryLoadingRowCopy}>
              <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingRowTitle}`} />
              <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingRowMeta}`} />
            </span>
            <span className={`${styles.libraryLoadingBlock} ${styles.libraryLoadingProgress}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function NovelProjectCenter() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlSection = searchParams.get("section");
  const initialSection: NovelCenterSection = isNovelCenterSection(urlSection) ? urlSection : "long-fiction";
  const [library, setLibrary] = useState<NovelLibraryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [activeSection, setActiveSection] = useState<NovelCenterSection>(initialSection);
  const [requestedSection, setRequestedSection] = useState<NovelCenterSection>(initialSection);
  const [sectionPending, startSectionTransition] = useTransition();
  const [sidebarCompact, setSidebarCompact] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [openingProjectId, setOpeningProjectId] = useState<string | null>(null);
  const [openProjectError, setOpenProjectError] = useState<string | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [projectView, setProjectView] = useState<"writing" | "directory">("writing");
  const [discardRename, setDiscardRename] = useState(false);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [modelsConfigOpen, setModelsConfigOpen] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [ruleEditorOpen, setRuleEditorOpen] = useState(false);
  const [extensionsConfigOpen, setExtensionsConfigOpen] = useState(false);
  const hasLoadedLibrary = useRef(false);
  const appliedUrlSection = useRef<NovelCenterSection>(initialSection);
  const requestedSectionRef = useRef<NovelCenterSection>(initialSection);
  const requestedModuleRef = useRef<NovelWorkspaceModule | null>(projectModuleForSection(initialSection));
  // A project lookup can outlive a section switch. The generation and module
  // stamp make the latest author intent authoritative before we navigate.
  const openProjectRequestRef = useRef<{ generation: number; moduleType: NovelModuleType | null }>({
    generation: 0,
    moduleType: novelModuleForSection(initialSection),
  });
  const settingsMenuRef = useRef<HTMLDivElement>(null);
  const settingsMenuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const sidebarFirstControlRef = useRef<HTMLButtonElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const workbenchWarmupStarted = useRef(false);
  const pendingBookAnalysisProjectId = useRef<string | null>(null);
  const projectMutationScopeRef = useRef(0);
  const { isDark, toggleTheme } = useTheme();
  const {
    sidebarOpen,
    setSidebarOpen,
    rightPanelOpen,
    setRightPanelOpen,
    panelWidths,
    resizingSide,
    beginPanelResize,
  } = usePanelLayout();
  const previousSidebarOpen = useRef(sidebarOpen);

  useEffect(() => {
    const handleViewportResize = () => {
      // The mobile rail is an overlay. Keep it expanded when it is reopened so
      // labels remain discoverable and the compact desktop affordance cannot
      // strand a touch user in an icon-only menu.
      if (window.innerWidth <= 820) setSidebarCompact(false);
    };
    handleViewportResize();
    window.addEventListener("resize", handleViewportResize);
    return () => window.removeEventListener("resize", handleViewportResize);
  }, []);

  useEffect(() => {
    // A transformed, closed rail is still reachable by Tab unless it is
    // removed from the accessibility tree. Return focus to the visible
    // toolbar trigger before making the rail inert on mobile and desktop.
    const wasOpen = previousSidebarOpen.current;
    let focusFrame: number | null = null;
    if (wasOpen && !sidebarOpen) {
      sidebarToggleRef.current?.focus();
    } else if (!wasOpen && sidebarOpen && window.innerWidth <= 820) {
      // Opening the drawer should place focus inside the visible surface so
      // keyboard and screen-reader users do not tab through the page behind
      // the scrim before reaching the first action.
      focusFrame = window.requestAnimationFrame(() => {
        sidebarFirstControlRef.current?.focus();
      });
    }
    previousSidebarOpen.current = sidebarOpen;
    return () => {
      if (focusFrame !== null) window.cancelAnimationFrame(focusFrame);
    };
  }, [sidebarOpen]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const closeDrawerWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || window.innerWidth > 820) return;
      event.preventDefault();
      setSidebarOpen(false);
    };
    window.addEventListener("keydown", closeDrawerWithEscape);
    return () => window.removeEventListener("keydown", closeDrawerWithEscape);
  }, [setSidebarOpen, sidebarOpen]);

  const loadLibrary = useCallback(async (refresh = false) => {
    if (!hasLoadedLibrary.current) setLoading(true);
    try {
      const request = async () => {
        const response = await fetch("/api/novel/projects", { cache: "no-store" });
        const result = await response.json() as NovelLibraryResponse;
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        return result;
      };
      const body = refresh
        ? await request()
        : await dedupeNovelCenterRequest("project-library", request);
      setLibrary(body);
      setError(null);
      setSelectedProjectId((current) => current ?? null);
    } catch (loadError) {
      setError(novelUserError(loadError, "小说项目暂时无法读取，请稍后再试。"));
    } finally {
      setLoading(false);
      hasLoadedLibrary.current = true;
    }
  }, []);

  const invalidateProjectMutationScope = useCallback(() => {
    // A section change is a hard workspace boundary. Close project-specific
    // overlays immediately and invalidate late rename/delete completions.
    projectMutationScopeRef.current += 1;
    setRenameTarget(null);
    setDeleteTarget(null);
    setRenameError(null);
    setDeleteError(null);
    setRenaming(false);
    setDeleting(false);
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  // Warm the workbench route while the author is choosing a project. In
  // development this moves the one-time Next.js route compilation off the
  // click path; in production it primes the route chunks for navigation.
  useEffect(() => {
    if (workbenchWarmupStarted.current) return;
    workbenchWarmupStarted.current = true;
    router.prefetch("/");
    if (process.env.NODE_ENV === "development") {
      // Next dev intentionally skips some router prefetches. A background
      // document request still asks Turbopack to compile the workbench while
      // the project list is loading, so the first click is not the compile
      // trigger shown as a blank “Compiling…” page.
      void fetch("/", { cache: "no-store" }).catch(() => {
        // Navigation remains the source of truth if the warm-up is refused.
      });
    }
  }, [router]);

  useEffect(() => {
    if (!settingsMenuOpen) return;
    const closeFromOutside = (event: PointerEvent) => {
      if (settingsMenuRef.current && !settingsMenuRef.current.contains(event.target as Node)) {
        setSettingsMenuOpen(false);
      }
    };
    const closeWithKeyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setSettingsMenuOpen(false);
      settingsMenuButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeWithKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeWithKeyboard);
    };
  }, [settingsMenuOpen]);

  // The workbench returns with the project module in the URL. Keep that
  // module as the source of truth when the router updates this page without
  // remounting the client component, so a short-fiction project never falls
  // back to the long-fiction library.
  useEffect(() => {
    if (appliedUrlSection.current === initialSection) return;
    appliedUrlSection.current = initialSection;
    requestedSectionRef.current = initialSection;
    requestedModuleRef.current = projectModuleForSection(initialSection);
    openProjectRequestRef.current = {
      generation: openProjectRequestRef.current.generation + 1,
      moduleType: novelModuleForSection(initialSection),
    };
    setRequestedSection(initialSection);
    setRightPanelOpen(false);
    setOpenProjectError(null);
    setOpeningProjectId(null);
    setCreateDialogOpen(false);
    invalidateProjectMutationScope();
    startSectionTransition(() => {
      setActiveSection(initialSection);
      setSelectedProjectId(null);
      setProjectView("writing");
      setQuery("");
    });
  }, [initialSection, invalidateProjectMutationScope, setRightPanelOpen, startSectionTransition]);

  const projects = library?.projects ?? EMPTY_PROJECTS;
  const bookAnalysisProjects = library?.bookAnalysisProjects ?? EMPTY_ANALYSIS_PROJECTS;
  const activeModule: NovelWorkspaceModule = projectModuleForSection(activeSection) ?? "long-fiction";
  // Reading and utility surfaces are not project-creation modules. Keep the
  // fallback above for shared project selectors, but never expose it to the
  // create dialog.
  const createModule = projectModuleForSection(activeSection);
  // Event handlers from a previous render can finish after a section
  // transition. Keep the latest intent in refs so those handlers cannot use
  // stale section/module closures to reopen or create in another module.
  requestedSectionRef.current = requestedSection;
  requestedModuleRef.current = projectModuleForSection(requestedSection);
  const activeSectionRef = useRef(activeSection);
  useEffect(() => {
    // Keep this ref commit-driven: a concurrent transition may render and
    // abandon an intermediate activeSection, which must not become visible to
    // event handlers from the still-committed page.
    activeSectionRef.current = activeSection;
  }, [activeSection]);
  useEffect(() => {
    const projectId = pendingBookAnalysisProjectId.current;
    if (activeSection !== "book-analysis" || !projectId) return;
    if (!bookAnalysisProjects.some((project) => project.projectId === projectId)) return;
    pendingBookAnalysisProjectId.current = null;
    setSelectedProjectId(projectId);
  }, [activeSection, bookAnalysisProjects]);
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  const filteredProjects = useMemo(() => projects.filter((project) => (
    project.moduleType === activeModule
    && (!normalizedQuery || [project.title, project.projectId, project.projectDirectory]
      .some((value) => value.toLocaleLowerCase("zh-CN").includes(normalizedQuery)))
  )), [activeModule, normalizedQuery, projects]);
  const filteredAnalysisProjects = useMemo(() => bookAnalysisProjects.filter((project) => (
    !normalizedQuery || [project.projectName, project.projectId, project.projectDirectory]
      .some((value) => value.toLocaleLowerCase("zh-CN").includes(normalizedQuery))
  )), [bookAnalysisProjects, normalizedQuery]);
  const selectedProject = projects.find((project) => (
    project.projectId === selectedProjectId && project.moduleType === activeModule
  )) ?? null;
  const selectedAnalysisProject = activeSection === "book-analysis"
    ? bookAnalysisProjects.find((project) => project.projectId === selectedProjectId)
      ?? null
    : null;
  const projectDocuments = selectedProject?.artifacts.filter((artifact) => (
    artifact.chapter === null && isAuthorVisibleArtifact(artifact)
  )) ?? [];
  const recentArtifacts = selectedProject?.recentArtifacts.filter(isAuthorVisibleArtifact) ?? [];

  const shortCount = projects.filter((project) => project.moduleType === "short-fiction").length;
  const longCount = projects.filter((project) => project.moduleType === "long-fiction").length;
  const moduleCounts: Record<NovelWorkspaceModule, number> = {
    "long-fiction": longCount,
    "short-fiction": shortCount,
    "book-analysis": bookAnalysisProjects.length,
  };
  const requestedProjectModule = projectModuleForSection(requestedSection);
  const activeSectionCount = requestedProjectModule ? moduleCounts[requestedProjectModule] : null;

  // Keep one deliberately small continuation affordance in the rail. It is
  // derived only from the requested module, so a long-fiction project can
  // never appear while the author is looking at short-fiction or study.
  const recentWorkspaceProject = useMemo<WorkspaceRecentProject | null>(() => {
    const requestedModule = projectModuleForSection(requestedSection);
    if (!requestedModule) return null;
    if (requestedModule === "book-analysis") {
      const project = [...bookAnalysisProjects]
        .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))[0];
      if (!project) return null;
      return {
        projectId: project.projectId,
        title: project.projectName,
        updatedAt: project.updatedAt,
        moduleType: "book-analysis",
        progress: project.progressPercent,
      };
    }
    const project = projects
      .filter((candidate) => candidate.moduleType === requestedModule)
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))[0];
    if (!project) return null;
    return {
      projectId: project.projectId,
      title: project.title,
      updatedAt: project.updatedAt,
      moduleType: project.moduleType,
      progress: projectProgressPercent(project),
    };
  }, [bookAnalysisProjects, projects, requestedSection]);

  const selectWorkspaceSection = useCallback((section: NovelCenterSection) => {
    if (section === requestedSectionRef.current) return;
    appliedUrlSection.current = section;
    // Publish the new intent before any async response can settle. State and
    // URL updates follow, but stale callbacks consult this ref immediately.
    requestedSectionRef.current = section;
    requestedModuleRef.current = projectModuleForSection(section);
    openProjectRequestRef.current = {
      generation: openProjectRequestRef.current.generation + 1,
      moduleType: novelModuleForSection(section),
    };
    router.replace(`/novels?section=${encodeURIComponent(section)}`, { scroll: false });
    setRequestedSection(section);
    setRightPanelOpen(false);
    setOpenProjectError(null);
    setOpeningProjectId(null);
    setCreateDialogOpen(false);
    invalidateProjectMutationScope();
    startSectionTransition(() => {
      setActiveSection(section);
      setSelectedProjectId(null);
      setProjectView("writing");
      setQuery("");
    });
  }, [invalidateProjectMutationScope, router, setRightPanelOpen, startSectionTransition]);

  const requestDelete = useCallback((target: DeleteTarget) => {
    setDeleteError(null);
    setDeleteTarget(target);
  }, []);

  const requestRename = useCallback((target: RenameTarget) => {
    setRenameError(null);
    setRenameValue(target.title);
    setRenameTarget(target);
  }, []);

  const closeRename = () => { if (renaming) return; if (renameValue.trim() !== renameTarget?.title) setDiscardRename(true); else setRenameTarget(null); };
  const confirmRename = useCallback(async () => {
    if (!renameTarget || renaming) return;
    const target = renameTarget;
    const mutationScope = projectMutationScopeRef.current;
    const title = renameValue.trim();
    if (!title || title.length > 200) {
      setRenameError("项目名称需为 1 到 200 个字符。");
      return;
    }
    if (title === target.title.trim()) {
      setRenameTarget(null);
      return;
    }

    setRenaming(true);
    setRenameError(null);
    try {
      const response = await fetch(`/api/novel/projects/${encodeURIComponent(target.projectId)}?moduleType=${encodeURIComponent(target.moduleType)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      if (mutationScope !== projectMutationScopeRef.current) return;
      setRenameTarget(null);
      setRenameError(null);
      await loadLibrary();
    } catch (renameFailure) {
      if (mutationScope === projectMutationScopeRef.current) {
        setRenameError(novelUserError(renameFailure, "项目暂时无法重命名，请稍后再试。"));
      }
    } finally {
      if (mutationScope === projectMutationScopeRef.current) setRenaming(false);
    }
  }, [loadLibrary, renameTarget, renameValue, renaming]);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget;
    const mutationScope = projectMutationScopeRef.current;
    setDeleting(true);
    try {
      const response = await fetch(`/api/novel/projects/${encodeURIComponent(target.projectId)}?moduleType=${encodeURIComponent(target.moduleType)}`, {
        method: "DELETE",
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      // A project delete revokes every binding for this project, but the
      // client only has the project id (not the complete session list). Clear
      // all snapshots so a browser-back/deep-link cannot reuse old context.
      clearNovelSessionContextCache();
      if (mutationScope !== projectMutationScopeRef.current) return;
      setDeleteTarget(null);
      setDeleteError(null);
      setSelectedProjectId(null);
      setProjectView("writing");
      await loadLibrary();
    } catch (deleteError) {
      if (mutationScope === projectMutationScopeRef.current) {
        const message = novelUserError(deleteError, "项目暂时无法删除，请稍后再试。");
        setDeleteError(message);
        setError(message);
      }
    } finally {
      if (mutationScope === projectMutationScopeRef.current) setDeleting(false);
    }
  }, [deleteTarget, deleting, loadLibrary]);

  const openProject = useCallback(async (projectId: string) => {
    // `requestedSection` updates synchronously while the visual section swap
    // runs in a transition. Ignore clicks from the old page during that
    // hand-off instead of letting an old row reopen the previous module.
    const currentRequestedSection = requestedSectionRef.current;
    const currentActiveSection = activeSectionRef.current;
    if (currentRequestedSection !== currentActiveSection) return;
    const requestModule = novelModuleForSection(currentRequestedSection);
    if (currentRequestedSection === "book-analysis") {
      setSelectedProjectId(projectId);
      setRightPanelOpen(false);
      return;
    }
    if (!requestModule) return;
    const requestGeneration = openProjectRequestRef.current.generation + 1;
    openProjectRequestRef.current = {
      generation: requestGeneration,
      moduleType: requestModule,
    };
    setOpeningProjectId(projectId);
    setOpenProjectError(null);
    try {
      const session = await resolveNovelProjectSession(projectId, requestModule);
      const currentRequest = openProjectRequestRef.current;
      if (
        requestGeneration !== currentRequest.generation
        || requestModule !== currentRequest.moduleType
      ) return;
      // Start the authoritative project-context read before navigation. The
      // writing workbench reuses this in-flight request, so route rendering and
      // filesystem lookup proceed in parallel instead of serially.
      void loadNovelSessionContext(session.id).catch(() => {
        // AppShell performs the authoritative retry after navigation.
      });
      router.push(`/?session=${encodeURIComponent(session.id)}`);
    } catch (openError) {
      const currentRequest = openProjectRequestRef.current;
      if (
        requestGeneration === currentRequest.generation
        && requestModule === currentRequest.moduleType
      ) {
        setOpenProjectError(novelUserError(openError, "项目工作台暂时无法打开，请稍后再试。"));
      }
    } finally {
      const currentRequest = openProjectRequestRef.current;
      if (
        requestGeneration === currentRequest.generation
        && requestModule === currentRequest.moduleType
      ) {
        setOpeningProjectId(null);
      }
    }
  }, [router, setRightPanelOpen]);

  return (
    <div
      className={`${styles.novelCenter} flex h-screen overflow-hidden bg-bg text-text`}
      data-section={activeSection}
      onKeyDown={event => { if (event.key === "Escape" && sidebarOpen && !settingsMenuOpen && !document.querySelector('[role="dialog"]')) { setSidebarOpen(false); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('button[aria-label="显示项目侧栏"]')?.focus()); } }}
    >
      <button type="button" aria-label="关闭项目侧栏" aria-hidden={!sidebarOpen} tabIndex={sidebarOpen ? 0 : -1}
        className={`${styles.novelSidebarBackdrop} sidebar-overlay-backdrop fixed inset-0 z-[199] bg-black/40 transition-opacity duration-250 ease-in-out`}
        onClick={() => setSidebarOpen(false)}
        style={{
          opacity: sidebarOpen ? 1 : 0,
          pointerEvents: sidebarOpen ? "auto" : "none",
        }}
      />

      <aside
        id="novel-workspace-sidebar"
        className={`${styles.novelSidebar} sidebar-container${sidebarOpen ? " sidebar-open" : " sidebar-closed"}${resizingSide === "left" ? " is-resizing" : ""} material-sidebar relative z-[200] flex shrink-0 flex-col border-r border-divider`}
        style={{
          width: sidebarOpen ? (sidebarCompact ? 76 : panelWidths.left) : 0,
          minWidth: sidebarOpen ? (sidebarCompact ? 76 : panelWidths.left) : 0,
        }}
        data-sidebar-compact={sidebarCompact ? "true" : "false"}
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen}
        aria-busy={loading}
        aria-label="小说工作区"
      >
        <div className={styles.workspaceHeader}>
          <div className={styles.workspaceLogo}>
            <AppIcon name="workspace" size={22} />
          </div>
          <div className={styles.workspaceHeaderText}>
            <span className={styles.workspaceHeaderKicker}>WRITING STUDIO</span>
            <div>小说创作空间</div>
            <span className={styles.workspaceHeaderSummary}>
              <span>{loading ? "读取中…" : `${projects.length + bookAnalysisProjects.length} 个项目`}</span>
              <span className={styles.workspaceHeaderDot} aria-hidden="true" />
              <span
                className={styles.workspaceSync}
                data-sync-state={loading ? "loading" : "ready"}
                aria-label={loading ? "项目库正在同步" : "项目库已同步"}
              >
                <span className={styles.workspaceSyncDot} aria-hidden="true" />
                {loading ? "同步中" : "已同步"}
              </span>
            </span>
          </div>
          <AppTooltip content={sidebarCompact ? "展开项目侧栏" : "收窄项目侧栏"}><button
            type="button"
            onClick={() => setSidebarCompact((compact) => !compact)}
            className={styles.workspaceCompactToggle}
            aria-label={sidebarCompact ? "展开项目侧栏" : "收窄项目侧栏"}
            aria-pressed={sidebarCompact}
            
          >
            <AppIcon name="panel-left" size={15} />
          </button></AppTooltip>
          <span className={styles.workspaceHeaderBadge} aria-hidden="true">LOCAL</span>
        </div>

        <div className={styles.workspaceContextCard}>
          <div className={styles.workspaceContextLabel}>当前工作区</div>
          <div className={styles.workspaceContextMain}>
            <span className={styles.workspaceContextIcon} aria-hidden="true">
            <AppIcon name={novelCenterSectionIcon(requestedSection)} size={16} />
            </span>
            <strong>{MODULE_TITLES[requestedSection]}</strong>
            {loading ? (
              <span className={styles.workspaceContextCount}>读取中…</span>
            ) : activeSectionCount !== null && (
              <span className={styles.workspaceContextCount}>{activeSectionCount} 个项目</span>
            )}
          </div>
          <div className={styles.workspaceContextMeta} aria-live="polite">
            {selectedProject?.title ?? selectedAnalysisProject?.projectName
              ? `正在查看 · ${selectedProject?.title ?? selectedAnalysisProject?.projectName}`
              : SECTION_CONTEXT_HINTS[requestedSection]}
          </div>
          <div className={styles.workspaceContextRule} aria-hidden="true"><span /></div>
        </div>

        <nav className={styles.workspaceNav} aria-label="小说工作区栏目">
          {(["创作", "工具", "学习"] as const).map((group) => (
            <div key={group} className={styles.workspaceGroup}>
              <div className={styles.workspaceGroupLabel}>{group}</div>
              <div className={styles.workspaceGroupItems}>
                {WORKSPACE_SECTIONS.filter((section) => section.group === group).map((section) => {
                  const selected = requestedSection === section.value;
                  const sectionModule = projectModuleForSection(section.value);
                  const count = sectionModule ? moduleCounts[sectionModule] : "";
                  return (
                    <AppTooltip key={section.value} content={section.label}><button
                      key={section.value}
                      type="button"
                      ref={section.value === "long-fiction" ? sidebarFirstControlRef : undefined}
                      aria-current={selected ? "page" : undefined}
                      aria-label={section.label}
                      title={section.label}
                      data-workspace-section={section.value}
                      
                      onClick={() => selectWorkspaceSection(section.value)}
                      className={`${styles.workspaceNavItem} ${selected ? styles.workspaceNavItemSelected : ""}`}
                    >
                      <span className={`${styles.workspaceNavMark} ${selected ? styles.workspaceNavMarkSelected : ""}`}>
                        <AppIcon name={novelCenterSectionIcon(section.value)} size={19} />
                      </span>
                      <span className={styles.workspaceNavCopy}>
                        <span>{section.label}</span>
                        <small>{section.hint}</small>
                      </span>
                      <span className={styles.workspaceNavCount}>{count}</span>
                      <span className={styles.workspaceNavArrow} aria-hidden="true">
                        <AppIcon name="chevron-right" size={14} />
                      </span>
                    </button></AppTooltip>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {recentWorkspaceProject && (
          <button
            type="button"
            className={styles.workspaceRecent}
            onClick={() => {
              if (recentWorkspaceProject.moduleType === "book-analysis") {
                setSelectedProjectId(recentWorkspaceProject.projectId);
                setRightPanelOpen(false);
              } else {
                void openProject(recentWorkspaceProject.projectId);
              }
            }}
            disabled={sectionPending || Boolean(openingProjectId)}
            aria-label={`继续打开 ${recentWorkspaceProject.title}`}
            aria-busy={sectionPending}
          >
            <span className={styles.workspaceRecentHeader}>
              <span>最近继续</span>
              <span>{recentWorkspaceProject.progress}%</span>
            </span>
            <span className={styles.workspaceRecentMain}>
              <span className={styles.workspaceRecentMark} aria-hidden="true">
                <AppIcon name={getNovelSectionIcon(recentWorkspaceProject.moduleType)} size={15} />
              </span>
              <span className={styles.workspaceRecentCopy}>
                <strong>{recentWorkspaceProject.title}</strong>
                <small>{formatUpdatedAt(recentWorkspaceProject.updatedAt)} 更新</small>
              </span>
              <span className={styles.workspaceRecentArrow} aria-hidden="true">
                <AppIcon name="arrow-right" size={14} />
              </span>
            </span>
            <span className={styles.workspaceRecentTrack} aria-hidden="true">
              <span style={{ width: `${recentWorkspaceProject.progress}%` }} />
            </span>
          </button>
        )}

        <div ref={settingsMenuRef} className={styles.workspaceFooter}>
          {settingsMenuOpen && (
            <div role="menu" className={`${styles.workspaceSettingsPanel} material-popover`} aria-label="客户端设置选项">
              <div className={styles.workspaceSettingsHeader}>
                <span>偏好设置</span>
                <button type="button" onClick={() => { setSettingsMenuOpen(false); settingsMenuButtonRef.current?.focus(); }} aria-label="关闭客户端设置">
                  <AppIcon name="close" size={14} />
                </button>
              </div>
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); window.dispatchEvent(new Event("novel-interaction-help")); }} className={styles.workspaceSettingsItem}><span className={styles.workspaceSettingsIcon}><AppIcon name="settings" size={16} /></span><span><strong>快捷键与交互</strong><small>预览、选区、画布与安全返回</small></span></button>
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); settingsMenuButtonRef.current?.focus(); window.dispatchEvent(new Event("novel-feedback-open")); }} className={styles.workspaceSettingsItem}>
                <span className={styles.workspaceSettingsIcon}><AppIcon name="notes" size={16} /></span><span><strong>意见反馈</strong><small>反馈问题或提出功能建议</small></span>
              </button>
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); window.dispatchEvent(new Event("novel-command-open")); }} className={styles.workspaceSettingsItem}>
                <span className={styles.workspaceSettingsIcon}><AppIcon name="search" size={16} /></span><span><strong>快速打开</strong><small>Ctrl+K · 故事、章节与笔记</small></span>
              </button>
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); setModelsConfigOpen(true); }} className={styles.workspaceSettingsItem}>
                <span className={styles.workspaceSettingsIcon}><AppIcon name="sliders" size={16} /></span>
                <span><strong>模型与账户</strong><small>添加账户、API Key 与可用模型</small></span>
                <AppIcon name="arrow-right" size={13} />
              </button>
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); setExtensionsConfigOpen(true); }} className={styles.workspaceSettingsItem}>
                <span className={styles.workspaceSettingsIcon}><AppIcon name="puzzle" size={16} /></span>
                <span><strong>扩展与 MCP</strong><small>客户端能力与连接</small></span>
                <AppIcon name="arrow-right" size={13} />
              </button>
              <button type="button" role="menuitem" onClick={() => { setSettingsMenuOpen(false); setRuleEditorOpen(true); }} className={styles.workspaceSettingsItem}>
                <span className={styles.workspaceSettingsIcon}><AppIcon name="document" size={16} /></span>
                <span><strong>规则与 Skills</strong><small>自定义创作规则，实时保存到本地</small></span>
                <AppIcon name="arrow-right" size={13} />
              </button>
            </div>
          )}
          <div className={styles.workspaceUtilityDock} aria-label="工作区工具">
            {selectedProject && (
              <AppTooltip content={openingProjectId === selectedProject.projectId ? "正在打开工作台" : "打开写作工作台"}><button
                type="button"
                onClick={() => void openProject(selectedProject.projectId)}
                disabled={Boolean(openingProjectId)}
                className={styles.workspaceUtilityButton}
                aria-label="打开写作工作台"
                
              >
                <AppIcon name="arrow-right" size={16} />
                <span className={styles.workspaceUtilityLabel}>工作台</span>
              </button></AppTooltip>
            )}
            {!rightPanelOpen && Boolean(selectedProject || selectedAnalysisProject) && (
              <AppTooltip content="显示项目详情"><button type="button" onClick={() => setRightPanelOpen(true)} className={styles.workspaceUtilityButton} aria-label="显示项目详情面板" >
                <AppIcon name="panel-right" size={16} />
                <span className={styles.workspaceUtilityLabel}>详情</span>
              </button></AppTooltip>
            )}
            <AppTooltip content={isDark ? "切换到浅色" : "切换到深色"}><button
              type="button"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                toggleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
              }}
              className={styles.workspaceUtilityButton}
              aria-label={isDark ? "切换到浅色" : "切换到深色"}
              
            >
              <AppIcon name={isDark ? "sun" : "moon"} size={16} />
              <span className={styles.workspaceUtilityLabel}>{isDark ? "浅色" : "深色"}</span>
            </button></AppTooltip>
            <AppTooltip content="客户端设置"><button
              ref={settingsMenuButtonRef}
              type="button"
              onClick={() => {
                if (sidebarCompact) setSidebarCompact(false);
                setSettingsMenuOpen((open) => !open);
              }}
              className={styles.workspaceUtilityButton}
              aria-label="客户端设置"
              aria-haspopup="menu"
              aria-expanded={settingsMenuOpen}
              
            >
              <AppIcon name="settings" size={16} />
              <span className={styles.workspaceUtilityLabel}>设置</span>
            </button></AppTooltip>
          </div>
        </div>

        {sidebarOpen && !sidebarCompact && (
          <div
            className="panel-resize-handle panel-resize-handle-left"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整项目侧栏宽度"
            onPointerDown={(event) => beginPanelResize("left", event)}
          />
        )}
      </aside>

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="material-toolbar flex h-toolbar-height shrink-0 items-center border-b border-divider [-webkit-app-region:drag]">
          <AppTooltip content={sidebarOpen ? "隐藏项目侧栏" : "显示项目侧栏"}><button
            type="button"
            ref={sidebarToggleRef}
            onClick={() => setSidebarOpen((open) => !open)}
            className="grid h-full w-9 shrink-0 place-items-center border-none border-r border-divider bg-transparent text-text-muted transition-colors hover:text-text [-webkit-app-region:no-drag]"
            aria-label={sidebarOpen ? "隐藏项目侧栏" : "显示项目侧栏"}
            aria-expanded={sidebarOpen}
            aria-controls="novel-workspace-sidebar"
            
          >
            <AppIcon name="panel-left" size={16} />
          </button></AppTooltip>
          <div className="min-w-0 px-3">
            <div className="truncate text-[13px] font-semibold text-text-strong">AI 小说创作</div>
            <div className="truncate text-[12px] text-text-dim">
              {sectionPending
                ? `正在打开${MODULE_TITLES[requestedSection]}…`
                : selectedAnalysisProject?.projectName ?? selectedProject?.title ?? MODULE_TITLES[activeSection]}
            </div>
          </div>
          <div className="flex-1" />
          <div className="w-titlebar shrink-0" />
        </header>

        <div
          className="relative min-h-0 flex-1 overflow-y-auto"
          data-section-pending={sectionPending && activeSection !== requestedSection ? "true" : "false"}
          aria-busy={sectionPending}
        >
          {sectionPending && (
            <div className={styles.sectionPendingIndicator} role="status" aria-live="polite">
              正在打开{MODULE_TITLES[requestedSection]}…
            </div>
          )}
          {openProjectError && !loading && !error && (
            <div className="mx-6 mt-4 flex items-center justify-between gap-3 rounded-control border border-danger-border bg-danger-bg px-3 py-2 text-[12px] text-danger" role="alert">
              <span>{openProjectError}</span>
              <button type="button" className="shrink-0 border-none bg-transparent text-[12px] text-danger underline" onClick={() => setOpenProjectError(null)}>知道了</button>
            </div>
          )}
          <div
            className={styles.hookStudioRetained}
            hidden={activeSection !== "hook-studio"}
            aria-hidden={activeSection !== "hook-studio"}
          >
            <NovelHookStudio enabled={activeSection === "hook-studio"} />
          </div>
          {activeSection === "resource-library" ? (
            <NovelResourceLibrary
              onBookAnalysisCreated={(projectId) => {
                pendingBookAnalysisProjectId.current = projectId;
                // The import completed after the previous project index read;
                // bypass that in-flight snapshot so the new project is
                // available when the section transition commits.
                void loadLibrary(true);
                selectWorkspaceSection("book-analysis");
              }}
            />
          ) : activeSection === "notes" ? (
            <NovelNotesLibrary />
          ) : activeSection === "submission-guides" ? (
            <NovelSubmissionGuideLibrary />
          ) : activeSection === "hook-studio" ? (
            null
          ) : activeSection === "short-continuation" ? (
            <ShortTaskWorkbench key="short-continuation" taskType="short-continuation" />
          ) : activeSection === "short-imitation" ? (
            <ShortTaskWorkbench key="short-imitation" taskType="short-imitation" />
          ) : loading ? (
            <NovelProjectLibraryLoading />
          ) : error ? (
            <div className="flex h-full min-h-80 flex-col items-center justify-center px-8 text-center">
              <div className="text-[14px] font-medium text-text-strong">项目库暂时无法读取</div>
              <p className="mt-2 max-w-lg text-[12px] leading-6 text-text-muted">{error}</p>
              <button
                type="button"
                onClick={() => void loadLibrary()}
                className="mt-4 h-8 rounded-control border border-border bg-bg-elevated px-4 text-[12px] text-text transition-colors hover:bg-bg-hover"
              >
                重新读取
              </button>
            </div>
          ) : activeSection === "book-analysis" && selectedAnalysisProject ? (
            <div>
              <div className={styles.analysisActionBar}>
                <button type="button" onClick={() => { setSelectedProjectId(null); setRightPanelOpen(false); }} className={styles.analysisBackButton}>← 返回拆书项目</button>
                <button
                  type="button"
                  onClick={() => requestDelete({ projectId: selectedAnalysisProject.projectId, title: selectedAnalysisProject.projectName, moduleType: "book-analysis" })}
                  className={styles.analysisDeleteButton}
                >
                  删除项目
                </button>
              </div>
              <BookAnalysisWorkspace
                key={`book-analysis:${selectedAnalysisProject.projectId}`}
                project={selectedAnalysisProject}
                onChanged={() => {
                  if (
                    requestedSectionRef.current !== "book-analysis"
                    || activeSectionRef.current !== "book-analysis"
                  ) return;
                  void loadLibrary();
                }}
              />
            </div>
          ) : !selectedProject ? (
            <NovelModuleLibrary
              moduleType={activeModule}
              projects={activeSection === "book-analysis" ? filteredAnalysisProjects : filteredProjects}
              query={query}
              onQueryChange={setQuery}
              onCreate={() => setCreateDialogOpen(true)}
              onOpen={(projectId) => openProject(projectId)}
              openingProjectId={openingProjectId}
              onRename={(projectId, title, moduleType) => requestRename({ projectId, title, moduleType })}
              onDelete={(projectId, title, moduleType) => requestDelete({ projectId, title, moduleType })}
            />
          ) : (
            <div className={styles.projectDetailPage}>
              <div className={styles.projectDetailActionBar}>
                <button
                  type="button"
                  onClick={() => { setSelectedProjectId(null); setRightPanelOpen(false); }}
                  className={styles.projectDetailBack}
                >
                  ← 返回{MODULE_TITLES[activeSection]}项目
                </button>
                <button
                  type="button"
                  onClick={() => requestDelete({ projectId: selectedProject.projectId, title: selectedProject.title, moduleType: selectedProject.moduleType })}
                  className={styles.projectDetailDelete}
                >
                  删除项目
                </button>
              </div>
              <section className={styles.projectDetailHeader}>
                <div className={styles.projectDetailIdentity}>
                  <div className="flex flex-wrap items-start gap-4">
                    <div className={styles.projectDetailMark}>
                      <AppIcon name={getNovelProjectIcon(selectedProject.projectId)} size={24} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h1 className={styles.projectDetailTitle}>
                          {selectedProject.title}
                        </h1>
                        <span className={styles.projectDetailType}>
                          {selectedProject.storyMode === "short" ? "短篇" : "长篇"}
                        </span>
                      </div>
                      <div className={styles.projectDetailMeta}>
                        <span>{STAGE_LABELS[selectedProject.stage]}</span>
                        <span>创建于 {formatProjectDate(selectedProject.createdAt)}</span>
                        <span>更新于 {formatUpdatedAt(selectedProject.updatedAt)}</span>
                      </div>
                    </div>
                  </div>

                  <div className={styles.projectDetailProgress}>
                    <div className={styles.projectDetailProgressLabel}>
                      <span>创作进度</span>
                      <span>{projectProgressPercent(selectedProject)}%</span>
                    </div>
                    <div className={styles.projectDetailProgressTrack}>
                      <div
                        className={styles.projectDetailProgressFill}
                        style={{ width: `${projectProgressPercent(selectedProject)}%` }}
                      />
                    </div>
                  </div>
                  <div className={styles.projectDetailTabs} role="tablist" aria-label="项目视图">
                    {([
                      ["writing", "写作"],
                      ["directory", "目录"],
                    ] as const).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        role="tab"
                        aria-selected={projectView === value}
                        onClick={() => setProjectView(value)}
                        className={`${styles.projectDetailTab} ${projectView === value ? styles.projectDetailTabSelected : ""}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.projectDetailStats}>
                  {[
                    ["已识别章节", `${selectedProject.chapterCount} 章`],
                    ["已有正文", `${selectedProject.draftedChapterCount} 章`],
                    ["完成章节", `${selectedProject.completedChapterCount} 章`],
                    ["正文规模", formatCharacterCount(selectedProject.characterCount)],
                  ].map(([label, value]) => (
                    <div key={label} className={styles.projectDetailStat}>
                      <div className={styles.projectDetailStatLabel}>{label}</div>
                      <div className={styles.projectDetailStatValue}>{value}</div>
                    </div>
                  ))}
                </div>
              </section>

              {projectView === "writing" ? (
                <div className={styles.projectDetailBodyGrid}>
                  <NovelProjectConversations
                    key={`${selectedProject.moduleType}:${selectedProject.projectId}`}
                    projectId={selectedProject.projectId}
                    moduleType={selectedProject.moduleType}
                  />
                  <section className={styles.projectDetailSection}>
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="m-0 text-[15px] font-semibold text-text-strong">最近更新</h2>
                        <p className="m-0 mt-1 text-[12px] text-text-muted">刚刚写过或调整过的内容</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setProjectView("directory")}
                        className={styles.projectDetailSecondaryAction}
                      >
                        查看目录
                      </button>
                    </div>
                    <div className="mt-4 space-y-1.5">
                      {recentArtifacts.length > 0 ? recentArtifacts.map((artifact) => (
                        <div key={artifact.id} className={styles.projectDetailArtifact}>
                          <span className={styles.projectDetailArtifactMark} aria-hidden="true"><AppIcon name="draft" size={15} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12px] text-text">{artifactDisplayLabel(artifact)}</span>
                            <span className="mt-0.5 block text-[12px] text-text-dim">{formatCharacterCount(artifact.characterCount)}</span>
                          </span>
                          <span className="text-[12px] text-text-dim">{formatUpdatedAt(artifact.modifiedAt)}</span>
                        </div>
                      )) : (
                        <div className={styles.projectDetailEmpty}>
                          还没有规划或正文文件。点击左侧“开始写作”即可进入创作工作台。
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              ) : (
                <div className={styles.projectDetailBodyGridDirectory}>
                  <section className={styles.projectDetailSection}>
                    <h2 className="m-0 text-[15px] font-semibold text-text-strong">全书资料</h2>
                    <p className="m-0 mt-1 text-[12px] text-text-muted">核心设定、大纲和整本文稿</p>
                    <div className="mt-4 space-y-1.5">
                      {projectDocuments.length > 0 ? projectDocuments.map((artifact) => (
                        <div key={artifact.id} className={styles.projectDetailArtifact}>
                          <span className={styles.projectDetailArtifactMark} aria-hidden="true"><AppIcon name="document" size={15} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12px] text-text">{artifactDisplayLabel(artifact)}</span>
                            <span className="mt-0.5 block text-[12px] text-text-dim">{formatCharacterCount(artifact.characterCount)}</span>
                          </span>
                        </div>
                      )) : (
                        <div className={styles.projectDetailEmpty}>还没有全书级资料</div>
                      )}
                    </div>
                  </section>
                  <section className={styles.projectDetailSection}>
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="m-0 text-[15px] font-semibold text-text-strong">章节目录</h2>
                        <p className="m-0 mt-1 text-[12px] text-text-muted">章纲、草稿和定稿状态一眼可见</p>
                      </div>
                      <span className={styles.projectDetailCount}>{selectedProject.chapters.length} 章</span>
                    </div>
                    <div className="mt-4 space-y-1.5">
                      {selectedProject.chapters.length > 0 ? selectedProject.chapters.map((chapter) => (
                        <div key={chapter.chapter} className={styles.projectDetailChapter}>
                          <span className={styles.projectDetailChapterNumber}>{String(chapter.chapter).padStart(2, "0")}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[12px] font-medium text-text-strong">第 {chapter.chapter} 章</span>
                            <span className="mt-0.5 block truncate text-[12px] text-text-dim">
                              {chapterContentLabel(chapter)}
                            </span>
                          </span>
                          <span className={`${styles.projectDetailStatus} ${
                            chapter.status === "final"
                              ? styles.projectDetailStatusFinal
                              : chapter.status === "draft"
                                ? styles.projectDetailStatusDraft
                                : styles.projectDetailStatusOutline
                          }`}>
                            {chapter.status === "final" ? "已定稿" : chapter.status === "draft" ? "草稿" : "已列章纲"}
                          </span>
                        </div>
                      )) : (
                        <div className={styles.projectDetailEmpty}>
                          还没有章节。进入写作后，智能体会先完成必要的故事规划。
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <aside
        className={`right-panel-container${rightPanelOpen ? " right-panel-open" : " right-panel-closed"}${resizingSide === "right" ? " is-resizing" : ""} relative flex flex-col border-l border-divider bg-bg-panel`}
        style={{
          width: rightPanelOpen ? panelWidths.right : 0,
          minWidth: rightPanelOpen ? panelWidths.right : 0,
        }}
        aria-label="项目详情"
      >
        {rightPanelOpen && (
          <div
            className="panel-resize-handle panel-resize-handle-right"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整项目详情面板宽度"
            onPointerDown={(event) => beginPanelResize("right", event)}
          />
        )}
        <div className="material-toolbar flex h-toolbar-height shrink-0 items-center border-b border-divider pl-5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-text-strong">项目详情</div>
            <div className="truncate text-[12px] text-text-dim">
              {selectedAnalysisProject?.projectName ?? selectedProject?.title ?? "未选择项目"}
            </div>
          </div>
          <AppTooltip content="隐藏项目详情面板"><button
            type="button"
            onClick={() => setRightPanelOpen(false)}
            className="grid h-full w-9 place-items-center border-none border-l border-divider bg-transparent text-text-muted transition-colors hover:text-text"
            aria-label="隐藏项目详情面板"
            
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M15 3v18" />
            </svg>
          </button></AppTooltip>
          <div className="w-titlebar shrink-0" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {(selectedProject || selectedAnalysisProject) ? (
            <>
              <div className={styles.projectRailSection}>
                <div className={styles.projectRailEyebrow}>当前项目</div>
                <div className="mt-4 space-y-3 text-[12px] leading-5 text-text-muted">
                  <div>
                    <div className="text-[12px] text-text-dim">类型</div>
                    <div className="mt-0.5 text-[12px] text-text">{selectedAnalysisProject ? "拆书分析" : selectedProject?.storyMode === "short" ? "短篇小说" : "长篇小说"}</div>
                  </div>
                  {selectedProject && (
                    <div>
                      <div className="text-[12px] text-text-dim">进度</div>
                      <div className="mt-0.5 text-[12px] text-text">{STAGE_LABELS[selectedProject.stage]} · {projectProgressPercent(selectedProject)}%</div>
                    </div>
                  )}
                  <div>
                    <div className="text-[12px] text-text-dim">创建时间</div>
                    <time
                      className="mt-0.5 block text-[12px] text-text"
                      dateTime={selectedAnalysisProject?.createdAt ?? selectedProject?.createdAt ?? undefined}
                    >
                      {formatProjectDate(selectedAnalysisProject?.createdAt ?? selectedProject?.createdAt ?? "")}
                    </time>
                  </div>
                  <div>
                    <div className="text-[12px] text-text-dim">最近更新</div>
                    <div className="mt-0.5 text-[12px] text-text">
                      {formatUpdatedAt(selectedAnalysisProject?.updatedAt ?? selectedProject?.updatedAt ?? "")}
                    </div>
                  </div>
                </div>
              </div>
              {selectedProject && (
                <div className="mt-5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setProjectView("writing")}
                    className="h-9 rounded-control border border-border bg-bg-elevated text-[12px] text-text hover:bg-bg-hover"
                  >
                    写作
                  </button>
                  <button
                    type="button"
                    onClick={() => setProjectView("directory")}
                    className="h-9 rounded-control border border-border bg-bg-elevated text-[12px] text-text hover:bg-bg-hover"
                  >
                    目录
                  </button>
                </div>
              )}
              {selectedProject ? (
                <button
                  type="button"
                  disabled={Boolean(openingProjectId)}
                  onClick={() => void openProject(selectedProject.projectId)}
                  className="mt-4 flex h-10 w-full items-center justify-center rounded-control border border-border bg-bg-elevated text-[12px] font-medium text-text hover:bg-bg-hover disabled:cursor-wait disabled:opacity-60"
                >
                  {openingProjectId === selectedProject.projectId ? "正在打开…" : "打开完整工作台"}
                </button>
              ) : (
                <div className="mt-4 rounded-control border border-border bg-bg px-3 py-2 text-center text-[12px] text-text-muted">
                  当前已在拆书工作区
                </div>
              )}
            </>
          ) : (
            <div className={styles.projectRailEmpty}>从左侧选择一个项目查看详情</div>
          )}
          {(library?.diagnostics.length ?? 0) > 0 && (
            <div className={styles.projectRailNotice} role="status">
              有 {library?.diagnostics.length} 个旧项目暂时无法显示，已为你保留在本地，不影响新项目创作。
            </div>
          )}
        </div>
      </aside>
      {renameTarget && (
        <AppDialog title="重命名项目" closeBlocked={renaming} onClose={closeRename} style={{ maxWidth: 390 }}>
          <form
            className="w-full max-w-[390px] rounded-[16px] border border-border bg-bg-elevated p-5 shadow-popover"
            onSubmit={(event) => {
              event.preventDefault();
              void confirmRename();
            }}
          >
            <h2 id="rename-novel-project-title" className="m-0 text-[14px] font-semibold text-text-strong">重命名项目</h2>
            <p className="m-0 mt-1.5 text-[12px] leading-5 text-text-muted">
              修改项目显示名称，不会改变项目内容或工作区位置。
            </p>
            <label className="mt-4 block text-[12px] font-medium text-text" htmlFor="rename-novel-project-input">
              项目名称
            </label>
            <input
              ref={renameInputRef}
              id="rename-novel-project-input"
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              autoFocus
              maxLength={200}
              disabled={renaming}
              className="mt-2 h-9 w-full rounded-control border border-border bg-bg px-3 text-[12px] text-text outline-none transition-colors placeholder:text-text-dim focus:border-accent"
            />
            {renameError && (
              <p role="alert" className="m-0 mt-3 rounded-control border border-danger/30 bg-danger-bg px-3 py-2 text-[12px] leading-5 text-danger">
                {renameError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={renaming}
                onClick={closeRename}
                className="h-8 rounded-control border border-border bg-bg px-3 text-[12px] text-text-muted hover:bg-bg-hover hover:text-text disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={renaming}
                className="h-8 rounded-control border border-accent bg-accent px-3 text-[12px] font-medium text-accent-contrast hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
              >
                {renaming ? "正在保存…" : "保存名称"}
              </button>
            </div>
          </form>
        </AppDialog>
      )}
      {deleteTarget && (
        <AppDialog title="删除这个项目？" closeBlocked={deleting} onClose={() => setDeleteTarget(null)} style={{ maxWidth: 390 }}>
          <div className="w-full max-w-[390px] rounded-[16px] border border-border bg-bg-elevated p-5 shadow-popover">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-danger-bg text-danger" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 8v4M12 16h.01" /><path d="M10.3 3.8 2.9 17a2 2 0 0 0 1.8 3h14.6a2 2 0 0 0 1.8-3L13.7 3.8a2 2 0 0 0-3.4 0Z" />
                </svg>
              </span>
              <div className="min-w-0">
                <h2 id="delete-novel-project-title" className="m-0 text-[14px] font-semibold text-text-strong">删除这个项目？</h2>
                <p className="m-0 mt-1.5 text-[12px] leading-5 text-text-muted">
                  {deleteTarget.moduleType === "book-analysis"
                    ? `“${deleteTarget.title}”的导入副本、分析结果和运行记录将从磁盘删除，此操作无法撤销。`
                    : `“${deleteTarget.title}”的大纲、正文、项目内导出文件、历史对话和项目记忆将从磁盘删除，此操作无法撤销。`}
                </p>
              </div>
            </div>
            {deleteError && (
              <p role="alert" className="m-0 mt-4 rounded-control border border-danger/30 bg-danger-bg px-3 py-2 text-[12px] leading-5 text-danger">
                {deleteError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="h-8 rounded-control border border-border bg-bg px-3 text-[12px] text-text-muted hover:bg-bg-hover hover:text-text disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDelete()}
                className="h-8 rounded-control border border-danger bg-danger px-3 text-[12px] font-medium text-danger-contrast hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
              >
                {deleting ? "正在删除…" : "确认删除"}
              </button>
            </div>
          </div>
        </AppDialog>
      )}
      {discardRename && <AppDialog title="放弃修改的名称？" onClose={() => setDiscardRename(false)} style={{ maxWidth: 420, padding: 20 }}><h2>放弃修改的名称？</h2><p>项目名称还没有保存。</p><div className="mt-4 flex gap-3"><button type="button" onClick={() => setDiscardRename(false)}>继续编辑</button><button type="button" onClick={() => { setDiscardRename(false); setRenameTarget(null); }}>放弃修改</button></div></AppDialog>}
      {createModule !== null && (
        <CreateNovelProjectDialog
          open={createDialogOpen}
          moduleType={createModule}
          onClose={() => setCreateDialogOpen(false)}
          onCreated={(projectId, createdModule) => {
            // Read the latest section/module rather than the closure captured
            // when the dialog was opened. This remains safe even if an older
            // submit callback resolves after a transition.
            const currentSection = requestedSectionRef.current;
            const currentModule = requestedModuleRef.current;
            const sectionOwnsModule = (
              (createdModule === "book-analysis" && currentSection === "book-analysis")
              || (createdModule === "long-fiction" && currentSection === "long-fiction")
              || (createdModule === "short-fiction" && currentSection === "short-fiction")
            );
            void loadLibrary();
            if (createdModule !== currentModule || !sectionOwnsModule) return;
            if (createdModule === "book-analysis") {
              setSelectedProjectId(projectId);
            } else {
              void openProject(projectId);
            }
          }}
        />
      )}
      {modelsConfigOpen && (
        <ModelsConfig
          authorMode
          onClose={() => setModelsConfigOpen(false)}
        />
      )}
      {ruleEditorOpen && <NovelRuleEditor onClose={() => setRuleEditorOpen(false)} />}
      <ExtensionsConfigModal
        isOpen={extensionsConfigOpen}
        onClose={() => setExtensionsConfigOpen(false)}
        cwd={selectedProject?.projectPath ?? selectedAnalysisProject?.projectPath}
        authorMode
      />
    </div>
  );
}
