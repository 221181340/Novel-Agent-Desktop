"use client";

import { AppDialog } from "../ui/AppDialog";

import { useEffect, useRef, useState } from "react";

import { AppIcon } from "@/components/AppIcon";
import { novelUserError } from "@/lib/novel/user-facing-error";

export type NovelWorkspaceModule = "long-fiction" | "short-fiction" | "book-analysis";

const MODULE_LABELS: Record<NovelWorkspaceModule, string> = {
  "long-fiction": "长篇",
  "short-fiction": "短篇",
  "book-analysis": "拆书",
};

const MAX_BOOK_ANALYSIS_FILE_BYTES = 25 * 1024 * 1024;

export function CreateNovelProjectDialog({
  open,
  moduleType,
  onClose,
  onCreated,
}: {
  open: boolean;
  moduleType: NovelWorkspaceModule;
  onClose: () => void;
  onCreated: (projectId: string, moduleType: NovelWorkspaceModule) => void;
}) {
  const [title, setTitle] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // A project write can outlive this dialog when the author switches
  // modules. Guard the completion path so a late response cannot invoke the
  // previous module's callback or navigate away from the current page.
  const requestSequence = useRef(0);
  const requestScope = useRef<{ moduleType: NovelWorkspaceModule; open: boolean }>({ moduleType, open });
  // Invalidate synchronously during render when the scope changes. Waiting for
  // effect cleanup leaves a small window in which a fast response could still
  // call the callback captured by the previous module.
  if (requestScope.current.moduleType !== moduleType || requestScope.current.open !== open) {
    requestScope.current = { moduleType, open };
    requestSequence.current += 1;
  }

  useEffect(() => {
    if (!open) return;
    const sequence = requestSequence.current;
    setTitle("");
    setSelectedFile(null);
    setError(null);
    setDiscardOpen(false);
    setSubmitting(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      if (requestSequence.current === sequence) requestSequence.current += 1;
    };
  }, [moduleType, open]);

  if (!open) return null;

  const requestClose = () => {
    if (submitting) return;
    if (title.trim() || selectedFile) setDiscardOpen(true);
    else onClose();
  };

  const selectBookAnalysisFile = (file: File | null) => {
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!file.name.toLocaleLowerCase("zh-CN").endsWith(".txt")) {
      setSelectedFile(null);
      setError("请选择 TXT 文本文件");
      return;
    }
    if (file.size > MAX_BOOK_ANALYSIS_FILE_BYTES) {
      setSelectedFile(null);
      setError("TXT 文件不能超过 25 MB");
      return;
    }
    setError(null);
    setSelectedFile(file);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = title.trim();
    if (submitting || (moduleType === "book-analysis" ? !selectedFile : !normalized)) return;
    const sequence = requestSequence.current;
    setSubmitting(true);
    setError(null);
    try {
      let response: Response;
      if (moduleType === "book-analysis" && selectedFile) {
        const form = new FormData();
        form.set("moduleType", "book-analysis");
        form.set("file", selectedFile);
        response = await fetch("/api/novel/projects", { method: "POST", body: form });
      } else {
        response = await fetch("/api/novel/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ moduleType, title: normalized }),
        });
      }
      const body = await response.json().catch(() => ({})) as {
        project?: { projectId?: string };
        error?: string;
      };
      if (!response.ok || !body.project?.projectId) {
        throw new Error(body.error || `HTTP ${response.status}`);
      }
      if (sequence !== requestSequence.current) return;
      // Return the module captured at submit time. The parent may have
      // switched sections while the filesystem write was in flight; it must
      // never route a late response into the newly selected module.
      onCreated(body.project.projectId, moduleType);
      onClose();
    } catch (cause) {
      if (sequence === requestSequence.current) {
        setError(novelUserError(cause, "项目暂时无法创建，请稍后再试。"));
      }
    } finally {
      if (sequence === requestSequence.current) setSubmitting(false);
    }
  };

  return (
    <AppDialog title={`新建${MODULE_LABELS[moduleType]}项目`} onClose={requestClose} closeBlocked={submitting} style={{ maxWidth: 448 }}>
      <form
        className="min-h-0 w-full overflow-y-auto"
        onSubmit={(event) => void submit(event)}
      >
        <div className="flex items-center border-b border-divider bg-bg-elevated px-4 py-3">
          <div>
            <div className="text-[14px] font-semibold text-text-strong">新建{MODULE_LABELS[moduleType]}项目</div>
            <div className="mt-0.5 text-[12px] text-text-dim">
              {moduleType === "book-analysis" ? "创建独立拆书空间，不写入小说知识库" : "保存到你的小说创作空间"}
            </div>
          </div>
          <button type="button" disabled={submitting} onClick={requestClose} className="ml-auto h-9 w-9 rounded-control border-none bg-transparent text-text-muted hover:bg-bg-hover hover:text-text" aria-label="关闭新建项目">
            ×
          </button>
        </div>
        <div className="p-4">
          {moduleType === "book-analysis" ? (
            <div>
              <label
                className="group flex min-h-40 cursor-pointer flex-col items-center justify-center rounded-[14px] border border-dashed border-border bg-bg px-6 py-7 text-center transition-colors hover:border-accent hover:bg-bg-hover focus-within:border-accent"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  selectBookAnalysisFile(event.dataTransfer.files.item(0));
                }}
              >
                <input
                  ref={inputRef}
                  type="file"
                  accept=".txt,text/plain"
                  className="sr-only"
                  onChange={(event) => selectBookAnalysisFile(event.target.files?.item(0) ?? null)}
                />
                <span className="grid h-11 w-11 place-items-center rounded-full border border-accent/40 bg-accent/10 text-accent" aria-hidden="true"><AppIcon name="document" size={20} /></span>
                <span className="mt-3 text-[13px] font-semibold text-text-strong">
                  {selectedFile ? selectedFile.name : "选择或拖入 TXT 原文"}
                </span>
                <span className="mt-1 text-[12px] leading-5 text-text-muted">
                  {selectedFile
                    ? `${Math.max(1, Math.round(selectedFile.size / 1024)).toLocaleString("zh-CN")} KB · 可以开始导入`
                    : "系统会识别章节，并从文件名自动生成项目名称"}
                </span>
              </label>
              <p className="mt-3 text-[12px] leading-5 text-text-dim">支持 UTF-8 或 GB18030 编码，最大 25 MB；拆解结果只保存在这个独立项目中。</p>
            </div>
          ) : (
            <div>
              <label className="block text-[12px] font-medium text-text" htmlFor="novel-project-title">项目名称</label>
              <input
                ref={inputRef}
                id="novel-project-title"
                value={title}
                maxLength={200}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="例如：空隙"
                className="mt-2 h-10 w-full rounded-control border border-border bg-bg px-3 text-[12px] text-text outline-none focus:border-accent"
              />
            </div>
          )}
          {error && <div role="alert" className="mt-3 rounded-control border border-danger-border bg-danger-bg px-3 py-2 text-[12px] text-danger">{error}</div>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" disabled={submitting} onClick={requestClose} className="h-9 rounded-control border border-border bg-bg px-4 text-[13px] text-text-muted hover:bg-bg-hover">取消</button>
            <button type="submit" disabled={(moduleType === "book-analysis" ? !selectedFile : !title.trim()) || submitting} className="h-9 rounded-control border-none bg-accent px-4 text-[12px] font-medium text-accent-contrast disabled:cursor-not-allowed disabled:opacity-50">
              {submitting
                ? (moduleType === "book-analysis" ? "正在导入…" : "正在创建…")
                : (moduleType === "book-analysis" ? "导入并创建拆书项目" : "创建项目")}
            </button>
          </div>
        </div>
      </form>
      {discardOpen && <AppDialog title="放弃未创建的项目？" onClose={() => setDiscardOpen(false)} style={{ maxWidth: 400, padding: 24, gap: 16 }}>
        <h2 className="text-[16px] font-semibold">放弃未创建的项目？</h2>
        <p className="text-[13px] leading-6 text-text-muted">项目还没有创建，当前填写的名称或选中的文件不会保存。</p>
        <div className="flex justify-end gap-3">
          <button type="button" onClick={() => setDiscardOpen(false)} className="h-10 rounded-control border border-border px-4">继续填写</button>
          <button type="button" onClick={onClose} className="h-10 rounded-control border border-danger-border bg-danger-bg px-4 text-danger">放弃创建</button>
        </div>
      </AppDialog>}
    </AppDialog>
  );
}
