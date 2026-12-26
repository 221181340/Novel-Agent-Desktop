"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AppDialog } from "../ui/AppDialog";
import { AppIcon } from "../AppIcon";
import { RULE_DOMAIN_LABELS, RULE_KIND_LABELS, type RuleDocument, type RuleDomain, type RuleFile, type RuleHistoryEntry } from "@/lib/novel/rule-editor-types";
import styles from "./NovelRuleEditor.module.css";

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "本地规则暂时无法访问。");
  return body as T;
}

const endpoint = (file: string) => `/api/novel/rules?path=${encodeURIComponent(file)}`;

export function NovelRuleEditor({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<RuleFile[]>([]);
  const [workspace, setWorkspace] = useState("");
  const [domain, setDomain] = useState<RuleDomain | "all">("all");
  const [query, setQuery] = useState("");
  const [document, setDocument] = useState<RuleDocument | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [autoSave, setAutoSave] = useState(true);
  const [composing, setComposing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [history, setHistory] = useState<RuleHistoryEntry[] | null>(null);
  const [historyPreview, setHistoryPreview] = useState<{ id: string; content: string } | null>(null);
  const [comparison, setComparison] = useState<RuleDocument | null>(null);
  const [auxiliaryBusy, setAuxiliaryBusy] = useState(false);
  const [leaveTarget, setLeaveTarget] = useState<{ path: string | null } | null>(null);
  const saveInFlight = useRef(false);
  const loadGeneration = useRef(0);
  const catalogGeneration = useRef(0);
  const dirty = document !== null && draft !== document.content;

  const openFile = useCallback(async (file: string) => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setError("");
    setHistory(null);
    setHistoryPreview(null);
    setComparison(null);
    try {
      const result = await request<RuleDocument>(endpoint(file));
      if (generation !== loadGeneration.current) return;
      setDocument(result);
      setDraft(result.content);
    } catch (failure) {
      if (generation === loadGeneration.current) setError(failure instanceof Error ? failure.message : "读取失败。");
    } finally { if (generation === loadGeneration.current) setLoading(false); }
  }, []);

  const loadFiles = useCallback(async () => {
    const generation = ++catalogGeneration.current;
    setLoading(true);
    setError("");
    try {
      const result = await request<{ workspaceRoot: string; files: RuleFile[] }>("/api/novel/rules");
      if (generation !== catalogGeneration.current) return;
      setFiles(result.files);
      setWorkspace(result.workspaceRoot);
      const initial = result.files.find(file => file.path.endsWith("/story-direction.md")) ?? result.files[0];
      if (initial) await openFile(initial.path);
    } catch (failure) { if (generation === catalogGeneration.current) setError(failure instanceof Error ? failure.message : "列表读取失败。"); }
    finally { if (generation === catalogGeneration.current) setLoading(false); }
  }, [openFile]);

  useEffect(() => {
    const generation = loadGeneration;
    const catalog = catalogGeneration;
    void loadFiles();
    return () => { generation.current++; catalog.current++; };
  }, [loadFiles]);

  const save = useCallback(async (base = document) => {
    if (!base || saveInFlight.current || composing || loading) return false;
    if (draft === base.content) {
      setDocument(base);
      setComparison(null);
      setError("");
      return true;
    }
    saveInFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const saved = await request<RuleDocument>("/api/novel/rules", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: base.path, content: draft, revision: base.revision }),
      });
      setDocument(saved);
      setFiles(current => current.map(file => file.path === saved.path ? { path: saved.path, title: saved.title, domain: saved.domain, kind: saved.kind } : file));
      setComparison(null);
      setHistory(null);
      return true;
    } catch (failure) { setError(failure instanceof Error ? failure.message : "保存失败，编辑内容仍保留。"); return false; }
    finally { saveInFlight.current = false; setSaving(false); }
  }, [document, draft, composing, loading]);

  useEffect(() => {
    if (!autoSave || !dirty || saving || loading || composing || error || comparison || historyPreview || leaveTarget) return;
    const timer = window.setTimeout(() => { void save(); }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoSave, dirty, saving, loading, composing, error, comparison, historyPreview, leaveTarget, save]);

  useEffect(() => {
    if (!dirty && !saving) return;
    const preventLoss = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", preventLoss);
    return () => window.removeEventListener("beforeunload", preventLoss);
  }, [dirty, saving]);

  const navigate = (file: string | null) => {
    if (file === document?.path) return;
    if (dirty || saving) { setLeaveTarget({ path: file }); return; }
    if (file) void openFile(file); else onClose();
  };
  const finishNavigation = () => {
    if (!leaveTarget) return;
    const file = leaveTarget.path;
    setLeaveTarget(null);
    if (file) void openFile(file); else onClose();
  };

  const inspect = async (action: () => Promise<void>) => {
    if (auxiliaryBusy) return;
    setAuxiliaryBusy(true);
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "读取失败。"); }
    finally { setAuxiliaryBusy(false); }
  };

  const needle = query.trim().toLocaleLowerCase();
  const visible = files.filter(file => (domain === "all" || domain === file.domain) && `${file.title} ${file.path}`.toLocaleLowerCase().includes(needle));
  const status = saving ? "正在保存…" : dirty ? (autoSave && !error ? "等待自动保存" : "有未保存修改") : document ? "已保存到本地" : "本地文件";

  return <>
    <AppDialog title="规则与 Skills" onClose={() => navigate(null)} closeBlocked={loading || auxiliaryBusy}
      returnFocusSelector='button[aria-label="客户端设置"]' className={styles.dialog} style={{ maxWidth: 1180, height: "min(840px, calc(100dvh - 40px))" }}>
      <header className={styles.header}>
        <div className={styles.headerIcon}><AppIcon name="sliders" size={23} /></div>
        <div className={styles.heading}><span>创作偏好 / 本地规则</span><h2>规则与 Skills</h2><p>把创作方式，调整成你想要的样子。</p></div>
        <span className={styles.localBadge}><i />本地工作区</span>
        <button type="button" className={styles.iconButton} aria-label="关闭规则编辑器" disabled={loading || auxiliaryBusy} onClick={() => navigate(null)}><AppIcon name="close" size={19} /></button>
      </header>
      <div className={styles.body}>
        <aside className={styles.sidebar} aria-label="规则文件导航">
          <label className={styles.search}><AppIcon name="search" size={17} /><input aria-label="搜索规则或 Skills" placeholder="搜索名称或路径…" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <div className={styles.filters} aria-label="规则适用范围">
            {(["all", "short", "long", "shared"] as const).map(value => <button key={value} type="button" aria-pressed={domain === value} onClick={() => setDomain(value)}>{value === "all" ? "全部" : RULE_DOMAIN_LABELS[value]}</button>)}
          </div>
          <div className={styles.listHeading}><span>规则文件</span><span>{visible.length}</span></div>
          <nav className={styles.fileList} aria-label="选择规则文件">
            {visible.map(file => <button key={file.path} type="button" disabled={loading || auxiliaryBusy} aria-current={document?.path === file.path ? "true" : undefined} title={file.path} className={styles.file} onClick={() => navigate(file.path)}>
              <span className={styles.fileIcon}><AppIcon name={file.kind === "skill" ? "puzzle" : file.kind === "workflow" ? "chapter" : "document"} size={18} /></span>
              <span className={styles.fileCopy}><strong>{file.title}</strong><small>{RULE_DOMAIN_LABELS[file.domain]} · {RULE_KIND_LABELS[file.kind]}</small></span>
              {document?.path === file.path && <span className={styles.selectedMark} />}
            </button>)}
            {!loading && visible.length === 0 && <p className={styles.empty}>没有找到匹配的规则。<br />试试其他名称或分类。</p>}
          </nav>
          <div className={styles.workspace}><AppIcon name="workspace" size={15} /><span title={workspace}>{workspace || "读取工作区…"}</span></div>
        </aside>
        <section className={styles.editor} aria-label="规则编辑区" aria-busy={loading}>
          {error && <div className={styles.error} role="alert"><span>{error}</span>{document
            ? <button type="button" disabled={loading || saving || auxiliaryBusy} onClick={() => void inspect(async () => setComparison(await request<RuleDocument>(endpoint(document.path))))}>查看本地最新版本</button>
            : <button type="button" disabled={loading} onClick={() => void loadFiles()}>重新读取</button>}</div>}
          {document ? <>
            <div className={styles.documentHeading}><div className={styles.tags}><span>{RULE_DOMAIN_LABELS[document.domain]}</span><span>{RULE_KIND_LABELS[document.kind]}</span></div><h3>{document.title}</h3><p title={document.absolutePath}>{document.absolutePath}</p></div>
            <div className={styles.toolbar}>
              <div className={styles.viewToggle}><button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>编辑</button><button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>预览</button></div>
              <span className={styles.toolbarSpacer} />
              <label className={styles.autoSave}><input type="checkbox" checked={autoSave} onChange={event => setAutoSave(event.target.checked)} /><span>自动保存</span></label>
              <button type="button" className={styles.secondaryButton} disabled={loading || saving || auxiliaryBusy} aria-expanded={history !== null} onClick={() => {
                if (history) { setHistory(null); setHistoryPreview(null); return; }
                void inspect(async () => setHistory((await request<{ versions: RuleHistoryEntry[] }>(`${endpoint(document.path)}&history=1`)).versions));
              }}>历史版本</button>
              <button type="button" className={styles.saveButton} disabled={!dirty || saving || loading || composing || Boolean(comparison) || Boolean(historyPreview)} onClick={() => void save()}>{saving ? "保存中…" : "保存到本地"}</button>
            </div>
            {history && <div className={styles.history}><span>保存前版本</span><select aria-label="选择历史版本" value={historyPreview?.id ?? ""} disabled={auxiliaryBusy} onChange={event => {
              const version = history.find(item => item.id === event.target.value);
              if (!version) { setHistoryPreview(null); return; }
              void inspect(async () => setHistoryPreview({ id: version.id, content: (await request<{ content: string }>(`${endpoint(document.path)}&version=${encodeURIComponent(version.id)}`)).content }));
            }}><option value="">{history.length ? "选择一个版本进行预览" : "还没有修改记录"}</option>{history.map(version => <option key={version.id} value={version.id}>{new Date(version.savedAt).toLocaleString("zh-CN")}</option>)}</select>
              {historyPreview && <button type="button" className={styles.secondaryButton} onClick={() => { setDraft(historyPreview.content); setHistoryPreview(null); setHistory(null); }}>恢复此版本</button>}
            </div>}
            {comparison ? <div className={styles.comparison}>
              <h4>本地最新版本</h4><p>你的编辑保留在编辑器中。请比较后选择要保留的内容。</p>
              <textarea aria-label="本地最新规则" readOnly value={comparison.content} />
              <div><button type="button" className={styles.secondaryButton} onClick={() => { setDocument(comparison); setDraft(comparison.content); setComparison(null); setError(""); }}>采用本地版本</button>
                <button type="button" className={styles.saveButton} disabled={saving} onClick={() => void save(comparison)}>以我的编辑覆盖</button>
                <button type="button" className={styles.secondaryButton} onClick={() => setComparison(null)}>返回编辑</button></div>
            </div> : historyPreview ? <div className={styles.preview}><div className={styles.historyLabel}>历史版本预览 · 恢复后才会更改当前规则</div><ReactMarkdown remarkPlugins={[remarkGfm]}>{historyPreview.content}</ReactMarkdown></div>
              : preview ? <div className={styles.preview}><ReactMarkdown remarkPlugins={[remarkGfm]}>{draft}</ReactMarkdown></div>
                : <textarea className={styles.textarea} aria-label="规则内容" value={draft} disabled={loading} spellCheck={false} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onChange={event => setDraft(event.target.value)} />}
            <footer className={styles.statusbar}><span role="status" className={styles.status} data-dirty={dirty || saving}><i />{status}</span><span>{draft.length.toLocaleString("zh-CN")} 字符 · Markdown</span></footer>
            <div className={styles.notice}>修改适用于此工作区，保存后立即写入本地，后续读取使用新内容。会话已加载的规则需新对话生效，建议在当前生成结束后调整。</div>
          </> : <div className={styles.welcome}><AppIcon name="document" size={36} /><h3>{loading ? "正在读取本地规则…" : "选择一份规则，开始调整"}</h3><p>提示词、创作流程和 Skills，集中管理。</p></div>}
        </section>
      </div>
    </AppDialog>
    {leaveTarget && <AppDialog title="还有未保存的修改" onClose={() => setLeaveTarget(null)} closeBlocked={saving} style={{ maxWidth: 440, padding: 24, gap: 16 }}>
      <h3>还有未保存的修改</h3><p>保存成功后再离开，或放弃尚未保存的内容。</p>
      {error && <p role="alert">{error}</p>}
      <div className={styles.leaveActions}><button type="button" className={styles.secondaryButton} disabled={saving} onClick={() => setLeaveTarget(null)}>继续编辑</button><button type="button" className={styles.secondaryButton} disabled={saving} onClick={finishNavigation}>放弃修改</button><button type="button" className={styles.saveButton} disabled={saving} onClick={async () => { if (await save()) finishNavigation(); }}>保存并离开</button></div>
    </AppDialog>}
  </>;
}
