"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppDialog } from "../ui/AppDialog";
import { studioQuery, locateStudioAnnotation, type StudioScope, type StudioState, type StudioData } from "@/lib/novel/studio-types";
import { textVersion } from "@/lib/novel/studio-reading";
import { paragraphProvenance, PROVENANCE_LABELS } from "@/lib/novel/provenance";
import { StudioStructure } from "./StudioStructure";
import { StudioVersions } from "./StudioVersions";
import { quoteRange } from "./studio-anchors";
import styles from "./StudioTools.module.css";

export interface StudioCard { id: string; title: string; text?: string; version?: string; load?: () => Promise<{ text: string; version: string }> }
interface Props {
  scope: StudioScope; documentId: string; title: string; text: string; version?: string; provenance?: unknown;
  onRevision?: (selection: string) => void; cards?: StudioCard[]; children: ReactNode; disabled?: boolean; onRestored?: (result?: { absolutePath?: string }) => Promise<void>;
}
type Reference = { title: string; text: string; version: string };
const pinnedReferences = new Map<string, Reference>();
type Panel = "cards" | "clips" | "annotations" | "structure" | "versions" | "origin";
const labels: Record<Panel, string> = { cards: "资料与对照", clips: "灵感托盘", annotations: "纸边批注", structure: "结构草案", versions: "保存版本", origin: "文字来源" };
export async function studioResponse(response: Response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || "读取失败，请稍后重试");
  return body;
}

