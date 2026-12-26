"use client";

import {
  NOTE_ALLOWED_FONT_FAMILIES,
  NOTE_ALLOWED_FONT_SIZES,
  NOTE_ALLOWED_HIGHLIGHT_COLORS,
  NOTE_ALLOWED_TEXT_COLORS,
} from "@/lib/novel/note-editor-options";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import styles from "./NovelNotesLibrary.module.css";

const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const LOCAL_IMAGE_SOURCE = /^\/api\/novel\/notes\/images\/[0-9a-f-]{36}\.(?:png|jpg|gif|webp)$/iu;
const ALLOWED_TAGS = new Set([
    "P", "DIV", "BR", "H1", "H2", "H3", "STRONG", "B", "EM", "I", "U", "S", "STRIKE", "DEL",
  "UL", "OL", "LI", "BLOCKQUOTE", "HR", "A", "SPAN", "FONT", "FIGURE", "IMG",
]);
const BLOCK_TAGS = new Set(["P", "DIV", "H1", "H2", "H3", "LI", "UL", "OL", "BLOCKQUOTE", "FIGURE"]);
const TEXT_COLORS = new Set([
  ...NOTE_ALLOWED_TEXT_COLORS,
  "#1f2937", "#7a5c4f", "#a45f52", "#436b5c", "#456b87", "#75558a",
]);
const HIGHLIGHT_COLORS = new Set([
  ...NOTE_ALLOWED_HIGHLIGHT_COLORS,
  "#fff1a8", "#f7d7cf", "#dcebdd", "#dce8f4", "#eadff0", "transparent",
]);

export type NovelNoteFormatCommand =
  | "paragraph" | "heading1" | "heading2" | "heading3"
  | "bold" | "italic" | "underline" | "strike"
  | "fontFamily" | "fontSize"
  | "textColor" | "highlight"
  | "alignLeft" | "alignCenter" | "alignRight"
  | "bulletList" | "orderedList" | "divider";

export interface NovelNoteRichTextEditorHandle {
  applyFormat: (command: NovelNoteFormatCommand, value?: string) => void;
  chooseImage: () => void;
  focus: () => void;
}

interface NovelNoteRichTextEditorProps {
  noteId: string;
  richContent: string;
  noteTitle: string;
  editorRef: RefObject<NovelNoteRichTextEditorHandle | null>;
  onChange: (value: { richContent: string; content: string }) => void;
  onError: (message: string) => void;
}

interface OverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface UploadedImage {
  id: string;
  url: string;
  originalName: string;
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/"/gu, "&quot;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

function normalizeLink(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const candidate = /^www\./iu.test(trimmed) ? `https://${trimmed}` : trimmed;
  if (/^mailto:[^\s@]+@[^\s@]+$/iu.test(candidate)) return candidate;
  if (!/^https?:\/\//iu.test(candidate)) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function normalizeCssColor(value: string): string {
  const normalized = value.trim().toLocaleLowerCase();
  if (normalized === "transparent" || /^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/u.test(normalized)) return "transparent";
  const shortHex = normalized.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/u);
  if (shortHex) return `#${shortHex[1]}${shortHex[1]}${shortHex[2]}${shortHex[2]}${shortHex[3]}${shortHex[3]}`;
  if (/^#[0-9a-f]{6}$/u.test(normalized)) return normalized;
  const rgb = normalized.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:1(?:\.0+)?))?\s*\)$/u);
  if (!rgb) return "";
  const channels = rgb.slice(1, 4).map(Number);
  if (channels.some((channel) => channel > 255)) return "";
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function allowedColor(value: string, palette: Set<string>): boolean {
  return palette.has(normalizeCssColor(value));
}

function cleanElementStyle(element: HTMLElement): void {
  const alignment = element.style.textAlign;
  const fontSize = element.style.fontSize;
  const color = element.style.color;
  const background = element.style.backgroundColor;
  const width = element.style.width;
  element.removeAttribute("style");
  if (["left", "center", "right"].includes(alignment)) element.style.textAlign = alignment;
  if (["13px", "16px", "20px", "26px"].includes(fontSize) || NOTE_ALLOWED_FONT_SIZES.has(fontSize)) {
    element.style.fontSize = fontSize;
  }
  if (color && allowedColor(color, TEXT_COLORS)) element.style.color = color;
  if (background && allowedColor(background, HIGHLIGHT_COLORS)) element.style.backgroundColor = background;
  if (element.tagName === "FIGURE") {
    const percent = Number.parseFloat(width);
    if (width.endsWith("%") && Number.isFinite(percent)) element.style.width = `${Math.min(100, Math.max(24, Math.round(percent)))}%`;
    else element.style.width = "72%";
  }
}

