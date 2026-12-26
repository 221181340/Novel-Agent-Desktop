"use client";
import { AppTooltip } from "../ui/AppTooltip";
import { useState } from "react";
import { encodeFilePathForApi } from "@/lib/file-paths";
import { LibraryViewControls, QuickPreview, libraryNavigation, useLibraryView, type LibraryPreview } from "./LibraryTools";

import type { BookAnalysisProjectSummary } from "@/lib/novel/book-analysis-projects";
import { formatCharacterCount, formatProjectDate, projectProgressPercent } from "@/lib/novel/project-library";
import type { NovelProjectDetail, NovelProjectStage } from "@/lib/novel/project-types";
import { AppIcon, getNovelProjectIcon } from "@/components/AppIcon";
import type { NovelWorkspaceModule } from "./CreateNovelProjectDialog";
import styles from "./NovelProjectCenter.module.css";

const MODULE_COPY: Record<NovelWorkspaceModule, { eyebrow: string; title: string; description: string; icon: "long-fiction" | "short-fiction" | "book-analysis" }> = {
  "long-fiction": {
    eyebrow: "LONG FICTION",
    title: "长篇小说",
    description: "从核心设定、大纲到分章正文，把一部长篇持续写下去。",
    icon: "long-fiction",
  },
  "short-fiction": {
    eyebrow: "SHORT FICTION",
    title: "短篇小说",
    description: "围绕一个核心变化完成规划、落稿和终稿，保持短篇链路独立。",
    icon: "short-fiction",
  },
  "book-analysis": {
    eyebrow: "STORY STUDY",
    title: "拆书分析",
    description: "导入完整小说，通读全文后拆解结构、人物、情绪与写法。",
    icon: "book-analysis",
  },
};

const STAGE_LABELS: Record<NovelProjectStage, string> = {
  not_started: "等待开始",
  premise: "核心设定",
  outlining: "全书大纲",
  chapter_planning: "章节规划",
  chapter_drafting: "正文创作",
  completed: "已完成",
};

const ANALYSIS_STATUS_LABELS: Record<BookAnalysisProjectSummary["status"], string> = {
  awaiting_import: "等待导入原文",
  ready: "待生成整本报告",
  running: "正在生成整本报告",
  paused: "已暂停，可重新生成",
  completed: "整本报告已生成",
  unavailable: "状态不可读取",
};

type LibraryProject = NovelProjectDetail | BookAnalysisProjectSummary;

function isAnalysis(project: LibraryProject): project is BookAnalysisProjectSummary {
  return project.moduleType === "book-analysis";
}

function projectTitle(project: LibraryProject): string {
  return isAnalysis(project) ? project.projectName : project.title;
}

function projectProgress(project: LibraryProject): number {
  if (!isAnalysis(project)) return projectProgressPercent(project);
  return project.progressPercent;
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(date);
}

