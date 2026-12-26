"use client";

import React, { useState, useEffect, useCallback } from "react";
import { AppDialog } from "./ui/AppDialog";
import { McpConfigContent } from "./McpConfigModal";
import { getExtensionRenderKey } from "@/lib/extension-render-key";
import type { ExtensionInfo, SkillInfo, ExtensionDiagnostic } from "@/lib/extensions-config";
import { novelUserError } from "@/lib/novel/user-facing-error";

export type ExtensionsTab = "mcp" | "extensions" | "skills" | "diagnostics";

export interface ExtensionsConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  cwd?: string;
  initialTab?: ExtensionsTab;
  /** Keep internal paths out of the author-facing novel workspace. */
  authorMode?: boolean;
}

export function ExtensionsConfigModal({
  isOpen,
  onClose,
  cwd,
  initialTab = "mcp",
  authorMode = false,
}: ExtensionsConfigModalProps) {
  const [activeTab, setActiveTab] = useState<ExtensionsTab>(initialTab);
  const [extensions, setExtensions] = useState<ExtensionInfo[]>([]);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [diagnostics, setDiagnostics] = useState<ExtensionDiagnostic[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add Item State
  const [addType, setAddType] = useState<"extension" | "skill">("extension");
  const [addNameOrPath, setAddNameOrPath] = useState("");
  const [addScope, setAddScope] = useState<"global" | "project">("project");
  const [adding, setAdding] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpDirty, setMcpDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<ExtensionsTab | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [mcpDiscardOpen, setMcpDiscardOpen] = useState(false);

  const fetchExtensionsData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = cwd ? `/api/extensions?cwd=${encodeURIComponent(cwd)}` : "/api/extensions";
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setExtensions(data.extensions || []);
      setSkills(data.skills || []);
      setDiagnostics(data.diagnostics || []);
    } catch (err: unknown) {
      setError(authorMode
        ? novelUserError(err, "扩展设置暂时无法读取，请稍后再试。")
        : err instanceof Error ? err.message : "Failed to load extensions config");
    } finally {
      setLoading(false);
    }
  }, [authorMode, cwd]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      fetchExtensionsData();
    }
  }, [isOpen, initialTab, fetchExtensionsData]);

  if (!isOpen) return null;

  const handleToggleExtension = async (ext: ExtensionInfo) => {
    setMutating(true);
    try {
      const res = await fetch("/api/extensions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle",
          type: "extension",
          nameOrPath: ext.id,
          scope: ext.scope === "global" ? "global" : "project",
          cwd,
          enabled: !ext.enabled,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fetchExtensionsData();
    } catch (err: unknown) {
      setError(authorMode
        ? novelUserError(err, "扩展设置暂时无法保存，请稍后再试。")
        : err instanceof Error ? err.message : "Failed to toggle extension");
    } finally {
      setMutating(false);
    }
  };

  const handleRemoveExtension = async (ext: ExtensionInfo) => {
    if (!confirm(authorMode ? `确定删除扩展“${ext.name || ext.id}”吗？` : `Remove extension "${ext.name || ext.id}"?`)) return;
    setMutating(true);
    try {
      const res = await fetch("/api/extensions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "remove",
          type: "extension",
          nameOrPath: ext.id,
          scope: ext.scope === "global" ? "global" : "project",
          cwd,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fetchExtensionsData();
    } catch (err: unknown) {
      setError(authorMode
        ? novelUserError(err, "扩展暂时无法移除，请稍后再试。")
        : err instanceof Error ? err.message : "Failed to remove extension");
    } finally {
      setMutating(false);
    }
  };

  const handleToggleSkill = async (skill: SkillInfo) => {
    setMutating(true);
    try {
      const res = await fetch("/api/extensions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle",
          type: "skill",
          nameOrPath: skill.name,
          scope: skill.scope === "global" ? "global" : "project",
          cwd,
          enabled: skill.disableModelInvocation ? true : false,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fetchExtensionsData();
    } catch (err: unknown) {
      setError(authorMode
        ? novelUserError(err, "技能设置暂时无法保存，请稍后再试。")
        : err instanceof Error ? err.message : "Failed to toggle skill");
    } finally {
      setMutating(false);
    }
  };

  const handleRemoveSkill = async (skill: SkillInfo) => {
    if (!confirm(authorMode ? `确定删除技能“${skill.name}”吗？` : `Remove skill "${skill.name}"?`)) return;
    setMutating(true);
    try {
      const res = await fetch("/api/extensions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "remove",
          type: "skill",
          nameOrPath: skill.name,
          scope: skill.scope === "global" ? "global" : "project",
          cwd,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fetchExtensionsData();
    } catch (err: unknown) {
      setError(authorMode
        ? novelUserError(err, "技能暂时无法移除，请稍后再试。")
        : err instanceof Error ? err.message : "Failed to remove skill");
    } finally {
      setMutating(false);
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addNameOrPath.trim()) return;

    setAdding(true);
    setError(null);
    try {
      const res = await fetch("/api/extensions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add",
          type: addType,
          nameOrPath: addNameOrPath.trim(),
          scope: addScope,
          cwd,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setAddNameOrPath("");
      setShowAddForm(false);
      fetchExtensionsData();
    } catch (err: unknown) {
      setError(authorMode
        ? novelUserError(err, "项目暂时无法添加，请稍后再试。")
        : err instanceof Error ? err.message : "Failed to add item");
    } finally {
      setAdding(false);
    }
  };

  const requestTab = (nextTab: ExtensionsTab) => {
    if (nextTab === activeTab || adding || mutating || mcpBusy) return;
    if (activeTab === "mcp" && mcpDirty) {
      setPendingTab(nextTab);
      setMcpDiscardOpen(true);
      return;
    }
    if (showAddForm && addNameOrPath.trim()) {
      setPendingTab(nextTab);
      setDiscardOpen(true);
      return;
    }
    setShowAddForm(false);
    setActiveTab(nextTab);
  };

  const closeAddForm = () => {
    if (adding || mutating) return;
    if (addNameOrPath.trim()) {
      setPendingTab(activeTab);
      setDiscardOpen(true);
    } else setShowAddForm(false);
  };

  const discardAddChanges = () => {
    const nextTab = pendingTab;
    setPendingTab(null);
    setDiscardOpen(false);
    setShowAddForm(false);
    setAddNameOrPath("");
    if (nextTab) setActiveTab(nextTab);
    else onClose();
  };

  const discardMcpChanges = () => {
    const nextTab = pendingTab;
    setPendingTab(null);
    setMcpDiscardOpen(false);
    setMcpDirty(false);
    if (nextTab) setActiveTab(nextTab);
    else onClose();
  };

  const requestClose = () => {
    if (adding || mutating || mcpBusy) return;
    setPendingTab(null);
    if (mcpDirty) {
      setMcpDiscardOpen(true);
      return;
    }
    if (showAddForm && addNameOrPath.trim()) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  const tabs: { id: ExtensionsTab; label: string; count?: number }[] = [
    { id: "mcp", label: authorMode ? "MCP 连接" : "MCP Servers" },
    { id: "extensions", label: authorMode ? "扩展" : "Extensions", count: extensions.length },
    { id: "skills", label: authorMode ? "技能" : "Skills", count: skills.length },
    { id: "diagnostics", label: authorMode ? "诊断" : "Diagnostics", count: diagnostics.length },
  ];

  return (
    <AppDialog title={authorMode ? "扩展与连接" : "Extensions & Integrations"} onClose={requestClose}
      closeBlocked={adding || mutating || mcpBusy}
      returnFocusSelector={authorMode ? 'button[aria-label="客户端设置"]' : undefined}
      style={{ maxWidth: 896, height: "82vh" }}>
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-divider bg-bg-elevated shrink-0">
          <h3 className="font-semibold text-text text-[16px]">{authorMode ? "扩展与 MCP 管理" : "Extensions & MCP Management"}</h3>
          <button
            onClick={requestClose}
            disabled={adding || mutating || mcpBusy}
            aria-label={authorMode ? "关闭扩展设置" : "Close modal"}
            className="h-9 w-9 rounded-control text-text-muted hover:bg-bg-hover hover:text-text text-[18px] leading-none cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Tabs Bar */}
        <div className="flex items-center border-b border-divider bg-bg-elevated px-4 gap-1 shrink-0">
          {tabs.map((t) => (
            <button
              key={t.id}
              disabled={adding || mutating || mcpBusy}
              onClick={() => requestTab(t.id)}
              className={`px-3 py-2 text-[12px] font-medium border-b-2 transition-[background-color,border-color,color] duration-150 cursor-pointer flex items-center gap-1.5 ${
                activeTab === t.id
                  ? "border-accent text-accent bg-bg"
                  : "border-transparent text-text-muted hover:text-text hover:bg-bg-hover"
              }`}
            >
              {t.label}
              {t.count !== undefined && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                    activeTab === t.id ? "bg-accent/20 text-accent" : "bg-bg-elevated text-text-dim"
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Tab Content Body */}
        <div className="flex-1 overflow-y-auto min-h-0">
          {error && (
            <div className="m-4 p-3 rounded-control bg-red-500/10 border border-red-500/20 text-red-400 text-[12px] flex items-center justify-between">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="text-red-400 font-bold ml-2">
                ×
              </button>
            </div>
          )}

          {activeTab === "mcp" && <McpConfigContent cwd={cwd} authorMode={authorMode} onBusyChange={setMcpBusy} onDirtyChange={setMcpDirty} />}

          {activeTab === "extensions" && (
            <div className="p-4 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-text-muted">
                  {authorMode ? "管理已安装的扩展和全局工具。" : "Manage installed extensions and global package tools."}
                </span>
                <button
                  onClick={() => {
                    if (showAddForm) { closeAddForm(); return; }
                    setAddType("extension");
                    setShowAddForm(true);
                  }}
                  className="px-3 py-1.5 rounded-control bg-accent text-accent-contrast font-medium text-[12px] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  {authorMode ? "添加扩展" : "+ Add Extension"}
                </button>
              </div>

              {showAddForm && (
                <form
                  onSubmit={handleAddSubmit}
                  className="p-3 rounded-panel bg-bg-panel border border-border flex flex-col gap-3"
                >
                  <h4 className="text-[12px] font-semibold text-text">{authorMode ? "添加扩展" : "Add Extension"}</h4>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={addNameOrPath}
                      onChange={(e) => setAddNameOrPath(e.target.value)}
                      placeholder={authorMode ? "包名或路径（例如 @pi/ext-git）" : "Package name or path (e.g. @pi/ext-git)"}
                      className="col-span-2 px-2.5 py-1.5 rounded-control bg-bg border border-border text-text font-mono text-[12px] focus:outline-none focus:border-accent"
                      required
                    />
                    <select
                      value={addScope}
                      onChange={(e) => setAddScope(e.target.value as "global" | "project")}
                      className="px-2.5 py-1.5 rounded-control bg-bg border border-border text-text text-[12px] focus:outline-none focus:border-accent"
                    >
                      <option value="project">{authorMode ? "项目范围" : "Project Scope"}</option>
                      <option value="global">{authorMode ? "全局范围" : "Global Scope"}</option>
                    </select>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeAddForm}
                      className="px-3 py-1 text-[11px] rounded-control border border-border text-text-muted"
                    >
                      {authorMode ? "取消" : "Cancel"}
                    </button>
                    <button
                      type="submit"
                      disabled={adding}
                      className="px-3 py-1 text-[11px] rounded-control bg-accent text-accent-contrast font-medium"
                    >
                      {adding ? (authorMode ? "添加中…" : "Adding...") : authorMode ? "添加" : "Add"}
                    </button>
                  </div>
                </form>
              )}

              {loading ? (
                <div className="text-center py-10 text-text-muted text-[12px]">
                  {authorMode ? "正在读取扩展…" : "Loading extensions..."}
                </div>
              ) : extensions.length === 0 ? (
                <div className="text-center py-12 text-text-muted text-[12px] border border-dashed border-border rounded-panel">
                  {authorMode ? "还没有安装扩展。" : "No extensions installed."}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {extensions.map((ext) => (
                    <div
                      key={getExtensionRenderKey(ext)}
                      className="flex items-center justify-between p-3 rounded-panel bg-bg-panel border border-border"
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-text text-[13px]">{ext.name}</span>
                          <span className="font-mono text-[11px] text-text-dim">({ext.id})</span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-mono uppercase ${
                              ext.scope === "global"
                                ? "bg-indigo-500/10 text-indigo-400"
                                : "bg-amber-500/10 text-amber-400"
                            }`}
                          >
                            {authorMode ? (ext.scope === "global" ? "全局" : "项目") : ext.scope}
                          </span>
                        </div>
                        {ext.path && !authorMode && (
                          <span className="font-mono text-[10px] text-text-dim">{ext.path}</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleToggleExtension(ext)}
                          className={`px-2.5 py-1 rounded-control text-[11px] font-medium border cursor-pointer ${
                            ext.enabled
                              ? "bg-green-500/10 text-green-400 border-green-500/20"
                              : "bg-bg-elevated text-text-muted border-border"
                          }`}
                        >
                          {ext.enabled ? (authorMode ? "已启用" : "Enabled") : (authorMode ? "已停用" : "Disabled")}
                        </button>
                        <button
                          onClick={() => handleRemoveExtension(ext)}
                          className="px-2.5 py-1 rounded-control border border-red-500/30 text-red-400 hover:bg-red-500/10 text-[11px] cursor-pointer"
                        >
                          {authorMode ? "删除" : "Remove"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "skills" && (
            <div className="p-4 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-text-muted">
                  {authorMode ? "技能为小说工作区提供可复用的工作流能力。" : "Skills extend the agent with domain workflow capabilities."}
                </span>
                <button
                  onClick={() => {
                    if (showAddForm) { closeAddForm(); return; }
                    setAddType("skill");
                    setShowAddForm(true);
                  }}
                  className="px-3 py-1.5 rounded-control bg-accent text-accent-contrast font-medium text-[12px] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  {authorMode ? "添加技能" : "+ Add Skill"}
                </button>
              </div>

              {showAddForm && (
                <form
                  onSubmit={handleAddSubmit}
                  className="p-3 rounded-panel bg-bg-panel border border-border flex flex-col gap-3"
                >
                  <h4 className="text-[12px] font-semibold text-text">{authorMode ? "添加技能" : "Add Skill"}</h4>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={addNameOrPath}
                      onChange={(e) => setAddNameOrPath(e.target.value)}
                      placeholder={authorMode ? "技能名称或目录路径" : "Skill name or directory path"}
                      className="col-span-2 px-2.5 py-1.5 rounded-control bg-bg border border-border text-text font-mono text-[12px] focus:outline-none focus:border-accent"
                      required
                    />
                    <select
                      value={addScope}
                      onChange={(e) => setAddScope(e.target.value as "global" | "project")}
                      className="px-2.5 py-1.5 rounded-control bg-bg border border-border text-text text-[12px] focus:outline-none focus:border-accent"
                    >
                      <option value="project">{authorMode ? "项目范围" : "Project Scope"}</option>
                      <option value="global">{authorMode ? "全局范围" : "Global Scope"}</option>
                    </select>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeAddForm}
                      className="px-3 py-1 text-[11px] rounded-control border border-border text-text-muted"
                    >
                      {authorMode ? "取消" : "Cancel"}
                    </button>
                    <button
                      type="submit"
                      disabled={adding}
                      className="px-3 py-1 text-[11px] rounded-control bg-accent text-accent-contrast font-medium"
                    >
                      {adding ? (authorMode ? "添加中…" : "Adding...") : authorMode ? "添加" : "Add"}
                    </button>
                  </div>
                </form>
              )}

              {loading ? (
                <div className="text-center py-10 text-text-muted text-[12px]">
                  {authorMode ? "正在读取技能…" : "Loading skills..."}
                </div>
              ) : skills.length === 0 ? (
                <div className="text-center py-12 text-text-muted text-[12px] border border-dashed border-border rounded-panel">
                  {authorMode ? "还没有可用技能。" : "No skills loaded."}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {skills.map((skill) => (
                    <div
                      key={`${skill.scope}-${skill.name}`}
                      className="flex items-center justify-between p-3 rounded-panel bg-bg-panel border border-border"
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-text text-[13px]">{skill.name}</span>
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-mono uppercase ${
                              skill.scope === "global"
                                ? "bg-indigo-500/10 text-indigo-400"
                                : "bg-amber-500/10 text-amber-400"
                            }`}
                          >
                            {authorMode ? (skill.scope === "global" ? "全局" : "项目") : skill.scope}
                          </span>
                        </div>
                        {skill.description && (
                          <span className="text-[11px] text-text-muted">{skill.description}</span>
                        )}
                        {skill.filePath && !authorMode && (
                          <span className="font-mono text-[10px] text-text-dim">{skill.filePath}</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleToggleSkill(skill)}
                          className={`px-2.5 py-1 rounded-control text-[11px] font-medium border cursor-pointer ${
                            !skill.disableModelInvocation
                              ? "bg-green-500/10 text-green-400 border-green-500/20"
                              : "bg-bg-elevated text-text-muted border-border"
                          }`}
                        >
                          {!skill.disableModelInvocation ? (authorMode ? "已启用" : "Active") : (authorMode ? "已停用" : "Disabled")}
                        </button>
                        <button
                          onClick={() => handleRemoveSkill(skill)}
                          className="px-2.5 py-1 rounded-control border border-red-500/30 text-red-400 hover:bg-red-500/10 text-[11px] cursor-pointer"
                        >
                          {authorMode ? "删除" : "Remove"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "diagnostics" && (
            <div className="p-4 flex flex-col gap-3">
              <span className="text-[12px] text-text-muted">
                {authorMode ? "扩展与技能的运行诊断和加载提示。" : "Runtime diagnostics and loader warnings for extensions & skills."}
              </span>

              {diagnostics.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-40 border border-dashed border-border rounded-panel text-green-400 text-[12px] gap-1">
                  <span>{authorMode ? "✓ 扩展与技能已正常加载，没有错误。" : "✓ All extensions & skills loaded cleanly without errors."}</span>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {diagnostics.map((diag, index) => (
                    <div
                      key={index}
                      className={`p-3 rounded-panel border text-[12px] flex flex-col gap-1 ${
                        diag.type === "error"
                          ? "bg-red-500/10 border-red-500/20 text-red-400"
                          : "bg-yellow-500/10 border-yellow-500/20 text-yellow-400"
                      }`}
                    >
                      <div className="flex items-center gap-2 font-semibold">
                        <span className="uppercase text-[10px] px-1.5 py-0.2 rounded bg-black/20">
                          {authorMode ? (diag.type === "error" ? "错误" : "提示") : diag.type}
                        </span>
                        {diag.path && !authorMode && <span className="font-mono">{diag.path}</span>}
                      </div>
                      <p className="whitespace-pre-wrap leading-relaxed">{diag.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-4 py-3 border-t border-divider bg-bg-elevated shrink-0">
          <button
            onClick={requestClose}
            disabled={adding || mutating || mcpBusy}
            className="px-4 py-1.5 rounded-control bg-bg-elevated border border-border text-text hover:bg-bg-hover transition-colors text-[12px] cursor-pointer"
          >
            {authorMode ? "关闭" : "Close"}
          </button>
        </div>
      {discardOpen && <AppDialog title="放弃未完成的扩展添加？" onClose={() => setDiscardOpen(false)} style={{ maxWidth: 420, padding: 24, gap: 16 }}>
        <p className="m-0 text-[13px] leading-6 text-text-muted">已输入的扩展或技能名称尚未提交，离开会丢弃这次输入。</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setDiscardOpen(false)} className="px-3 py-2 rounded-control border border-border text-text-muted">继续编辑</button>
          <button type="button" onClick={discardAddChanges} className="px-3 py-2 rounded-control border border-danger-border bg-danger-bg text-danger">放弃输入</button>
        </div>
      </AppDialog>}
      {mcpDiscardOpen && <AppDialog title="放弃未保存的 MCP 配置？" onClose={() => setMcpDiscardOpen(false)} style={{ maxWidth: 420, padding: 24, gap: 16 }}>
        <p className="m-0 text-[13px] leading-6 text-text-muted">当前 MCP 字段尚未保存。继续编辑可保留填写内容，放弃后才会离开这个表单。</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setMcpDiscardOpen(false)} className="px-3 py-2 rounded-control border border-border text-text-muted">继续编辑</button>
          <button type="button" onClick={discardMcpChanges} className="px-3 py-2 rounded-control border border-danger-border bg-danger-bg text-danger">放弃修改</button>
        </div>
      </AppDialog>}
    </AppDialog>
  );
}
