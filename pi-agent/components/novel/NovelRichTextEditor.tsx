"use client";

import { useCallback, useEffect, useRef } from "react";
import type { KeyboardEvent, RefObject } from "react";

import {
  editorHtmlToMarkdown,
  markdownToEditorHtml,
  type NovelEditorFormatAction,
} from "@/lib/novel/editor-formatting";

import styles from "./NovelDocumentEditor.module.css";

interface Props {
  content: string;
  disabled: boolean;
  documentTitle: string | null;
  editorRef?: RefObject<NovelRichTextEditorHandle | null>;
  onChange: (content: string) => void;
  onBlur: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

export interface NovelRichTextEditorHandle {
  applyFormat: (action: NovelEditorFormatAction) => void;
  getSelectedText: () => string;
  getPlainText: () => string;
  focus: () => void;
}

const ALLOWED_TAGS = new Set(["BR", "CODE", "DIV", "EM", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "OL", "P", "S", "STRONG", "U", "UL", "BLOCKQUOTE"]);

function sanitizeEditorHtml(value: string) {
  if (typeof document === "undefined") return value;
  const template = document.createElement("template");
  template.innerHTML = value;
  const elements = [...template.content.querySelectorAll<HTMLElement>("*")];
  for (const element of elements) {
    if (!ALLOWED_TAGS.has(element.tagName)) {
      if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED"].includes(element.tagName)) element.remove();
      else element.replaceWith(...Array.from(element.childNodes));
      continue;
    }
    for (const attribute of [...element.attributes]) element.removeAttribute(attribute.name);
  }
  return template.innerHTML;
}

const COMMANDS: Record<NovelEditorFormatAction, { command: string; value?: string }> = {
  paragraph: { command: "formatBlock", value: "div" },
  heading1: { command: "formatBlock", value: "h1" },
  heading2: { command: "formatBlock", value: "h2" },
  heading3: { command: "formatBlock", value: "h3" },
  bold: { command: "bold" },
  underline: { command: "underline" },
  strike: { command: "strikeThrough" },
  bulletList: { command: "insertUnorderedList" },
  orderedList: { command: "insertOrderedList" },
  indent: { command: "indent" },
  outdent: { command: "outdent" },
};

const INLINE_TAGS = {
  bold: "strong",
  underline: "u",
  strike: "s",
} as const;

type SelectionMarkers = {
  start: HTMLSpanElement;
  end: HTMLSpanElement;
};

/**
 * A formatting command can split and move the text nodes that a Range points
 * at.  Empty marker spans give us stable DOM anchors while the command runs,
 * so a selection spanning several blocks can be rebuilt afterwards.
 */
const SELECTION_MARKER_ATTRIBUTE = "data-editor-selection-marker";

export function NovelRichTextEditor({
  content,
  disabled,
  documentTitle,
  editorRef,
  onChange,
  onBlur,
  onUndo,
  onRedo,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const lastRangeRef = useRef<Range | null>(null);
  const renderedContentRef = useRef<string | null>(null);

  const focus = useCallback(() => {
    rootRef.current?.focus();
  }, []);

  const getSelectedText = useCallback(() => {
    const root = rootRef.current;
    if (!root) return "";
    const selection = window.getSelection();
    const liveRange = selection && selection.rangeCount > 0
      && root.contains(selection.anchorNode)
      && root.contains(selection.focusNode)
      ? selection.getRangeAt(0)
      : null;
    const remembered = lastRangeRef.current;
    // The browser selection is the user's latest intent.  A remembered range
    // is only a fallback for the brief moment when a toolbar click moves focus
    // away from the editor and the native selection becomes unavailable.
    const range = liveRange && !liveRange.collapsed
      ? liveRange
      : remembered && root.contains(remembered.commonAncestorContainer)
        ? remembered
        : liveRange;
    if (!range) return "";
    lastRangeRef.current = range.cloneRange();
    return range.toString();
  }, []);

  const rememberSelection = useCallback(() => {
    const root = rootRef.current;
    const selection = window.getSelection();
    if (!root || !selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (root.contains(range.commonAncestorContainer)) lastRangeRef.current = range.cloneRange();
  }, []);

  useEffect(() => {
    const listener = () => rememberSelection();
    document.addEventListener("selectionchange", listener);
    return () => document.removeEventListener("selectionchange", listener);
  }, [rememberSelection]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || composingRef.current || renderedContentRef.current === content) return;
    root.innerHTML = markdownToEditorHtml(content);
    renderedContentRef.current = content;
    // React replaces the editable DOM during undo/redo or an AI refresh.
    // A Range from the previous tree is no longer valid, so never replay it
    // into a detached node on the next toolbar command.
    lastRangeRef.current = null;
  }, [content]);

  const restoreSelection = useCallback(() => {
    const root = rootRef.current;
    if (!root) return false;
    const selection = window.getSelection();
    if (!selection) return false;
    const liveRange = selection.rangeCount > 0
      && root.contains(selection.anchorNode)
      && root.contains(selection.focusNode)
      ? selection.getRangeAt(0).cloneRange()
      : null;
    const remembered = lastRangeRef.current;
    const range = liveRange && !liveRange.collapsed
      ? liveRange
      : remembered && root.contains(remembered.commonAncestorContainer)
        ? remembered
        : liveRange;
    if (!range) return false;
    root.focus();
    selection.removeAllRanges();
    selection.addRange(range);
    lastRangeRef.current = range.cloneRange();
    return true;
  }, []);

  const createSelectionMarkers = useCallback((): SelectionMarkers | null => {
    const root = rootRef.current;
    const selection = window.getSelection();
    if (!root || !selection || selection.rangeCount === 0) return null;
    const sourceRange = selection.getRangeAt(0);
    if (
      sourceRange.collapsed
      || !root.contains(sourceRange.startContainer)
      || !root.contains(sourceRange.endContainer)
    ) return null;

    const start = document.createElement("span");
    const end = document.createElement("span");
    start.setAttribute(SELECTION_MARKER_ATTRIBUTE, "start");
    end.setAttribute(SELECTION_MARKER_ATTRIBUTE, "end");
    start.setAttribute("aria-hidden", "true");
    end.setAttribute("aria-hidden", "true");

    try {
      // Insert the end first so offsets in a single text node remain valid
      // when the start marker is inserted afterwards.
      const endRange = sourceRange.cloneRange();
      endRange.collapse(false);
      endRange.insertNode(end);
      const startRange = sourceRange.cloneRange();
      startRange.collapse(true);
      startRange.insertNode(start);
    } catch {
      start.remove();
      end.remove();
      return null;
    }
    return { start, end };
  }, []);

  const restoreSelectionMarkers = useCallback((markers: SelectionMarkers, removeMarkers = true) => {
    const root = rootRef.current;
    const selection = window.getSelection();
    const { start, end } = markers;
    const connected = Boolean(
      root
      && selection
      && start.isConnected
      && end.isConnected
      && root.contains(start)
      && root.contains(end),
    );
    if (!connected || !root || !selection) {
      start.remove();
      end.remove();
      return false;
    }

    try {
      const range = document.createRange();
      range.setStartAfter(start);
      range.setEndBefore(end);
      root.focus();
      selection.removeAllRanges();
      selection.addRange(range);
      if (!removeMarkers) {
        lastRangeRef.current = range.cloneRange();
        return true;
      }

      // Do not rely on a live Range to adjust itself while both anchors are
      // removed.  Chromium can clear a cross-block Selection when one of the
      // anchors lived inside an element that was unwrapped during formatting.
      // Capture the marker parent/index after formatting and rebuild explicit
      // element boundary points once the marker nodes are gone.
      const startParent = start.parentNode;
      const endParent = end.parentNode;
      const startIndex = startParent ? Array.prototype.indexOf.call(startParent.childNodes, start) : -1;
      const endIndex = endParent ? Array.prototype.indexOf.call(endParent.childNodes, end) : -1;
      const sameParent = startParent !== null && startParent === endParent;
      end.remove();
      start.remove();
      if (
        startParent
        && endParent
        && startIndex >= 0
        && endIndex >= 0
        && root.contains(startParent)
        && root.contains(endParent)
      ) {
        const restored = document.createRange();
        const startOffset = Math.min(startIndex, startParent.childNodes.length);
        const endOffset = Math.min(
          Math.max(0, endIndex - (sameParent && startIndex < endIndex ? 1 : 0)),
          endParent.childNodes.length,
        );
        restored.setStart(startParent, startOffset);
        restored.setEnd(endParent, endOffset);
        selection.removeAllRanges();
        selection.addRange(restored);
        lastRangeRef.current = restored.cloneRange();
      }
      return true;
    } catch {
      start.remove();
      end.remove();
      return false;
    }
  }, []);

  const commitFromDom = useCallback(() => {
    if (composingRef.current) return;
    const root = rootRef.current;
    if (!root) return;
    const sanitized = sanitizeEditorHtml(root.innerHTML);
    if (sanitized !== root.innerHTML) root.innerHTML = sanitized;
    const nextContent = editorHtmlToMarkdown(sanitized);
    renderedContentRef.current = nextContent;
    onChange(nextContent);
    rememberSelection();
  }, [onChange, rememberSelection]);

  const findInlineAncestor = useCallback((node: Node, tagName: string, root: HTMLElement) => {
    let element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node as HTMLElement;
    const normalizedTag = tagName.toUpperCase();
    while (element && element !== root) {
      if (element.tagName === normalizedTag) return element;
      element = element.parentElement;
    }
    return null;
  }, []);

  const collectSelectedTextNodes = useCallback((root: HTMLElement, range: Range) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const selected: Array<{ node: Text; start: number; end: number }> = [];
    let current = walker.nextNode();
    while (current) {
      const node = current as Text;
      // `compareBoundaryPoints` has counter-intuitive direction semantics in
      // Chromium (the source/target order is easy to invert).  The native
      // intersection check expresses exactly what we need and works across
      // element and text-node boundary containers.
      if (range.intersectsNode(node) && node.data.length > 0) {
        const start = node === range.startContainer ? range.startOffset : 0;
        const end = node === range.endContainer ? range.endOffset : node.data.length;
        if (end > start) selected.push({ node, start, end });
      }
      current = walker.nextNode();
    }
    return selected;
  }, []);

