"use client";
import { AppTooltip } from "../ui/AppTooltip";

import { useEffect, useRef, useState, type RefObject } from "react";

import type { NovelNote, NovelNoteCategory } from "@/lib/novel/notes";

import { NovelNoteFormatToolbar } from "./NovelNoteFormatToolbar";
import { NovelNotesIcon } from "./NovelNotesIcon";
import { NovelNoteRichTextEditor, type NovelNoteFormatCommand, type NovelNoteRichTextEditorHandle } from "./NovelNoteRichTextEditor";
import { countNoteCharacters, formatEditorTimestamp, type NoteDraft, type NotesViewportMode } from "./novel-notes-ui";
import styles from "./NovelNotesLibrary.module.css";

interface NovelNoteEditorProps {
  note: NovelNote | null;
  draft: NoteDraft | null;
  categories: NovelNoteCategory[];
  mode: NotesViewportMode;
  focusWriting: boolean;
  onToggleFocus: () => void;
  saving: boolean;
  saveStatus: "saved" | "dirty" | "error";
  showSaved: boolean;
  titleInputRef: RefObject<HTMLInputElement | null>;
  onBack: () => void;
  onChange: (patch: Partial<NoteDraft>) => void;
  onDelete: () => void;
  onError: (message: string) => void;
}

