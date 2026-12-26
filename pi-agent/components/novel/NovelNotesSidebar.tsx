"use client";

import { useEffect, useMemo, useState } from "react";

import type { NoteCategoryColor, NovelNote, NovelNoteCategory } from "@/lib/novel/notes";

import { NovelNotesIcon } from "./NovelNotesIcon";
import styles from "./NovelNotesLibrary.module.css";

const COLOR_OPTIONS: NoteCategoryColor[] = ["amber", "sky", "rose", "violet", "mint", "slate"];

interface NovelNotesSidebarProps {
  categories: NovelNoteCategory[];
  notes: NovelNote[];
  selectedCategoryId: string;
  showCloseButton: boolean;
  onClose: () => void;
  onSelectCategory: (categoryId: string) => void;
  onAddCategory: (name: string, color: NoteCategoryColor) => Promise<boolean>;
  onRenameCategory: (category: NovelNoteCategory, name: string) => Promise<boolean>;
  onToggleCategoryPinned: (category: NovelNoteCategory) => void;
  onDeleteCategory: (category: NovelNoteCategory) => void;
}

export function NovelNotesSidebar({
  categories,
  notes,
  selectedCategoryId,
  showCloseButton,
  onClose,
  onSelectCategory,
  onAddCategory,
  onRenameCategory,
  onToggleCategoryPinned,
  onDeleteCategory,
}: NovelNotesSidebarProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameName, setRenameName] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [categoryColor, setCategoryColor] = useState<NoteCategoryColor>("slate");
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const note of notes) result.set(note.categoryId, (result.get(note.categoryId) ?? 0) + 1);
    return result;
  }, [notes]);
  const orderedCategories = useMemo(() => (
    [...categories].sort((left, right) => Number(right.pinned) - Number(left.pinned) || left.createdAt.localeCompare(right.createdAt))
  ), [categories]);

  useEffect(() => {
    if (!openMenuId) return;
    const closeMenu = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest("[data-category-menu]")) setOpenMenuId(null);
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, [openMenuId]);

  const beginRename = (category: NovelNoteCategory) => {
    setOpenMenuId(null);
    setRenamingId(category.id);
    setRenameName(category.name);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameName("");
  };

  return (
    <aside className={styles.categoryRail} aria-label="笔记分类">
      <div className={styles.railHeader}>
        <div>
          <h1>笔记库</h1>
          <span>{notes.length} 条笔记</span>
        </div>
        {showCloseButton && (
          <button type="button" className={styles.iconButton} onClick={onClose} aria-label="关闭分类">
            <NovelNotesIcon name="close" />
          </button>
        )}
      </div>

      <nav className={styles.categoryNavigation} aria-label="浏览笔记">
        <button type="button" className={`${styles.categoryButton} ${selectedCategoryId === "all" ? styles.categoryButtonActive : ""}`} onClick={() => onSelectCategory("all")}>
          <span className={styles.categoryGlyph}><NovelNotesIcon name="note" /></span>
          <span className={styles.categoryName}>所有笔记</span>
          <span className={styles.categoryCount}>{notes.length}</span>
        </button>
        <button type="button" className={`${styles.categoryButton} ${selectedCategoryId === "pinned" ? styles.categoryButtonActive : ""}`} onClick={() => onSelectCategory("pinned")}>
          <span className={styles.categoryGlyph}><NovelNotesIcon name="pin" /></span>
          <span className={styles.categoryName}>已置顶</span>
          <span className={styles.categoryCount}>{notes.filter((note) => note.pinned).length}</span>
        </button>
      </nav>

      <div className={styles.categorySectionHeader}>
        <span>我的分类</span>
        <button type="button" onClick={() => setShowCreateForm(true)} aria-label="新建分类"><NovelNotesIcon name="plus" /></button>
      </div>

      <div className={styles.categoryList}>
        {orderedCategories.map((category) => (
          <div className={styles.categoryRow} key={category.id} data-category-menu={category.id}>
            {renamingId === category.id ? (
              <form className={styles.inlineCategoryForm} onSubmit={async (event) => {
                event.preventDefault();
                if (await onRenameCategory(category, renameName)) cancelRename();
              }}>
                <label htmlFor={`rename-note-category-${category.id}`}>重命名分类</label>
                <input id={`rename-note-category-${category.id}`} value={renameName} onChange={(event) => setRenameName(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") cancelRename(); }} maxLength={40} autoFocus />
                <div className={styles.formActions}><button type="button" onClick={cancelRename}>取消</button><button type="submit" disabled={!renameName.trim()}>保存</button></div>
              </form>
            ) : (
              <>
                <button type="button" className={`${styles.categoryButton} ${selectedCategoryId === category.id ? styles.categoryButtonActive : ""}`} onClick={() => onSelectCategory(category.id)}>
                  <span className={`${styles.categoryDot} ${styles[`dot_${category.color}`]}`} />
                  <span className={styles.categoryName}>{category.name}</span>
                  {category.pinned && <span className={styles.categoryPinned} aria-label="分类已置顶"><NovelNotesIcon name="pin" /></span>}
                  <span className={styles.categoryCount}>{counts.get(category.id) ?? 0}</span>
                </button>
                <button type="button" className={styles.categoryMoreButton} aria-label={`管理${category.name}分类`} aria-expanded={openMenuId === category.id} onClick={() => setOpenMenuId((current) => current === category.id ? null : category.id)}><NovelNotesIcon name="more" /></button>
                {openMenuId === category.id && (
                  <div className={styles.popoverMenu} role="menu">
                    <button type="button" role="menuitem" onClick={() => beginRename(category)}><NovelNotesIcon name="pencil" />重命名分类</button>
                    <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); onToggleCategoryPinned(category); }}><NovelNotesIcon name="pin" />{category.pinned ? "取消置顶" : "置顶分类"}</button>
                    <button type="button" role="menuitem" className={styles.dangerMenuItem} onClick={() => { setOpenMenuId(null); onDeleteCategory(category); }}><NovelNotesIcon name="trash" />删除分类</button>
                  </div>
                )}
              </>
            )}
          </div>
        ))}
      </div>

      {showCreateForm ? (
        <form className={styles.createCategoryForm} onSubmit={async (event) => {
          event.preventDefault();
          if (await onAddCategory(categoryName, categoryColor)) {
            setCategoryName("");
            setShowCreateForm(false);
          }
        }}>
          <div className={styles.createCategoryTitle}><span>新建分类</span><button type="button" onClick={() => setShowCreateForm(false)} aria-label="取消新建分类"><NovelNotesIcon name="close" /></button></div>
          <input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="分类名称" aria-label="分类名称" maxLength={40} autoFocus />
          <div className={styles.colorPicker} aria-label="选择分类颜色">
            {COLOR_OPTIONS.map((color) => <button type="button" key={color} className={`${styles.colorChoice} ${styles[`dot_${color}`]} ${categoryColor === color ? styles.colorChoiceActive : ""}`} onClick={() => setCategoryColor(color)} aria-label={`选择${color}色`} aria-pressed={categoryColor === color} />)}
          </div>
          <button type="submit" className={styles.categorySubmit} disabled={!categoryName.trim()}>创建分类</button>
        </form>
      ) : (
        <button type="button" className={styles.addCategoryButton} onClick={() => setShowCreateForm(true)}><NovelNotesIcon name="plus" />新建分类</button>
      )}
    </aside>
  );
}
