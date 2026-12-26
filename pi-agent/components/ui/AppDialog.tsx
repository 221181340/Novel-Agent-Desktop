"use client";

import { useRef, type CSSProperties, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import styles from "./AppDialog.module.css";

/** One modal layer: focus trapping, nested Escape handling and a stable return target. */
export function AppDialog({ open = true, title, onClose, children, className = "", style,
  returnFocusSelector, closeBlocked = false }: {
  open?: boolean; title: string; onClose: () => void; children: ReactNode;
  className?: string; style?: CSSProperties; returnFocusSelector?: string; closeBlocked?: boolean;
}) {
  const previousFocus = useRef<HTMLElement | null>(null);
  return <Dialog.Root open={open} onOpenChange={(next) => { if (!next && !closeBlocked) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={`${styles.overlay} ui-dialog-backdrop`}>
        <Dialog.Content className={`${styles.content} ui-dialog-surface ${className}`} style={style}
          role="dialog" aria-modal="true" aria-label={title} aria-describedby={undefined}
          onOpenAutoFocus={() => { previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
          onCloseAutoFocus={(event) => {
            const target = (returnFocusSelector ? document.querySelector<HTMLElement>(returnFocusSelector) : null) ?? previousFocus.current;
            if (target?.isConnected && target !== document.body) { event.preventDefault(); target.focus(); }
          }}
          onEscapeKeyDown={(event) => { if (closeBlocked) event.preventDefault(); }}
          onPointerDownOutside={(event) => { if (closeBlocked) event.preventDefault(); }}>
          <Dialog.Title className={styles.screenReaderTitle}>{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>;
}
