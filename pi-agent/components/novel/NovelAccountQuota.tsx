"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ACCOUNT_QUOTA_REFRESH_EVENT, type AccountQuota } from "@/lib/account-quota-types";
import { quotaAmount, quotaSummary } from "@/lib/account-quota-display";
import { getModuleModelPreferences, type ModelPreferenceCatalog } from "@/lib/model-preference-client";
import type { NovelModuleType } from "@/lib/novel/project-types";
import type { ModelSelection } from "@/lib/model-selection";
import { AppIcon } from "../AppIcon";
import { AppPopover, AppTooltip } from "../ui/AppTooltip";
import styles from "./NovelAccountQuota.module.css";

const serverSelection = () => null;

function resetLabel(value: string | null): string {
  if (!value) return "重置时间未知";
  const date = new Date(value);
  if (date.getTime() <= Date.now()) return "等待服务商更新";
  return `${date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} 重置`;
}

export function NovelAccountQuota({ scope }: { scope: NovelModuleType }) {
  const preferences = getModuleModelPreferences(scope);
  const manual = useSyncExternalStore(preferences.subscribe, preferences.getSnapshot, serverSelection);
  const [catalog, setCatalog] = useState<{ scope: NovelModuleType; selection: ModelSelection | null } | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [state, setState] = useState<{ key: string; quota: AccountQuota | null; error: string | null; loading: boolean } | null>(null);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const model = manual ?? (catalog?.scope === scope ? catalog.selection : null);
  const provider = model?.provider ?? "";
  const modelId = model?.modelId ?? "";
  const identity = `${scope}:${provider}:${modelId}`;
  const current = state?.key === identity ? state : null;

  useEffect(() => {
    const controller = new AbortController();
    setCatalogError(null);
    void fetch(preferences.url, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const value = await response.json() as ModelPreferenceCatalog;
      if (!controller.signal.aborted) setCatalog({ scope, selection: preferences.preferredModel(value) });
    }).catch(() => { if (!controller.signal.aborted) setCatalogError("模型设置暂时无法读取"); });
    return () => controller.abort();
  }, [preferences, scope, catalogRevision]);

  useEffect(() => {
    if (!provider || !modelId) return;
    let stopped = false;
    let visible = true;
    let pending = false;
    let refreshQueued = false;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    let lastStarted = 0;
    const load = async (force = false) => {
      if (stopped || !visible || document.visibilityState !== "visible") return;
      if (pending) { refreshQueued ||= force; return; }
      const wait = 3000 - (Date.now() - lastStarted);
      if (wait > 0) {
        if (force) { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => { void load(true); }, wait); }
        return;
      }
      pending = true; lastStarted = Date.now(); controller = new AbortController();
      setState(previous => ({ key: identity, quota: previous?.key === identity ? previous.quota : null, error: null, loading: true }));
      try {
        const response = await fetch(`/api/account-quota?provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(modelId)}${force ? "&refresh=1" : ""}`,
          { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]) });
        if (!response.ok) throw new Error();
        const quota = await response.json() as AccountQuota;
        if (!stopped) setState({ key: identity, quota, error: null, loading: false });
      } catch {
        if (!stopped) setState({ key: identity, quota: null, error: "额度暂时无法读取，稍后自动更新", loading: false });
      } finally {
        pending = false;
        if (refreshQueued) { refreshQueued = false; void load(true); }
      }
    };
    void load(true);
    const refresh = () => { void load(true); };
    const timer = window.setInterval(() => { void load(); }, 60_000);
    window.addEventListener("focus", refresh);
    window.addEventListener(ACCOUNT_QUOTA_REFRESH_EVENT, refresh);
    document.addEventListener("visibilitychange", refresh);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      if (visible) void load();
    });
    if (root.current) observer.observe(root.current);
    return () => {
      stopped = true; controller?.abort(); observer.disconnect(); window.clearInterval(timer); clearTimeout(refreshTimer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(ACCOUNT_QUOTA_REFRESH_EVENT, refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [provider, modelId, identity, revision]);

  const quota = current?.quota;
  const error = current?.error ?? (!manual ? catalogError : null);
  const loading = Boolean(provider && modelId && (!current || current.loading));
  const refresh = () => { setCatalogRevision(value => value + 1); setRevision(value => value + 1); };
  const providerName = quota?.providerName ?? provider;
  const summary = error ? "暂不可用" : quota ? quotaSummary(quota) : loading ? "读取中…" : "选择模型";

  return <section ref={root} className={styles.compact} aria-label="账号与 API 额度" aria-busy={loading}>
    <AppPopover open={open} onOpenChange={setOpen} side="top" align="start" sideOffset={10} label="额度详情"
      contentClassName={styles.details} contentStyle={{ width: "var(--radix-popover-trigger-width)", maxWidth: "calc(100vw - 32px)", boxSizing: "border-box" }} content={<>
    <header className={styles.header}>
      <strong className={styles.heading} tabIndex={0}>{providerName || "当前账号"}{quota?.plan ? ` · ${quota.plan}` : ""}</strong>
      {quota && <span className={styles.badge} data-kind={quota.kind}>{quota.kind === "subscription" ? "订阅账号" : "API"}</span>}
      <AppTooltip content="更新额度"><button type="button" className={styles.refresh} aria-label="更新额度" disabled={loading} onClick={refresh}><AppIcon name="refresh" size={13} /></button></AppTooltip>
    </header>
    {provider && <p className={styles.model}>{modelId}</p>}
    <div>
      {error ? <p className={styles.message}>{error}</p>
        : !provider ? <p className={styles.message}>{catalog?.scope === scope ? "选择模型后显示对应额度" : "正在读取模型设置…"}</p>
          : !quota ? <p className={styles.message}>正在读取额度…</p>
            : quota.status !== "available" ? <p className={styles.message}>{quota.message}</p>
              : <>
                {quota.windows.map(window => <div key={window.id} className={styles.window}>
                  <div className={styles.row}><span>{window.label}</span><strong>剩余 {window.remainingPercent}%</strong></div>
                  <progress max={100} value={window.remainingPercent} aria-label={`${window.label}剩余`} data-low={window.remainingPercent <= 20} />
                  <span className={styles.reset}>{resetLabel(window.resetsAt)}</span>
                </div>)}
                {quota.balances.map((balance, index) => <div key={`${balance.currency}:${index}`} className={styles.row}>
                  <span>{balance.label}</span><strong className={styles.balance}>{quotaAmount(balance)}</strong>
                </div>)}
                {quota.credits && <div className={styles.row}><span>额外点数</span><strong>{quota.credits.unlimited ? "不限额" : quota.credits.balance ?? "未知"}</strong></div>}
                <p className={styles.message}>{quota.message}</p>
              </>}
    </div>
    {quota && <p className={styles.updated}>{loading ? "正在更新…" : `${new Date(quota.checkedAt).toLocaleTimeString("zh-CN", { hour12: false })} 更新 · 每分钟同步`}</p>}
    </>}>
      <button type="button" className={styles.trigger} aria-label={`${providerName || "当前账号"}额度：${summary}，查看详情`} title={providerName ? `${providerName} · ${modelId}` : "选择模型后显示对应额度"}>
        <span className={styles.mark} aria-hidden="true">{Array.from(providerName || "—").slice(0, 2).join("").toUpperCase()}</span>
        <span className={styles.provider}>{providerName || "账号额度"}</span>
        {quota && <span className={styles.badge} data-kind={quota.kind}>{quota.kind === "subscription" ? "订阅" : "API"}</span>}
        <span className={styles.summary} role="status" aria-live="polite" data-status={error ? "error" : quota?.status}>{summary}</span>
        <span className={styles.chevron} data-open={open} aria-hidden="true"><AppIcon name="chevron-right" size={12} /></span>
      </button>
    </AppPopover>
  </section>;
}
