"use client";

import type { KeyboardEvent, PointerEvent } from "react";

import { clampPaneWidth } from "./novel-notes-ui";
import styles from "./NovelNotesLibrary.module.css";

interface NovelNotesPaneResizerProps {
  className?: string;
  label: string;
  value: number;
  minimum: number;
  maximum: number;
  onChange: (value: number) => void;
  onCommit: (value: number) => void;
}

export function NovelNotesPaneResizer({ className = "", label, value, minimum, maximum, onChange, onCommit }: NovelNotesPaneResizerProps) {
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startValue = value;
    const pointerId = event.pointerId;
    event.currentTarget.setPointerCapture(pointerId);

    const handlePointerMove = (moveEvent: globalThis.PointerEvent) => {
      onChange(clampPaneWidth(startValue + moveEvent.clientX - startX, minimum, maximum));
    };
    const handlePointerUp = (upEvent: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      const nextValue = clampPaneWidth(startValue + upEvent.clientX - startX, minimum, maximum);
      onChange(nextValue);
      onCommit(nextValue);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp, { once: true });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const nextValue = clampPaneWidth(value + direction * (event.shiftKey ? 24 : 8), minimum, maximum);
    onChange(nextValue);
    onCommit(nextValue);
  };

  return (
    <div
      className={`${styles.paneResizer} ${className}`}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={minimum}
      aria-valuemax={maximum}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
    />
  );
}
