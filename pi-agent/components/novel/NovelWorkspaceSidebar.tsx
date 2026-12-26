"use client";
import { AppTooltip } from "../ui/AppTooltip";

import { QuickPreview, libraryNavigation } from "./LibraryTools";
import { encodeFilePathForApi } from "@/lib/file-paths";
import { useMemo, useState } from "react";

import type { NovelArtifactDescriptor, NovelProjectDetail } from "@/lib/novel/project-types";
import { buildNovelWorkspaceSections, type NovelWorkspaceItem } from "@/lib/novel/workspace-structure";
import { AppIcon, getNovelProjectIcon } from "@/components/AppIcon";
import { NovelAccountQuota } from "./NovelAccountQuota";
import { studioQuery } from "@/lib/novel/studio-types";

import styles from "./NovelWorkspaceSidebar.module.css";

interface Props {
  project: NovelProjectDetail;
  activePath: string | null;
  onOpenArtifact: (artifact: NovelArtifactDescriptor, label: string) => void;
  onBack: () => void;
  onRefresh: () => void;
  onClose: () => void;
}

function FileIcon({ available }: { available: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <path d="M14 2v6h6" />
      {available && <path d="M8 13h8M8 17h6" />}
    </svg>
  );
}

function Leaf({
  item,
  activePath,
  onOpen,
  nested = false,
  manuscriptUrl,
}: {
  item: NovelWorkspaceItem;
  activePath: string | null;
  onOpen: (artifact: NovelArtifactDescriptor, label: string) => void;
  nested?: boolean;
  manuscriptUrl: string;
}) {
  const [preview, setPreview] = useState(false);
  const active = Boolean(item.artifact && item.artifact.absolutePath === activePath);
  return (
    <><AppTooltip content={item.artifact ? `打开${item.label}` : `${item.label}尚未生成`}><button
      type="button"
      className={`${styles.leaf} ${nested ? styles.leafNested : ""} ${active ? styles.leafActive : ""}`}
      data-preview-target={item.artifact ? "" : undefined}
      onKeyDown={event => libraryNavigation(event, () => setPreview(true))}
      data-novel-command={item.artifact ? item.label : undefined}
      disabled={!item.artifact}
      onClick={() => item.artifact && onOpen(item.artifact, item.label)}
      
      aria-current={active ? "page" : undefined}
    >
      <span className={`${styles.fileIcon} ${item.artifact ? styles.fileIconReady : ""}`}>
        <FileIcon available={Boolean(item.artifact)} />
      </span>
      <span className={styles.itemLabel}>{item.label}</span>
      {item.artifact ? (
        <span className={styles.readyDot} aria-label="已生成" />
      ) : (
        <span className={styles.pending}>待生成</span>
      )}
    </button></AppTooltip>{preview && item.artifact && <QuickPreview item={{ id: item.artifact.id, title: item.label, detail: "当前作品 · 已保存文档", load: async () => { const response = await fetch(item.artifact!.relativePath === ".author-manuscript" ? manuscriptUrl : "/api/files/" + encodeFilePathForApi(item.artifact!.absolutePath) + "?type=read", { cache: "no-store" }); const body = await response.json(); if (!response.ok || typeof body.content !== "string") throw Error(); return { text: body.content, version: "保存版本 " + (item.artifact!.version ?? "未标注") + " · " + item.artifact!.modifiedAt }; }, open: () => onOpen(item.artifact!, item.label) }} onClose={() => setPreview(false)} />}</>
  );
}

function containsActiveArtifact(item: NovelWorkspaceItem, activePath: string | null): boolean {
  return Boolean(activePath && (item.artifact?.absolutePath === activePath
    || item.children?.some((child) => containsActiveArtifact(child, activePath))));
}

