"use client";
import { AppTooltip } from "../ui/AppTooltip";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { encodeFilePathForApi } from "@/lib/file-paths";
import { createInFlightRequestDeduper } from "@/lib/client-request-deduper";
import { buildDirectionSelectionDraft } from "@/lib/novel/core-settings";
import { joinNovelEditorFrontmatter, splitNovelEditorFrontmatter, type NovelEditorFormatAction } from "@/lib/novel/editor-formatting";
import type { NovelArtifactDescriptor, NovelProjectDetail } from "@/lib/novel/project-types";
import { novelUserError } from "@/lib/novel/user-facing-error";
import { DEFAULT_EDITOR_FONT_SIZE } from "@/lib/novel/editor-typography";
import { useTheme } from "@/hooks/useTheme";

import { NovelCoreSettingsEditor } from "./NovelCoreSettingsEditor";
import { NovelFullTextActions } from "./NovelFullTextActions";
import { NovelManuscriptCanvas } from "./NovelManuscriptCanvas";
import { currentManuscriptArtifact, type ManuscriptChapter, type NovelManuscript } from "@/lib/novel/manuscript-types";
import { AuthorStudio } from "./AuthorStudio";
import { projectDocumentKey, textVersion } from "@/lib/novel/studio-reading";
import { studioQuery } from "@/lib/novel/studio-types";
import styles from "./NovelDocumentEditor.module.css";
import { NovelRichTextEditor, type NovelRichTextEditorHandle } from "./NovelRichTextEditor";
import {
  NovelEditorToolbar,
  type EditorFontFamily,
  type EditorFontSize,
  type EditorLineHeight,
  type EditorLayoutMode,
} from "./NovelEditorToolbar";

interface Props {
  onEditingChange?: (busy: boolean) => void;
  project: NovelProjectDetail;
  onRestoredDocument: (path: string) => void;
  filePath: string | null;
  documentTitle: string | null;
  artifactType: NovelArtifactDescriptor["type"] | null;
  projectTitle: string;
  refreshKey: number;
  onToggleSidebar: () => void;
  onToggleAssistant: () => void;
  onAskAi: (prompt: string) => void;
  sidebarOpen: boolean;
  assistantOpen: boolean;
  focusMode: boolean;
  onToggleFocus: () => void;
}

interface FilePayload {
  content?: string;
  language?: string;
  error?: string | { message?: string };
  provenance?: unknown;
  revision?: string;
}

const FONT_CLASSES: Record<EditorFontFamily, string> = {
  serif: styles.fontSerif,
  song: styles.fontSong,
  kai: styles.fontKai,
  sans: styles.fontSans,
};

const LAYOUT_CLASSES: Record<EditorLayoutMode, string> = {
  compact: styles.layoutCompact,
  comfortable: styles.layoutComfortable,
  immersive: styles.layoutImmersive,
};

const LINE_HEIGHT_CLASSES: Record<string, string> = {
  "1": styles.lineHeight1,
  "1.25": styles.lineHeight1_25,
  "1.5": styles.lineHeight1_5,
  "1.75": styles.lineHeight1_75,
  "2": styles.lineHeight2,
  "2.25": styles.lineHeight2_25,
  "2.5": styles.lineHeight2_5,
  "2.75": styles.lineHeight2_75,
  "3": styles.lineHeight3,
};

const dedupeNovelFileRead = createInFlightRequestDeduper();

function pushHistory(stack: string[], value: string) {
  if (stack.at(-1) === value) return;
  stack.push(value);
  if (stack.length > 100) stack.shift();
}