  const unwrapFullySelectedTags = useCallback((
    root: HTMLElement,
    tagName: string,
    selectedNodes: Array<{ node: Text; start: number; end: number }>,
  ) => {
    const wrappers = new Set<HTMLElement>();
    for (const { node } of selectedNodes) {
      const wrapper = findInlineAncestor(node, tagName, root);
      if (wrapper) wrappers.add(wrapper);
    }

    let changed = false;
    for (const wrapper of wrappers) {
      // Marker spans sit at the user's exact endpoints.  Chromium reports
      // `Selection.containsNode(wrapper, false)` as false when an endpoint is
      // inside the wrapper, even if every character in it is selected.  Check
      // coverage of the wrapper's text nodes instead, which also handles a
      // selection spanning several blocks.
      const wrapperTextNodes: Text[] = [];
      const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
      let current = walker.nextNode();
      while (current) {
        if ((current as Text).data.length > 0) wrapperTextNodes.push(current as Text);
        current = walker.nextNode();
      }
      const fullySelected = wrapperTextNodes.length > 0 && wrapperTextNodes.every((node) => {
        const selected = selectedNodes.find((item) => item.node === node);
        return selected?.start === 0 && selected.end === node.data.length;
      });
      if (!fullySelected || !wrapper.parentNode) continue;
      wrapper.replaceWith(...Array.from(wrapper.childNodes));
      changed = true;
    }
    return changed;
  }, [findInlineAncestor]);