export function NovelNoteEditor({
  note,
  draft,
  categories,
  mode,
  focusWriting,
  onToggleFocus,
  saving,
  saveStatus,
  showSaved,
  titleInputRef,
  onBack,
  onChange,
  onDelete,
  onError,
}: NovelNoteEditorProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(true);
  const [pageWidth, setPageWidth] = useState("comfortable");
  const [copiedNoteId, setCopiedNoteId] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const richEditorRef = useRef<NovelNoteRichTextEditorHandle>(null);

  useEffect(() => {
    setFormatOpen(true);
  }, [note?.id]);

  useEffect(() => {
    try {
      const width = localStorage.getItem("pi-agent.notes.page-width");
      if (width && ["compact", "comfortable", "wide"].includes(width)) setPageWidth(width);
    } catch { /* Writing preferences are optional. */ }
    const closeDetails = (event: PointerEvent) => {
      if (event.target instanceof Node && !detailsRef.current?.contains(event.target)) {
        if (detailsRef.current) detailsRef.current.open = false;
      }
    };
    document.addEventListener("pointerdown", closeDetails);
    return () => document.removeEventListener("pointerdown", closeDetails);
  }, []);

  useEffect(() => {
    if (!copiedNoteId) return;
    const timer = setTimeout(() => setCopiedNoteId(null), 2000);
    return () => clearTimeout(timer);
  }, [copiedNoteId]);

  const changePageWidth = (width: string) => {
    setPageWidth(width);
    try { localStorage.setItem("pi-agent.notes.page-width", width); } catch { /* Optional preference. */ }
  };

  useEffect(() => {
    if (!menuOpen) return;
    const closeMenu = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest("[data-editor-menu]")) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, [menuOpen]);

  const focusTitle = () => {
    setMenuOpen(false);
    titleInputRef.current?.focus();
    titleInputRef.current?.select();
  };

  if (!draft || !note) {
    return (
      <section className={styles.editorPanel} aria-label="笔记编辑器">
        {mode === "single" && <div className={styles.editorToolbar}><button type="button" className={styles.backButton} onClick={onBack} aria-label="返回笔记列表"><NovelNotesIcon name="back" /><span>笔记</span></button></div>}
        <div className={styles.editorEmpty}>
          <span className={styles.emptyGlyph}><NovelNotesIcon name="note" /></span>
          <strong>选择一条笔记开始写作</strong>
          <span>标题和正文都会自动保存到你的个人空间。</span>
        </div>
      </section>
    );
  }

  const statusText = saving ? "正在保存…" : saveStatus === "error" ? "保存失败" : showSaved ? "已保存" : "";
  const applyFormat = (command: NovelNoteFormatCommand, value?: string) => richEditorRef.current?.applyFormat(command, value);
  const characters = countNoteCharacters(draft.content);
  const paragraphs = draft.content.split(/\n+/u).filter(line => line.trim()).length;
  const copyNote = async () => {
    setMenuOpen(false); setCopying(true); setCopiedNoteId(null);
    try {
      await navigator.clipboard.writeText([draft.title.trim(), draft.content].filter(Boolean).join("\n\n"));
      setCopiedNoteId(note.id);
    } catch { onError("复制未完成，请选中正文后按 Ctrl+C 重试。"); }
    finally { setCopying(false); }
  };

  return (
    <section className={styles.editorPanel} aria-label="笔记编辑器">
      <div className={styles.editorToolbar} data-format-open={formatOpen}>
        <div className={styles.editorToolbarLeading}>
          {mode === "single" && <button type="button" className={styles.backButton} onClick={onBack} aria-label="返回笔记列表"><NovelNotesIcon name="back" /><span>笔记</span></button>}
          <label className={styles.categorySelect}>
            <span className={`${styles.categoryDot} ${styles[`dot_${categories.find((category) => category.id === draft.categoryId)?.color ?? "slate"}`]}`} />
            <span className="sr-only">笔记分类</span>
            <select value={draft.categoryId} onChange={(event) => onChange({ categoryId: event.target.value })}>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </label>
        </div>
        <div id="note-format-tools" hidden={!formatOpen} className={styles.noteFormatToolbarRow} aria-label="笔记格式工具栏">
          <NovelNoteFormatToolbar
            onFormat={applyFormat}
            onChooseImage={() => richEditorRef.current?.chooseImage()}
          />
        </div>
        <div className={styles.editorToolbarActions} data-editor-menu>
          <button type="button" className={styles.writingControl} onClick={() => setFormatOpen(open => !open)} aria-expanded={formatOpen} aria-controls="note-format-tools">格式</button>
          {mode !== "single" && <button type="button" className={styles.writingControl} onClick={onToggleFocus} aria-pressed={focusWriting}>{focusWriting ? "退出专注" : "专注写作"}</button>}
          <AppTooltip content={draft.pinned ? "取消置顶" : "置顶笔记"}><button type="button" className={draft.pinned ? styles.iconButtonActive : styles.iconButton} onClick={() => onChange({ pinned: !draft.pinned })} aria-label={draft.pinned ? "取消置顶" : "置顶笔记"} aria-pressed={draft.pinned} ><NovelNotesIcon name="pin" /></button></AppTooltip>
          <button type="button" className={styles.iconButton} onClick={() => setMenuOpen((current) => !current)} aria-label="更多笔记操作" aria-expanded={menuOpen}><NovelNotesIcon name="more" /></button>
          {menuOpen && (
            <div className={`${styles.popoverMenu} ${styles.editorPopoverMenu}`} role="menu">
              <button type="button" role="menuitem" onClick={focusTitle}><NovelNotesIcon name="pencil" />重命名</button>
              <button type="button" role="menuitem" disabled={copying} onClick={() => void copyNote()}><NovelNotesIcon name="note" />复制全文</button>
              <button type="button" role="menuitem" className={styles.dangerMenuItem} onClick={() => { setMenuOpen(false); onDelete(); }}><NovelNotesIcon name="trash" />删除笔记</button>
            </div>
          )}
        </div>
      </div>

      <div className={styles.editorDocument}>
        <div className={styles.editorDocumentInner} data-page-width={pageWidth}>
          <time className={styles.editorDate} dateTime={note.updatedAt}>{formatEditorTimestamp(note.updatedAt)}</time>
          <input
            ref={titleInputRef}
            className={styles.editorTitle}
            value={draft.title}
            onChange={(event) => onChange({ title: event.target.value })}
            onBlur={() => { if (!draft.title.trim()) onChange({ title: "" }); }}
            placeholder="无标题"
            maxLength={160}
            aria-label="笔记标题"
          />
          <NovelNoteRichTextEditor
            key={note.id}
            noteId={note.id}
            editorRef={richEditorRef}
            richContent={draft.richContent}
            noteTitle={draft.title}
            onChange={(value) => onChange(value)}
            onError={onError}
          />
        </div>
      </div>

      <footer className={styles.editorStatusBar}>
        <span className={`${styles.saveStatus} ${saveStatus === "error" ? styles.saveStatusError : ""}`} role="status" aria-live="polite">{statusText || (copiedNoteId === note.id ? "已复制全文" : "")}</span>
        <details ref={detailsRef} className={styles.writingDetails} onKeyDown={event => {
          if (event.key === "Escape" && detailsRef.current?.open) {
            event.preventDefault(); event.stopPropagation(); detailsRef.current.open = false;
            detailsRef.current.querySelector("summary")?.focus();
          }
        }}>
          <summary aria-label="篇幅与阅读设置">{characters.toLocaleString("zh-CN")} 字<span aria-hidden="true">⌃</span></summary>
          <div className={styles.writingDetailsCard} role="region" aria-label="篇幅与阅读设置">
            <h3>这篇笔记</h3>
            <dl><div><dt>文字</dt><dd>{characters.toLocaleString("zh-CN")}<small> 字</small></dd></div><div><dt>段落</dt><dd>{paragraphs}</dd></div><div><dt>预计阅读</dt><dd>{characters ? Math.max(1, Math.ceil(characters / 400)) : 0}<small> 分钟</small></dd></div></dl>
            <p>正文不计空白，阅读时间按每分钟 400 字估算。</p>
            <fieldset><legend>正文宽度</legend><div className={styles.pageWidthChoices}>{[["compact", "紧凑"], ["comfortable", "舒适"], ["wide", "宽松"]].map(([value, label]) => <button key={value} type="button" aria-pressed={pageWidth === value} onClick={() => changePageWidth(value)}><span data-width-sample={value} aria-hidden="true"><i /><i /><i /></span>{label}</button>)}</div></fieldset>
            <p>按你的阅读习惯调整，笔记内容和格式保持原样。</p>
          </div>
        </details>
      </footer>
    </section>
  );
}