export function NovelDocumentEditor({
  onEditingChange,
  project,
  onRestoredDocument,
  filePath,
  documentTitle,
  artifactType,
  projectTitle,
  refreshKey,
  onToggleSidebar,
  onToggleAssistant,
  onAskAi,
  sidebarOpen,
  assistantOpen,
  focusMode,
  onToggleFocus,
}: Props) {
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [provenance, setProvenance] = useState<unknown>(null);
  const inputOrigin = useRef<"author" | "unknown">("author");
  const inputEpoch = useRef(0);
  const composing = useRef(false);
  const projectRef = useRef(project); projectRef.current = project;
  const trackedBindings = useRef(new Map<string, string>());
  const trackedUrl = useCallback((path: string) => {
    const manuscript = currentManuscriptArtifact(projectRef.current);
    if (manuscript?.relativePath === ".author-manuscript" && manuscript.absolutePath === path) {
      return "/api/novel/manuscript?" + studioQuery({ kind: projectRef.current.moduleType, id: projectRef.current.projectId });
    }
    const p = projectRef.current, artifact = p.artifacts.find(a => a.absolutePath === path);
    if (!artifact || !["chapter_draft", "chapter_final"].includes(artifact.type)) {
      if (trackedBindings.current.has(path) || /^chapters\//u.test(path.replaceAll("\\", "/").slice(p.projectPath.replaceAll("\\", "/").length + 1))) throw new Error("这份正文已切换到新版本，请从目录重新打开；未保存输入仍保留。");
      return null;
    }
    const url = "/api/novel/studio/documents?" + studioQuery({ kind: p.moduleType, id: p.projectId }) + "&document=" + encodeURIComponent(projectDocumentKey(artifact));
    trackedBindings.current.set(path, url);
    return url;
  }, []);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [externalUpdate, setExternalUpdate] = useState<string | null>(null);
  const externalUpdateRef = useRef<string | null>(null);
  const [keepLocalDraft, setKeepLocalDraft] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  const readGenerationRef = useRef(0);
  const manuscriptRevisionRef = useRef<string | null>(null);
  const externalRevisionRef = useRef<string | null>(null);
  const loadedPathRef = useRef<string | null>(null);
  const [fontFamily, setFontFamily] = useState<EditorFontFamily>("serif");
  const [fontSize, setFontSize] = useState<EditorFontSize>(DEFAULT_EDITOR_FONT_SIZE);
  const [layoutMode, setLayoutMode] = useState<EditorLayoutMode>("comfortable");
  const [lineHeight, setLineHeight] = useState<EditorLineHeight>("2");
  const [, setHistoryRevision] = useState(0);
  const contentRef = useRef(content);
  const savedContentRef = useRef(savedContent);
  const filePathRef = useRef(filePath);
  const richEditorRef = useRef<NovelRichTextEditorHandle | null>(null);
  const savingRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRefreshKeyRef = useRef(refreshKey);
  const undoStackRef = useRef<string[]>([]);
  const redoStackRef = useRef<string[]>([]);
  const lastEditKindRef = useRef<"typing" | "command" | null>(null);
  const lastTypingAtRef = useRef(0);
  const pendingFormatRef = useRef(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [readingProgress, setReadingProgress] = useState(0);

  contentRef.current = content;
  savedContentRef.current = savedContent;
  filePathRef.current = filePath;
  externalUpdateRef.current = externalUpdate;

  const dirty = content !== savedContent;
  const hasExternalUpdate = externalUpdate !== null;
  useLayoutEffect(() => {
    onEditingChange?.(dirty || saving || hasExternalUpdate || composing.current);
  }, [dirty, hasExternalUpdate, onEditingChange, saving]);
  const isCoreSettings = artifactType === "premise";
  const isManuscript = artifactType === "full_text" && currentManuscriptArtifact(project)?.relativePath === ".author-manuscript"
    && currentManuscriptArtifact(project)?.absolutePath === filePath;
  const manuscriptChapters = useMemo<ManuscriptChapter[]>(() => {
    if (!isManuscript || !content) return [];
    try { return JSON.parse(content) as ManuscriptChapter[]; } catch { return []; }
  }, [content, isManuscript]);
  const { isDark, toggleTheme } = useTheme();
  const editorContent = useMemo(() => isManuscript ? manuscriptChapters.map(chapter => splitNovelEditorFrontmatter(chapter.content).body).join("\n\n")
    : splitNovelEditorFrontmatter(content).body, [content, isManuscript, manuscriptChapters]);
  const characterCount = useMemo(() => editorContent.match(/\S/gu)?.length ?? 0, [editorContent]);
  const canUndo = undoStackRef.current.length > 0;
  const canRedo = redoStackRef.current.length > 0;

  const updateReadingProgress = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const maxScroll = canvas.scrollHeight - canvas.clientHeight;
    const next = maxScroll > 8
      ? Math.min(1, Math.max(0, canvas.scrollTop / maxScroll))
      : 0;
    setReadingProgress((current) => Math.abs(current - next) < 0.005 ? current : next);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !filePath || isCoreSettings) {
      setReadingProgress(0);
      return;
    }
    let frame: number | null = null;
    const schedule = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        updateReadingProgress();
      });
    };
    canvas.addEventListener("scroll", schedule, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(canvas);
    schedule();
    return () => {
      canvas.removeEventListener("scroll", schedule);
      observer?.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [filePath, isCoreSettings, updateReadingProgress]);

  const resetHistory = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    lastEditKindRef.current = null;
    lastTypingAtRef.current = 0;
    setHistoryRevision((revision) => revision + 1);
  }, []);

  const commitContent = useCallback((nextContent: string, kind: "typing" | "command") => {
    const current = contentRef.current;
    if (nextContent === current) return;
    const now = Date.now();
    const startsTypingGroup = kind === "typing"
      && (lastEditKindRef.current !== "typing" || now - lastTypingAtRef.current > 800);
    if (kind === "command" || startsTypingGroup) pushHistory(undoStackRef.current, current);
    redoStackRef.current = [];
    lastEditKindRef.current = kind;
    lastTypingAtRef.current = kind === "typing" ? now : 0;
    contentRef.current = nextContent;
    setContent(nextContent);
    setHistoryRevision((revision) => revision + 1);
  }, []);

  const focusEditor = useCallback(() => {
    requestAnimationFrame(() => richEditorRef.current?.focus());
  }, []);

  // Focus mode is committed by the parent workbench. Move focus after that
  // commit so the editable surface remains the active target even when the
  // toggle button is removed/repositioned during the transition.
  useEffect(() => {
    if (!focusMode) return;
    if (!filePath || loading || isCoreSettings) return;
    const frame = window.requestAnimationFrame(() => {
      richEditorRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [filePath, focusMode, isCoreSettings, loading]);

  const toggleFocusMode = useCallback(() => {
    onToggleFocus();
  }, [onToggleFocus]);

  const loadFile = useCallback(async (path: string, preserveDirty: boolean, signal?: AbortSignal, fresh = false) => {
    const generation = ++readGenerationRef.current;
    const baseline = savedContentRef.current;
    const url = trackedUrl(path) ?? `/api/files/${encodeFilePathForApi(path)}?type=read`;
    // React StrictMode mounts the editor twice in development. Share the
    // in-flight read and let the caller's signal guard stale state updates;
    // aborting the shared fetch would make the real mount start it again.
    const read = async () => {
      const response = await fetch(url, { cache: "no-store" });
      let parsed = await response.json().catch(() => ({})) as FilePayload;
      if (response.ok && url.startsWith("/api/novel/manuscript?")) {
        const manuscript = parsed as unknown as NovelManuscript;
        if (!Array.isArray(manuscript.chapters) || !/^[a-f0-9]{64}$/u.test(manuscript.revision)) throw new Error("整本文稿同步结果无效");
        parsed = { content: JSON.stringify(manuscript.chapters), revision: manuscript.revision };
      }
      if (!response.ok || typeof parsed.content !== "string") {
        throw new Error((typeof parsed.error === "string" ? parsed.error : parsed.error?.message) || `HTTP ${response.status}`);
      }
      return parsed;
    };
    const body = fresh ? await read() : await dedupeNovelFileRead(url, read);
    if (signal?.aborted || filePathRef.current !== path || readGenerationRef.current !== generation) return;
    if (preserveDirty && savedContentRef.current !== baseline) return;
    const fileContent = body.content;
    if (typeof fileContent !== "string") return;
    if (preserveDirty && fileContent === savedContentRef.current) {
      if (contentRef.current === savedContentRef.current) manuscriptRevisionRef.current = body.revision ?? null;
      return;
    }
    if (preserveDirty && (composing.current || contentRef.current !== savedContentRef.current)) {
      if (fileContent !== savedContentRef.current) {
        externalUpdateRef.current = fileContent;
        setExternalUpdate(fileContent);
        externalRevisionRef.current = body.revision ?? null;
      }
      return;
    }
    contentRef.current = fileContent;
    savedContentRef.current = fileContent;
    loadedPathRef.current = path;
    manuscriptRevisionRef.current = body.revision ?? null;
    setContent(fileContent);
    setSavedContent(fileContent);
    setProvenance(body.provenance ?? null);
    inputOrigin.current = "author";
    setExternalUpdate(null);
    externalUpdateRef.current = null;
    setKeepLocalDraft(false);
    setLastSavedAt(null);
    resetHistory();
  }, [resetHistory, trackedUrl]);

  useEffect(() => {
    if (!filePath) {
      contentRef.current = "";
      savedContentRef.current = "";
      setContent("");
      setSavedContent("");
      setExternalUpdate(null);
      externalUpdateRef.current = null;
      setKeepLocalDraft(false);
      setError(null);
      resetHistory();
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void loadFile(filePath, false, controller.signal)
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setError(novelUserError(cause, "这份内容暂时无法读取，请稍后再试。"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filePath, loadFile, resetHistory]);

  useEffect(() => {
    if (!filePath || loadedRefreshKeyRef.current === refreshKey) return;
    loadedRefreshKeyRef.current = refreshKey;
    void loadFile(filePath, true).catch((cause) => {
      setError(novelUserError(cause, "这份内容暂时无法同步，请稍后再试。"));
    });
  }, [filePath, loadFile, refreshKey]);

  useEffect(() => {
    if (!isManuscript || !filePath) return;
    const refresh = () => {
      if (exportingRef.current || savingRef.current) return;
      void loadFile(filePath, true).catch(cause => setError(novelUserError(cause, "整本文稿暂时无法同步，请稍后再试。")));
    };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 5000);
    return () => { window.removeEventListener("focus", refresh); window.clearInterval(timer); };
  }, [filePath, isManuscript, loadFile]);

  const save = useCallback(async (nextContent?: string): Promise<boolean> => {
    const path = filePathRef.current;
    const value = nextContent ?? contentRef.current;
    if (!path || composing.current || savingRef.current || loadedPathRef.current !== path) return false;
    if (externalUpdateRef.current !== null) {
      setError("本地草稿尚未保存。请先核对外部版本；继续编辑不会覆盖它。");
      return false;
    }
    if (value === savedContentRef.current) return true;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    const epoch = inputEpoch.current;
    const origin = inputOrigin.current;
    const expected = savedContentRef.current;
    try {
      const tracked = trackedUrl(path);
      const manuscript = tracked?.startsWith("/api/novel/manuscript?");
      const response = await fetch(tracked ?? `/api/files/${encodeFilePathForApi(path)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(manuscript ? { chapters: JSON.parse(value), expectedRevision: manuscriptRevisionRef.current, inputOrigin: origin }
          : { content: value, ...(tracked ? { expectedHash: (await textVersion(expected)).slice(7), inputOrigin: origin } : {}) }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string | { message?: string }; provenance?: unknown; revision?: string };
      if (!response.ok) {
        if (response.status === 409 && tracked && filePathRef.current === path) {
          // Read the actual conflicting version while preserving all local edits.
          await loadFile(path, true, undefined, true).catch(() => {});
        }
        throw new Error((typeof body.error === "string" ? body.error : body.error?.message) || `HTTP ${response.status}`);
      }
      if (filePathRef.current === path) {
        savedContentRef.current = value;
        if (manuscript) manuscriptRevisionRef.current = body.revision ?? null;
        setSavedContent(value);
        setLastSavedAt(new Date());
        setExternalUpdate(null);
        externalUpdateRef.current = null;
        setKeepLocalDraft(false);
        setProvenance(body.provenance ?? null);
        if (inputEpoch.current === epoch) inputOrigin.current = "author";
      }
      return true;
    } catch (cause) {
      setError(novelUserError(cause, "这份内容暂时无法保存，请稍后再试。"));
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [loadFile, trackedUrl]);

  const prepareFullText = useCallback(async () => {
    const path = filePathRef.current;
    if (!path || loadedPathRef.current !== path || composing.current) throw new Error("正文尚未同步");
    exportingRef.current = true;
    setExporting(true);
    try {
      while (savingRef.current) await new Promise(resolve => window.setTimeout(resolve, 40));
      if (externalUpdate !== null || !await save()) throw new Error("正文保存冲突");
      await loadFile(path, true, undefined, true);
      await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
      if (filePathRef.current !== path) throw new Error("文档已切换");
      return richEditorRef.current?.getPlainText() ?? "";
    } finally { exportingRef.current = false; setExporting(false); }
  }, [externalUpdate, loadFile, save]);

  const applyFormat = useCallback((action: NovelEditorFormatAction) => {
    const editor = richEditorRef.current;
    if (!editor) return;
    pendingFormatRef.current = true;
    editor.applyFormat(action);
  }, []);

  const polishSelection = useCallback(() => {
    const selectedText = richEditorRef.current?.getSelectedText().trim() ?? "";
    if (!selectedText) {
      setError("请先在正文中选中需要润色的文字。");
      richEditorRef.current?.focus();
      return;
    }
    setError(null);
    onAskAi(`请润色下面这段小说正文。保持原意、人物语气和叙事视角，不要扩写新的情节；先给出润色稿，再简要说明修改重点。\n\n原文：\n${selectedText}`);
  }, [onAskAi]);

  const handleRichContentChange = useCallback((nextContent: string) => {
    const kind = pendingFormatRef.current ? "command" : "typing";
    pendingFormatRef.current = false;
    const { frontmatter } = splitNovelEditorFrontmatter(contentRef.current);
    commitContent(joinNovelEditorFrontmatter(frontmatter, nextContent), kind);
  }, [commitContent]);

  const undo = useCallback(() => {
    const previous = undoStackRef.current.pop();
    if (previous === undefined) return;
    pushHistory(redoStackRef.current, contentRef.current);
    contentRef.current = previous;
    setContent(previous);
    lastEditKindRef.current = null;
    setHistoryRevision((revision) => revision + 1);
    focusEditor();
  }, [focusEditor]);

  const redo = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (next === undefined) return;
    pushHistory(undoStackRef.current, contentRef.current);
    contentRef.current = next;
    setContent(next);
    lastEditKindRef.current = null;
    setHistoryRevision((revision) => revision + 1);
    focusEditor();
  }, [focusEditor]);

  const restoreSaved = useCallback(() => {
    commitContent(savedContentRef.current, "command");
    focusEditor();
  }, [commitContent, focusEditor]);

  const loadExternalVersion = useCallback(() => {
    if (externalUpdate === null) return;
    pushHistory(undoStackRef.current, contentRef.current);
    redoStackRef.current = [];
    contentRef.current = externalUpdate;
    savedContentRef.current = externalUpdate;
    manuscriptRevisionRef.current = externalRevisionRef.current;
    setContent(externalUpdate);
    setSavedContent(externalUpdate);
    setExternalUpdate(null);
    externalUpdateRef.current = null;
    setKeepLocalDraft(false);
    lastEditKindRef.current = null;
    setHistoryRevision(revision => revision + 1);
    setError(null);
    focusEditor();
  }, [externalUpdate, focusEditor]);

  useEffect(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    if (!dirty || !filePath || externalUpdate !== null) return;
    saveTimerRef.current = setTimeout(() => void save(content), 1200);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [content, dirty, externalUpdate, filePath, save]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void save();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [save]);

  const statusText = saving
    ? "正在保存…"
    : dirty
      ? "未保存"
      : lastSavedAt
        ? "已自动保存"
        : "已同步";

  return (
    <div
      className={styles.editorShell}
      data-focus-mode={focusMode ? "true" : "false"}
      onCompositionStartCapture={() => { composing.current = true; }}
      onCompositionEndCapture={() => { composing.current = false; }}
      onBeforeInputCapture={event => { if ((event.target as HTMLElement).isContentEditable) { inputEpoch.current++; const type = (event.nativeEvent as InputEvent).inputType; if (type && !["insertText", "insertCompositionText", "deleteContentBackward", "deleteContentForward", "insertParagraph", "insertLineBreak"].includes(type)) inputOrigin.current = "unknown"; } }}
      onPasteCapture={event => { if ((event.target as HTMLElement).isContentEditable) inputOrigin.current = "unknown"; }}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f") {
          event.preventDefault();
          toggleFocusMode();
          return;
        }
        if (focusMode && event.key === "Escape" && !(event.target instanceof HTMLSelectElement)) {
          event.preventDefault();
          toggleFocusMode();
        }
      }}
    >
      <header className={styles.toolbar}>
        {!focusMode && <AppTooltip content={sidebarOpen ? "收起小说目录" : "打开小说目录"}><button type="button" className={styles.panelToggle} data-panel-toggle="directory" onClick={onToggleSidebar} aria-label={sidebarOpen ? "收起小说目录" : "打开小说目录"} aria-pressed={sidebarOpen} >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" />
          </svg>
        </button></AppTooltip>}
        <div className={styles.breadcrumb}>
          <span>{projectTitle}</span>
          <i>/</i>
          <strong>{documentTitle || "写作台"}</strong>
        </div>
        {focusMode && <span className={styles.focusBadge}>专注写作</span>}
        {filePath && (
          <div className={styles.documentStats}>
            <span>{isCoreSettings ? "结构化设定" : `${characterCount.toLocaleString("zh-CN")} 字`}</span>
            <span className={dirty ? styles.unsaved : ""}>{statusText}</span>
            <button type="button" onClick={() => void save()} disabled={!dirty || saving || hasExternalUpdate}>
              保存
            </button>
          </div>
        )}
        <AppTooltip content={focusMode ? "退出专注模式（Esc / Ctrl+Shift+F）" : "进入专注模式（Ctrl+Shift+F）"}><button
          type="button"
          className={`${styles.focusToggle} ${focusMode ? styles.focusToggleActive : ""}`}
          onClick={toggleFocusMode}
          aria-label={focusMode ? "退出专注模式" : "进入专注模式"}
          aria-pressed={focusMode}
          aria-keyshortcuts="Control+Shift+F"
          
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {focusMode ? (
              <><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" /></>
            ) : (
              <><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></>
            )}
          </svg>
        </button></AppTooltip>
        <AppTooltip content={isDark ? "切换到日间模式" : "切换到夜间模式"}><button
          type="button"
          className={styles.themeToggle}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            toggleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
          }}
          aria-label={isDark ? "切换到日间模式" : "切换到夜间模式"}
          
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {isDark ? (
              <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" /></>
            ) : (
              <path d="M20.7 15.3A8.65 8.65 0 0 1 8.7 3.3 8.7 8.7 0 1 0 20.7 15.3Z" />
            )}
          </svg>
        </button></AppTooltip>
        {!focusMode && <AppTooltip content={assistantOpen ? "收起 AI 对话" : "打开 AI 对话"}><button type="button" className={styles.panelToggle} data-panel-toggle="assistant" onClick={onToggleAssistant} aria-label={assistantOpen ? "收起 AI 对话" : "打开 AI 对话"} aria-pressed={assistantOpen} >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M15 3v18" />
          </svg>
        </button></AppTooltip>}
        {(!assistantOpen || focusMode) && <div className="w-titlebar shrink-0" aria-hidden="true" />}
      </header>

      {filePath && artifactType === "full_text" && (
        <NovelFullTextActions
          key={filePath}
          projectTitle={projectTitle}
          disabled={loading || exporting || !editorContent.trim() || hasExternalUpdate}
          readText={prepareFullText}
        />
      )}

      {filePath && !isCoreSettings && (
        <NovelEditorToolbar
          disabled={loading || exporting || hasExternalUpdate}
          canUndo={canUndo}
          canRedo={canRedo}
          dirty={dirty}
          fontFamily={fontFamily}
          fontSize={fontSize}
          layoutMode={layoutMode}
          lineHeight={lineHeight}
          readingProgress={readingProgress}
          onUndo={undo}
          onRedo={redo}
          onRestoreSaved={restoreSaved}
          onPolishSelection={polishSelection}
          onFormat={applyFormat}
          onFontFamilyChange={setFontFamily}
          onFontSizeChange={setFontSize}
          onLayoutModeChange={setLayoutMode}
          onLineHeightChange={setLineHeight}
        />
      )}

      {hasExternalUpdate && (
        <div className={styles.updateBanner} role="status">
          <span>{keepLocalDraft ? "已保留本地草稿，可继续编辑，但尚未保存；外部版本保持不变。" : "文档已有外部更新，已暂停自动保存。请先核对两份内容。"}</span>
          <button type="button" onClick={loadExternalVersion}>载入外部版本（草稿可撤销找回）</button>
          <button type="button" disabled={keepLocalDraft} onClick={() => setKeepLocalDraft(true)}>保留草稿，继续编辑</button>
        </div>
      )}
      {error && <div className={styles.errorBanner} role="alert">{error}</div>}

      <div ref={canvasRef} className={styles.canvas}>
        {!filePath ? (
          <div className={styles.emptyState}>
            <span className={styles.emptySeal} aria-hidden="true">稿</span>
            <h2>从左侧选择一份大纲、章纲或正文</h2>
            <p>新项目的目录已经准备好。你可以在右侧让 AI 先生成核心设定和大纲，生成后会自动出现在左侧。</p>
          </div>
        ) : loading ? (
          <div className={styles.loading}>正在展开稿纸…</div>
        ) : isCoreSettings ? (
          <NovelCoreSettingsEditor
            content={content}
            disabled={hasExternalUpdate && !keepLocalDraft}
            onChange={(nextContent) => commitContent(nextContent, "typing")}
            onBlur={() => void save()}
            onDirectionSelected={(index) => onAskAi(buildDirectionSelectionDraft(index))}
          />
        ) : (
          <AuthorStudio key={project.projectId + ":" + filePath} scope={{ kind: project.moduleType, id: project.projectId }}
            documentId={isManuscript ? "full_text:0:0" : project.artifacts.find(a => a.absolutePath === filePath) ? projectDocumentKey(project.artifacts.find(a => a.absolutePath === filePath)!) : documentTitle ?? "document"}
            onRestored={async result => { if (result?.absolutePath) onRestoredDocument(result.absolutePath); }}
            onRevision={selection => onAskAi("请先给出以下选区的局部修订建议，保留其他正文，等我确认后再修改：\n\n" + selection)}
            title={documentTitle ?? "当前文档"} text={isManuscript ? editorContent : content} provenance={provenance} disabled={dirty || saving || exporting || hasExternalUpdate}
            cards={project.artifacts.filter(a => a.absolutePath !== filePath && (!a.chapter || !project.artifacts.find(v => v.absolutePath === filePath)?.chapter || a.chapter <= project.artifacts.find(v => v.absolutePath === filePath)!.chapter!)).map(artifact => ({
              id: artifact.id, title: (artifact.chapter ? "第 " + artifact.chapter + " 章 · " : "") + ({ premise: "人物与关系 · 核心设定", story_lead: "故事导语", internal_outline: "全书大纲", volume_outline: "卷纲", chapter_outline: "章纲", chapter_draft: "正文草稿", chapter_final: "正文定稿", full_text: "整本文稿", continuity: "连续性资料" })[artifact.type],
              version: artifact.version === null ? "已有资料 · " + artifact.modifiedAt : "保存版本 " + artifact.version,
              load: async () => { const response = await fetch(artifact.type === "full_text" && project.chapters.some(chapter => chapter.prose)
                ? "/api/novel/manuscript?" + studioQuery({ kind: project.moduleType, id: project.projectId })
                : "/api/files/" + encodeFilePathForApi(artifact.absolutePath) + "?type=read", { cache: "no-store" }); const body = await response.json(); if (!response.ok || typeof body.content !== "string") throw Error(); let cardText = body.content;
                if (artifact.type === "premise") {
                  try { const settings = JSON.parse(body.content); const read = (v: unknown): string => typeof v === "string" ? v : v ? JSON.stringify(v, null, 2) : "未记录";
                    cardText = "人物：" + read(settings.core_characters ?? settings.characters) + "\n关系：" + read(settings.core_relationship ?? settings.relationship_paradox) + "\n当前状态：未记录\n最后出场：未记录\n\n来源为核心设定，不推断正文中后续的状态变化。";
                  } catch { /* Older plain-text settings remain visible as recorded. */ }
                }
                return { text: cardText, version: (artifact.version === null ? "资料快照" : "保存版本 " + artifact.version) + " · " + (await textVersion(body.content)).slice(0, 19) }; },
            }))}>
          <div
            className={`${styles.paper} ${FONT_CLASSES[fontFamily]} ${LAYOUT_CLASSES[layoutMode]} ${LINE_HEIGHT_CLASSES[lineHeight] ?? ""}`}
            data-editor-font-size={fontSize}
            style={{ "--editor-font-size": `${fontSize}px`, "--editor-line-height": lineHeight } as CSSProperties}
          >
            {isManuscript ? <NovelManuscriptCanvas chapters={manuscriptChapters} disabled={exporting || (hasExternalUpdate && !keepLocalDraft)} editorRef={richEditorRef}
              onChange={(chapter, nextContent) => {
                const kind = pendingFormatRef.current ? "command" : "typing";
                pendingFormatRef.current = false;
                  const current = JSON.parse(contentRef.current) as ManuscriptChapter[];
                  commitContent(JSON.stringify(current.map(item => item.chapter === chapter ? { ...item, content: nextContent } : item)), kind);
              }}
              onBlur={() => void save()} onUndo={undo} onRedo={redo} /> : <NovelRichTextEditor
              content={editorContent}
              disabled={exporting || (hasExternalUpdate && !keepLocalDraft)}
              documentTitle={documentTitle}
              editorRef={richEditorRef}
              onChange={handleRichContentChange}
              onBlur={() => void save()}
              onUndo={undo}
              onRedo={redo}
            />}
          </div></AuthorStudio>
        )}
      </div>
    </div>
  );
}