function TreeItem({
  item,
  activePath,
  onOpen,
  nested = false,
  manuscriptUrl,
}: {
  item: NovelWorkspaceItem;
  activePath: string | null;
  onOpen: (artifact: NovelArtifactDescriptor, label: string) => void;
  nested?: boolean;
  manuscriptUrl: string;
}) {
  const hasActiveChild = containsActiveArtifact(item, activePath);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const open = expanded ?? hasActiveChild;
  if (!item.children) return <Leaf item={item} activePath={activePath} onOpen={onOpen} nested={nested} manuscriptUrl={manuscriptUrl} />;
  const volume = item.kind === "volume";
  return (
    <details className={`${styles.chapter} ${volume ? styles.volume : ""} ${hasActiveChild ? styles.chapterHasActive : ""}`} open={open} data-novel-tree-id={item.id}>
      <summary className={styles.chapterSummary} aria-label={volume ? `${item.label}分卷目录` : `${item.label}章节目录`} onClick={(event) => { event.preventDefault(); setExpanded(!open); }}>
        <span className={styles.chevron} aria-hidden="true"><AppIcon name="chevron-right" size={13} /></span>
        <span className={styles.chapterMark} aria-hidden="true"><AppIcon name={volume ? "long-fiction" : "chapter"} size={13} /></span>
        <span className={styles.itemLabel}>{item.label}</span>
        {item.statusLabel && <span className={styles.chapterStatus}>{item.statusLabel}</span>}
      </summary>
      <div className={styles.chapterChildren}>
        {item.children.map((child) => (
          <TreeItem key={child.id} item={child} activePath={activePath} onOpen={onOpen} nested manuscriptUrl={manuscriptUrl} />
        ))}
      </div>
    </details>
  );
}

export function NovelWorkspaceSidebar({
  project,
  activePath,
  onOpenArtifact,
  onBack,
  onRefresh,
  onClose,
}: Props) {
  const sections = useMemo(() => buildNovelWorkspaceSections(project), [project]);
  const progress = project.chapterCount > 0
    ? `${project.draftedChapterCount}/${project.chapterCount} 章有正文`
    : "等待开始创作";

  return (
    <div className={styles.sidebar}>
      <header className={styles.header}>
        <div className={styles.headerActions}>
          <AppTooltip content="返回小说项目中心"><button type="button" className={styles.iconButton} onClick={onBack} aria-label="返回小说项目中心" >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button></AppTooltip>
          <span className={styles.workspaceLabel}>小说工作台</span>
          <AppTooltip content="刷新小说目录"><button type="button" className={styles.iconButton} onClick={onRefresh} aria-label="刷新小说目录"><AppIcon name="refresh" size={14} /></button></AppTooltip>
          <AppTooltip content="关闭小说目录"><button type="button" className={styles.iconButton} data-mobile-panel-close="directory" onClick={onClose} aria-label="关闭小说目录" >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" />
            </svg>
          </button></AppTooltip>
        </div>
        <div className={styles.projectIdentity}>
          <span className={styles.projectSeal} aria-hidden="true"><AppIcon name={getNovelProjectIcon(project.projectId)} size={19} /></span>
          <div className={styles.projectText}>
            <h1 title={project.title}>{project.title}</h1>
            <p title={`${progress} · ${project.characterCount.toLocaleString("zh-CN")} 字`}>{project.storyMode === "short" ? "短篇小说" : "长篇小说"} · {progress} · {project.characterCount.toLocaleString("zh-CN")} 字</p>
          </div>
        </div>
      </header>

      <nav data-preview-list className={styles.navigation} aria-label="小说结构目录">
        {sections.map((section) => (
          <section key={section.id} className={styles.section}>
            <div className={styles.sectionHeader}>
              <h2>{section.label}</h2>
              {section.id === "chapters" && project.chapters.length > 0 && (
                <span>{project.chapters.length}</span>
              )}
            </div>
            <div className={styles.sectionItems}>
              {section.items.length > 0 ? section.items.map((entry) => (
                <TreeItem key={`${project.projectId}:${entry.id}`} item={entry} activePath={activePath} onOpen={onOpenArtifact} manuscriptUrl={"/api/novel/manuscript?" + studioQuery({ kind: project.moduleType, id: project.projectId })} />
              )) : (
                <div className={styles.emptySection}>
                  <span className={styles.emptyLine} />
                  <p>{section.emptyLabel}</p>
                </div>
              )}
            </div>
          </section>
        ))}
      </nav>

      <footer className={styles.footer}>
        <NovelAccountQuota scope={project.moduleType} />
      </footer>
    </div>
  );
}
