"use client";
import * as Tooltip from "@radix-ui/react-tooltip";
import * as Popover from "@radix-ui/react-popover";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import styles from "./AppTooltip.module.css";

export function AppTooltip({ content, children }: { content: string; children: ReactElement }) {
  return (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={120}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className={styles.tooltip} sideOffset={6} aria-label={content}>
            {content}
            <Tooltip.Arrow className={styles.arrow} />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

interface AppPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactElement;
  content: ReactNode;
  contentClassName?: string;
  contentStyle?: CSSProperties;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  label?: string;
}

/** Shared menu/popover shell. Radix supplies Escape, outside click and focus return. */
export function AppPopover({
  open,
  onOpenChange,
  children,
  content,
  contentClassName = "",
  contentStyle,
  side = "bottom",
  align = "center",
  sideOffset = 8,
  label,
}: AppPopoverProps) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className={`${styles.popover} ${contentClassName}`}
          side={side}
          align={align}
          sideOffset={sideOffset}
          aria-label={label}
          style={contentStyle}
        >
          {content}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function AppInfoPopover({ label, children, content }: { label: string; children: ReactElement; content: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className={styles.popover} sideOffset={8} aria-label={label}>
          <div className={styles.heading}><strong>{label}</strong><Popover.Close aria-label="关闭说明">×</Popover.Close></div>
          {content}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