function sanitizeClientHtml(value: string): string {
  const template = document.createElement("template");
  template.innerHTML = value;
  for (const element of [...template.content.querySelectorAll<HTMLElement>("*")]) {
    if (!ALLOWED_TAGS.has(element.tagName)) {
      if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH"].includes(element.tagName)) element.remove();
      else element.replaceWith(...Array.from(element.childNodes));
      continue;
    }
    cleanElementStyle(element);
    for (const attribute of [...element.attributes]) {
      const allowed = attribute.name === "style"
        || (element.tagName === "A" && ["href", "target", "rel"].includes(attribute.name))
        || (element.tagName === "FONT" && ["size", "color", "face"].includes(attribute.name))
        || (element.tagName === "FIGURE" && ["data-note-image", "data-align"].includes(attribute.name))
        || (element.tagName === "IMG" && ["src", "alt", "data-note-image-id"].includes(attribute.name))
        || (element.tagName === "OL" && attribute.name === "start");
      if (!allowed) element.removeAttribute(attribute.name);
    }
    if (element instanceof HTMLAnchorElement) {
      const href = normalizeLink(element.getAttribute("href") ?? "");
      if (!href) {
        element.replaceWith(...Array.from(element.childNodes));
        continue;
      }
      element.href = href;
      element.target = "_blank";
      element.rel = "noopener noreferrer";
    }
    if (element.tagName === "FONT") {
      const size = element.getAttribute("size");
      if (size && !["2", "3", "4", "5"].includes(size)) element.removeAttribute("size");
      const color = element.getAttribute("color") ?? "";
      if (!allowedColor(color, TEXT_COLORS)) element.removeAttribute("color");
      const face = element.getAttribute("face")?.trim() ?? "";
      if (!NOTE_ALLOWED_FONT_FAMILIES.has(face.toLowerCase())) element.removeAttribute("face");
    }
    if (element instanceof HTMLImageElement) {
      if (!LOCAL_IMAGE_SOURCE.test(element.getAttribute("src") ?? "")) {
        element.remove();
        continue;
      }
      element.alt = element.alt.slice(0, 120);
    }
    if (element.tagName === "FIGURE") {
      element.dataset.noteImage = "true";
      if (!["left", "center", "right"].includes(element.dataset.align ?? "")) element.dataset.align = "center";
    }
  }
  for (const figure of [...template.content.querySelectorAll("figure")]) {
    if (!figure.querySelector("img")) figure.remove();
  }
  return template.innerHTML.trim();
}

function plainTextFromHtml(value: string): string {
  const template = document.createElement("template");
  template.innerHTML = value;
  const parts: string[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? "");
      return;
    }
    if (!(node instanceof HTMLElement)) {
      node.childNodes.forEach(visit);
      return;
    }
    if (node.tagName === "IMG" || node.tagName === "FIGURE") return;
    if (node.tagName === "BR" || node.tagName === "HR") {
      parts.push("\n");
      return;
    }
    node.childNodes.forEach(visit);
    if (BLOCK_TAGS.has(node.tagName)) parts.push("\n");
  };
  template.content.childNodes.forEach(visit);
  return parts.join("")
    .replace(/[\u200b-\u200d\ufeff]/gu, "")
    .replace(/\u00a0/gu, " ")
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => line.replace(/[\t ]+/gu, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function prepareRuntimeImages(root: HTMLElement): void {
  for (const figure of [...root.querySelectorAll<HTMLElement>("figure[data-note-image]")]) {
    figure.contentEditable = "false";
    figure.draggable = false;
    const image = figure.querySelector<HTMLImageElement>("img");
    if (image) {
      image.draggable = false;
      image.decoding = "async";
    }
  }
}

function selectedFiles(items: DataTransferItemList): File[] {
  return [...items]
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));
}

