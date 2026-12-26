"use client";
import { AppTooltip } from "../ui/AppTooltip";

import { useRef, useState, type ReactNode } from "react";

import { BranchNavigator } from "@/components/BranchNavigator";
import type { SessionTreeNode } from "@/lib/types";
import { redactNovelLocalPaths } from "@/lib/novel/user-facing-error";

interface Props {
  sessionLabel: string;
  branchTree: SessionTreeNode[];
  activeLeafId: string | null;
  hasSession: boolean;
  onLeafChange: (leafId: string | null) => void;
  onBranch: () => void;
  onClone: () => void;
  onSkills: () => void;
  onClose: () => void;
  children: ReactNode;
}

export function NovelAssistantPane({
  sessionLabel,
  branchTree,
  activeLeafId,
  hasSession,
  onLeafChange,
  onBranch,
  onClone,
  onSkills,
  onClose,
  children,
}: Props) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [branchesOpen, setBranchesOpen] = useState(false);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg">
      <div ref={toolbarRef} className="material-toolbar flex h-toolbar-height shrink-0 items-center border-b border-divider [-webkit-app-region:drag]">
        <div className="flex min-w-0 flex-1 items-center gap-2 px-3 [-webkit-app-region:no-drag]">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[8px] bg-accent text-[12px] font-bold text-accent-contrast">AI</span>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-text-strong">AI 写作助手</div>
            <div className="max-w-32 truncate text-[12px] text-text-dim">{redactNovelLocalPaths(sessionLabel)}</div>
          </div>
        </div>
        <div className="hidden h-full items-stretch [-webkit-app-region:no-drag] xl:flex">
          <BranchNavigator
            tree={branchTree}
            activeLeafId={activeLeafId}
            onLeafChange={onLeafChange}
            onBranch={onBranch}
            onClone={onClone}
            inline
            containerRef={toolbarRef}
            open={branchesOpen}
            onToggle={() => setBranchesOpen((open) => !open)}
            hasSession={hasSession}
          />
        </div>
        <AppTooltip content="技能设置"><button
          type="button"
          onClick={onSkills}
          className="grid h-full w-9 shrink-0 place-items-center border-none border-l border-divider bg-transparent text-text-muted hover:bg-bg-hover hover:text-text [-webkit-app-region:no-drag]"
          aria-label="技能设置"
          
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m12 2-9 5 9 5 9-5-9-5Z" /><path d="m3 12 9 5 9-5M3 17l9 5 9-5" />
          </svg>
        </button></AppTooltip>
        <AppTooltip content="关闭 AI 对话"><button
          type="button"
          data-mobile-panel-close="assistant"
          onClick={onClose}
          className="grid h-full w-9 shrink-0 place-items-center border-none border-l border-divider bg-transparent text-text-muted hover:bg-bg-hover hover:text-text [-webkit-app-region:no-drag]"
          aria-label="关闭 AI 对话"
          
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M15 3v18" />
          </svg>
        </button></AppTooltip>
        <div className="w-titlebar shrink-0" aria-hidden="true" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  );
}