/** Attached metadata never mutates the manuscript or silently enters an AI prompt. */
export function AuthorStudio({ scope, documentId, title, text, version: savedVersion, provenance, cards = [], children, disabled, onRestored, onRevision }: Props) {
  const query = studioQuery(scope);
  const root = useRef<HTMLDivElement>(null);
  const contentRoot = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [state, setState] = useState<StudioState | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selection, setSelection] = useState("");
  const [note, setNote] = useState("");
  const [version, setVersion] = useState("");
  const [reference, updateReference] = useState<Reference | null>(() => pinnedReferences.get(query) ?? null);
  const setReference = (value: Reference | null) => { updateReference(value); if (value) pinnedReferences.set(query, value); else pinnedReferences.delete(query); };
  const [narrow, setNarrow] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [clipOrigin, setClipOrigin] = useState<"quote" | "author" | "unknown">("unknown");
  const [activeAnnotation, setActiveAnnotation] = useState("");
  const [markers, setMarkers] = useState<Array<{ id: string; top: number; index: number }>>([]);
  useEffect(() => {
    const element = root.current; if (!element) return;
    const observer = new ResizeObserver(() => setNarrow(element.clientWidth < 850));
    observer.observe(element); return () => observer.disconnect();
  }, []);
  const [preview, setPreview] = useState<typeof reference>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewRequest = useRef(0);
  const saveInFlight = useRef(false);
  const [discard, setDiscard] = useState(false);
  const [reloadPending, setReloadPending] = useState(false);
  const [structureDirty, setStructureDirty] = useState(false);
  useEffect(() => {
    let active = true; setVersion(""); setSelection("");
    const timer = setTimeout(() => { void textVersion(text).then(hash => { if (active) setVersion((savedVersion ? savedVersion + ":" : "") + hash); }).catch(() => { if (active) setError("无法绑定正文版本，请重新打开后再添加批注"); }); }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [text, savedVersion]);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try { const result = await studioResponse(await fetch("/api/novel/studio?" + query, { signal, cache: "no-store" })); if (!signal?.aborted) setState(result.state); }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "资料读取失败"); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [query]);
  useEffect(() => { const c = new AbortController(); setState(null); void load(c.signal); return () => c.abort(); }, [load]);
  useEffect(() => {
    const changed = () => {
      const value = window.getSelection();
      if (!value || value.isCollapsed || !contentRoot.current?.contains(value.anchorNode) || !contentRoot.current.contains(value.focusNode)) return;
      const selected = value.toString();
      if (selected.trim()) setSelection(selected);
    };
    document.addEventListener("selectionchange", changed);
    return () => document.removeEventListener("selectionchange", changed);
  }, []);
  const save = async (data: StudioData): Promise<boolean> => {
    if (!state || saveInFlight.current || disabled) return false;
    saveInFlight.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const result = await studioResponse(await fetch("/api/novel/studio?" + query, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedRevision: state.revision, data }) }));
      setState(result.state); setNotice("已保存到当前作品"); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "保存失败，输入仍保留"); return false; }
    finally { saveInFlight.current = false; setBusy(false); }
  };
  const data = (): StudioData => ({ clips: state?.clips ?? [], annotations: state?.annotations ?? [], nodes: state?.nodes ?? [], edges: state?.edges ?? [], order: state?.order ?? [] });
  const addClip = async () => {
    if (!selection.trim() || selection.length > 12000 || !version) return;
    const next = data();
    next.clips = [...next.clips, { id: crypto.randomUUID(), title: selection.trim().slice(0, 36), text: selection, sourceLabel: title, origin: clipOrigin, documentId, version, createdAt: new Date().toISOString() }];
    if (await save(next)) { setSelection(""); setPanel("clips"); }
  };
  const addAnnotation = async () => {
    if (!note.trim() || !selection.trim() || selection.length > 6000 || !version) return;
    const next = data();
    next.annotations = [...next.annotations, { id: crypto.randomUUID(), documentId, version, quote: selection, note: note.trim(), createdAt: new Date().toISOString() }];
    if (await save(next)) { setNote(""); setSelection(""); }
  };
  const openCard = async (card: StudioCard) => {
    const request = ++previewRequest.current; setPreviewBusy(true); setError(""); setPreview(null);
    try {
      const value = card.load ? await card.load() : { text: card.text ?? "", version: card.version ?? "未标注版本" };
      if (request === previewRequest.current) setPreview({ title: card.title, ...value });
    } catch { if (request === previewRequest.current) setError("资料暂时无法读取，请重试"); }
    finally { if (request === previewRequest.current) setPreviewBusy(false); }
  };
  const close = () => { if (busy) return; if (note.trim() || structureDirty) { setDiscard(true); return; } setPanel(null); };
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); setNotice("已复制"); } catch { setError("复制未完成，可以选中文字后按 Ctrl+C"); } };
  const annotations = state?.annotations.filter(a => a.documentId === documentId) ?? [];
  useEffect(() => {
    const element = contentRoot.current; if (!element) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = element.getBoundingClientRect().top;
        setMarkers((state?.annotations ?? []).filter(a => a.documentId === documentId).flatMap((a, index) => {
          if (locateStudioAnnotation(text, version, a).status !== "attached") return [];
          const range = quoteRange(element, a.quote.trim());
          return range ? [{ id: a.id, index, top: range.getBoundingClientRect().top - top }] : [];
        }));
      });
    };
    measure(); const observer = new ResizeObserver(measure); observer.observe(element);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [state, documentId, text, version, reference, narrow]);
  const locate = (id: string) => {
    const annotation = annotations.find(a => a.id === id);
    if (!annotation || !contentRoot.current || locateStudioAnnotation(text, version, annotation).status !== "attached") return;
    const range = quoteRange(contentRoot.current, annotation.quote.trim());
    if (!range) { setError("当前排版无法唯一定位这段引文，请对照原文核对。"); return; }
    setPanel(null); setActiveAnnotation(id);
    requestAnimationFrame(() => {
      range.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "instant" });
      root.current?.querySelector<HTMLButtonElement>('[data-annotation-id="' + id + '"]')?.focus({ preventScroll: true });
    });
  };
  return <section ref={root} className={styles.studio} aria-label="作者工作台工具">
    <details className={styles.studioMenu}><summary>资料与审稿工具</summary><div className={styles.toolbar}>
      {(Object.keys(labels) as Panel[]).map(id => <button key={id} type="button" aria-haspopup="dialog" onClick={() => { setPanel(id); setError(""); }}>{labels[id]}{id === "annotations" && annotations.length ? " · " + annotations.length : ""}</button>)}
    </div></details>
    {selection && <div className={styles.selectionTools} aria-label="选区操作"><span>已选 {Array.from(selection).length} 字</span><button type="button" onClick={() => void copy(selection)}>复制</button><label>片段归属 <select value={clipOrigin} onChange={e => setClipOrigin(e.target.value as typeof clipOrigin)}><option value="unknown">未知</option><option value="quote">明确引用</option><option value="author">作者自写</option></select></label><button type="button" disabled={disabled || busy || !state || !version || selection.length > 12000} onClick={() => void addClip()}>收进灵感托盘</button><button type="button" disabled={!version || selection.length > 6000} onClick={() => setPanel("annotations")}>添加批注</button><button type="button" onClick={() => setReference({ title: "选区参考 · " + title, text: selection, version })}>固定选区参考</button>{onRevision && <button type="button" onClick={() => onRevision(selection)}>准备局部修订</button>}<button type="button" onClick={() => setSelection("")}>取消选区</button>{selection.length > 6000 && <span>批注最多选择 6000 字</span>}</div>}
    {notice && <p role="status" className={styles.hint}>{notice}</p>}
    {error && !panel && <p role="alert" className={styles.error}>{error}</p>}
    {reference && narrow && <div className={styles.toolbar}><button type="button" onClick={() => setReferenceOpen(true)}>打开固定参考 · {reference.title}</button><button type="button" onClick={() => setReference(null)}>取消固定</button></div>}
    <div className={reference && !narrow ? styles.documentSplit : undefined}>
      <div ref={contentRoot} className={styles.documentContent} data-studio-document>{children}{markers.map(m => <button key={m.id} type="button" data-annotation-id={m.id} className={styles.annotationMarker} style={{ top: m.top }} aria-label={"查看批注 " + (m.index + 1)} aria-pressed={activeAnnotation === m.id} onClick={() => { setActiveAnnotation(m.id); setPanel("annotations"); }}>{m.index + 1}</button>)}</div>
      {reference && !narrow && <aside className={styles.pinned} aria-label="固定参考"><div className={styles.toolbar}><strong>{reference.title}</strong><button type="button" onClick={() => setReference(null)}>取消固定</button></div><p className={styles.hint}>参考快照 · {reference.version}</p><article className={styles.reference}>{reference.text}</article></aside>}
    </div>
    {reference && referenceOpen && narrow && <AppDialog title="固定参考" onClose={() => setReferenceOpen(false)} style={{ maxWidth: 640 }}><header className={styles.dialogHeader}><h2>{reference.title}</h2><button type="button" onClick={() => setReferenceOpen(false)} aria-label="收起参考">×</button></header><div className={styles.body}><p className={styles.hint}>{reference.version} · 只读快照</p><article className={styles.reference}>{reference.text}</article></div></AppDialog>}
    {annotations.length > 0 && <details className={styles.marginNotes}><summary>纸边批注 · {annotations.length}</summary>{annotations.map(a => {
      const status = locateStudioAnnotation(text, version, a).status;
      return <div key={a.id} className={styles.item}><span className={styles.chip}>{({ attached: "当前版本 · 引文可定位", stale: "旧版本批注 · 需重新核对", ambiguous: "引文重复 · 不能唯一定位", missing: "引文已变化 · 未定位" })[status]}</span><blockquote>{a.quote}</blockquote><p>{a.note}</p></div>;
    })}</details>}
    {panel && <AppDialog title={labels[panel]} onClose={close} closeBlocked={busy} style={{ maxWidth: 1080 }}>
      <header className={styles.dialogHeader}><div><h2>{labels[panel]}</h2><p>{title} · 资料只属于当前作品</p></div><button type="button" onClick={close} disabled={busy} aria-label="关闭工作台工具">×</button></header>
      <div className={styles.body}>
        {error && <div role="alert" className={styles.error}>{error}<button type="button" disabled={busy} onClick={() => { if (structureDirty) { setReloadPending(true); setDiscard(true); } else void load(); }}>重新读取资料</button></div>}
        {loading && <p role="status">正在读取作品资料…</p>}
        {notice && <p role="status" className={styles.hint}>{notice}</p>}
        {panel === "cards" && <div className={styles.split}><div><p className={styles.hint}>已有资料的只读快照；选择后可固定在正文旁。</p>{cards.length ? cards.map(card => <div className={styles.item} key={card.id}><button type="button" onClick={() => void openCard(card)}>{card.title}</button>{card.version && <p className={styles.hint}>{card.version}</p>}</div>) : <p>当前作品还没有可预览的资料。</p>}</div><div>{previewBusy && <p role="status">正在读取资料…</p>}{preview && <><h3>{preview.title}</h3><p className={styles.hint}>{preview.version}</p><article className={styles.reference}>{preview.text}</article><div className={styles.toolbar}><button type="button" onClick={() => { setReference(preview); setPanel(null); }}>固定到正文旁</button><button type="button" onClick={() => void copy(preview.text)}>复制资料</button></div></>}</div></div>}
        {panel === "clips" && <><p className={styles.hint}>选中正文后可收集片段。复制由你决定，片段不会自动进入 AI 对话。</p>{state?.clips.length ? state.clips.map(clip => <article className={styles.item} key={clip.id}><h3>{clip.title}</h3><p className={styles.hint}>{({ quote: "明确引用", author: "作者自写（本人标注）", unknown: "来源未知" })[clip.origin ?? "unknown"]} · {clip.sourceLabel} · {clip.version}</p><blockquote>{clip.text}</blockquote><div className={styles.itemActions}><button type="button" onClick={() => void copy(clip.text)}>复制片段</button><button type="button" onClick={() => { setReference({ title: clip.title, text: clip.text, version: clip.version }); setPanel(null); }}>固定参考</button></div></article>) : !loading && <p>灵感托盘还是空的。</p>}</>}
        {panel === "annotations" && <><form className={styles.form} onSubmit={e => { e.preventDefault(); void addAnnotation(); }}><label>选中的原文<textarea value={selection} readOnly rows={3} placeholder="先在正文中选中文字" /></label><label>批注<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={4000} rows={3} placeholder="记录修改理由、伏笔或待核对的问题…" /></label><button type="submit" disabled={busy || disabled || !state || !version || !selection.trim() || selection.length > 6000 || !note.trim()}>{busy ? "正在保存…" : "保存版本批注"}</button></form>{annotations.map(a => <article className={styles.item} data-active={activeAnnotation === a.id} key={a.id}><p className={styles.hint}>{a.version === version ? "当前版本" : "旧版本 · 不自动贴到新稿"}</p><blockquote>{a.quote}</blockquote><p>{a.note}</p><button type="button" disabled={locateStudioAnnotation(text, version, a).status !== "attached"} onClick={() => locate(a.id)}>定位原文</button></article>)}</>}
        {panel === "structure" && state && <StudioStructure data={data()} busy={busy || Boolean(disabled)} save={save} cards={cards} onDirty={setStructureDirty} />}
        {panel === "versions" && <StudioVersions scope={scope} documentId={documentId} currentText={text} disabled={disabled} onRestored={onRestored} onBusy={setBusy} />}
        {panel === "origin" && <><p className={styles.hint}>仅显示客户端实际记录的来源。普通粘贴、旧稿或已失效的记录标为未知；不使用 AI 检测推断归属。</p><p className={styles.hint}>{savedVersion || "当前文档"} · {version.slice(-64, -52)}</p>{paragraphProvenance(text, provenance, version.slice(-64)).map(p => <article className={styles.item} key={p.start}><span className={styles.chip}>{PROVENANCE_LABELS[p.kind]}</span><p>{p.text}</p></article>)}</>}
      </div>
    </AppDialog>}
    {discard && <AppDialog title="放弃未保存的资料？" onClose={() => setDiscard(false)} style={{ maxWidth: 440, padding: 24 }}><h2>放弃未保存的资料？</h2><p>已经保存的批注和卡片会保留。</p><div className={styles.toolbar}><button type="button" onClick={() => setDiscard(false)}>继续编辑</button><button type="button" onClick={() => { setNote(""); setStructureDirty(false); setDiscard(false); setPanel(null); if (reloadPending) { setReloadPending(false); void load(); } }}>放弃输入</button></div></AppDialog>}
  </section>;
}
