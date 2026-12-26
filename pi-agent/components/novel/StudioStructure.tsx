"use client";
import { AppDialog } from "../ui/AppDialog";
import { lazy, Suspense, useEffect, useState } from "react";
import { moveStudioItem } from "@/lib/novel/studio-reading";
import type { StudioData, StudioNode } from "@/lib/novel/studio-types";
import type { StudioCard } from "./AuthorStudio";
import styles from "./StudioTools.module.css";
const kinds = { character: "人物", event: "事件", foreshadow: "伏笔", chapter: "章节" };
const StudioCanvas = lazy(() => import("./StudioCanvas"));
export function StudioStructure({ data, busy, save, cards, onDirty }: { data: StudioData; busy: boolean; save: (data: StudioData) => Promise<boolean>; cards: StudioCard[]; onDirty?: (dirty: boolean) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<StudioNode | null>(null);
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<StudioNode["kind"]>("chapter");
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [canvasDirty, setCanvasDirty] = useState(false);
  const ordered = [...data.order, ...data.nodes.map(n => n.id).filter(id => !data.order.includes(id))];
  useEffect(() => { onDirty?.(Boolean(label.trim() || description.trim() || linkLabel.trim() || canvasDirty)); }, [label, description, linkLabel, canvasDirty, onDirty]);
  const add = async () => {
    if (!label.trim() || canvasDirty) return;
    const node: StudioNode = { id: crypto.randomUUID(), kind, label: label.trim(), description: description.trim(), x: 20 + data.nodes.length % 4 * 210, y: 20 + Math.floor(data.nodes.length / 4) * 100 };
    if (await save({ ...data, nodes: editing ? data.nodes.map(n => n.id === editing ? { ...n, kind, label: label.trim(), description: description.trim() } : n) : [...data.nodes, node], order: editing ? ordered : [...ordered, node.id] })) { setLabel(""); setDescription(""); setEditing(null); }
  };
  const importCard = async (card: StudioCard) => {
    setImporting(true); setError("");
    try { const value = card.load ? await card.load() : { text: card.text ?? "", version: card.version ?? "未标注版本" }; setLabel(card.title); setDescription(("来自已有资料 · " + value.version + "\n" + value.text).slice(0, 4000)); }
    catch { setError("资料读取失败，没有新增卡片。"); }
    finally { setImporting(false); }
  };
  return <div>
    <p className={styles.hint}>卡片顺序和画布位置只用于构思。保存草案不会重排章节、改变计划或覆盖正文。</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.split}>
      <form className={styles.form} onSubmit={e => { e.preventDefault(); void add(); }}>
        <label>卡片类型<select value={kind} onChange={e => setKind(e.target.value as StudioNode["kind"])}>{Object.entries(kinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label>标题<input value={label} maxLength={160} onChange={e => setLabel(e.target.value)} placeholder="一个场景、一条伏笔或一个人物" /></label>
        <label>说明<textarea rows={3} value={description} maxLength={4000} onChange={e => setDescription(e.target.value)} /></label>
        <button type="submit" disabled={busy || canvasDirty || importing || !label.trim() || (!editing && data.nodes.length >= 200)}>{editing ? "保存卡片修改" : "保存新卡片"}</button>{editing && <button type="button" disabled={busy} onClick={() => { setEditing(null); setLabel(""); setDescription(""); }}>取消编辑卡片</button>}
        {cards.length > 0 && <details><summary>从已有资料填入草案</summary><div className={styles.toolbar}>{cards.map(card => <button type="button" key={card.id} disabled={importing || busy} onClick={() => void importCard(card)}>{card.title}</button>)}</div></details>}
      </form>
      <div aria-label="章节索引卡草案"><h3>草案排列</h3>{!ordered.length && <p>还没有结构卡片，可以从左侧添加。</p>}<ol className={styles.cardOrder}>{ordered.map((id, index) => { const node = data.nodes.find(n => n.id === id); if (!node) return null; return <li key={id} className={styles.item}><span className={styles.chip}>{kinds[node.kind]}</span><h3>{node.label}</h3><p>{node.description}</p><div className={styles.itemActions}><button type="button" disabled={busy || canvasDirty || Boolean(label.trim()) || Boolean(description.trim())} aria-label={"编辑 " + node.label} onClick={() => { setEditing(node.id); setKind(node.kind); setLabel(node.label); setDescription(node.description); }}>编辑</button><button type="button" disabled={busy || canvasDirty || Boolean(editing)} aria-label={"删除 " + node.label} onClick={() => setRemoving(node)}>删除草案卡</button><button type="button" disabled={busy || canvasDirty || index === 0} aria-label={"上移 " + node.label} onClick={() => void save({ ...data, order: moveStudioItem(ordered, id, -1) })}>上移</button><button type="button" disabled={busy || canvasDirty || index === ordered.length - 1} aria-label={"下移 " + node.label} onClick={() => void save({ ...data, order: moveStudioItem(ordered, id, 1) })}>下移</button></div></li>; })}</ol></div>
    </div>
    {canvasDirty && <p role="status">请先保存画布，再修改卡片或排列。</p>}
    <h3>剧情画布</h3>
    <p className={styles.hint}>拖动或用方向键移动节点，连接圆点后保存画布。连线只表达你填写的关系。</p>
    <Suspense fallback={<p role="status">正在打开画布…</p>}><StudioCanvas data={data} busy={busy} save={save} onDirty={setCanvasDirty} /></Suspense>
    <form className={styles.form} onSubmit={e => { e.preventDefault(); void save({ ...data, edges: [...data.edges, { id: crypto.randomUUID(), source, target, label: linkLabel.trim() }] }).then(saved => { if (saved) setLinkLabel(""); }); }}>
      <div className={styles.split}><label>连线起点<select value={source} onChange={e => setSource(e.target.value)}><option value="">选择节点</option>{data.nodes.map(n => <option key={n.id} value={n.id}>{n.label}</option>)}</select></label><label>连线终点<select value={target} onChange={e => setTarget(e.target.value)}><option value="">选择节点</option>{data.nodes.map(n => <option key={n.id} value={n.id}>{n.label}</option>)}</select></label></div><label>关系说明<input value={linkLabel} maxLength={160} onChange={e => setLinkLabel(e.target.value)} /></label><button type="submit" disabled={busy || canvasDirty || !source || !target || data.edges.length >= 600}>保存连线</button>
    </form>
    {data.edges.length > 0 && <ul aria-label="剧情关系列表">{data.edges.map(edge => <li key={edge.id}>{data.nodes.find(n => n.id === edge.source)?.label} → {data.nodes.find(n => n.id === edge.target)?.label}：{edge.label || "未填写说明"}</li>)}</ul>}
    {removing && <AppDialog title="删除草案卡？" closeBlocked={busy} onClose={() => setRemoving(null)} style={{ maxWidth: 440, padding: 24 }}><h2>删除草案卡？</h2><p>删除“{removing.label}”和它的草案连线。已保存章节和正文不受影响。</p><div className={styles.toolbar}><button type="button" disabled={busy} onClick={() => setRemoving(null)}>取消</button><button type="button" disabled={busy} onClick={() => void save({ ...data, nodes: data.nodes.filter(n => n.id !== removing.id), order: data.order.filter(id => id !== removing.id), edges: data.edges.filter(e => e.source !== removing.id && e.target !== removing.id) }).then(saved => { if (saved) { setRemoving(null); } })}>确认删除草案卡</button></div></AppDialog>}
  </div>;
}
