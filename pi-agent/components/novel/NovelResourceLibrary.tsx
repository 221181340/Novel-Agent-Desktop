"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AppIcon } from "@/components/AppIcon";
import { AppDialog } from "../ui/AppDialog";
import { LibraryViewControls, QuickPreview, libraryNavigation, useLibraryView, type LibraryPreview } from "./LibraryTools";
import type {
  NovelResourceDetail,
  NovelResourceCategory,
  NovelResourceLibraryResult,
  NovelResourceSummary,
} from "@/lib/novel/resource-library";
import styles from "./NovelResourceLibrary.module.css";

type ResourceFilter = "all" | "long-fiction" | "short-fiction";
type ResourceSort = "title" | "recent" | "length";

const PAGE_CHARACTER_TARGET = 18_000;
const INITIAL_VISIBLE_RESOURCES = 24;
const RESOURCE_PAGE_SIZE = 24;
const CATEGORY_ORDER: NovelResourceCategory[] = [
  "现代情感",
  "女性成长",
  "悬疑推理",
  "家庭现实",
  "青春校园",
  "古风幻想",
  "都市职场",
  "科幻未来",
  "历史人文",
  "其他故事",
];

function formatCount(value: number): string {
  if (value >= 10_000) return `${(value / 10_000).toFixed(value >= 100_000 ? 0 : 1)} 万`;
  return new Intl.NumberFormat("zh-CN").format(value);
}

function splitReadingPages(content: string): string[] {
  if (content.length <= PAGE_CHARACTER_TARGET) return [content];
  const paragraphs = content.split(/\n+/u).map((paragraph) => paragraph.trim()).filter(Boolean);
  const pages: string[] = [];
  let page = "";
  for (const paragraph of paragraphs) {
    if (page && page.length + paragraph.length + 2 > PAGE_CHARACTER_TARGET) {
      pages.push(page);
      page = paragraph;
    } else {
      page = page ? `${page}\n${paragraph}` : paragraph;
    }
  }
  if (page) pages.push(page);
  return pages.length ? pages : [content];
}

function moduleLabel(moduleType: NovelResourceSummary["moduleType"]): string {
  return moduleType === "long-fiction" ? "长篇原著" : "短篇原著";
}

function downloadFileName(title: string, format: NovelResourceSummary["format"]): string {
  const safeTitle = title
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_")
    .trim()
    .slice(0, 160) || "小说";
  return `${safeTitle}.${format === "MD" ? "md" : "txt"}`;
}

