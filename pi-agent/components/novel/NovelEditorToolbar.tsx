"use client";

import type { NovelEditorFormatAction } from "@/lib/novel/editor-formatting";
import {
  EDITOR_FONT_SIZE_STEPS,
  stepEditorFontSize,
  type EditorFontSize,
} from "@/lib/novel/editor-typography";

import styles from "./NovelDocumentEditor.module.css";
import { AppTooltip } from "../ui/AppTooltip";

export type EditorFontFamily = "serif" | "song" | "kai" | "sans";
export type { EditorFontSize } from "@/lib/novel/editor-typography";
export type EditorLayoutMode = "compact" | "comfortable" | "immersive";
export type EditorLineHeight = "1" | "1.25" | "1.5" | "1.75" | "2" | "2.25" | "2.5" | "2.75" | "3";

interface Props {
  disabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  fontFamily: EditorFontFamily;
  fontSize: EditorFontSize;
  layoutMode: EditorLayoutMode;
  lineHeight: EditorLineHeight;
  readingProgress: number;
  onUndo: () => void;
  onRedo: () => void;
  onRestoreSaved: () => void;
  onPolishSelection: () => void;
  onFormat: (action: NovelEditorFormatAction) => void;
  onFontFamilyChange: (value: EditorFontFamily) => void;
  onFontSizeChange: (value: EditorFontSize) => void;
  onLayoutModeChange: (value: EditorLayoutMode) => void;
  onLineHeightChange: (value: EditorLineHeight) => void;
}