export function NovelModuleLibrary({
  moduleType,
  projects,
  query,
  onQueryChange,
  onCreate,
  onOpen,
  openingProjectId,
  onRename,
  onDelete,
}: {
  moduleType: NovelWorkspaceModule;
  projects: LibraryProject[];
  query: string;
  onQueryChange: (value: string) => void;
  onCreate: () => void;
  onOpen: (projectId: string) => void | Promise<void>;
  openingProjectId?: string | null;
  onRename: (projectId: string, projectTitle: string, moduleType: NovelWorkspaceModule) => void;
  onDelete: (projectId: string, projectTitle: string, moduleType: NovelWorkspaceModule) => void;
  }) {
  const copy = MODULE_COPY[moduleType];
  const defaultMode = moduleType === "long-fiction" || moduleType === "short-fiction" ? "cards" : "list";
  const { view, update } = useLibraryView(moduleType, defaultMode);
  const [preview, setPreview] = useState<LibraryPreview | null>(null);
  const visibleProjects = projects.filter(project => view.status === "all" || project.status === view.status)
    .toSorted((a, b) => view.sort === "title" ? projectTitle(a).localeCompare(projectTitle(b), "zh-CN") : Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const showPreview = (project: LibraryProject) => {
    const artifact = !isAnalysis(project) ? project.chapters.find(c => c.prose)?.prose ?? project.internalOutline ?? project.storyLead : null;
    setPreview({ id: project.projectId, title: projectTitle(project), detail: isAnalysis(project) ? ANALYSIS_STATUS_LABELS[project.status] : STAGE_LABELS[project.stage], open: () => void onOpen(project.projectId),
      load: artifact ? async () => { const r = await fetch("/api/files/" + encodeFilePathForApi(artifact.absolutePath) + "?type=read", { cache: "no-store" }); const value = await r.json(); if (!r.ok || typeof value.content !== "string") throw Error(); return { text: value.content, version: "保存版本 " + (artifact.version ?? "未标注") + " · " + artifact.modifiedAt }; } : undefined });
  };
  const totalCharacters = projects.reduce((sum, project) => sum + project.characterCount, 0);

  return (
    <div className={styles.libraryPage}>
      <section className={styles.libraryHero}>
        <div className={styles.libraryHeroLayout}>
          <div className={styles.libraryHeroCopy}>
            <div className={styles.libraryHeroEyebrow}>
              <span className={styles.libraryHeroMark} aria-hidden="true"><AppIcon name={copy.icon} size={17} /></span>
              <span>{copy.eyebrow}</span>
            </div>
            <h1>{copy.title}</h1>
            <p>{copy.description}</p>
          </div>
          <div className={styles.librarySummary}>
            <div>
              <div className="text-[12px] text-text-dim">项目</div>
              <div className="mt-1 text-[15px] font-semibold text-text-strong">{projects.length}</div>
            </div>
            <div className={styles.librarySummaryDivider} aria-hidden="true" />
            <div>
              <div className="text-[12px] text-text-dim">已整理文字</div>
              <div className="mt-1 text-[15px] font-semibold text-text-strong">{formatCharacterCount(totalCharacters)}</div>
            </div>
          </div>
        </div>
      </section>

      <div className={styles.libraryToolbar}>
        <div>
          <h2 className={styles.libraryToolbarTitle}>我的项目</h2>
          <p className={styles.libraryToolbarHint}>↑ ↓ 选择 · 空格预览 · Enter 打开</p>
        </div>
        <div className={styles.libraryToolbarActions}>
          <label className={styles.projectSearch}>
            <span className="sr-only">搜索{copy.title}项目</span>
            <AppIcon name="search" size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim" />
            <input
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder={`搜索${copy.title}`}
              className={styles.projectSearchInput}
            />
          </label>
          <button
            type="button"
            onClick={onCreate}
            className={styles.primaryAction}
          >
            <AppIcon name="plus" size={14} />
            新建{copy.title}项目
          </button>
        </div>
      </div>

      <LibraryViewControls view={view} update={update} query={query} setQuery={onQueryChange} statuses={moduleType === "book-analysis" ? Object.entries(ANALYSIS_STATUS_LABELS) : [["not_started", "等待开始"], ["planning", "规划中"], ["drafting", "创作中"], ["completed", "已完成"]]} />
      {visibleProjects.length === 0 ? (
        <div className={styles.emptyProjectState}>
          <div className={styles.emptyProjectMark} aria-hidden="true"><AppIcon name={copy.icon} size={22} /></div>
          <div className="mt-4 text-[14px] font-medium text-text-strong">{query ? "没有找到这个项目" : `还没有${copy.title}项目`}</div>
          <p className="m-0 mt-2 max-w-sm text-[12px] leading-6 text-text-muted">
            {query ? "换一个项目名试试。" : "从这里新建项目，然后就可以直接开始创作。"}
          </p>
          {!query && <button type="button" onClick={onCreate} className="mt-5 h-9 rounded-[9px] border-none bg-accent px-5 text-[12px] font-medium text-accent-contrast">新建项目</button>}
        </div>
      ) : (
        <div className={styles.projectList} data-library-scope={moduleType} data-preview-list data-library-view={view.mode} role="list" aria-label={`${copy.title}项目列表`}>
          {visibleProjects.map((project) => {
            const progress = projectProgress(project);
            const analysis = isAnalysis(project);
            const opening = openingProjectId === project.projectId;
            const detail = analysis
              ? ANALYSIS_STATUS_LABELS[project.status]
              : `${STAGE_LABELS[project.stage]} · ${project.chapterCount} 章`;
            const title = projectTitle(project);
            // Keep the motif tied to the stable id rather than the display
            // title, so renaming a project does not make its visual identity
            // jump to a different glyph.
            const projectIcon = getNovelProjectIcon(project.projectId);
            return (
              <article
                key={project.projectId}
                className={styles.projectRow}
                role="listitem"
              >
                <button
                  type="button"
                  onClick={() => void onOpen(project.projectId)}
                  data-preview-target
                  onKeyDown={event => libraryNavigation(event, () => showPreview(project))}
                  disabled={Boolean(openingProjectId)}
                  className={styles.projectRowMain}
                  aria-label={`打开项目 ${title}`}
                  aria-busy={opening || undefined}
                >
                  <span className={`${styles.projectRowMark} ${styles[`projectRowMark_${moduleType.replace("-", "_")}`]}`} data-mark={projectIcon} aria-hidden="true"><AppIcon name={projectIcon} size={21} /></span>
                  <span className={styles.projectRowInfo}>
                    <span className={styles.projectRowTitle}>{title}</span>
                    <span className={styles.projectRowMeta}>
                      <span>{detail}</span>
                      <span aria-hidden="true">·</span>
                      <span>{analysis
                        ? (project.chapterCount > 0 ? `${project.chapterCount} 个原文导航` : "等待导入原文")
                        : `${project.draftedChapterCount} 章已有正文`}</span>
                    </span>
                  </span>
                  <span className={styles.projectRowProgress}>
                    <span className={styles.projectRowProgressLabel}>{progress}%</span>
                    <span className={styles.projectRowTrack} aria-hidden="true">
                      <span style={{ width: `${progress}%` }} />
                    </span>
                  </span>
                  <span className={styles.projectRowUpdated}>
                    <time dateTime={project.createdAt}>创建 {formatProjectDate(project.createdAt)}</time>
                    <time dateTime={project.updatedAt}>更新 {formatUpdatedAt(project.updatedAt)}</time>
                  </span>
                  <span className={styles.projectRowChevron} aria-hidden="true"><AppIcon name="arrow-right" size={17} /></span>
                </button>
                <div className={styles.projectRowActions}>
                  <button type="button" className={styles.projectRowRename} onClick={() => showPreview(project)} aria-label={"预览项目 " + title}>预览</button>
                  <button
                    type="button"
                    className={styles.projectRowRename}
                    onClick={() => onRename(project.projectId, title, moduleType)}
                    aria-label={`重命名项目 ${title}`}
                  >
                    重命名
                  </button>
                  <AppTooltip content="删除项目"><button
                    type="button"
                    className={styles.projectDeleteButton}
                    onClick={() => onDelete(project.projectId, title, moduleType)}
                    aria-label={`删除项目 ${title}`}
                    
                  >
                    <AppIcon name="trash" size={13} />
                    删除
                  </button></AppTooltip>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {preview && <QuickPreview item={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