  const toggleInlineFormat = useCallback((action: keyof typeof INLINE_TAGS) => {
    const root = rootRef.current;
    const selection = window.getSelection();
    if (!root || !selection || selection.rangeCount === 0) return false;
    const range = selection.getRangeAt(0).cloneRange();
    if (range.collapsed || !root.contains(range.commonAncestorContainer)) return false;

    const tagName = INLINE_TAGS[action];
    const selectedNodes = collectSelectedTextNodes(root, range);
    if (selectedNodes.length === 0) return false;
    const allActive = selectedNodes.every(({ node }) => Boolean(findInlineAncestor(node, tagName, root)));
    if (allActive) {
      const changed = unwrapFullySelectedTags(root, tagName, selectedNodes);
      if (changed) {
        return true;
      }
      // Chromium's native command handles partial unwrapping (for example,
      // selecting only the last half of a bold phrase) more faithfully than
      // trying to split nested inline elements ourselves.
      const command = COMMANDS[action].command;
      const before = root.innerHTML;
      document.execCommand(command, false);
      if (root.innerHTML !== before) return true;
      return false;
    }

    // Process text nodes backwards so inserting wrappers never invalidates
    // the offsets of nodes that are still waiting to be formatted.
    for (let index = selectedNodes.length - 1; index >= 0; index -= 1) {
      const { node, start, end } = selectedNodes[index];
      if (!node.parentNode) continue;
      const segment = document.createRange();
      segment.setStart(node, start);
      segment.setEnd(node, end);
      const wrapper = document.createElement(tagName);
      wrapper.appendChild(segment.extractContents());
      // Avoid producing <strong><strong>…</strong></strong> when a selection
      // crosses text that was already partially formatted.
      for (const nested of [...wrapper.querySelectorAll<HTMLElement>(tagName)]) {
        nested.replaceWith(...Array.from(nested.childNodes));
      }
      segment.insertNode(wrapper);
    }
    return true;
  }, [collectSelectedTextNodes, findInlineAncestor, unwrapFullySelectedTags]);