interface ToolbarButtonProps {
  label: string;
  disabled?: boolean;
  accent?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function ToolbarButton({ label, disabled, accent = false, onClick, children }: ToolbarButtonProps) {
  return (
    <AppTooltip content={label}>
    <button
      type="button"
      className={`${styles.formatButton} ${accent ? styles.formatButtonAccent : ""}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
    >
      {children}
    </button>
    </AppTooltip>
  );
}

export function NovelEditorToolbar({
  disabled,
  canUndo,
  canRedo,
  dirty,
  fontFamily,
  fontSize,
  layoutMode,
  lineHeight,
  readingProgress,
  onUndo,
  onRedo,
  onRestoreSaved,
  onPolishSelection,
  onFormat,
  onFontFamilyChange,
  onFontSizeChange,
  onLayoutModeChange,
  onLineHeightChange,
}: Props) {
  const fontSizeIndex = EDITOR_FONT_SIZE_STEPS.indexOf(fontSize);
  const canDecreaseFontSize = fontSizeIndex > 0;
  const canIncreaseFontSize = fontSizeIndex < EDITOR_FONT_SIZE_STEPS.length - 1;

  return (
    <div className={styles.formatToolbar} role="toolbar" aria-label="小说正文排版工具栏">
      <div className={styles.formatGroup}>
        <ToolbarButton label="撤销 Ctrl+Z" onClick={onUndo} disabled={disabled || !canUndo}><span aria-hidden="true">↶</span></ToolbarButton>
        <ToolbarButton label="重做 Ctrl+Y" onClick={onRedo} disabled={disabled || !canRedo}><span aria-hidden="true">↷</span></ToolbarButton>
      </div>
      <span className={styles.formatDivider} role="separator" />
      <label className={styles.selectControl}>
        <span className={styles.srOnly}>标题层级</span>
        <select
          aria-label="标题层级"
          value=""
          disabled={disabled}
          onChange={(event) => onFormat(event.target.value as NovelEditorFormatAction)}
        >
          <option value="" disabled>标题</option>
          <option value="paragraph">正文</option>
          <option value="heading1">章节标题</option>
          <option value="heading2">场景标题</option>
          <option value="heading3">小节标题</option>
        </select>
      </label>
      <span className={styles.formatDivider} role="separator" />
      <div className={styles.formatGroup}>
        <ToolbarButton label="加粗 Ctrl+B" onClick={() => onFormat("bold")} disabled={disabled}><strong aria-hidden="true">B</strong></ToolbarButton>
        <ToolbarButton label="下划线 Ctrl+U" onClick={() => onFormat("underline")} disabled={disabled}><u aria-hidden="true">U</u></ToolbarButton>
        <ToolbarButton label="删除线 Ctrl+Shift+X" onClick={() => onFormat("strike")} disabled={disabled}><s aria-hidden="true">S</s></ToolbarButton>
      </div>
      <span className={styles.formatDivider} role="separator" />
      <div className={styles.formatGroup}>
        <ToolbarButton label="用 AI 润色选中的文字" onClick={onPolishSelection} disabled={disabled} accent>
          <span aria-hidden="true">AI</span><span>润色</span>
        </ToolbarButton>
        <ToolbarButton label="恢复到上次保存" onClick={onRestoreSaved} disabled={disabled || !dirty}><span aria-hidden="true">◷</span></ToolbarButton>
      </div>
      <span className={styles.formatSpacer} />
      <label className={styles.selectControl}>
        <span>字体</span>
        <select aria-label="编辑器字体" value={fontFamily} onChange={(event) => onFontFamilyChange(event.target.value as EditorFontFamily)}>
          <option value="serif">默认</option><option value="song">宋体</option><option value="kai">楷体</option><option value="sans">黑体</option>
        </select>
      </label>
      <div className={styles.fontSizeControl} role="group" aria-label="正文字号">
        <AppTooltip content="减小正文字号"><button
          type="button"
          onClick={() => onFontSizeChange(stepEditorFontSize(fontSize, -1))}
          disabled={!canDecreaseFontSize}
          aria-label={`减小正文字号，当前 ${fontSize} 像素`}
          
        >
          <span aria-hidden="true">A−</span>
        </button></AppTooltip>
        <output aria-live="polite" aria-label={`当前正文字号 ${fontSize} 像素`}>{fontSize}px</output>
        <AppTooltip content="增大正文字号"><button
          type="button"
          onClick={() => onFontSizeChange(stepEditorFontSize(fontSize, 1))}
          disabled={!canIncreaseFontSize}
          aria-label={`增大正文字号，当前 ${fontSize} 像素`}
          
        >
          <span aria-hidden="true">A+</span>
        </button></AppTooltip>
      </div>
      <label className={styles.selectControl}>
        <span>行距</span>
        <select aria-label="编辑器行距" value={lineHeight} onChange={(event) => onLineHeightChange(event.target.value as EditorLineHeight)}>
          {!["1", "1.25", "1.5", "1.75", "2", "2.25", "2.5", "2.75", "3"].includes(lineHeight) && <option value={lineHeight}>{lineHeight} 倍行距</option>}
          <option value="1">1 倍行距</option>
          <option value="1.25">1.25 倍行距</option>
          <option value="1.5">1.5 倍行距</option>
          <option value="1.75">1.75 倍行距</option>
          <option value="2">2 倍行距</option>
          <option value="2.25">2.25 倍行距</option>
          <option value="2.5">2.5 倍行距</option>
          <option value="2.75">2.75 倍行距</option>
          <option value="3">3 倍行距</option>
        </select>
      </label>
      <label className={styles.selectControl}>
        <span className={styles.srOnly}>编辑器排版</span>
        <select aria-label="编辑器排版" value={layoutMode} onChange={(event) => onLayoutModeChange(event.target.value as EditorLayoutMode)}>
          <option value="compact">紧凑排版</option><option value="comfortable">舒展排版</option><option value="immersive">沉浸排版</option>
        </select>
      </label>
      <AppTooltip content={`阅读进度 ${Math.round(Math.min(1, Math.max(0, readingProgress)) * 100)}%`}><div
        className={styles.readingProgress}
        role="progressbar"
        aria-label="文档阅读进度"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(1, Math.max(0, readingProgress)) * 100)}
        data-reading-progress
      >
        <span style={{ width: `${Math.round(Math.min(1, Math.max(0, readingProgress)) * 100)}%` }} />
        <em>{Math.round(Math.min(1, Math.max(0, readingProgress)) * 100)}%</em>
      </div></AppTooltip>
    </div>
  );
}
