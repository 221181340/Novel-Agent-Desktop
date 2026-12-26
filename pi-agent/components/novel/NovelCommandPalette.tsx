"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import { AppDialog } from "../ui/AppDialog";
import styles from "./NovelCommandPalette.module.css";
type Entry = { id: string; label: string; detail: string; href?: string; project?: { id: string; kind: string }; element?: HTMLElement };
const modules = [["long-fiction", "长篇小说"], ["short-fiction", "短篇小说"], ["short-continuation", "短篇续写"], ["short-imitation", "短篇仿写"], ["notes", "笔记库"], ["resource-library", "小说资源库"], ["book-analysis", "拆书分析"], ["hook-studio", "钩子工坊"], ["submission-guides", "投稿攻略"]];
export function NovelCommandPalette({ pageReady }: { pageReady: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return; e.preventDefault(); e.stopPropagation(); setOpen(v => !v); };
    const show = () => setOpen(true);
    window.addEventListener("keydown", key, true); window.addEventListener("novel-command-open", show);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("novel-command-open", show); };
  }, []);
  useEffect(() => {
    if (!open || !pageReady) return;
    const controller = new AbortController(); setLoading(true); setError("");
    const current: Entry[] = [...document.querySelectorAll<HTMLElement>('[data-novel-command]')].filter(n => !n.matches(':disabled')).map((element, index) => ({ id: `current-${index}`, label: element.dataset.novelCommand || "当前文档", detail: "当前作品", element }));
    setEntries(current);
    const get = async (url: string) => { const r = await fetch(url, { signal: controller.signal }); if (!r.ok) throw Error(); return r.json(); };
    void Promise.allSettled([get("/api/novel/projects"), get("/api/novel/short-continuation?pageSize=100"), get("/api/novel/short-imitation?pageSize=100"), get("/api/novel/notes")]).then(results => {
      if (controller.signal.aborted) return;
      const extra: Entry[] = [];
      if (results[0].status === "fulfilled") for (const p of results[0].value.projects ?? []) extra.push({ id: `project:${p.moduleType}:${p.projectId}`, label: String(p.title), detail: p.moduleType === "short-fiction" ? "短篇项目" : "长篇项目", project: { id: p.projectId, kind: p.moduleType } });
      for (const [index, kind] of [[1, "short-continuation"], [2, "short-imitation"]] as const) { const r = results[index]; if (r.status === "fulfilled") for (const t of r.value.tasks ?? []) extra.push({ id: `${kind}:${t.taskId}`, label: String(t.title), detail: kind === "short-continuation" ? "续写任务" : "仿写任务", href: `/novels?section=${kind}&task=${encodeURIComponent(t.taskId)}` }); }
      if (results[3].status === "fulfilled") for (const n of results[3].value.notes ?? []) extra.push({ id: `note:${n.id}`, label: String(n.title || "未命名笔记"), detail: "笔记", href: `/novels?section=notes&note=${encodeURIComponent(n.id)}` });
      setEntries([...current, ...extra]); setLoading(false);
      if (results.some(r => r.status === "rejected")) setError("部分目录暂时无法读取；已显示可用内容，可关闭后重试。");
    });
    return () => controller.abort();
  }, [open, pageReady]);
  const choice = useRef<AbortController | null>(null);
  useEffect(() => { if (!open) choice.current?.abort(); return () => choice.current?.abort(); }, [open]);
  const choose = async (entry: Entry) => {
    choice.current?.abort();
    const controller = new AbortController(); choice.current = controller;
    if (entry.element) { setOpen(false); requestAnimationFrame(() => entry.element?.click()); return; }
    if (entry.href) { setOpen(false); router.push(entry.href); return; }
    if (entry.project) {
      try {
        const r = await fetch(`/api/novel/projects/${encodeURIComponent(entry.project.id)}/conversations?moduleType=${entry.project.kind}`, { signal: controller.signal });
        const value = await r.json();
        if (controller.signal.aborted) return;
        if (!r.ok) throw Error();
        if (value.sessions?.[0]?.id) { setOpen(false); router.push(`/?session=${encodeURIComponent(value.sessions[0].id)}`); }
        else { setError("这个项目尚无写作会话。请从项目中心打开它；快捷查找不会自动创建会话。"); }
      } catch { if (controller.signal.aborted) return; setError("项目暂时无法打开，请从项目中心重试。"); }
    }
  };
  if (!open || !pageReady) return null;
  return <AppDialog title="快速打开" onClose={() => setOpen(false)} style={{ maxWidth: 680 }}>
    <Command className={styles.command} label="查找故事、章节、笔记与工作区">
      <Command.Input autoFocus placeholder="搜索故事、当前章节、笔记或功能…" aria-label="快速查找" />
      <p className={styles.hint}>↑ ↓ 选择 · Enter 打开 · Esc 返回；这里只导航，不触发生成或删除。</p>
      {error && <p role="status" className={styles.error}>{error}</p>}
      <Command.List>{loading && <p role="status" className={styles.hint}>正在读取目录…</p>}<Command.Empty>没有找到匹配项，试试故事名或功能名。</Command.Empty>
        <Command.Group heading="工作区">{modules.map(([id, label]) => <Command.Item key={id} value={`module ${label}`} onSelect={() => { setOpen(false); router.push(`/novels?section=${id}`); }}>{label}<span>打开模块</span></Command.Item>)}</Command.Group>
        <Command.Group heading="帮助"><Command.Item value="意见反馈 问题 建议 feedback" onSelect={() => { setOpen(false); requestAnimationFrame(() => window.dispatchEvent(new Event("novel-feedback-open"))); }}>意见反馈<span>提交问题或建议</span></Command.Item></Command.Group>
        <Command.Group heading="故事、笔记与当前文档">{entries.map(entry => <Command.Item key={entry.id} value={`${entry.id} ${entry.label} ${entry.detail}`} onSelect={() => void choose(entry)}>{entry.label}<span>{entry.detail}</span></Command.Item>)}</Command.Group>
      </Command.List>
    </Command>
  </AppDialog>;
}
