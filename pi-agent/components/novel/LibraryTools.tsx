"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AppDialog } from "../ui/AppDialog";
import { createDefaultLibraryView, DEFAULT_LIBRARY_VIEW, parseLibraryView, libraryKeyAction, type LibraryView } from "@/lib/novel/library-view";
import styles from "./StudioTools.module.css";
type ListPosition = { label: string; offset: number; scroll: number };
const positions = new Map<string, ListPosition>();
function listRoot(scope: string) { return [...document.querySelectorAll<HTMLElement>("[data-library-scope]")].find(n => n.dataset.libraryScope === scope); }
function scrollParent(node: HTMLElement) { let p = node.parentElement; while (p) { if (/(auto|scroll)/u.test(getComputedStyle(p).overflowY)) return p; p = p.parentElement; } return document.documentElement; }
function capturePosition(scope: string) {
  const root = listRoot(scope); if (!root) return;
  const parent = scrollParent(root), boundary = Math.max(0, parent.getBoundingClientRect().top);
  const first = [...root.querySelectorAll<HTMLElement>("[data-preview-target]")].find(n => n.getBoundingClientRect().bottom > boundary);
  if (first) positions.set(scope, { label: first.getAttribute("aria-label") || first.textContent || "", offset: first.getBoundingClientRect().top - boundary, scroll: parent.scrollTop });
}
function restorePosition(scope: string) {
  const root = listRoot(scope), position = positions.get(scope); if (!root || !position) return false;
  const parent = scrollParent(root), boundary = Math.max(0, parent.getBoundingClientRect().top);
  const target = [...root.querySelectorAll<HTMLElement>("[data-preview-target]")].find(n => (n.getAttribute("aria-label") || n.textContent) === position.label);
  if (target) parent.scrollTop += target.getBoundingClientRect().top - boundary - position.offset;
  else parent.scrollTop = position.scroll;
  return true;
}
export function useLibraryView(scope: string, defaultMode: LibraryView["mode"] = DEFAULT_LIBRARY_VIEW.mode) {
  const key = "novel-library-view:" + scope;
  const [view, setView] = useState<LibraryView>(() => createDefaultLibraryView(defaultMode));
  useEffect(() => {
    try {
      const stored = localStorage.getItem(key);
      setView(stored === null ? createDefaultLibraryView(defaultMode) : parseLibraryView(JSON.parse(stored)));
    } catch { setView(createDefaultLibraryView(defaultMode)); }
  }, [key, defaultMode]);
  useEffect(() => {
    const observer = new MutationObserver(() => { if (restorePosition(scope)) observer.disconnect(); });
    if (!restorePosition(scope)) observer.observe(document.body, { childList: true, subtree: true });
    const remember = () => capturePosition(scope);
    document.addEventListener("scroll", remember, true);
    return () => { observer.disconnect(); document.removeEventListener("scroll", remember, true); };
  }, [scope]);
  const update = (next: LibraryView) => { capturePosition(scope); requestAnimationFrame(() => requestAnimationFrame(() => restorePosition(scope))); const parsed = parseLibraryView(next); setView(parsed); try { localStorage.setItem(key, JSON.stringify(parsed)); } catch { /* The current window keeps the preference. */ } };
  return { view, update };
}
export function LibraryViewControls({ view, update, query, setQuery, statuses, hideFilters = false }: { view: LibraryView; update: (v: LibraryView) => void; query: string; setQuery: (q: string) => void; statuses: Array<[string, string]>; hideFilters?: boolean }) {
  const [name, setName] = useState("");
  const [savingView, setSavingView] = useState(false);
  return <div className={styles.libraryControls} aria-label="列表视图与筛选">
    <div role="group" aria-label="显示方式">{(["list", "cards"] as const).map(mode => <button type="button" key={mode} aria-pressed={view.mode === mode} onClick={() => update({ ...view, mode })}>{mode === "list" ? "列表" : "卡片"}</button>)}</div>
    {!hideFilters && <><label>状态 <select value={view.status} onChange={e => update({ ...view, status: e.target.value })}><option value="all">全部</option>{statuses.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    <label>排序 <select value={view.sort} onChange={e => update({ ...view, sort: e.target.value as LibraryView["sort"] })}><option value="updated">最近更新</option><option value="title">名称</option></select></label></>}
    <button type="button" onClick={() => setSavingView(v => !v)}>保存筛选视图</button>
    {view.saved.length > 0 && <label>已存视图 <select value="" onChange={e => { const saved = view.saved[Number(e.target.value)]; if (saved) { update({ ...view, status: saved.status, sort: saved.sort }); setQuery(saved.query); } }}><option value="">选择筛选视图</option>{view.saved.map((saved, index) => <option key={index} value={index}>{saved.name}</option>)}</select></label>}
    {savingView && <form onSubmit={e => { e.preventDefault(); if (!name.trim()) return; update({ ...view, saved: [...view.saved.filter(s => s.name !== name.trim()), { name: name.trim(), query, status: view.status, sort: view.sort }].slice(-12) }); setName(""); setSavingView(false); }}><input aria-label="筛选视图名称" maxLength={40} value={name} onChange={e => setName(e.target.value)} placeholder="例如：正在写的故事" /><button type="submit" disabled={!name.trim()}>保存视图</button><button type="button" onClick={() => setSavingView(false)}>取消</button></form>}
  </div>;
}
export interface LibraryPreview { id: string; title: string; detail: string; load?: () => Promise<{ text: string; version: string }>; open: () => void }
export function QuickPreview({ item, onClose }: { item: LibraryPreview; onClose: () => void }) {
  const [data, setData] = useState<{ text: string; version: string } | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const loader = useRef(item.load); loader.current = item.load;
  useEffect(() => {
    let active = true; setData(null); setError("");
    if (loader.current) void loader.current().then(value => { if (active) setData(value); }).catch(() => { if (active) setError("预览暂时无法读取；可以重试或关闭返回列表。"); });
    else setData({ text: item.detail, version: "项目目录快照" });
    return () => { active = false; };
  }, [item.id, item.detail, retry]);
  return <AppDialog title="快速预览" onClose={onClose} style={{ maxWidth: 880 }}><header className={styles.dialogHeader}><div><h2>{item.title}</h2><p>{item.detail}</p></div><button type="button" aria-label="关闭快速预览" onClick={onClose}>×</button></header><div className={styles.body}>{error ? <p role="alert" className={styles.error}>{error}<button type="button" onClick={() => setRetry(v => v + 1)}>重试预览</button></p> : data ? <><p className={styles.hint}>{data.version} · 只读预览</p><article className={styles.reference}>{data.text || "目前还没有可预览的正文。"}</article></> : <p role="status">正在读取预览…</p>}</div><footer className={styles.dialogFooter}><button type="button" onClick={onClose}>返回列表</button><button type="button" className={styles.primary} onClick={() => { onClose(); item.open(); }}>打开工作区</button></footer></AppDialog>;
}
export function libraryNavigation(event: KeyboardEvent<HTMLElement>, preview: () => void) {
  const target = event.target as HTMLElement;
  if (target !== event.currentTarget) return;
  const action = libraryKeyAction(event.nativeEvent, target.isContentEditable || target.matches("input,textarea,select"));
  if (!action) return;
  event.preventDefault(); event.stopPropagation();
  if (action === "preview") { preview(); return; }
  const container = target.closest("[data-preview-list]");
  const items = [...(container?.querySelectorAll<HTMLButtonElement>("[data-preview-target]:not(:disabled)") ?? [])];
  const visibleItems = items.filter(n => n.getClientRects().length > 0 && n.offsetWidth > 0);
  const current = visibleItems.indexOf(target as HTMLButtonElement);
  const next = action === "first" ? 0 : action === "last" ? visibleItems.length - 1 : Math.max(0, Math.min(visibleItems.length - 1, current + (action === "next" ? 1 : -1)));
  visibleItems[next]?.focus();
}
