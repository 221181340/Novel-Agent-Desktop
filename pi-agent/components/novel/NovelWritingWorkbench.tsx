"use client";

import type { ReactNode } from "react";

import styles from "./NovelWritingWorkbench.module.css";

interface Props {
  directory: ReactNode;
  editor: ReactNode;
  assistant: ReactNode;
  focusMode: boolean;
  sidebarOpen: boolean;
  assistantOpen: boolean;
  sidebarWidth: number;
  assistantWidth: number;
  resizingSide: "left" | "right" | null;
  onCloseSidebar: () => void;
  onBeginResize: (side: "left" | "right", event: React.PointerEvent<HTMLDivElement>) => void;
}

export function NovelWritingWorkbench({
  directory,
  editor,
  assistant,
  focusMode,
  sidebarOpen,
  assistantOpen,
  sidebarWidth,
  assistantWidth,
  resizingSide,
  onCloseSidebar,
  onBeginResize,
}: Props) {
  return (
    <div className={`${styles.workbench} ${focusMode ? styles.focusMode : ""}`} data-focus-mode={focusMode ? "true" : "false"}>
      <button
        type="button"
        aria-label="关闭小说目录"
        className={`${styles.mobileBackdrop} ${sidebarOpen ? styles.mobileBackdropVisible : ""}`}
        onClick={onCloseSidebar}
      />
      <aside
        aria-label="小说目录"
        aria-hidden={focusMode || !sidebarOpen}
        inert={focusMode || !sidebarOpen}
        className={`${styles.directory} ${sidebarOpen ? styles.panelOpen : styles.panelClosed} ${resizingSide === "left" ? styles.resizing : ""}`}
        style={{ width: focusMode ? 0 : sidebarOpen ? sidebarWidth : 0, minWidth: focusMode ? 0 : sidebarOpen ? sidebarWidth : 0 }}
      >
        {directory}
        {sidebarOpen && (
          <div
            className={`${styles.resizeHandle} ${styles.resizeHandleRight}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="调整小说目录宽度"
            onPointerDown={(event) => onBeginResize("left", event)}
          />
        )}
      </aside>

      <main aria-label="小说编辑器" className={styles.editor}>
        {editor}
      </main>

      <aside
        aria-label="AI 对话"
        aria-hidden={focusMode || !assistantOpen}
        inert={focusMode || !assistantOpen}
        className={`${styles.assistant} ${assistantOpen ? styles.panelOpen : styles.panelClosed} ${resizingSide === "right" ? styles.resizing : ""}`}
        style={{ width: focusMode ? 0 : assistantOpen ? assistantWidth : 0, minWidth: focusMode ? 0 : assistantOpen ? assistantWidth : 0 }}
      >
        {assistantOpen && (
          <div
            className={`${styles.resizeHandle} ${styles.resizeHandleLeft}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="调整 AI 对话宽度"
            onPointerDown={(event) => onBeginResize("right", event)}
          />
        )}
        {assistant}
      </aside>
    </div>
  );
}