  const applyFormat = useCallback((action: NovelEditorFormatAction) => {
    if (disabled || typeof document === "undefined") return;
    if (!restoreSelection()) return;
    const root = rootRef.current;
    if (!root) return;
    const markers = createSelectionMarkers();
    // Keep the active Selection aligned with the marker anchors while the
    // command runs.  A collapsed caret intentionally skips markers.
    if (markers) restoreSelectionMarkers(markers, false);
    const before = root.innerHTML;
    try {
      if (action in INLINE_TAGS) {
        toggleInlineFormat(action as keyof typeof INLINE_TAGS);
      } else {
        const { command, value } = COMMANDS[action];
        document.execCommand(command, false, value);
      }
    } finally {
      if (markers) restoreSelectionMarkers(markers);
    }
    if (root.innerHTML !== before) commitFromDom();
    focus();
    rememberSelection();
  }, [commitFromDom, createSelectionMarkers, disabled, focus, rememberSelection, restoreSelection, restoreSelectionMarkers, toggleInlineFormat]);

  useEffect(() => {
    if (!editorRef) return;
    editorRef.current = { applyFormat, getSelectedText, getPlainText: () => rootRef.current?.innerText ?? "", focus };
    return () => {
      editorRef.current = null;
    };
  }, [applyFormat, editorRef, focus, getSelectedText]);

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === "z") {
      event.preventDefault();
      if (event.shiftKey) onRedo();
      else onUndo();
      return;
    }
    if (key === "y") {
      event.preventDefault();
      onRedo();
      return;
    }
    if (key === "b" || key === "u" || (key === "x" && event.shiftKey)) {
      event.preventDefault();
      applyFormat(key === "b" ? "bold" : key === "u" ? "underline" : "strike");
    }
  }, [applyFormat, onRedo, onUndo]);

  return (
    <div
      ref={rootRef}
      className={styles.richContent}
      contentEditable={!disabled}
      suppressContentEditableWarning
      role="textbox"
      aria-label={`${documentTitle || "小说文档"}正文编辑区`}
      aria-multiline="true"
      spellCheck
      tabIndex={0}
      onCompositionStart={() => { composingRef.current = true; }}
      onCompositionEnd={() => { composingRef.current = false; commitFromDom(); }}
      onInput={commitFromDom}
      onBlur={onBlur}
      onKeyDown={handleKeyDown}
      onMouseUp={rememberSelection}
      onKeyUp={rememberSelection}
      data-placeholder="从这里开始写……"
    />
  );
}
