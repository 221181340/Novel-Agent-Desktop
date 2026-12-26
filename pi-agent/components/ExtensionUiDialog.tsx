"use client";

import React, { useEffect, useRef, useState } from "react";
import type { ExtensionUiRequestEvent } from "@/hooks/agent-session/agent-events-manager";
import { AppDialog } from "./ui/AppDialog";

export type ExtensionUiResponsePayload = {
  id: string;
  confirmed?: boolean;
  value?: string;
  cancelled?: boolean;
};

interface Props {
  request: ExtensionUiRequestEvent | null;
  onRespond: (payload: ExtensionUiResponsePayload) => Promise<void>;
  onAbort?: () => Promise<void>;
  isStopping?: boolean;
  stopError?: string | null;
}

export function ExtensionUiDialog({ request, onRespond, onAbort, isStopping = false, stopError }: Props) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const requestIdRef = useRef(request?.id);
  requestIdRef.current = request?.id;

  useEffect(() => {
    setSubmitError(null);
    if (!request) {
      setText("");
      return;
    }
    setText(request.prefill ?? "");
  }, [request]);

  if (!request) return null;

  const close = async (payload: ExtensionUiResponsePayload) => {
    if (submittingRef.current || isStopping) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onRespond(payload);
    } catch {
      if (requestIdRef.current === payload.id) {
        setSubmitError("答复未能提交。请检查连接后重试；确认窗口会保留。");
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AppDialog
      title={request.title}
      closeBlocked={submitting || isStopping}
      onClose={() => close({ id: request.id, cancelled: true })}
      style={{ maxWidth: 680, padding: 18, gap: 12, background: "var(--material-popover)" }}
    >
      <div style={{ flexShrink: 0, fontSize: 14, fontWeight: 600, color: "var(--text)", overflowWrap: "anywhere" }}>{request.title}</div>
      <div
        role="region"
        aria-label={`${request.title}内容`}
        tabIndex={request.method === "confirm" ? 0 : -1}
        style={{
          minHeight: 0,
          overflowY: "auto",
          overflowWrap: "anywhere",
          overscrollBehavior: "contain",
        }}
      >
        {request.method === "confirm" && (
          <p style={{ margin: 0, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
            {request.message}
          </p>
        )}
        {request.method === "select" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {(request.options ?? []).map((opt) => (
              <button
                key={opt}
                disabled={submitting || isStopping}
                type="button"
                onClick={() => close({ id: request.id, value: opt })}
                style={{
                  padding: "8px 10px",
                  textAlign: "left",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  background: "var(--bg-panel)",
                  color: "var(--text)",
                  cursor: "pointer",
                  fontSize: 12,
                }}
              >
                {opt}
              </button>
            ))}
          </div>
        )}
        {(request.method === "input" || request.method === "editor") && (
          request.method === "editor" ? (
            <textarea
              disabled={submitting || isStopping}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={request.placeholder ?? ""}
              rows={8}
              style={{
                width: "100%",
                resize: "vertical",
                fontFamily: "var(--font-mono)",
                fontSize: 12,
                padding: 10,
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text)",
              }}
            />
          ) : (
            <input
              disabled={submitting || isStopping}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={request.placeholder ?? ""}
              style={{
                width: "100%",
                fontSize: 12,
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text)",
              }}
            />
          )
        )}
      </div>
      {submitError && <div role="alert" style={{ color: "var(--text)", fontSize: 12 }}>{submitError}</div>}
      {stopError && <div role="alert" style={{ color: "var(--danger)", fontSize: 12 }}>{stopError}</div>}
      <div style={{ flexShrink: 0, display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }}>
          {onAbort && <button type="button" onClick={onAbort} disabled={isStopping} aria-busy={isStopping}
            aria-label="Stop agent in dialog" style={{ marginRight: "auto", padding: "6px 12px", borderRadius: 8,
              border: "1px solid var(--danger-border)", background: "var(--danger-bg)", color: "var(--danger)", cursor: "pointer" }}>
            <span role="status">{isStopping ? "停止中…" : "停止任务"}</span>
          </button>}
          <button
            disabled={submitting || isStopping}
            type="button"
            onClick={() => close({ id: request.id, cancelled: true })}
            style={{
              padding: "6px 12px",
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: "transparent",
              color: "var(--text-muted)",
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            取消
          </button>
          {request.method === "confirm" && (
            <>
              <button
                disabled={submitting || isStopping}
                type="button"
                onClick={() => close({ id: request.id, confirmed: false })}
                style={{
                  padding: "6px 12px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--bg-panel)",
                  color: "var(--text)",
                  cursor: "pointer",
                  fontSize: 12,
                }}
              >
                拒绝
              </button>
              <button
                disabled={submitting || isStopping}
                type="button"
                onClick={() => close({ id: request.id, confirmed: true })}
                style={{
                  padding: "6px 12px",
                  borderRadius: 8,
                  border: "none",
                  background: "var(--accent)",
                  color: "var(--accent-contrast, #fff)",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                允许
              </button>
            </>
          )}
          {(request.method === "input" || request.method === "editor") && (
            <button
              disabled={submitting || isStopping}
              type="button"
              onClick={() => close({ id: request.id, value: text })}
              style={{
                padding: "6px 12px",
                borderRadius: 8,
                border: "none",
                background: "var(--accent)",
                color: "var(--accent-contrast, #fff)",
                cursor: "pointer",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              确定
            </button>
          )}
      </div>
    </AppDialog>
  );
}
