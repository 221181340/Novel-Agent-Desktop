"use client";
import { AppTooltip } from "../ui/AppTooltip";

import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";

import {
  NOTE_FONT_FAMILIES,
  NOTE_FONT_SIZES,
  NOTE_HIGHLIGHT_COLOR_GROUPS,
  NOTE_TEXT_COLOR_GROUPS,
  type NoteColorGroup,
} from "@/lib/novel/note-editor-options";

import type { NovelNoteFormatCommand } from "./NovelNoteRichTextEditor";
import styles from "./NovelNotesLibrary.module.css";

type PaletteKind = "text" | "highlight";

interface NovelNoteFormatToolbarProps {
  onFormat: (command: NovelNoteFormatCommand, value?: string) => void;
  onChooseImage: () => void;
}

function FormatChevron() {
  return (
    <svg className={styles.noteFormatChevron} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ColorPalette({
  groups,
  kind,
  anchor,
  onSelect,
  onClose,
}: {
  groups: NoteColorGroup[];
  kind: PaletteKind;
  anchor: DOMRect;
  onSelect: (value: string) => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeFromOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) onClose();
    };
    const closeFromKeyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
    };
  }, [onClose]);

  const maxLeft = Math.max(12, window.innerWidth - 294);
  const left = Math.min(Math.max(12, anchor.left), maxLeft);
  const showAbove = anchor.bottom + 350 > window.innerHeight && anchor.top > 350;

  return createPortal(
    <div
      ref={menuRef}
      className={styles.noteColorMenu}
      style={{ left, ...(showAbove ? { bottom: window.innerHeight - anchor.top + 6 } : { top: anchor.bottom + 6 }) }}
      role="dialog"
      aria-label={kind === "text" ? "文字颜色选项" : "背景高亮选项"}
      onMouseDown={(event) => event.preventDefault()}
    >
      {groups.map((group) => (
        <section key={group.label} className={styles.noteColorGroup} aria-label={group.label}>
          <strong>{group.label}</strong>
          <div className={styles.noteColorGrid}>
            {group.colors.map((color) => (
              <AppTooltip key={color.value} content={color.label}><button
                key={color.value}
                type="button"
                className={color.value === "transparent" ? styles.noteColorNone : styles.noteColorSwatch}
                style={color.value === "transparent" ? undefined : { backgroundColor: color.value }}
                aria-label={color.label}
                
                onClick={() => onSelect(color.value)}
              >
                {color.value === "transparent" && <span aria-hidden="true">×</span>}
              </button></AppTooltip>
            ))}
          </div>
        </section>
      ))}
    </div>,
    document.body,
  );
}

