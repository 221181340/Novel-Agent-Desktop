"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { ManuscriptChapter } from "@/lib/novel/manuscript-types";
import { splitNovelEditorFrontmatter, joinNovelEditorFrontmatter } from "@/lib/novel/editor-formatting";
import { NovelRichTextEditor, type NovelRichTextEditorHandle } from "./NovelRichTextEditor";
import styles from "./NovelDocumentEditor.module.css";

interface Props {
  chapters: ManuscriptChapter[];
  disabled: boolean;
  editorRef: RefObject<NovelRichTextEditorHandle | null>;
  onChange: (chapter: number, content: string) => void;
  onBlur: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

/** Separate editable roots keep chapter ownership even when titles are edited. */
export function NovelManuscriptCanvas({ chapters, disabled, editorRef, onChange, onBlur, onUndo, onRedo }: Props) {
  const editors = useRef(new Map<number, RefObject<NovelRichTextEditorHandle | null>>());
  const active = useRef<number | null>(null);
  for (const chapter of chapters) if (!editors.current.has(chapter.chapter)) editors.current.set(chapter.chapter, { current: null });

  useEffect(() => {
    const selected = () => editors.current.get(active.current ?? chapters[0]?.chapter)?.current;
    editorRef.current = {
      applyFormat: action => selected()?.applyFormat(action),
      getSelectedText: () => selected()?.getSelectedText() ?? "",
      getPlainText: () => chapters.map(chapter => editors.current.get(chapter.chapter)?.current?.getPlainText() ?? "").join("\n\n"),
      focus: () => selected()?.focus(),
    };
    return () => { editorRef.current = null; };
  }, [chapters, editorRef]);

  return chapters.map(chapter => {
    const parts = splitNovelEditorFrontmatter(chapter.content);
    return (
      <section key={chapter.chapter} className={styles.manuscriptChapter} data-manuscript-chapter={chapter.chapter} onFocusCapture={() => { active.current = chapter.chapter; }}>
        <NovelRichTextEditor content={parts.body} disabled={disabled} documentTitle={`第 ${chapter.chapter} 章`}
          editorRef={editors.current.get(chapter.chapter)}
          onChange={body => onChange(chapter.chapter, joinNovelEditorFrontmatter(parts.frontmatter, body))}
          onBlur={onBlur} onUndo={onUndo} onRedo={onRedo} />
      </section>
    );
  });
}
