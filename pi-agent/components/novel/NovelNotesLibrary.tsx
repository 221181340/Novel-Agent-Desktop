"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";

import { createInFlightRequestDeduper } from "@/lib/client-request-deduper";
import { AppDialog } from "../ui/AppDialog";
import type { NoteCategoryColor, NovelNote, NovelNoteCategory, NovelNotesStore } from "@/lib/novel/notes";

import { NovelNoteEditor } from "./NovelNoteEditor";
import { NovelNotesIcon } from "./NovelNotesIcon";
import { NovelNotesList } from "./NovelNotesList";
import { NovelNotesPaneResizer } from "./NovelNotesPaneResizer";
import { NovelNotesSidebar } from "./NovelNotesSidebar";
import { queueSerializedNoteSave, resolveNotesViewportMode, type NoteDraft, type NotesMobileView, type NotesViewportMode } from "./novel-notes-ui";
import styles from "./NovelNotesLibrary.module.css";

const dedupeNotesRequest = createInFlightRequestDeduper();
const EMPTY_STORE: NovelNotesStore = { schemaVersion: 1, categories: [], notes: [] };
const LIST_WIDTH_KEY = "pi-agent.notes.list-width";

function noteToDraft(note: NovelNote): NoteDraft {
  return { title: note.title, content: note.content, richContent: note.richContent, categoryId: note.categoryId, pinned: note.pinned };
}

function matchesCategory(note: NovelNote, categoryId: string): boolean {
  if (categoryId === "all") return true;
  if (categoryId === "pinned") return note.pinned;
  return note.categoryId === categoryId;
}

