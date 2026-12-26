"use client";

import { useState, type ReactNode } from "react";
import type { ShortTaskType } from "@/lib/novel/short-task-types";
import styles from "./ShortTaskWorkbench.module.css";

export interface ShortTaskCreateInput { title: string; text: string; file: File | null }

// Kept mounted while browsing existing stories so an unfinished intake is not lost.
export function ShortTaskCreateForm({ taskType, hidden, disabled, created, canCancel, onCancel, onCreate, children }: {
  taskType: ShortTaskType; hidden: boolean; disabled: boolean; created: boolean;
  canCancel: boolean; onCancel: () => void; onCreate: (input: ShortTaskCreateInput) => Promise<void>; children: ReactNode;
}) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sourceMode, setSourceMode] = useState("paste");
  const imitation = taskType === "short-imitation";
  return <form hidden={hidden} className={styles.creationForm} aria-label="新建故事" onSubmit={event => {
    event.preventDefault();
    if (title.trim() && !disabled) void onCreate({ title: title.trim(), text: sourceMode === "paste" ? text : "", file: sourceMode === "file" ? file : null });
  }}>
    <header className={styles.storyHeader}>
      <div><h2>新建{imitation ? "仿写" : "续写"}故事</h2><p className={styles.storyMeta}>{imitation ? "准备参考样文，开始一个自己的故事。" : "放入已有开篇，从这里继续故事。"}</p></div>
      <span className={styles.statusBadge}>{created ? "待保存素材" : "新故事"}</span>
    </header>
    <ol className={styles.creationSteps} aria-label="创作流程"><li aria-current="step">1 素材与分析</li><li>2 目标与计划</li><li>3 正文与审查</li></ol>
    <div className={styles.creationGrid}>
      <fieldset disabled={disabled} className={styles.creationFields}>
        <label htmlFor={`${taskType}-title`}>故事名称</label>
        <input id={`${taskType}-title`} required maxLength={200} readOnly={created} value={title} onChange={event => setTitle(event.target.value)} placeholder="给故事起个名字" />
        <div className={styles.sourceHeading}><label htmlFor={`${taskType}-new-${sourceMode}`}>{imitation ? "参考样文" : "已有故事开篇"}<small>可稍后导入</small></label><div className={styles.sourceTabs}>
          <button type="button" aria-pressed={sourceMode === "paste"} onClick={() => setSourceMode("paste")}>粘贴文字</button>
          <button type="button" aria-pressed={sourceMode === "file"} onClick={() => setSourceMode("file")}>上传 TXT</button>
        </div></div>
        {sourceMode === "paste" ? <textarea id={`${taskType}-new-paste`} value={text} onChange={event => setText(event.target.value)} placeholder={imitation ? "粘贴参考样文，可以是片段、单章或完整作品…" : "粘贴需要续写的开篇…"} /> : <div className={styles.fileIntake}>
          <p>导入本地 TXT 文本</p><input id={`${taskType}-new-file`} type="file" accept=".txt,text/plain" onChange={event => setFile(event.target.files?.[0] ?? null)} />{file && <p>已选择：{file.name}</p>}
        </div>}
        <p className={styles.intakeHint}>素材保存在当前故事中。创建完成后，由你选择何时开始分析。</p>
      </fieldset>
      <aside className={styles.creationSettings} aria-label="新故事设置"><h3>本次创作设置</h3>{children}<p className={styles.intakeHint}>{imitation ? "分析后再选择新故事方向、仿写方式与目标字数。" : "分析后再集中确认剧情走向、目标章数与字数。"}</p></aside>
    </div>
    <footer className={styles.creationFooter}><p>{created ? "故事已建立；重试会继续保存素材。" : "创建故事不会调用模型"}</p><div>
      {canCancel && <button type="button" disabled={disabled} onClick={onCancel}>返回当前故事</button>}
      <button type="submit" className={styles.primaryButton} disabled={disabled || !title.trim()} aria-label="创建任务">{disabled ? "正在处理…" : created ? "继续保存素材" : "创建故事"}</button>
    </div></footer>
  </form>;
}