export function NovelNoteFormatToolbar({ onFormat, onChooseImage }: NovelNoteFormatToolbarProps) {
  const [openPalette, setOpenPalette] = useState<PaletteKind | null>(null);
  const [paletteAnchor, setPaletteAnchor] = useState<DOMRect | null>(null);
  const [textColor, setTextColor] = useState("#000000");
  const [highlightColor, setHighlightColor] = useState("#fff2cc");
  const textTriggerRef = useRef<HTMLButtonElement>(null);
  const highlightTriggerRef = useRef<HTMLButtonElement>(null);
  const stopToolbarBlur = (event: React.MouseEvent) => event.preventDefault();

  const togglePalette = (kind: PaletteKind) => {
    const trigger = kind === "text" ? textTriggerRef.current : highlightTriggerRef.current;
    setPaletteAnchor(trigger?.getBoundingClientRect() ?? null);
    setOpenPalette((current) => current === kind ? null : kind);
  };

  const chooseColor = (kind: PaletteKind, value: string) => {
    if (kind === "text") {
      setTextColor(value);
      onFormat("textColor", value);
    } else {
      setHighlightColor(value);
      onFormat("highlight", value);
    }
    setOpenPalette(null);
  };

  return (
    <div className={styles.noteFormatToolbar} role="toolbar" aria-label="笔记格式工具栏">
      <label className={styles.noteFormatSelectLabel}>
        <span className="sr-only">文字样式</span>
        <select aria-label="文字样式" defaultValue="" onChange={(event) => { onFormat(event.target.value as NovelNoteFormatCommand); event.target.value = ""; }}>
          <option value="" disabled>样式</option>
          <option value="paragraph">正文</option>
          <option value="heading1">一级标题</option>
          <option value="heading2">二级标题</option>
          <option value="heading3">三级标题</option>
        </select>
      </label>

      <label className={`${styles.noteFormatSelectLabel} ${styles.noteFontSelect}`}>
        <span className="sr-only">字体</span>
        <select aria-label="字体" defaultValue="" onChange={(event) => { onFormat("fontFamily", event.target.value); event.target.value = ""; }}>
          <option value="" disabled>字体</option>
          {NOTE_FONT_FAMILIES.map((font) => <option key={font.value} value={font.value} style={{ fontFamily: font.stack }}>{font.label}</option>)}
        </select>
      </label>

      <label className={`${styles.noteFormatSelectLabel} ${styles.noteSizeSelect}`}>
        <span className="sr-only">字号</span>
        <select aria-label="字号" defaultValue="" onChange={(event) => { onFormat("fontSize", event.target.value); event.target.value = ""; }}>
          <option value="" disabled>字号</option>
          {NOTE_FONT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
        </select>
      </label>

      <span className={styles.noteFormatDivider} role="separator" />
      <AppTooltip content="粗体 Ctrl+B"><button type="button" onMouseDown={stopToolbarBlur} onClick={() => onFormat("bold")} aria-label="粗体" ><strong>B</strong></button></AppTooltip>
      <AppTooltip content="斜体 Ctrl+I"><button type="button" onMouseDown={stopToolbarBlur} onClick={() => onFormat("italic")} aria-label="斜体" ><em>I</em></button></AppTooltip>
      <AppTooltip content="下划线 Ctrl+U"><button type="button" onMouseDown={stopToolbarBlur} onClick={() => onFormat("underline")} aria-label="下划线" ><u>U</u></button></AppTooltip>
      <AppTooltip content="删除线"><button type="button" onMouseDown={stopToolbarBlur} onClick={() => onFormat("strike")} aria-label="删除线" ><s>S</s></button></AppTooltip>

      <span className={styles.noteFormatLineBreak} aria-hidden="true" />

      <div className={styles.noteColorSplit} role="group" aria-label="文字颜色">
        <AppTooltip content="应用文字颜色"><button ref={textTriggerRef} type="button" className={styles.noteColorApply} onMouseDown={stopToolbarBlur} onClick={() => onFormat("textColor", textColor)} aria-label="应用文字颜色" >
          <span aria-hidden="true">A</span><i style={{ backgroundColor: textColor }} />
        </button></AppTooltip>
        <AppTooltip content="选择文字颜色"><button type="button" className={styles.noteColorExpand} onMouseDown={stopToolbarBlur} onClick={() => togglePalette("text")} aria-label="展开文字颜色" aria-expanded={openPalette === "text"} ><FormatChevron /></button></AppTooltip>
      </div>
      <div className={styles.noteColorSplit} role="group" aria-label="背景高亮">
        <AppTooltip content="应用背景高亮"><button ref={highlightTriggerRef} type="button" className={styles.noteColorApply} onMouseDown={stopToolbarBlur} onClick={() => onFormat("highlight", highlightColor)} aria-label="应用背景高亮" >
          <span aria-hidden="true">A</span><i style={{ backgroundColor: highlightColor }} />
        </button></AppTooltip>
        <AppTooltip content="选择背景高亮"><button type="button" className={styles.noteColorExpand} onMouseDown={stopToolbarBlur} onClick={() => togglePalette("highlight")} aria-label="展开背景高亮" aria-expanded={openPalette === "highlight"} ><FormatChevron /></button></AppTooltip>
      </div>

      <span className={styles.noteFormatDivider} role="separator" />
      <label className={styles.noteFormatSelectLabel}>
        <span className="sr-only">对齐方式</span>
        <select aria-label="对齐方式" defaultValue="" onChange={(event) => { onFormat(event.target.value as NovelNoteFormatCommand); event.target.value = ""; }}>
          <option value="" disabled>对齐</option>
          <option value="alignLeft">左对齐</option><option value="alignCenter">居中</option><option value="alignRight">右对齐</option>
        </select>
      </label>
      <AppTooltip content="无序列表"><button type="button" onMouseDown={stopToolbarBlur} onClick={() => onFormat("bulletList")} aria-label="无序列表" >•</button></AppTooltip>
      <AppTooltip content="有序列表"><button type="button" onMouseDown={stopToolbarBlur} onClick={() => onFormat("orderedList")} aria-label="有序列表" >1.</button></AppTooltip>
      <AppTooltip content="分割线"><button type="button" onMouseDown={stopToolbarBlur} onClick={() => onFormat("divider")} aria-label="分割线" >—</button></AppTooltip>
      <AppTooltip content="插入图片"><button type="button" className={styles.noteImageInsert} onMouseDown={stopToolbarBlur} onClick={onChooseImage} aria-label="插入图片" ><span aria-hidden="true">▧</span></button></AppTooltip>

      {openPalette && paletteAnchor && (
        <ColorPalette
          groups={openPalette === "text" ? NOTE_TEXT_COLOR_GROUPS : NOTE_HIGHLIGHT_COLOR_GROUPS}
          kind={openPalette}
          anchor={paletteAnchor}
          onSelect={(value) => chooseColor(openPalette, value)}
          onClose={() => setOpenPalette(null)}
        />
      )}
    </div>
  );
}