function linkifyTypedUrls(root: HTMLElement): boolean {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const candidates: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    if (node.data && !node.parentElement?.closest("a")) candidates.push(node);
    current = walker.nextNode();
  }
  let changed = false;
  const pattern = /(?:https?:\/\/|www\.)[^\s<>]+/giu;
  for (const node of candidates) {
    const matches = [...node.data.matchAll(pattern)];
    if (matches.length === 0 || !node.parentNode) continue;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const match of matches) {
      const index = match.index ?? 0;
      const raw = match[0];
      const urlText = raw.replace(/[，。！？；：、,.!?;:]+$/gu, "");
      const trailing = raw.slice(urlText.length);
      const href = normalizeLink(urlText);
      fragment.append(document.createTextNode(node.data.slice(cursor, index)));
      if (href) {
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.textContent = urlText;
        fragment.append(anchor);
        changed = true;
      } else {
        fragment.append(document.createTextNode(urlText));
      }
      if (trailing) fragment.append(document.createTextNode(trailing));
      cursor = index + raw.length;
    }
    fragment.append(document.createTextNode(node.data.slice(cursor)));
    node.replaceWith(fragment);
  }
  return changed;
}

export function NovelNoteRichTextEditor({
  noteId,
  richContent,
  noteTitle,
  editorRef,
  onChange,
  onError,
}: NovelNoteRichTextEditorProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const replacementInputRef = useRef<HTMLInputElement>(null);
  const lastRangeRef = useRef<Range | null>(null);
  const selectedFigureRef = useRef<HTMLElement | null>(null);
  const renderedHtmlRef = useRef<string | null>(null);
  const activeNoteIdRef = useRef(noteId);
  const mountedRef = useRef(true);
  const [imageRect, setImageRect] = useState<OverlayRect | null>(null);
  const [uploading, setUploading] = useState(false);
  activeNoteIdRef.current = noteId;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const syncEmptyState = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const empty = plainTextFromHtml(root.innerHTML).length === 0 && !root.querySelector("figure[data-note-image]");
    root.dataset.empty = empty ? "true" : "false";
  }, []);

  const commitFromDom = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const canonical = sanitizeClientHtml(root.innerHTML);
    renderedHtmlRef.current = canonical;
    syncEmptyState();
    onChange({ richContent: canonical, content: plainTextFromHtml(canonical) });
  }, [onChange, syncEmptyState]);

  const updateImageOverlay = useCallback(() => {
    const figure = selectedFigureRef.current;
    const shell = shellRef.current;
    if (!figure?.isConnected || !shell) {
      selectedFigureRef.current = null;
      setImageRect(null);
      return;
    }
    const rect = figure.getBoundingClientRect();
    const shellRect = shell.getBoundingClientRect();
    setImageRect({ left: rect.left - shellRect.left, top: rect.top - shellRect.top, width: rect.width, height: rect.height });
  }, []);

  const rememberSelection = useCallback(() => {
    const root = rootRef.current;
    const selection = window.getSelection();
    if (!root || !selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (root.contains(range.commonAncestorContainer)) lastRangeRef.current = range.cloneRange();
  }, []);

  const restoreSelection = useCallback((preferred?: Range | null): Range | null => {
    const root = rootRef.current;
    const selection = window.getSelection();
    if (!root || !selection) return null;
    const live = selection.rangeCount > 0 && root.contains(selection.getRangeAt(0).commonAncestorContainer)
      ? selection.getRangeAt(0).cloneRange()
      : null;
    const candidate = preferred ?? live ?? lastRangeRef.current;
    const range = candidate && root.contains(candidate.commonAncestorContainer) ? candidate.cloneRange() : document.createRange();
    if (!candidate || !root.contains(candidate.commonAncestorContainer)) {
      range.selectNodeContents(root);
      range.collapse(false);
    }
    root.focus();
    selection.removeAllRanges();
    selection.addRange(range);
    lastRangeRef.current = range.cloneRange();
    return range;
  }, []);

  const runCommand = useCallback((command: NovelNoteFormatCommand, value?: string) => {
    if (!restoreSelection()) return;
    document.execCommand("styleWithCSS", false, "false");
    const commands: Partial<Record<NovelNoteFormatCommand, [string, string?]>> = {
      paragraph: ["formatBlock", "p"],
      heading1: ["formatBlock", "h1"],
      heading2: ["formatBlock", "h2"],
      heading3: ["formatBlock", "h3"],
      bold: ["bold"],
      italic: ["italic"],
      underline: ["underline"],
      strike: ["strikeThrough"],
      fontFamily: ["fontName", value],
      textColor: ["foreColor", value ?? "#1f2937"],
      highlight: ["hiliteColor", value ?? "#fff1a8"],
      alignLeft: ["justifyLeft"],
      alignCenter: ["justifyCenter"],
      alignRight: ["justifyRight"],
      bulletList: ["insertUnorderedList"],
      orderedList: ["insertOrderedList"],
      divider: ["insertHorizontalRule"],
    };
    if (command === "fontSize") {
      if (!value || !NOTE_ALLOWED_FONT_SIZES.has(`${value}pt`)) return;
      document.execCommand("fontSize", false, "7");
      const root = rootRef.current;
      for (const font of [...(root?.querySelectorAll<HTMLElement>('font[size="7"]') ?? [])]) {
        font.removeAttribute("size");
        font.style.fontSize = `${value}pt`;
      }
      prepareRuntimeImages(root as HTMLElement);
      commitFromDom();
      rememberSelection();
      return;
    }
    if (command === "fontFamily" && (!value || !NOTE_ALLOWED_FONT_FAMILIES.has(value.toLowerCase()))) return;
    const definition = commands[command];
    if (!definition) return;
    document.execCommand(definition[0], false, definition[1]);
    prepareRuntimeImages(rootRef.current as HTMLElement);
    commitFromDom();
    rememberSelection();
  }, [commitFromDom, rememberSelection, restoreSelection]);

  const insertHtml = useCallback((html: string, range?: Range | null) => {
    const root = rootRef.current;
    if (!root) return;
    restoreSelection(range);
    document.execCommand("insertHTML", false, html);
    prepareRuntimeImages(root);
    commitFromDom();
    rememberSelection();
  }, [commitFromDom, rememberSelection, restoreSelection]);

  const uploadFile = useCallback(async (file: File): Promise<UploadedImage> => {
    if (!file.type.startsWith("image/") || file.size <= 0 || file.size > IMAGE_MAX_BYTES) {
      throw new Error("请选择不超过 8 MB 的 PNG、JPEG、GIF 或 WebP 图片");
    }
    const body = new FormData();
    body.set("image", file);
    const response = await fetch("/api/novel/notes/images", { method: "POST", body });
    const payload = await response.json() as { image?: UploadedImage; error?: { message?: string } };
    if (!response.ok || !payload.image) throw new Error(payload.error?.message || "图片暂时无法插入");
    return payload.image;
  }, []);

  const uploadAndInsert = useCallback(async (files: File[], range?: Range | null) => {
    if (files.length === 0) return;
    const targetNoteId = activeNoteIdRef.current;
    setUploading(true);
    try {
      const assets = await Promise.all(files.map(uploadFile));
      if (!mountedRef.current || activeNoteIdRef.current !== targetNoteId) return;
      restoreSelection(range);
      for (const asset of assets) {
        document.execCommand("insertHTML", false,
          `<figure data-note-image="true" data-align="center" style="width: 72%" contenteditable="false"><img src="${escapeAttribute(asset.url)}" data-note-image-id="${escapeAttribute(asset.id)}" alt="${escapeAttribute(asset.originalName)}"></figure><p><br></p>`);
      }
      prepareRuntimeImages(rootRef.current as HTMLElement);
      commitFromDom();
    } catch (error) {
      if (mountedRef.current && activeNoteIdRef.current === targetNoteId) {
        onError(error instanceof Error ? error.message : "图片暂时无法插入");
      }
    } finally {
      if (mountedRef.current) setUploading(false);
    }
  }, [commitFromDom, onError, restoreSelection, uploadFile]);

  const handlePaste = useCallback((event: ClipboardEvent<HTMLDivElement>) => {
    const range = lastRangeRef.current?.cloneRange() ?? null;
    const files = selectedFiles(event.clipboardData.items);
    const html = event.clipboardData.getData("text/html");
    const plain = event.clipboardData.getData("text/plain");
    event.preventDefault();
    if (html) {
      const sanitized = sanitizeClientHtml(html);
      if (sanitized) insertHtml(sanitized, range);
    } else if (plain) {
      const link = normalizeLink(plain);
      insertHtml(link
        ? `<a href="${escapeAttribute(link)}" target="_blank" rel="noopener noreferrer">${escapeAttribute(plain.trim())}</a>`
        : escapeAttribute(plain).replace(/\r\n?|\n/gu, "<br>"), range);
    }
    if (files.length > 0) void uploadAndInsert(files, lastRangeRef.current?.cloneRange() ?? range);
  }, [insertHtml, uploadAndInsert]);

  const handleDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    const files = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
    if (files.length === 0) return;
    event.preventDefault();
    const range = document.caretRangeFromPoint?.(event.clientX, event.clientY) ?? lastRangeRef.current;
    void uploadAndInsert(files, range?.cloneRange() ?? null);
  }, [uploadAndInsert]);

  const selectFigure = useCallback((figure: HTMLElement) => {
    selectedFigureRef.current = figure;
    window.requestAnimationFrame(updateImageOverlay);
  }, [updateImageOverlay]);

  const setImageSize = useCallback((percent: number) => {
    const figure = selectedFigureRef.current;
    if (!figure) return;
    figure.style.width = `${Math.min(100, Math.max(24, Math.round(percent)))}%`;
    updateImageOverlay();
    commitFromDom();
  }, [commitFromDom, updateImageOverlay]);

  const setImageAlignment = useCallback((alignment: "left" | "center" | "right") => {
    const figure = selectedFigureRef.current;
    if (!figure) return;
    figure.dataset.align = alignment;
    updateImageOverlay();
    commitFromDom();
  }, [commitFromDom, updateImageOverlay]);

  const deleteSelectedImage = useCallback(() => {
    const figure = selectedFigureRef.current;
    if (!figure) return;
    const adjacent = figure.nextElementSibling ?? figure.previousElementSibling;
    figure.remove();
    selectedFigureRef.current = null;
    setImageRect(null);
    commitFromDom();
    (adjacent as HTMLElement | null)?.focus?.();
    rootRef.current?.focus();
  }, [commitFromDom]);

  const replaceSelectedImage = useCallback(async (file: File | null) => {
    const figure = selectedFigureRef.current;
    if (!file || !figure) return;
    const targetNoteId = activeNoteIdRef.current;
    setUploading(true);
    try {
      const asset = await uploadFile(file);
      if (!mountedRef.current || activeNoteIdRef.current !== targetNoteId || !figure.isConnected) return;
      const image = figure.querySelector<HTMLImageElement>("img");
      if (!image) return;
      image.src = asset.url;
      image.dataset.noteImageId = asset.id;
      image.alt = asset.originalName;
      commitFromDom();
      updateImageOverlay();
    } catch (error) {
      if (mountedRef.current && activeNoteIdRef.current === targetNoteId) {
        onError(error instanceof Error ? error.message : "图片暂时无法替换");
      }
    } finally {
      if (mountedRef.current) setUploading(false);
      if (replacementInputRef.current) replacementInputRef.current.value = "";
    }
  }, [commitFromDom, onError, updateImageOverlay, uploadFile]);

  const startImageResize = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const figure = selectedFigureRef.current;
    const root = rootRef.current;
    if (!figure || !root) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = figure.getBoundingClientRect().width;
    const available = root.getBoundingClientRect().width;
    const move = (pointerEvent: PointerEvent) => {
      const next = ((startWidth + pointerEvent.clientX - startX) / available) * 100;
      figure.style.width = `${Math.min(100, Math.max(24, Math.round(next)))}%`;
      updateImageOverlay();
    };
    const finish = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      commitFromDom();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish, { once: true });
  }, [commitFromDom, updateImageOverlay]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || renderedHtmlRef.current === richContent) return;
    const canonical = sanitizeClientHtml(richContent);
    root.innerHTML = canonical;
    renderedHtmlRef.current = canonical;
    prepareRuntimeImages(root);
    lastRangeRef.current = null;
    selectedFigureRef.current = null;
    setImageRect(null);
    syncEmptyState();
  }, [richContent, syncEmptyState]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() => updateImageOverlay());
    observer.observe(root);
    root.addEventListener("scroll", updateImageOverlay, { passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", updateImageOverlay);
    };
  }, [updateImageOverlay]);

  useImperativeHandle(editorRef, () => ({
    applyFormat: runCommand,
    chooseImage: () => imageInputRef.current?.click(),
    focus: () => rootRef.current?.focus(),
  }), [runCommand]);

  return (
    <div ref={shellRef} className={styles.noteRichEditorShell}>
      <div
        ref={rootRef}
        className={styles.noteRichEditor}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-label={`${noteTitle || "无标题"}正文编辑区`}
        aria-multiline="true"
        spellCheck
        tabIndex={0}
        data-placeholder="开始写作……"
        data-empty="true"
        onInput={commitFromDom}
        onMouseUp={rememberSelection}
        onKeyUp={rememberSelection}
        onPaste={handlePaste}
        onDrop={handleDrop}
        onDragOver={(event) => {
          if ([...event.dataTransfer.items].some((item) => item.kind === "file" && item.type.startsWith("image/"))) event.preventDefault();
        }}
        onClick={(event) => {
          const target = event.target as HTMLElement;
          const figure = target.closest<HTMLElement>("figure[data-note-image]");
          const anchor = target.closest<HTMLAnchorElement>("a");
          if (figure) {
            event.preventDefault();
            selectFigure(figure);
          } else if (anchor && rootRef.current?.contains(anchor)) {
            event.preventDefault();
            window.open(anchor.href, "_blank", "noopener,noreferrer");
          } else {
            selectedFigureRef.current = null;
            setImageRect(null);
          }
        }}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (selectedFigureRef.current && (event.key === "Delete" || event.key === "Backspace")) {
            event.preventDefault();
            deleteSelectedImage();
            return;
          }
          if (!(event.ctrlKey || event.metaKey)) return;
          const key = event.key.toLocaleLowerCase();
          if (["b", "i", "u"].includes(key)) event.preventDefault();
          if (key === "b") runCommand("bold");
          else if (key === "i") runCommand("italic");
          else if (key === "u") runCommand("underline");
        }}
        onBlur={(event) => {
          if (event.relatedTarget instanceof Node && shellRef.current?.contains(event.relatedTarget)) return;
          if (rootRef.current && linkifyTypedUrls(rootRef.current)) commitFromDom();
        }}
      />

      {imageRect && (
        <div className={styles.imageSelectionOverlay} style={{ left: imageRect.left, top: imageRect.top, width: imageRect.width, height: imageRect.height }} aria-label="图片已选中">
          <div className={styles.imageActionBar} role="toolbar" aria-label="图片操作">
            <div role="group" aria-label="图片大小">
              <button type="button" onClick={() => setImageSize(36)}>小</button>
              <button type="button" onClick={() => setImageSize(60)}>中</button>
              <button type="button" onClick={() => setImageSize(82)}>大</button>
              <button type="button" onClick={() => setImageSize(100)}>适应正文</button>
            </div>
            <span role="separator" />
            <div role="group" aria-label="图片对齐">
              <button type="button" onClick={() => setImageAlignment("left")} aria-label="图片左对齐">左对齐</button>
              <button type="button" onClick={() => setImageAlignment("center")} aria-label="图片居中">居中</button>
              <button type="button" onClick={() => setImageAlignment("right")} aria-label="图片右对齐">右对齐</button>
            </div>
            <span role="separator" />
            <button type="button" onClick={() => replacementInputRef.current?.click()}>替换图片</button>
            <button type="button" className={styles.imageDeleteButton} onClick={deleteSelectedImage}>删除图片</button>
          </div>
          <button type="button" className={styles.imageResizeHandle} data-image-resize-handle aria-label="拖动调整图片大小" onPointerDown={startImageResize} />
        </div>
      )}

      {uploading && <div className={styles.imageUploadStatus} role="status">正在整理图片…</div>}
      <input
        ref={imageInputRef}
        className={styles.hiddenFileInput}
        type="file"
        tabIndex={-1}
        aria-hidden="true"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        onChange={(event) => {
          void uploadAndInsert([...(event.target.files ?? [])], lastRangeRef.current?.cloneRange() ?? null);
          event.target.value = "";
        }}
      />
      <input
        ref={replacementInputRef}
        className={styles.hiddenFileInput}
        type="file"
        tabIndex={-1}
        aria-hidden="true"
        accept={IMAGE_ACCEPT}
        onChange={(event) => void replaceSelectedImage(event.target.files?.[0] ?? null)}
      />
    </div>
  );
}