async function downloadResourceFile(summary: Pick<NovelResourceSummary, "id" | "title" | "format">): Promise<void> {
  const response = await fetch(
    `/api/novel/resources/${encodeURIComponent(summary.id)}?download=1`,
    { cache: "no-store" },
  );
  if (!response.ok) {
    let message = "小说下载失败，请稍后重试";
    try {
      const payload = await response.json() as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Keep the user-facing fallback when the server did not return JSON.
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = downloadFileName(summary.title, summary.format);
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

function ResourceReader({
  resource,
  onBack,
  onDownload,
  onAddToBookAnalysis,
  downloadBusy,
  downloadError,
  analysisBusy,
  analysisError,
}: {
  resource: NovelResourceDetail;
  onBack: () => void;
  onDownload: () => void;
  onAddToBookAnalysis: () => void;
  downloadBusy: boolean;
  downloadError: string | null;
  analysisBusy: boolean;
  analysisError: string | null;
}) {
  const [fontSize, setFontSize] = useState(18);
  const [activeChapter, setActiveChapter] = useState(0);
  const [page, setPage] = useState(0);
  const [progressHydrated, setProgressHydrated] = useState(false);
  const readingPageRef = useRef<HTMLElement>(null);
  const chapterPages = useMemo(
    () => resource.chapters.map((item) => splitReadingPages(item.content)),
    [resource.chapters],
  );
  const chapter = resource.chapters[activeChapter] ?? resource.chapters[0];
  const pages = chapterPages[activeChapter] ?? [""];
  const visiblePage = pages[Math.min(page, Math.max(0, pages.length - 1))] ?? "";
  const totalSteps = chapterPages.reduce((total, item) => total + item.length, 0);
  const completedSteps = chapterPages
    .slice(0, activeChapter)
    .reduce((total, item) => total + item.length, 0) + Math.min(page, pages.length - 1);
  const progress = totalSteps > 1 ? Math.round((completedSteps / (totalSteps - 1)) * 100) : 100;

  useEffect(() => {
    setProgressHydrated(false);
    setActiveChapter(0);
    setPage(0);
    const saved = window.localStorage.getItem(`novel-resource-progress:${resource.id}`);
    if (saved) {
      try {
        const value = JSON.parse(saved) as { chapter?: number; page?: number };
        if (Number.isInteger(value.chapter) && value.chapter! >= 0 && value.chapter! < resource.chapters.length) {
          const restoredChapter = value.chapter!;
          const lastPage = Math.max(0, (chapterPages[restoredChapter]?.length ?? 1) - 1);
          setActiveChapter(restoredChapter);
          setPage(Number.isInteger(value.page) && value.page! >= 0 ? Math.min(value.page!, lastPage) : 0);
        }
      } catch {
        // Reading progress is optional; ignore an invalid local preference.
      }
    }
    setProgressHydrated(true);
  }, [chapterPages, resource.chapters.length, resource.id]);

  useEffect(() => {
    if (!progressHydrated) return;
    window.localStorage.setItem(
      `novel-resource-progress:${resource.id}`,
      JSON.stringify({ chapter: activeChapter, page }),
    );
  }, [activeChapter, page, progressHydrated, resource.id]);

  const scrollToReadingStart = () => {
    window.requestAnimationFrame(() => {
      readingPageRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
    });
  };

  const chooseChapter = (index: number) => {
    setActiveChapter(index);
    setPage(0);
    scrollToReadingStart();
  };

  const goPrevious = () => {
    if (page > 0) {
      setPage((value) => value - 1);
      scrollToReadingStart();
      return;
    }
    if (activeChapter > 0) {
      const previousChapter = activeChapter - 1;
      setActiveChapter(previousChapter);
      setPage(Math.max(0, (chapterPages[previousChapter]?.length ?? 1) - 1));
      scrollToReadingStart();
    }
  };

  const goNext = () => {
    if (page < pages.length - 1) {
      setPage((value) => value + 1);
      scrollToReadingStart();
      return;
    }
    if (activeChapter < resource.chapters.length - 1) chooseChapter(activeChapter + 1);
  };

  const atStart = activeChapter === 0 && page === 0;
  const atEnd = activeChapter === resource.chapters.length - 1 && page === pages.length - 1;

  return (
    <section className={styles.reader} data-resource-reader aria-label={`${resource.title} 阅读台`}>
      <header className={styles.readerHeader}>
        <button type="button" className={styles.readerBack} onClick={onBack}>
          <AppIcon name="arrow-right" size={15} />
          返回书架
        </button>
        <div className={styles.readerIdentity}>
          <span>{moduleLabel(resource.moduleType)}</span>
          <strong>{resource.title}</strong>
          <small>{resource.author ? `${resource.author} · ` : ""}{resource.category}</small>
        </div>
        <div className={styles.readerTools} aria-label="阅读工具">
          <button type="button" className={styles.readerAnalysis} onClick={onAddToBookAnalysis} disabled={analysisBusy}>
            <AppIcon name="sparkles" size={14} />
            <span>{analysisBusy ? "正在加入…" : "加入拆文分析"}</span>
          </button>
          <button type="button" className={styles.readerDownload} onClick={onDownload} disabled={downloadBusy}>
            <AppIcon name="download" size={14} />
            <span>{downloadBusy ? "准备中…" : "下载原文"}</span>
          </button>
          <div className={styles.readerFontTools} aria-label="阅读排版">
            <button
              type="button"
              aria-label="调小字号"
              disabled={fontSize <= 15}
              onClick={() => setFontSize((value) => Math.max(15, value - 1))}
            >A−</button>
            <span aria-live="polite">{fontSize}px</span>
            <button
              type="button"
              aria-label="调大字号"
              disabled={fontSize >= 24}
              onClick={() => setFontSize((value) => Math.min(24, value + 1))}
            >A+</button>
          </div>
        </div>
      </header>
      {downloadError && <p className={styles.readerDownloadError} role="alert">{downloadError}</p>}
      {analysisError && <p className={styles.readerAnalysisError} role="alert">{analysisError}</p>}

      <div className={styles.readerProgress} aria-label={`阅读进度 ${progress}%`}>
        <span style={{ width: `${progress}%` }} />
      </div>

      <div className={styles.readerBody}>
        <aside className={styles.readerContents} aria-label="章节目录">
          <div className={styles.readerContentsHeading}>
            <span>CONTENTS</span>
            <strong>{resource.chapterCount} 章</strong>
          </div>
          <div className={styles.readerChapterList}>
            {resource.chapters.map((item, index) => (
              <button
                key={item.id}
                type="button"
                aria-current={index === activeChapter ? "true" : undefined}
                onClick={() => chooseChapter(index)}
                className={index === activeChapter ? styles.readerChapterActive : ""}
              >
                <span>{String(index + 1).padStart(2, "0")}</span>
                <strong>{item.title}</strong>
                <small className={styles.readerChapterCount}>{formatCount(item.characterCount)} 字</small>
              </button>
            ))}
          </div>
          <dl className={styles.readerFacts}>
            <div><dt>字数</dt><dd>{formatCount(resource.characterCount)}</dd></div>
            <div><dt>格式</dt><dd>{resource.format}</dd></div>
            <div><dt>题材</dt><dd>{resource.category}</dd></div>
          </dl>
        </aside>

        <main ref={readingPageRef} className={styles.readerPage} data-reading-page>
          <div className={styles.readerPageMarker} aria-hidden="true">{String(activeChapter + 1).padStart(2, "0")}</div>
          <article style={{ fontSize: `${fontSize}px` }}>
            <p className={styles.readerKicker}>{resource.title}</p>
            <h1>{chapter?.title ?? "全文"}</h1>
            <div className={styles.readerRule}><span /></div>
            <div className={styles.readerProse}>
              {visiblePage.split(/\n+/u).filter(Boolean).map((paragraph, index) => (
                <p key={`${activeChapter}:${page}:${index}`}>{paragraph}</p>
              ))}
            </div>
          </article>
          <footer className={styles.readerPager}>
            <button type="button" disabled={atStart} onClick={goPrevious}>上一页</button>
            <span>第 {activeChapter + 1} 章 · {page + 1} / {pages.length} 页</span>
            <button type="button" disabled={atEnd} onClick={goNext}>下一页</button>
          </footer>
        </main>
      </div>
    </section>
  );
}

export function NovelResourceLibrary({
  onBookAnalysisCreated,
}: {
  onBookAnalysisCreated?: (projectId: string) => void;
} = {}) {
  const [library, setLibrary] = useState<NovelResourceLibraryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ResourceFilter>("all");
  const [category, setCategory] = useState<NovelResourceCategory | "all">("all");
  const [sort, setSort] = useState<ResourceSort>("recent");
  const [query, setQuery] = useState("");
  const { view, update } = useLibraryView("resource-library");
  const [preview, setPreview] = useState<LibraryPreview | null>(null);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_RESOURCES);
  const [selected, setSelected] = useState<NovelResourceSummary | null>(null);
  const [resource, setResource] = useState<NovelResourceDetail | null>(null);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const singleImportRef = useRef<HTMLInputElement>(null);
  const batchImportRef = useRef<HTMLInputElement>(null);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [importModule, setImportModule] = useState<Exclude<ResourceFilter, "all">>("short-fiction");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [duplicateResource, setDuplicateResource] = useState<NovelResourceSummary | null>(null);
  const [downloadBusyId, setDownloadBusyId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [analysisBusyId, setAnalysisBusyId] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const loadLibrary = useCallback(async (refresh = false, signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/novel/resources${refresh ? "?refresh=1" : ""}`, {
        cache: "no-store",
        signal,
      });
      const payload = await response.json() as NovelResourceLibraryResult & { error?: string };
      if (!response.ok) throw new Error(payload.error || "小说资源库暂时无法读取");
      setLibrary(payload);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(cause instanceof Error ? cause.message : "小说资源库暂时无法读取");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadLibrary(false, controller.signal);
    return () => controller.abort();
  }, [loadLibrary]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_RESOURCES);
  }, [category, filter, query, sort]);

  const categories = useMemo(() => {
    const values = new Set(
      (library?.resources ?? [])
        .filter((item) => filter === "all" || item.moduleType === filter)
        .map((item) => item.category),
    );
    return CATEGORY_ORDER.filter((value) => values.has(value));
  }, [filter, library?.resources]);

  const filteredResources = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    const resources = (library?.resources ?? []).filter((item) => {
      if (filter !== "all" && item.moduleType !== filter) return false;
      if (category !== "all" && item.category !== category) return false;
      if (!normalizedQuery) return true;
      return `${item.title} ${item.author ?? ""} ${item.category} ${item.tags.join(" ")} ${item.excerpt}`
        .toLocaleLowerCase("zh-CN")
        .includes(normalizedQuery);
    });
    return resources.sort((left, right) => {
      if (sort === "recent") return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
      if (sort === "length") return right.characterCount - left.characterCount;
      return left.title.localeCompare(right.title, "zh-CN");
    });
  }, [category, filter, library?.resources, query, sort]);

  useEffect(() => {
    if (category !== "all" && !categories.includes(category)) setCategory("all");
  }, [categories, category]);



  const openResource = async (summary: NovelResourceSummary) => {
    setSelected(summary);
    setResource(null);
    setReaderError(null);
    setDownloadError(null);
    setAnalysisError(null);
    setReaderLoading(true);
    try {
      const response = await fetch(`/api/novel/resources/${encodeURIComponent(summary.id)}`, { cache: "no-store" });
      const payload = await response.json() as { resource?: NovelResourceDetail; error?: string };
      if (!response.ok || !payload.resource) throw new Error(payload.error || "小说正文暂时无法读取");
      setResource(payload.resource);
    } catch (cause) {
      setReaderError(cause instanceof Error ? cause.message : "小说正文暂时无法读取");
    } finally {
      setReaderLoading(false);
    }
  };

  const downloadResource = async (summary: Pick<NovelResourceSummary, "id" | "title" | "format">) => {
    if (downloadBusyId) return;
    setDownloadBusyId(summary.id);
    setDownloadError(null);
    try {
      await downloadResourceFile(summary);
      setImportNotice(`已下载《${summary.title}》原文`);
    } catch (cause) {
      setDownloadError(cause instanceof Error ? cause.message : "小说下载失败，请稍后重试");
    } finally {
      setDownloadBusyId(null);
    }
  };

  const addToBookAnalysis = async (summary: Pick<NovelResourceSummary, "id" | "title">) => {
    if (analysisBusyId) return;
    setAnalysisBusyId(summary.id);
    setAnalysisError(null);
    try {
      const response = await fetch(`/api/novel/resources/${encodeURIComponent(summary.id)}/book-analysis`, {
        method: "POST",
        headers: { "Idempotency-Key": `resource:${summary.id}` },
      });
      const payload = await response.json() as {
        project?: { projectId?: string };
        alreadyExists?: boolean;
        error?: string;
      };
      if (!response.ok || !payload.project?.projectId) {
        throw new Error(payload.error || "暂时无法加入拆文分析，请稍后重试");
      }
      setImportNotice(payload.alreadyExists
        ? `《${summary.title}》已经在拆文分析里了`
        : `已将《${summary.title}》加入拆文分析`);
      onBookAnalysisCreated?.(payload.project.projectId);
    } catch (cause) {
      setAnalysisError(cause instanceof Error ? cause.message : "暂时无法加入拆文分析，请稍后重试");
    } finally {
      setAnalysisBusyId(null);
    }
  };

  const prepareImport = (files: File[]) => {
    if (files.length === 0) return;
    setImportFiles(files);
    setImportModule(filter === "long-fiction" ? "long-fiction" : "short-fiction");
    setImportError(null);
    setImportNotice(null);
    setDuplicateResource(null);
  };

  const submitImport = async () => {
    if (importFiles.length === 0 || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      const form = new FormData();
      form.set("moduleType", importModule);
      for (const file of importFiles) form.append("files", file, file.name);
      const response = await fetch("/api/novel/resources/import", { method: "POST", body: form });
      const payload = await response.json() as {
        imported?: Array<{ storedName: string }>;
        duplicates?: Array<{ resource?: NovelResourceSummary }>;
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "小说导入失败，请稍后重试");
      const importedCount = payload.imported?.length ?? 0;
      const existingResource = payload.duplicates?.[0]?.resource ?? null;
      setImportFiles([]);
      setFilter(importModule);
      setCategory("all");
      setQuery("");
      if (importedCount > 0) {
        setSort("recent");
        setVisibleCount(INITIAL_VISIBLE_RESOURCES);
      }
      setDuplicateResource(existingResource);
      setImportNotice(existingResource
        ? importedCount > 0
          ? `已导入 ${importedCount} 本；另有 ${payload.duplicates?.length ?? 1} 本已有资源`
          : `已有资源《${existingResource.title}》，无需重复导入`
        : `已导入 ${importedCount || importFiles.length} 本${importModule === "long-fiction" ? "长篇" : "短篇"}小说`);
      await loadLibrary(true);
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : "小说导入失败，请稍后重试");
    } finally {
      setImporting(false);
    }
  };

  if (resource) {
    return (
      <ResourceReader
        resource={resource}
        onBack={() => { setResource(null); setSelected(null); }}
        onDownload={() => void downloadResource(resource)}
        onAddToBookAnalysis={() => void addToBookAnalysis(resource)}
        downloadBusy={downloadBusyId === resource.id}
        downloadError={downloadError}
        analysisBusy={analysisBusyId === resource.id}
        analysisError={analysisError}
      />
    );
  }

  if (selected && (readerLoading || readerError)) {
    return (
      <section className={styles.readerState} aria-busy={readerLoading}>
        <button type="button" className={styles.readerBack} onClick={() => { setSelected(null); setReaderError(null); }}>
          <AppIcon name="arrow-right" size={15} /> 返回书架
        </button>
        <div className={styles.readerStateCard}>
          <span className={styles.readerStateMark}><AppIcon name="library" size={24} /></span>
          <h2>{readerLoading ? `正在打开《${selected.title}》` : "这本小说暂时无法打开"}</h2>
          <p>{readerLoading ? "正在整理章节与阅读位置…" : readerError}</p>
          {readerError && <button type="button" onClick={() => void openResource(selected)}>重新读取</button>}
        </div>
      </section>
    );
  }

  return (
    <section className={styles.library} aria-label="小说资源库">
      <div className={styles.hero}>
        <div className={styles.heroCopy}>
          <div className={styles.eyebrow}><AppIcon name="library" size={16} /> THE READING ROOM</div>
          <h1>小说资源库</h1>
          <p>按题材整理长篇与短篇，在自己的阅读室里找故事、看章节、留住阅读进度。</p>
          <div className={styles.importActions}>
            <input
              ref={singleImportRef}
              className="sr-only"
              type="file"
              accept=".txt,.md,.markdown,text/plain,text/markdown"
              onChange={(event) => {
                prepareImport(event.target.files ? Array.from(event.target.files) : []);
                event.currentTarget.value = "";
              }}
            />
            <input
              ref={batchImportRef}
              className="sr-only"
              type="file"
              multiple
              accept=".txt,.md,.markdown,text/plain,text/markdown"
              onChange={(event) => {
                prepareImport(event.target.files ? Array.from(event.target.files) : []);
                event.currentTarget.value = "";
              }}
            />
            <button type="button" className={styles.importPrimary} onClick={() => singleImportRef.current?.click()}>
              <AppIcon name="plus" size={15} /> 导入小说
            </button>
            <button type="button" className={styles.importSecondary} onClick={() => batchImportRef.current?.click()}>
              批量导入
            </button>
          </div>
        </div>
        <div className={styles.heroLedger} aria-label="藏书统计">
          <div><strong>{formatCount(library?.stats.total ?? 0)}</strong><span>全部藏书</span></div>
          <div><strong>{formatCount(library?.stats.long ?? 0)}</strong><span>长篇</span></div>
          <div><strong>{formatCount(library?.stats.short ?? 0)}</strong><span>短篇</span></div>
          <div><strong>{formatCount(library?.stats.characterCount ?? 0)}</strong><span>总字数</span></div>
        </div>
      </div>

      {importNotice && (
        <p className={styles.importNotice} role="status">
          <span>{importNotice}</span>
          {duplicateResource && (
            <button type="button" className={styles.importNoticeAction} onClick={() => void openResource(duplicateResource)}>
              立即查看 <AppIcon name="arrow-right" size={13} />
            </button>
          )}
        </p>
      )}
      {downloadError && <p className={styles.downloadError} role="alert">{downloadError}</p>}

      <div className={styles.catalogBar}>
        <div className={styles.filterTabs} aria-label="小说篇幅筛选">
          {([
            ["all", "全部藏书", library?.stats.total ?? 0],
            ["long-fiction", "长篇", library?.stats.long ?? 0],
            ["short-fiction", "短篇", library?.stats.short ?? 0],
          ] as const).map(([value, label, count]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              className={filter === value ? styles.filterTabActive : ""}
              onClick={() => { setFilter(value); setCategory("all"); }}
            >
              <span>{label}</span><small>{count}</small>
            </button>
          ))}
        </div>
        <label className={styles.searchBox}>
          <span className="sr-only">搜索书名、作者或题材</span>
          <AppIcon name="search" size={16} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索书名、作者或题材" />
          {query && <button type="button" aria-label="清空搜索" onClick={() => setQuery("")}><AppIcon name="close" size={13} /></button>}
        </label>
        <label className={styles.selectControl}>
          <span>题材</span>
          <select value={category} onChange={(event) => setCategory(event.target.value as NovelResourceCategory | "all")}>
            <option value="all">全部题材</option>
            {categories.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className={styles.selectControl}>
          <span>排序</span>
          <select value={sort} onChange={(event) => setSort(event.target.value as ResourceSort)}>
            <option value="recent">最近更新</option>
            <option value="title">按书名</option>
            <option value="length">篇幅由长到短</option>
          </select>
        </label>
        <button type="button" className={styles.refreshButton} onClick={() => void loadLibrary(true)} disabled={loading} aria-label="重新扫描小说资源库">
          <AppIcon name="refresh" size={16} />
        </button>
      </div>

      <LibraryViewControls view={{ ...view, status: filter + "|" + category, sort: sort === "recent" ? "updated" : sort }} update={next => { update(next); const [module, tag] = next.status.split("|"); if (module === "all" || module === "short-fiction" || module === "long-fiction") setFilter(module); if (tag === "all" || CATEGORY_ORDER.includes(tag as NovelResourceCategory)) setCategory(tag as NovelResourceCategory | "all"); setSort(next.sort === "updated" ? "recent" : next.sort); }} query={query} setQuery={setQuery} statuses={[]} hideFilters />
      {preview && <QuickPreview item={preview} onClose={() => setPreview(null)} />}
      <div className={styles.catalogHeading}>
        <div><span>CATALOGUE</span><h2>{filter === "all" ? "全部故事" : filter === "long-fiction" ? "长篇原著" : "短篇原著"}</h2></div>
        <p>{loading ? "正在整理藏书…" : `找到 ${filteredResources.length} 本 · 当前展示 ${Math.min(visibleCount, filteredResources.length)} 本`}</p>
      </div>

      {loading ? (
        <div className={styles.skeletonGrid} aria-label="正在读取小说资源">
          {Array.from({ length: 8 }, (_, index) => <span key={index} />)}
        </div>
      ) : error ? (
        <div className={styles.emptyState} role="alert">
          <span><AppIcon name="library" size={24} /></span>
          <h2>资源库没有顺利打开</h2>
          <p>{error}</p>
          <button type="button" onClick={() => void loadLibrary(true)}>重新扫描</button>
        </div>
      ) : filteredResources.length === 0 ? (
        <div className={styles.emptyState}>
          <span><AppIcon name="search" size={24} /></span>
          <h2>这层书架暂时是空的</h2>
          <p>换一个篇幅、题材或搜索词，看看别的故事。</p>
          <button type="button" onClick={() => { setQuery(""); setCategory("all"); setFilter("all"); }}>查看全部藏书</button>
        </div>
      ) : (
        <>
          <div className={styles.resourceGrid} data-library-scope={"resource-library"} data-preview-list data-library-view={view.mode} aria-label="小说资源列表">
            {filteredResources.slice(0, visibleCount).map((item, index) => (
              <div key={item.id} className={styles.resourceCardShell} data-module={item.moduleType}>
                <button
                  type="button"
                  className={styles.resourceCard}
                  data-preview-target
                  onKeyDown={event => libraryNavigation(event, () => setPreview({ id: item.id, title: item.title, detail: moduleLabel(item.moduleType) + " · " + item.category, open: () => void openResource(item), load: async () => ({ text: item.excerpt || "暂时没有预览摘要，可以打开原著阅读。", version: "原著目录快照 · " + item.updatedAt }) }))}
                  data-module={item.moduleType}
                  aria-label={`阅读《${item.title}》`}
                  onClick={() => void openResource(item)}
                >
                  <span className={styles.cardSpine} aria-hidden="true"><i /><i /><i /></span>
                  <span className={styles.cardTopline}>
                    <span>{moduleLabel(item.moduleType)}</span>
                    <span>{String(index + 1).padStart(2, "0")}</span>
                  </span>
                  <strong className={styles.cardTitle}>{item.title}</strong>
                  <span className={styles.cardExcerpt}>{item.excerpt || "进入正文后开始阅读"}</span>
                  <span className={styles.cardFooter}>
                    <span><b>{item.category}</b>{item.author && <small>{item.author}</small>}</span>
                    <span><b>{formatCount(item.characterCount)} 字</b><small>{item.chapterCount} 章 · {item.format}</small></span>
                  </span>
                </button>
              </div>
            ))}
          </div>
          {visibleCount < filteredResources.length && (
            <button type="button" className={styles.loadMore} onClick={() => setVisibleCount((value) => value + RESOURCE_PAGE_SIZE)}>
              加载更多 <span>{filteredResources.length - visibleCount} 本</span>
            </button>
          )}
        </>
      )}
      {!loading && library && library.diagnostics.length > 0 && (
        <p className={styles.diagnostics}>有 {library.diagnostics.length} 个不安全或无法读取的文件已自动跳过。</p>
      )}

      {importFiles.length > 0 && (
        <AppDialog title="导入小说资源" closeBlocked={importing} onClose={() => setImportFiles([])} style={{ maxWidth: 640 }}>
          <section className={styles.importDialog}>
            <div className={styles.importDialogHeading}>
              <div>
                <span>加入阅读书架</span>
                <h2 id="resource-import-title">{importFiles.length === 1 ? "导入这本小说" : `批量导入 ${importFiles.length} 本小说`}</h2>
              </div>
              <button type="button" aria-label="关闭导入窗口" disabled={importing} onClick={() => setImportFiles([])}>
                <AppIcon name="close" size={16} />
              </button>
            </div>
            <p>选择篇幅后，系统会读取书名、章节与题材；原文件会安全保存在用户导入区，不覆盖已有藏书。</p>
            <fieldset className={styles.importModuleChoice}>
              <legend>放入哪一类书架</legend>
              <label data-selected={importModule === "long-fiction"}>
                <input type="radio" name="resource-module" value="long-fiction" checked={importModule === "long-fiction"} onChange={() => setImportModule("long-fiction")} />
                <span><strong>长篇小说</strong><small>适合分章阅读的完整作品</small></span>
              </label>
              <label data-selected={importModule === "short-fiction"}>
                <input type="radio" name="resource-module" value="short-fiction" checked={importModule === "short-fiction"} onChange={() => setImportModule("short-fiction")} />
                <span><strong>短篇小说</strong><small>适合快速阅读的单篇故事</small></span>
              </label>
            </fieldset>
            <div className={styles.importFileList} aria-label="待导入文件">
              {importFiles.slice(0, 8).map((file, index) => (
                <span key={`${file.name}:${file.size}:${index}`}><b>{file.name}</b><small>{Math.max(1, Math.round(file.size / 1024)).toLocaleString("zh-CN")} KB</small></span>
              ))}
              {importFiles.length > 8 && <em>另有 {importFiles.length - 8} 本</em>}
            </div>
            {importError && <p className={styles.importError} role="alert">{importError}</p>}
            <div className={styles.importDialogActions}>
              <button type="button" disabled={importing} onClick={() => setImportFiles([])}>取消</button>
              <button type="button" disabled={importing} onClick={() => void submitImport()}>{importing ? "正在导入…" : "确认导入"}</button>
            </div>
          </section>
        </AppDialog>
      )}
    </section>
  );
}
