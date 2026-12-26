"use client";

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from "react";
import { clampPanelWidth, getDefaultPanelWidths } from "@/lib/panel-layout";
import { fitNovelPanelWidths, getDefaultNovelPanelWidths } from "@/lib/novel-panel-layout";

export function usePanelLayout(variant: "default" | "novel" = "default") {
  const defaultWidths = variant === "novel" ? getDefaultNovelPanelWidths : getDefaultPanelWidths;
  const preferredWidths = useRef<Partial<{ left: number; right: number }>>({});
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [resizingSide, setResizingSide] = useState<"left" | "right" | null>(null);
  // The server and the browser must hydrate from the same dimensions. Reading
  // window.innerWidth in the state initializer rendered 260px on the server
  // and 175px in a narrow browser, causing React to discard the first frame
  // and visibly flash the entire shell. Restore viewport-specific widths in a
  // layout effect so it happens before paint without changing the first tree.
  const [panelWidths, setPanelWidths] = useState(() => defaultWidths(1200));

  useLayoutEffect(() => {
    setPanelWidths(defaultWidths(window.innerWidth));
    if (window.innerWidth <= 820) {
      setSidebarOpen(false);
      setRightPanelOpen(false);
    }
  }, [defaultWidths]);

  const fitWidths = useCallback((widths: { left: number; right: number }) => (
    variant === "novel" ? fitNovelPanelWidths(widths, window.innerWidth) : {
      left: clampPanelWidth("left", widths.left, window.innerWidth),
      right: clampPanelWidth("right", widths.right, window.innerWidth),
    }
  ), [variant]);

  const panelResizeRef = useRef<{
    side: "left" | "right";
    startX: number;
    startWidth: number;
    pointerId: number;
    target: HTMLDivElement;
  } | null>(null);

  const beginPanelResize = useCallback(
    (side: "left" | "right", e: React.PointerEvent<HTMLDivElement>) => {
      if (window.innerWidth <= 820) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      panelResizeRef.current = {
        side,
        startX: e.clientX,
        startWidth: side === "left" ? panelWidths.left : panelWidths.right,
        pointerId: e.pointerId,
        target: e.currentTarget,
      };
      setResizingSide(side);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [panelWidths.left, panelWidths.right]
  );

  const setPanelWidth = useCallback((side: "left" | "right", width: number) => {
    preferredWidths.current[side] = width;
    setPanelWidths((previous) => fitWidths({ ...previous, [side]: width }));
  }, [fitWidths]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const active = panelResizeRef.current;
      if (!active) return;
      const delta = e.clientX - active.startX;
      const nextWidth = active.side === "left" ? active.startWidth + delta : active.startWidth - delta;
      setPanelWidth(active.side, nextWidth);
    };

    const handlePointerUp = () => {
      const active = panelResizeRef.current;
      if (!active) return;
      if (active.target.hasPointerCapture(active.pointerId)) {
        active.target.releasePointerCapture(active.pointerId);
      }
      panelResizeRef.current = null;
      setResizingSide(null);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [setPanelWidth]);

  useEffect(() => {
    const handleResize = () => {
      setPanelWidths((prev) => fitWidths(variant === "novel"
        ? { ...defaultWidths(window.innerWidth), ...preferredWidths.current }
        : prev));
      if (window.innerWidth <= 820) {
        setSidebarOpen(false);
        setRightPanelOpen(false);
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [defaultWidths, fitWidths, variant]);

  return {
    sidebarOpen,
    setSidebarOpen,
    rightPanelOpen,
    setRightPanelOpen,
    panelWidths,
    setPanelWidth,
    resizingSide,
    beginPanelResize,
  };
}
