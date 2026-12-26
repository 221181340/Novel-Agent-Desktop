"use client";
import { QuickPreview, libraryNavigation, type LibraryPreview } from "./LibraryTools";
import { novelNoteHtmlToPlainText } from "@/lib/novel/note-rich-text";
import { AppTooltip } from "../ui/AppTooltip";

import { useEffect, useMemo, useState } from "react";

import type { NovelNote, NovelNoteCategory } from "@/lib/novel/notes";

import { NovelNotesIcon } from "./NovelNotesIcon";
import { formatNoteUpdatedAt, groupNotesForList, noteExcerpt } from "./novel-notes-ui";
import styles from "./NovelNotesLibrary.module.css";

interface NovelNotesListProps {
  notes: NovelNote[];
  categories: NovelNoteCategory[];
  selectedCategoryId: string;
  selectedNoteId: string | null;
  query: string;
  loading: boolean;
  onSelectCategory: (categoryId: string) => void;
  onQueryChange: (query: string) => void;
  onOpenCategories: () => void;
  onCreateNote: () => void;
  onSelectNote: (noteId: string) => void;
  onRenameNote: (noteId: string) => void;
  onToggleNotePinned: (noteId: string) => void;
  onDeleteNote: (noteId: string) => void;
}

export function NovelNotesList({
  notes,
  categories,
  selectedCategoryId,
  selectedNoteId,
  query,
  loading,
  onSelectCategory,
  onQueryChange,
  onOpenCategories,
  onCreateNote,
  onSelectNote,
  onRenameNote,
  onToggleNotePinned,
  onDeleteNote,
}: NovelNotesListProps) {
  const [preview, setPreview] = useState<LibraryPreview | null>(null);
  const showPreview = (note: NovelNote) => setPreview({ id: note.id, title: note.title || "无标题", detail: "已保存笔记", load: async () => ({ text: novelNoteHtmlToPlainText(note.content), version: note.updatedAt }), open: () => onSelectNote(note.id) });
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const categoriesById = useMemo(() => new Map(categories.map((category) => [category.id, category])), [categories]);
  const groups = useMemo(() => groupNotesForList(notes), [notes]);
  const showCategory = selectedCategoryId === "all" || selectedCategoryId === "pinned" || Boolean(query.trim());

  useEffect(() => {
    if (!openMenuId) return;
    const closeMenu = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest("[data-note-menu]")) setOpenMenuId(null);
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, [openMenuId]);

  return (
    <section className={styles.noteListPanel} aria-label="笔记列表">
      <header className={styles.listToolbar}>
        <div className={styles.listTitleRow}>
          <div className={styles.listTitle}>
            <h2>笔记库</h2>
            <span>{notes.length} 条</span>
          </div>
          <AppTooltip content="新建笔记（Ctrl+N）"><button type="button" className={styles.createNoteButton} onClick={onCreateNote} aria-label="新建笔记" >
            <NovelNotesIcon name="plus" />
            <span>新建</span>
          </button></AppTooltip>
        </div>
        <label className={styles.searchBox}>
          <NovelNotesIcon name="search" />
          <span className="sr-only">搜索笔记</span>
          <input type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="搜索笔记" />
          {query && <button type="button" onClick={() => onQueryChange("")} aria-label="清空搜索"><NovelNotesIcon name="close" /></button>}
        </label>
        <div className={styles.categoryFilterRow}>
          <select aria-label="筛选笔记分类" value={selectedCategoryId} onChange={event => onSelectCategory(event.target.value)}>
            <option value="all">所有笔记</option><option value="pinned">已置顶</option>
            {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
          <button type="button" onClick={onOpenCategories} aria-label="管理笔记分类">管理分类</button>
        </div>
      </header>

      {loading ? (
        <div className={styles.noteSkeletons} aria-busy="true" aria-label="正在打开笔记库">
          {Array.from({ length: 5 }, (_, index) => <div key={index} className={styles.noteSkeleton}><span /><span /><span /></div>)}
        </div>
      ) : notes.length === 0 ? (
        <div className={styles.listEmpty} role="status">
          <span className={styles.emptyGlyph}><NovelNotesIcon name={query ? "search" : "note"} /></span>
          <strong>{query ? "没有匹配的笔记" : "这里还没有笔记"}</strong>
          <span>{query ? "换一个关键词，或清空搜索。" : "点击右上角的新建，写下第一句话。"}</span>
        </div>
      ) : (
        <div className={styles.noteItems} data-preview-list>
          {groups.map((group) => (
            <section className={styles.noteGroup} key={group.id} aria-labelledby={`note-group-${group.id}`}>
              <h3 id={`note-group-${group.id}`}>{group.label}</h3>
              {group.notes.map((note) => {
                const category = categoriesById.get(note.categoryId);
                const active = selectedNoteId === note.id;
                return (
                  <div className={`${styles.noteRow} ${active ? styles.noteRowActive : ""}`} key={note.id} data-note-menu={note.id}>
                    <button type="button" data-preview-target onKeyDown={event => libraryNavigation(event, () => showPreview(note))} className={styles.noteItem} onClick={() => onSelectNote(note.id)} onDoubleClick={() => onRenameNote(note.id)} aria-current={active ? "true" : undefined}>
                      <span className={styles.notePrimaryLine}>
                        <strong>{note.title || "无标题"}</strong>
                        <time dateTime={note.updatedAt}>{formatNoteUpdatedAt(note.updatedAt)}</time>
                      </span>
                      <span className={styles.noteExcerpt}>{noteExcerpt(note.content)}</span>
                      {showCategory && category && <span className={styles.noteCategory}><i className={`${styles.categoryDot} ${styles[`dot_${category.color}`]}`} />{category.name}</span>}
                      {note.pinned && <span className={styles.notePinned} aria-label="笔记已置顶"><NovelNotesIcon name="pin" /></span>}
                    </button>
                    <button type="button" className={styles.noteMoreButton} onClick={() => setOpenMenuId((current) => current === note.id ? null : note.id)} aria-label={`管理${note.title || "无标题"}`} aria-expanded={openMenuId === note.id}><NovelNotesIcon name="more" /></button>
                    {openMenuId === note.id && (
                      <div className={`${styles.popoverMenu} ${styles.notePopoverMenu}`} role="menu">
                        <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); onRenameNote(note.id); }}><NovelNotesIcon name="pencil" />重命名</button>
                        <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); onToggleNotePinned(note.id); }}><NovelNotesIcon name="pin" />{note.pinned ? "取消置顶" : "置顶笔记"}</button>
                        <button type="button" role="menuitem" className={styles.dangerMenuItem} onClick={() => { setOpenMenuId(null); onDeleteNote(note.id); }}><NovelNotesIcon name="trash" />删除笔记</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      )}
      {preview && <QuickPreview item={preview} onClose={() => setPreview(null)} />}
    </section>
  );
}
