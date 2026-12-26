"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AppDialog } from "../ui/AppDialog";

export function NovelDocumentLink({ href, children }: { href?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState("");
  const document = href?.startsWith("/api/files/") && href.endsWith("?type=document");
  const textDocument = document && /\.(?:md|txt)\?type=document$/iu.test(href ?? "");
  useEffect(() => {
    if (!open || !href || !textDocument) return;
    const controller = new AbortController();
    setContent(null);
    setError("");
    void fetch(href, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("read failed");
      const text = await response.text();
      if (!controller.signal.aborted) setContent(text);
    }).catch(() => { if (!controller.signal.aborted) setError("文件暂时无法打开，请确认文件仍在项目中后重试。"); });
    return () => controller.abort();
  }, [open, href, textDocument]);
  if (!document) return <a href={href}>{children}</a>;
  const downloadUrl = `${href}&download=1`;
  if (!textDocument) return <a href={downloadUrl} download>{children}</a>;
  return <>
    <a href={href} onClick={event => { event.preventDefault(); setOpen(true); }}>{children}</a>
    {open && <AppDialog title="导出文稿" onClose={() => setOpen(false)} className="flex max-h-[85vh] w-[min(900px,95vw)] flex-col p-5">
      <div className="mb-4 flex items-center justify-between gap-4">
        <strong>导出文稿</strong>
        <div className="flex gap-4"><a href={downloadUrl} download>下载文件</a><button type="button" onClick={() => setOpen(false)}>关闭文稿</button></div>
      </div>
      {error ? <p role="alert">{error}</p> : content === null ? <p role="status">正在读取文稿…</p>
        : <pre data-novel-document-preview className="min-h-0 overflow-auto whitespace-pre-wrap break-words font-serif text-base leading-8">{content}</pre>}
    </AppDialog>}
  </>;
}
