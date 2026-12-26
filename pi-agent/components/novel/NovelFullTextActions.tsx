"use client";

import { useEffect, useState } from "react";
import { AppIcon } from "@/components/AppIcon";

interface Props {
  projectTitle: string;
  disabled: boolean;
  readText: () => string | Promise<string>;
}

export function NovelFullTextActions({ projectTitle, disabled, readText }: Props) {
  const [copying, setCopying] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const copy = async () => {
    setError("");
    setNotice("");
    setCopying(true);
    try {
      const text = await readText();
      if (!text.trim()) throw new Error();
      await navigator.clipboard.writeText(text);
      setNotice("全文已复制");
    } catch {
      setError("同步或复制未完成，请检查保存状态后重试。");
    } finally {
      setCopying(false);
    }
  };

  const download = async () => {
    setError("");
    setNotice("");
    setCopying(true);
    try {
      const text = await readText();
      if (!text.trim()) throw new Error();
      const title = Array.from(projectTitle.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_").trim()).slice(0, 120).join("") || "小说";
      const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      try {
        link.href = url;
        link.download = `${title}-整本文稿.txt`;
        link.hidden = true;
        document.body.appendChild(link);
        link.click();
        setNotice("已发起 TXT 下载");
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch {
      setError("同步或下载未完成，请检查保存状态后重试。");
    } finally {
      setCopying(false);
    }
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-subtle bg-bg-panel px-3 py-2 text-xs" role="region" aria-label="整本文稿操作">
      <span className="mr-auto text-text-muted">整本文稿</span>
      <span role={error ? "alert" : "status"} className={error ? "text-danger" : "text-text-muted"}>{error || notice}</span>
      <button type="button" onClick={() => void copy()} disabled={disabled || copying} className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-text transition-colors hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4H4v12h4" /></svg>
        {copying ? "正在同步…" : "复制全文"}
      </button>
      <button type="button" onClick={() => void download()} disabled={disabled || copying} className="inline-flex items-center gap-1.5 rounded-md border border-accent/30 bg-accent/10 px-3 py-1.5 text-accent transition-colors hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40">
        <AppIcon name="download" size={14} />下载全文.txt
      </button>
    </div>
  );
}
