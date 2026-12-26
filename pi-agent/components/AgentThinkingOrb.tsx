"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { AgentPhase } from "@/hooks/agent-session/agent-phase";
import { redactNovelLocalPaths } from "@/lib/novel/user-facing-error";
import { LiquidOrbCanvas } from "./LiquidOrbCanvas";

interface Props {
  phase: AgentPhase;
  thinking?: string;
  thinkingSource?: "live" | "tool-preparation" | null;
  /** Use calm author-facing status copy instead of tool internals. */
  authorMode?: boolean;
  retryInfo?: { attempt: number; maxAttempts: number } | null;
}

function getPhaseLabel(
  phase: AgentPhase,
  authorMode = false,
  retryInfo?: { attempt: number; maxAttempts: number } | null,
): string {
  if (authorMode) {
    if (retryInfo) return `正在重试（${retryInfo.attempt}/${retryInfo.maxAttempts}）…`;
    if (phase?.kind === "running_tools") {
      if (phase.status) return phase.status;
      const names = phase.tools.map((tool) => tool.name);
      if (names.some((name) => name === "run_short_prose_review" || name === "record_novel_prose_review")) return "正在审查正文…";
      if (names.some((name) => name === "run_long_prose_stage" || name === "prepare_novel_prose_input" || name === "generate_novel_prose")) return "正在处理正文创作…";
      if (names.some((name) => name === "revise_novel_prose" || name === "commit_novel_prose_revision")) return "正在处理正文修订…";
      if (names.some((name) => name === "save_short_premise_contract")) return "正在保存故事方向…";
      if (names.some((name) => name === "save_novel_artifact")) return "正在核查并保存创作内容…";
      if (names.some((name) => name === "read" || name.includes("retrieve") || name.startsWith("read_"))) return "正在读取创作资料…";
      return "正在整理创作资料…";
    }
    if (phase?.kind === "waiting_model") return "正在思考…";
    return "正在构思…";
  }
  if (phase?.kind === "running_tools") {
    const names = phase.tools.map((tool) => tool.name);
    if (names.length === 0) return "Running tools…";
    if (names.length === 1) return `Running ${names[0]}…`;
    if (names.length <= 3) return `Running ${names.join(", ")}…`;
    return `Running ${names.slice(0, 2).join(", ")} (+${names.length - 2})…`;
  }
  if (phase?.kind === "waiting_model") return "Waiting for model…";
  return "Thinking…";
}

export function AgentThinkingOrb({ phase, thinking = "", thinkingSource = "live", authorMode = false, retryInfo = null }: Props) {
  const label = getPhaseLabel(phase, authorMode, retryInfo);
  const [activeLabel, setActiveLabel] = useState(label);
  const activeLabelRef = useRef(label);
  const [previousLabel, setPreviousLabel] = useState<string | null>(null);
  const [entering, setEntering] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const thinkingPanelId = useId();
  const thinkingContentRef = useRef<HTMLDivElement>(null);
  const visibleThinking = authorMode ? redactNovelLocalPaths(thinking) : thinking;
  const hasThinking = visibleThinking.trim().length > 0;
  const canExpand = authorMode || hasThinking;
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const elapsedStartRef = useRef<number | null>(null);

  useEffect(() => {
    const startedAt = phase?.startedAt ?? elapsedStartRef.current ?? Date.now();
    elapsedStartRef.current = startedAt;
    const updateElapsed = () => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [phase?.startedAt]);

  useEffect(() => {
    const previous = activeLabelRef.current;
    if (label === previous) return;

    activeLabelRef.current = label;
    setPreviousLabel(previous);
    setActiveLabel(label);
    setEntering(true);

    let enterFrame = 0;
    const releaseFrame = requestAnimationFrame(() => {
      enterFrame = requestAnimationFrame(() => setEntering(false));
    });
    const cleanup = window.setTimeout(() => setPreviousLabel(null), 200);

    return () => {
      cancelAnimationFrame(releaseFrame);
      cancelAnimationFrame(enterFrame);
      window.clearTimeout(cleanup);
    };
  }, [label]);

  useEffect(() => {
    if (!expanded || !hasThinking) return;
    const frame = requestAnimationFrame(() => {
      const content = thinkingContentRef.current;
      if (content) content.scrollTop = content.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, hasThinking, visibleThinking]);

  const sizerLabel = previousLabel && previousLabel.length > activeLabel.length ? previousLabel : activeLabel;

  return (
    <div
      className="t-acc max-w-[680px]"
      data-open={expanded && canExpand ? "true" : "false"}
    >
      <button
        type="button"
        className={`t-acc-head flex w-full items-center gap-2.5 border-none bg-transparent py-2 text-left${canExpand ? " cursor-pointer" : " cursor-default"}`}
        onClick={() => canExpand && setExpanded((open) => !open)}
        disabled={!canExpand}
        aria-expanded={expanded && canExpand}
        aria-controls={canExpand ? thinkingPanelId : undefined}
        aria-label={canExpand ? (authorMode ? (expanded ? "收起生成过程" : "展开生成过程") : (expanded ? "Collapse thinking" : "Expand thinking")) : activeLabel}
      >
        <LiquidOrbCanvas />
        <span className="t-think text-[12px]" role="status" aria-live="polite">
          <span className="t-think-sizer" aria-hidden="true">{sizerLabel}</span>
          {previousLabel && (
            <span className="t-think-text is-exit" data-text={previousLabel} aria-hidden="true">
              {previousLabel}
            </span>
          )}
          <span className={`t-think-text${entering ? " is-enter-start" : ""}`} data-text={activeLabel}>
            {activeLabel}
          </span>
          {elapsedSeconds >= 8 && (
            <span className="ml-1 text-text-dim" aria-hidden="true">
              已用 {elapsedSeconds < 60 ? `${elapsedSeconds} 秒` : `${Math.floor(elapsedSeconds / 60)} 分 ${elapsedSeconds % 60} 秒`}
            </span>
          )}
        </span>
        {canExpand && (
          <span className="t-acc-chevron ml-0.5 text-text-dim" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 6.5L8 10.5L12 6.5" />
            </svg>
          </span>
        )}
      </button>
      <div
        id={thinkingPanelId}
        className="t-acc-panel"
        aria-hidden={!expanded || !canExpand}
      >
        <div className="t-acc-panel-inner pl-14 pr-2 pb-2">
          <div
            ref={thinkingContentRef}
            className="max-h-56 overflow-y-auto rounded-panel border border-border bg-bg-panel px-3 py-2.5 text-[12px] leading-[1.65] whitespace-pre-wrap text-text-muted"
          >
            {authorMode && (
              <div className="mb-2 border-b border-border pb-2 text-[11px] leading-5">
                <div className="font-medium text-text">当前进度：{label}</div>
                {phase?.kind === "running_tools" ? (
                  <div>后台步骤进行中。下方如有思考，为调用该步骤前的内容；后台尚未提供新的思考文本。</div>
                ) : !hasThinking ? <div>等待模型返回可显示的思考内容；部分模型不提供思考文本。</div> : null}
              </div>
            )}
            {hasThinking && thinkingSource === "tool-preparation" && <div className="mb-2 text-[11px] font-medium text-text">调用当前步骤前的思考</div>}
            {visibleThinking}
          </div>
        </div>
      </div>
    </div>
  );
}
