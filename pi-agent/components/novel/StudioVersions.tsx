"use client";
import { useCallback, useEffect, useState } from "react";
import { AppDialog } from "../ui/AppDialog";
import { changedRegion } from "@/lib/novel/studio-reading";
import { studioQuery, type StudioScope } from "@/lib/novel/studio-types";
import { provenanceLabel } from "@/lib/novel/provenance";
import styles from "./StudioTools.module.css";
interface Version { id: string; createdAt: string; characterCount: number; provenance?: unknown; revisionSummary?: string; reviewVersion?: string; canRestore: boolean; reason: string }
async function responseValue(response: Response) { const body = await response.json(); if (!response.ok) throw Error(body.error?.message || "版本读取失败"); return body; }
export function StudioVersions({ scope, documentId, currentText, disabled, onRestored, onBusy }: { scope: StudioScope; documentId: string; currentText: string; disabled?: boolean; onRestored?: (result?: { absolutePath?: string }) => Promise<void>; onBusy?: (busy: boolean) => void }) {
  const query = studioQuery(scope) + "&document=" + encodeURIComponent(documentId);
  const [versions, setVersions] = useState<Version[]>([]);
  const [current, setCurrent] = useState({ id: "", hash: "" });
  const [selected, setSelected] = useState<{ id: string; text: string } | null>(null);
  const [comparison, setComparison] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try { const body = await responseValue(await fetch("/api/novel/studio/versions?" + query, { signal, cache: "no-store" })); if (!signal?.aborted) { setVersions(body.versions); setCurrent({ id: body.currentVersion, hash: body.currentHash }); } }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "版本读取失败"); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [query]);
  useEffect(() => { const c = new AbortController(); void load(c.signal); return () => c.abort(); }, [load]);
  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);
  const choose = async (id: string, compare = false) => {
    setBusy(true); setError("");
    try { (compare ? setComparison : setSelected)(await responseValue(await fetch("/api/novel/studio/versions?" + query + "&version=" + encodeURIComponent(id), { cache: "no-store" }))); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "版本读取失败"); }
    finally { setBusy(false); }
  };
  const restore = async () => {
    if (!selected || busy) return;
    setBusy(true); setError("");
    try {
      const result = await responseValue(await fetch("/api/novel/studio/versions?" + query, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: selected.id, expectedCurrentVersion: current.id, expectedHash: current.hash }) }));
      setConfirm(false); setSelected(null); setNotice(result.message); await load(); await onRestored?.(result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "恢复未完成"); }
    finally { setBusy(false); }
  };
  const diff = selected ? changedRegion(selected.text, comparison?.text ?? currentText) : null;
  const selectedVersion = versions.find(v => v.id === selected?.id);
  return <div>
    <p className={styles.hint}>仅列出已保存版本。恢复会创建新版本，并要求重新审查；原有历史保留。</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}{notice && <p role="status">{notice}</p>}
    <div className={styles.toolbar}><button type="button" disabled={busy || loading} onClick={() => void load()}>刷新版本</button>{loading && <span role="status">正在读取历史…</span>}</div>
    {!loading && !versions.length && <p>还没有已保存的正文版本。</p>}
    <ol className={styles.timeline}>{versions.map((v, index) => <li key={v.id} className={styles.item}><div className={styles.toolbar}><button type="button" disabled={busy} aria-pressed={selected?.id === v.id} onClick={() => void choose(v.id)}>{v.id === current.id ? "当前 · " : ""}{v.id}</button><span>{new Date(v.createdAt).toLocaleString("zh-CN")} · {v.characterCount} 字 · {provenanceLabel(v.provenance)}</span></div><p className={styles.hint}>{v.reason}{versions[index + 1] && " · 较上一保存版本 " + (v.characterCount - versions[index + 1].characterCount >= 0 ? "+" : "") + (v.characterCount - versions[index + 1].characterCount) + " 字"}</p>{v.revisionSummary && <p>修订说明：{v.revisionSummary}</p>}<p className={styles.hint}>{v.reviewVersion ? "修订所依据的审稿版本：" + v.reviewVersion : "没有已记录的关联审稿"}</p></li>)}</ol>
    {diff && <><div className={styles.toolbar}><label>对照版本 <select aria-label="对照版本" disabled={busy} value={comparison?.id ?? ""} onChange={e => { if (!e.target.value) setComparison(null); else void choose(e.target.value, true); }}><option value="">当前正文</option>{versions.map(v => <option key={v.id} value={v.id}>{v.id}</option>)}</select></label></div><p className={styles.hint}>标记从第一处差异到最后一处差异之间的范围；范围中可能包含未改动的句子。</p><div className={styles.split}><section><h3>保存版本 · {selected?.id}</h3><article className={styles.reference}>{diff.prefix}<mark className={styles.removed}>{diff.before || (diff.after ? "〔此处原为空〕" : "")}</mark>{diff.suffix}</article></section><section><h3>{comparison ? "对照版本 · " + comparison.id : "当前正文"}</h3><article className={styles.reference}>{diff.prefix}<mark className={styles.added}>{diff.after || (diff.before ? "〔此处已删除〕" : "")}</mark>{diff.suffix}</article></section></div><div className={styles.toolbar}><button type="button" disabled={busy || disabled || !selectedVersion?.canRestore || !onRestored} onClick={() => setConfirm(true)}>将此版本恢复为新版本</button></div></>}
    {confirm && <AppDialog title="恢复为新版本？" closeBlocked={busy} onClose={() => setConfirm(false)} style={{ maxWidth: 480, padding: 24 }}><h2>恢复为新版本？</h2><p>采用 {selected?.id} 的正文，保留所有历史。当前审查结论不沿用，需要重新审查后才能导出。</p>{error && <p role="alert" className={styles.error}>{error}</p>}<div className={styles.toolbar}><button type="button" disabled={busy} onClick={() => setConfirm(false)}>继续比较</button><button type="button" disabled={busy} onClick={() => void restore()}>{busy ? "正在恢复…" : "确认创建恢复版本"}</button></div></AppDialog>}
  </div>;
}