export function NovelNotesLibrary() {
  const [store, setStore] = useState<NovelNotesStore>(EMPTY_STORE);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState("all");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"saved" | "dirty" | "error">("saved");
  const [showSaved, setShowSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewportMode, setViewportMode] = useState<NotesViewportMode>("desktop");
  const [mobileView, setMobileView] = useState<NotesMobileView>("notes");
  const [categoryDrawerOpen, setCategoryDrawerOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NovelNote | null>(null);
  const [listWidth, setListWidth] = useState(280);
  const [focusWriting, setFocusWriting] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const selectedNoteIdRef = useRef<string | null>(null);
  const viewportModeRef = useRef<NotesViewportMode>("desktop");
  const loadedDraftIdRef = useRef<string | null>(null);
  const focusTitleAfterOpenRef = useRef(false);
  const draftRef = useRef<NoteDraft | null>(null);
  const pendingSaveRef = useRef<{ noteId: string; draft: NoteDraft } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveCountRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const loadNotes = useCallback(async () => {
    setLoading(true);
    try {
      const body = await dedupeNotesRequest("notes", async () => {
        const response = await fetch("/api/novel/notes", { cache: "no-store" });
        const result = await response.json() as NovelNotesStore & { error?: { message?: string } };
        if (!response.ok) throw new Error(result.error?.message || `HTTP ${response.status}`);
        return result;
      });
      const nextSelectedId = selectedNoteIdRef.current && body.notes.some((note) => note.id === selectedNoteIdRef.current)
        ? selectedNoteIdRef.current
        : body.notes[0]?.id ?? null;
      setStore(body);
      loadedDraftIdRef.current = null;
      selectedNoteIdRef.current = nextSelectedId;
      setSelectedNoteId(nextSelectedId);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "笔记库暂时无法读取");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadNotes(); }, [loadNotes]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const updateMode = (width: number) => {
      const nextMode = resolveNotesViewportMode(width);
      if (nextMode === viewportModeRef.current) return;
      viewportModeRef.current = nextMode;
      setViewportMode(nextMode);
      setCategoryDrawerOpen(false);
      if (nextMode === "single") setMobileView(selectedNoteIdRef.current ? "editor" : "notes");
    };
    const observer = new ResizeObserver((entries) => updateMode(entries[0]?.contentRect.width ?? root.clientWidth));
    updateMode(root.clientWidth);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const storedListWidth = Number.parseInt(window.localStorage.getItem(LIST_WIDTH_KEY) ?? "", 10);
    if (Number.isFinite(storedListWidth)) setListWidth(Math.min(340, Math.max(240, storedListWidth)));
  }, []);

  const selectedNote = store.notes.find((note) => note.id === selectedNoteId) ?? null;
  useEffect(() => {
    if (loadedDraftIdRef.current === selectedNoteId) return;
    if (!selectedNote) {
      loadedDraftIdRef.current = null;
      draftRef.current = null;
      setDraft(null);
      return;
    }
    const nextDraft = noteToDraft(selectedNote);
    loadedDraftIdRef.current = selectedNote.id;
    draftRef.current = nextDraft;
    setDraft(nextDraft);
    setSaveStatus("saved");
    setShowSaved(false);
  }, [selectedNote, selectedNoteId]);

  useEffect(() => {
    if (!draft || !focusTitleAfterOpenRef.current) return;
    focusTitleAfterOpenRef.current = false;
    window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
  }, [draft]);

  const persistDraft = useCallback((nextDraft: NoteDraft, noteId: string) => {
    inFlightSaveCountRef.current += 1;
    setSaving(true);
    const queuedSave = queueSerializedNoteSave(saveQueueRef.current, async () => {
      try {
        const response = await fetch(`/api/novel/notes/${encodeURIComponent(noteId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(nextDraft),
          keepalive: true,
        });
        const body = await response.json() as { note?: NovelNote; error?: { message?: string } };
        if (!response.ok || !body.note) throw new Error(body.error?.message || `HTTP ${response.status}`);
        setStore((current) => ({ ...current, notes: current.notes.map((note) => note.id === body.note?.id ? body.note : note) }));
        if (selectedNoteIdRef.current === noteId && draftRef.current === nextDraft && pendingSaveRef.current?.noteId !== noteId) {
          setSaveStatus("saved");
          setShowSaved(true);
          if (savedFeedbackTimerRef.current) clearTimeout(savedFeedbackTimerRef.current);
          savedFeedbackTimerRef.current = setTimeout(() => setShowSaved(false), 1500);
        }
        setError(null);
      } catch (saveError) {
        if (selectedNoteIdRef.current === noteId && draftRef.current === nextDraft) setSaveStatus("error");
        setError(saveError instanceof Error ? saveError.message : "笔记暂时无法保存");
      } finally {
        inFlightSaveCountRef.current -= 1;
        if (inFlightSaveCountRef.current === 0) setSaving(false);
      }
    });
    saveQueueRef.current = queuedSave;
    return queuedSave;
  }, []);

  const flushPendingDraft = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) void persistDraft(pending.draft, pending.noteId);
  }, [persistDraft]);

  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") flushPendingDraft();
    };
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      document.removeEventListener("visibilitychange", flushWhenHidden);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (savedFeedbackTimerRef.current) clearTimeout(savedFeedbackTimerRef.current);
      const pending = pendingSaveRef.current;
      if (pending) {
        void fetch(`/api/novel/notes/${encodeURIComponent(pending.noteId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pending.draft),
          keepalive: true,
        });
      }
    };
  }, [flushPendingDraft]);

  const updateDraft = useCallback((patch: Partial<NoteDraft>) => {
    const current = draftRef.current;
    const noteId = selectedNoteIdRef.current;
    if (!current || !noteId) return;
    const nextDraft = { ...current, ...patch };
    draftRef.current = nextDraft;
    pendingSaveRef.current = { noteId, draft: nextDraft };
    setDraft(nextDraft);
    setSaveStatus("dirty");
    setShowSaved(false);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushPendingDraft, 650);
  }, [flushPendingDraft]);

  const openNote = useCallback((noteId: string, options?: { focusTitle?: boolean; navigate?: boolean }) => {
    flushPendingDraft();
    loadedDraftIdRef.current = null;
    selectedNoteIdRef.current = noteId;
    focusTitleAfterOpenRef.current = options?.focusTitle === true;
    setSelectedNoteId(noteId);
    if (viewportModeRef.current === "single" && options?.navigate !== false) setMobileView("editor");
  }, [flushPendingDraft]);

  const requestedNote = useSearchParams().get("note");
  const appliedRequestedNote = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedNote || appliedRequestedNote.current === requestedNote || !store.notes.some(note => note.id === requestedNote)) return;
    appliedRequestedNote.current = requestedNote;
    setSelectedCategoryId("all"); setQuery(""); openNote(requestedNote);
  }, [requestedNote, store.notes, openNote]);

  const filteredNotes = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    return store.notes
      .filter((note) => matchesCategory(note, selectedCategoryId))
      .filter((note) => !normalizedQuery || `${note.title} ${note.content}`.toLocaleLowerCase("zh-CN").includes(normalizedQuery))
      .sort((left, right) => Number(right.pinned) - Number(left.pinned) || right.updatedAt.localeCompare(left.updatedAt));
  }, [query, selectedCategoryId, store.notes]);

  const selectCategory = useCallback((categoryId: string) => {
    flushPendingDraft();
    setSelectedCategoryId(categoryId);
    setCategoryDrawerOpen(false);
    setMobileView("notes");
    const visibleNotes = store.notes
      .filter((note) => matchesCategory(note, categoryId))
      .sort((left, right) => Number(right.pinned) - Number(left.pinned) || right.updatedAt.localeCompare(left.updatedAt));
    if (!selectedNoteIdRef.current || !visibleNotes.some((note) => note.id === selectedNoteIdRef.current)) {
      const nextId = visibleNotes[0]?.id ?? null;
      loadedDraftIdRef.current = null;
      selectedNoteIdRef.current = nextId;
      setSelectedNoteId(nextId);
    }
  }, [flushPendingDraft, store.notes]);

  const createNote = useCallback(async () => {
    const categoryId = selectedCategoryId !== "all" && selectedCategoryId !== "pinned" ? selectedCategoryId : store.categories[0]?.id;
    if (!categoryId) return;
    flushPendingDraft();
    try {
      const response = await fetch("/api/novel/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "", richContent: "", categoryId }),
      });
      const body = await response.json() as { note?: NovelNote; error?: { message?: string } };
      if (!response.ok || !body.note) throw new Error(body.error?.message || `HTTP ${response.status}`);
      const nextDraft = noteToDraft(body.note);
      setStore((current) => ({ ...current, notes: [body.note as NovelNote, ...current.notes] }));
      if (selectedCategoryId === "pinned") setSelectedCategoryId("all");
      loadedDraftIdRef.current = body.note.id;
      selectedNoteIdRef.current = body.note.id;
      draftRef.current = nextDraft;
      focusTitleAfterOpenRef.current = true;
      setSelectedNoteId(body.note.id);
      setDraft(nextDraft);
      setMobileView("editor");
      setError(null);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "新建笔记失败");
    }
  }, [flushPendingDraft, selectedCategoryId, store.categories]);

  const deleteNote = useCallback(async (noteId: string) => {
    const note = store.notes.find((item) => item.id === noteId);
    if (!note) return;
    if (pendingSaveRef.current?.noteId === noteId) {
      pendingSaveRef.current = null;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      const response = await fetch(`/api/novel/notes/${encodeURIComponent(noteId)}`, { method: "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const remaining = store.notes.filter((item) => item.id !== noteId);
      setStore((current) => ({ ...current, notes: current.notes.filter((item) => item.id !== noteId) }));
      if (selectedNoteIdRef.current === noteId) {
        const nextId = remaining.find((item) => matchesCategory(item, selectedCategoryId))?.id ?? remaining[0]?.id ?? null;
        loadedDraftIdRef.current = null;
        selectedNoteIdRef.current = nextId;
        setSelectedNoteId(nextId);
        if (viewportModeRef.current === "single") setMobileView("notes");
      }
      setError(null);
    } catch {
      setError("笔记暂时无法删除");
    }
  }, [selectedCategoryId, store.notes]);

  const requestDeleteNote = useCallback((noteId: string) => {
    const note = store.notes.find((item) => item.id === noteId);
    if (note) setDeleteTarget(note);
  }, [store.notes]);

  const confirmDeleteNote = useCallback(() => {
    const noteId = deleteTarget?.id;
    setDeleteTarget(null);
    if (noteId) void deleteNote(noteId);
  }, [deleteNote, deleteTarget]);

  const toggleNotePinned = useCallback(async (noteId: string) => {
    const note = store.notes.find((item) => item.id === noteId);
    if (!note) return;
    if (selectedNoteIdRef.current === noteId) {
      updateDraft({ pinned: !note.pinned });
      flushPendingDraft();
      return;
    }
    try {
      const response = await fetch(`/api/novel/notes/${encodeURIComponent(noteId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: !note.pinned }),
      });
      const body = await response.json() as { note?: NovelNote; error?: { message?: string } };
      if (!response.ok || !body.note) throw new Error(body.error?.message || `HTTP ${response.status}`);
      setStore((current) => ({ ...current, notes: current.notes.map((item) => item.id === body.note?.id ? body.note : item) }));
    } catch (pinError) {
      setError(pinError instanceof Error ? pinError.message : "笔记暂时无法更新");
    }
  }, [flushPendingDraft, store.notes, updateDraft]);

  const addCategory = useCallback(async (name: string, color: NoteCategoryColor): Promise<boolean> => {
    if (!name.trim()) return false;
    try {
      const response = await fetch("/api/novel/notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "category", name, color }) });
      const body = await response.json() as { category?: NovelNoteCategory; error?: { message?: string } };
      if (!response.ok || !body.category) throw new Error(body.error?.message || `HTTP ${response.status}`);
      setStore((current) => ({ ...current, categories: [...current.categories, body.category as NovelNoteCategory] }));
      setError(null);
      return true;
    } catch (categoryError) {
      setError(categoryError instanceof Error ? categoryError.message : "分类创建失败");
      return false;
    }
  }, []);

  const renameCategory = useCallback(async (category: NovelNoteCategory, name: string): Promise<boolean> => {
    const normalizedName = name.trim();
    if (!normalizedName) return false;
    if (normalizedName === category.name) return true;
    try {
      const response = await fetch(`/api/novel/notes/categories/${encodeURIComponent(category.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: normalizedName }) });
      const body = await response.json() as { category?: NovelNoteCategory; error?: { message?: string } };
      if (!response.ok || !body.category) throw new Error(body.error?.message || `HTTP ${response.status}`);
      setStore((current) => ({ ...current, categories: current.categories.map((item) => item.id === body.category?.id ? body.category : item) }));
      setError(null);
      return true;
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : "分类暂时无法重命名");
      return false;
    }
  }, []);

  const toggleCategoryPinned = useCallback(async (category: NovelNoteCategory) => {
    try {
      const response = await fetch(`/api/novel/notes/categories/${encodeURIComponent(category.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pinned: !category.pinned }) });
      const body = await response.json() as { category?: NovelNoteCategory; error?: { message?: string } };
      if (!response.ok || !body.category) throw new Error(body.error?.message || `HTTP ${response.status}`);
      setStore((current) => ({ ...current, categories: current.categories.map((item) => item.id === body.category?.id ? body.category : item) }));
      setError(null);
    } catch (pinError) {
      setError(pinError instanceof Error ? pinError.message : "分类暂时无法更新");
    }
  }, []);

  const deleteCategory = useCallback(async (category: NovelNoteCategory) => {
    if (!window.confirm(`确定删除“${category.name}”分类吗？其中的笔记会移到其他分类。`)) return;
    const fallback = store.categories.find((item) => item.id !== category.id);
    if (!fallback) return;
    try {
      const response = await fetch(`/api/novel/notes/categories/${encodeURIComponent(category.id)}`, { method: "DELETE" });
      const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message || `HTTP ${response.status}`);
      setStore((current) => ({
        ...current,
        categories: current.categories.filter((item) => item.id !== category.id),
        notes: current.notes.map((note) => note.categoryId === category.id ? { ...note, categoryId: fallback.id } : note),
      }));
      if (selectedCategoryId === category.id) selectCategory("all");
      if (draftRef.current?.categoryId === category.id) updateDraft({ categoryId: fallback.id });
      setError(null);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "分类暂时无法删除");
    }
  }, [selectCategory, selectedCategoryId, store.categories, updateDraft]);

  const focusNoteTitle = useCallback((noteId = selectedNoteIdRef.current) => {
    if (!noteId) return;
    if (noteId === selectedNoteIdRef.current) {
      if (viewportModeRef.current === "single") setMobileView("editor");
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          titleInputRef.current?.focus();
          titleInputRef.current?.select();
        });
      });
      return;
    }
    openNote(noteId, { focusTitle: true, navigate: true });
  }, [openNote]);

  const handleKeyboardShortcut = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === "n") {
      event.preventDefault();
      void createNote();
    } else if (event.key === "F2" && selectedNoteIdRef.current) {
      event.preventDefault();
      focusNoteTitle();
    } else if (event.key === "Escape" && focusWriting && !event.nativeEvent.isComposing && !document.querySelector('[role="dialog"]')) {
      setFocusWriting(false);
    }
  };

  const workspaceStyle = {
    "--notes-list-width": `${listWidth}px`,
  } as CSSProperties;

  return (
    <div className={styles.page} ref={rootRef} onKeyDown={handleKeyboardShortcut} data-notes-workspace>
      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void loadNotes()}>重试</button>
          <button type="button" onClick={() => setError(null)} aria-label="关闭错误提示"><NovelNotesIcon name="close" /></button>
        </div>
      )}
      {categoryDrawerOpen && <AppDialog title="管理笔记分类" onClose={() => setCategoryDrawerOpen(false)} returnFocusSelector='button[aria-label="管理笔记分类"]' className={`${styles.page} ${styles.categoryDialog}`}>
        <NovelNotesSidebar
          categories={store.categories}
          notes={store.notes}
          selectedCategoryId={selectedCategoryId}
          showCloseButton
          onClose={() => setCategoryDrawerOpen(false)}
          onSelectCategory={selectCategory}
          onAddCategory={addCategory}
          onRenameCategory={renameCategory}
          onToggleCategoryPinned={(category) => void toggleCategoryPinned(category)}
          onDeleteCategory={(category) => void deleteCategory(category)}
        />
      </AppDialog>}
      {deleteTarget && <AppDialog title="删除笔记" onClose={() => setDeleteTarget(null)} className={styles.deleteDialog}>
        <div className={styles.deleteDialogBody}>
          <div className={styles.deleteDialogIcon} aria-hidden="true"><NovelNotesIcon name="trash" /></div>
          <div className={styles.deleteDialogCopy}>
            <h2>删除这条笔记？</h2>
            <p>“{deleteTarget.title || "无标题"}”将从笔记库中移除，删除后无法恢复。</p>
          </div>
        </div>
        <div className={styles.deleteDialogActions}>
          <button type="button" className={styles.deleteDialogCancel} onClick={() => setDeleteTarget(null)}>取消</button>
          <button type="button" className={styles.deleteDialogConfirm} onClick={confirmDeleteNote}>删除笔记</button>
        </div>
      </AppDialog>}
      <div className={styles.workspace} style={workspaceStyle} data-mode={viewportMode} data-mobile-view={mobileView} data-focus-writing={focusWriting}>
        <NovelNotesList
          notes={filteredNotes}
          categories={store.categories}
          selectedCategoryId={selectedCategoryId}
          selectedNoteId={selectedNoteId}
          query={query}
          loading={loading}
          onQueryChange={setQuery}
          onSelectCategory={selectCategory}
          onOpenCategories={() => setCategoryDrawerOpen(true)}
          onCreateNote={() => void createNote()}
          onSelectNote={(noteId) => openNote(noteId, { navigate: true })}
          onRenameNote={(noteId) => focusNoteTitle(noteId)}
          onToggleNotePinned={(noteId) => void toggleNotePinned(noteId)}
          onDeleteNote={requestDeleteNote}
        />
        <NovelNotesPaneResizer className={styles.listResizer} label="调整笔记列表宽度" value={listWidth} minimum={240} maximum={340} onChange={setListWidth} onCommit={(value) => window.localStorage.setItem(LIST_WIDTH_KEY, String(value))} />
        <NovelNoteEditor
          note={selectedNote}
          draft={draft}
          categories={store.categories}
          mode={viewportMode}
          focusWriting={focusWriting}
          onToggleFocus={() => setFocusWriting(focused => !focused)}
          saving={saving}
          saveStatus={saveStatus}
          showSaved={showSaved}
          titleInputRef={titleInputRef}
          onBack={() => { setFocusWriting(false); setMobileView("notes"); }}
          onChange={updateDraft}
          onError={setError}
          onDelete={() => { if (selectedNoteIdRef.current) requestDeleteNote(selectedNoteIdRef.current); }}
        />
      </div>
    </div>
  );
}
