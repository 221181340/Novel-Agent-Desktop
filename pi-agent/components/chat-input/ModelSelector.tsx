"use client";

import React, { useState } from "react";
import type { ModelOption } from "./types";
import { parseModelCatalogKey } from "@/lib/model-selection";
import { AppPopover } from "../ui/AppTooltip";

interface ModelSelectorProps {
  isStreaming: boolean;
  model?: { provider: string; modelId: string } | null;
  modelNames?: Record<string, string>;
  modelList?: { id: string; name: string; provider: string }[];
  onModelChange?: (provider: string, modelId: string) => void;
  /** Distinguish a per-session switch from the global new-session setting. */
  authorMode?: boolean;
}

export function ModelSelector({
  isStreaming,
  model,
  modelNames,
  modelList,
  onModelChange,
  authorMode = false,
}: ModelSelectorProps) {
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);

  // Build model options: prefer modelList (has provider info), fallback to modelNames
  const modelOptions: ModelOption[] = (() => {
    if (modelList && modelList.length > 0) {
      return modelList.map((m) => ({ provider: m.provider, modelId: m.id, name: m.name }));
    }
    return Object.entries(modelNames ?? {}).flatMap(([key, name]) => {
      const selection = parseModelCatalogKey(key, model?.provider);
      return selection ? [{ ...selection, name }] : [];
    });
  })();

  // Group options by provider, preserving insertion order
  const modelsByProvider: { provider: string; options: ModelOption[] }[] = [];
  for (const opt of modelOptions) {
    const group = modelsByProvider.find((g) => g.provider === opt.provider);
    if (group) group.options.push(opt);
    else modelsByProvider.push({ provider: opt.provider, options: [opt] });
  }

  const currentName = model
    ? (modelOptions.find((o) => o.modelId === model.modelId && o.provider === model.provider)?.name ?? model.modelId)
    : modelOptions.length > 0 ? modelOptions[0].name : null;

  if (modelOptions.length === 0 || !currentName || !onModelChange) {
    return null;
  }

  return (
    <AppPopover
      open={modelDropdownOpen}
      onOpenChange={setModelDropdownOpen}
      side="top"
      align="start"
      label={`切换当前会话模型，当前为：${currentName}`}
      contentClassName="model-selector-popover t-dropdown is-open material-popover"
      contentStyle={{ padding: 0, width: "max-content", minWidth: authorMode ? 160 : 120, maxHeight: "60vh", overflowY: "auto" }}
      content={modelsByProvider.map((group, gi) => (
        <div key={group.provider}>
          {(modelsByProvider.length > 1) && (
            <div style={{
              padding: "6px 12px 4px",
              fontSize: 10, fontWeight: 600, color: "var(--text-dim)",
              textTransform: "uppercase", letterSpacing: "0.07em",
              borderTop: gi > 0 ? "1px solid var(--border)" : "none",
            }}>
              {group.provider}
            </div>
          )}
          {group.options.map((opt) => {
            const isActive = opt.modelId === model?.modelId && opt.provider === model?.provider;
            return (
              <button
                key={`${opt.provider}:${opt.modelId}`}
                type="button"
                onClick={() => { setModelDropdownOpen(false); if (!isActive) onModelChange(opt.provider, opt.modelId); }}
                style={{
                  display: "flex", alignItems: "center", gap: 8,
                  width: "100%", padding: "7px 12px",
                  background: isActive ? "var(--bg-selected)" : "none",
                  border: "none",
                  color: isActive ? "var(--text)" : "var(--text-muted)",
                  cursor: "pointer", fontSize: 12, textAlign: "left",
                  fontWeight: isActive ? 600 : 400,
                  whiteSpace: "nowrap",
                }}
                className={isActive ? "" : "hover:bg-[var(--bg-hover)] transition-colors duration-150"}
              >
                {isActive
                  ? <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><polyline points="1.5 5 4 7.5 8.5 2.5" /></svg>
                  : <span style={{ width: 10, flexShrink: 0 }} />}
                {opt.name}
              </button>
            );
          })}
        </div>
      ))}
    >
      <button
        type="button"
        disabled={isStreaming}
        aria-label={`切换当前会话模型，当前为：${currentName}`}
        data-author-model-selector={authorMode ? "true" : undefined}
        style={{
          display: "flex", alignItems: "center", justifyContent: "center",
          width: authorMode ? "min(160px, 42vw)" : 32,
          maxWidth: authorMode ? 160 : 32,
          padding: authorMode ? "0 10px" : 0,
          gap: authorMode ? 6 : 0,
          height: "var(--control-height)",
          background: modelDropdownOpen || authorMode ? "var(--bg-subtle)" : "none",
          border: authorMode ? "1px solid var(--border-subtle)" : "none",
          borderRadius: "var(--radius-control)",
          color: "var(--text-muted)",
          cursor: isStreaming ? "not-allowed" : "pointer",
          fontSize: 12,
          opacity: isStreaming ? 0.5 : 1,
        }}
        className={isStreaming ? "" : "hover:bg-[var(--bg-hover)] hover:text-[var(--text)] active:scale-95 transition-[background-color,color,transform] duration-150"}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <rect x="9" y="9" width="6" height="6" />
          <line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" />
          <line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" />
          <line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" />
          <line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" />
        </svg>
        {authorMode && (
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text)" }}>
            模型 · {currentName}
          </span>
        )}
      </button>
    </AppPopover>
  );
}
