"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import type { McpServerStatus, McpServerConfig } from "@/lib/mcp-config";
import { AppDialog } from "./ui/AppDialog";
import { novelUserError } from "@/lib/novel/user-facing-error";

export interface McpConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  cwd?: string;
}

export interface McpConfigContentProps {
  cwd?: string;
  onBusyChange?: (busy: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  authorMode?: boolean;
}

export function McpConfigContent({ cwd, onBusyChange, onDirtyChange, authorMode = false }: McpConfigContentProps) {
  const copy = authorMode ? {
    title: "MCP 连接",
    description: "配置可供小说工作区使用的模型上下文连接。",
    add: "添加连接",
    addFirst: "添加第一个连接",
    addForm: "添加 MCP 连接",
    editForm: "编辑 MCP 连接",
    serverId: "连接 ID *",
    displayName: "显示名称",
    scope: "配置范围",
    projectScope: "当前项目",
    globalScope: "所有项目",
    transport: "传输方式",
    stdio: "stdio（子进程）",
    sse: "sse（HTTP / Server-Sent Events）",
    command: "命令",
    arguments: "参数（以空格分隔）",
    environment: "环境变量（每行 KEY=VALUE）",
    endpoint: "SSE 端点 URL",
    test: "测试连接",
    testing: "测试中…",
    cancel: "取消",
    save: "保存连接",
    saving: "保存中…",
    loading: "正在读取 MCP 连接…",
    empty: "还没有配置 MCP 连接",
    emptyHint: "添加全局或项目连接，为小说工作区提供额外能力。",
    enabled: "已启用",
    disabled: "已停用",
    connected: "已连接",
    error: "连接错误",
    disconnected: "未连接",
    edit: "编辑",
    remove: "删除",
    removeConfirm: "确定删除 MCP 连接“{name}”吗？",
    enable: "启用",
    disable: "停用",
    loadError: "MCP 连接暂时无法读取，请稍后再试。",
    toggleError: "MCP 连接状态暂时无法保存，请稍后再试。",
    deleteError: "MCP 连接暂时无法删除，请稍后再试。",
    testError: "MCP 连接测试暂时无法完成，请稍后再试。",
    saveError: "MCP 连接暂时无法保存，请稍后再试。",
    idRequired: "请填写连接 ID。",
  } : {
    title: "MCP Servers",
    description: "Configure Model Context Protocol servers (stdio or SSE)",
    add: "+ Add Server",
    addFirst: "+ Add First MCP Server",
    addForm: "Add MCP Server",
    editForm: "Edit MCP Server",
    serverId: "Server ID *",
    displayName: "Display Name",
    scope: "Config Scope",
    projectScope: "Project Scope (.pi/mcp.json)",
    globalScope: "Global Scope (~/.pi/agent/mcp.json)",
    transport: "Transport",
    stdio: "stdio (Subprocess)",
    sse: "sse (HTTP / Server-Sent Events)",
    command: "Command",
    arguments: "Arguments (space-separated)",
    environment: "Environment Variables (KEY=VALUE per line)",
    endpoint: "SSE Endpoint URL",
    test: "Test Connection",
    testing: "Testing...",
    cancel: "Cancel",
    save: "Save Server",
    saving: "Saving...",
    loading: "Loading MCP servers...",
    empty: "No MCP servers configured",
    emptyHint: "Add global or project-specific MCP servers to provide extra capabilities to your agent.",
    enabled: "Enabled",
    disabled: "Disabled",
    connected: "Connected",
    error: "Error",
    disconnected: "Disconnected",
    edit: "Edit",
    remove: "Delete",
    removeConfirm: "Delete MCP server \"{name}\"?",
    enable: "Enable",
    disable: "Disable",
    loadError: "Failed to load MCP servers",
    toggleError: "Failed to toggle server state",
    deleteError: "Failed to delete server",
    testError: "Test request failed",
    saveError: "Failed to save server",
    idRequired: "Server ID is required",
  };
  const [servers, setServers] = useState<McpServerStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Form state
  const [editingServer, setEditingServer] = useState<Partial<McpServerStatus> | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [formScope, setFormScope] = useState<"global" | "project">("project");
  const [formTransport, setFormTransport] = useState<"stdio" | "sse">("stdio");
  const [formId, setFormId] = useState("");
  const [formName, setFormName] = useState("");
  const [formCommand, setFormCommand] = useState("");
  const [formArgs, setFormArgs] = useState("");
  const [formEnv, setFormEnv] = useState("");
  const [formUrl, setFormUrl] = useState("");
  const formBaseline = useRef<string | null>(null);

  const formKey = JSON.stringify({
    scope: formScope,
    transport: formTransport,
    id: formId,
    name: formName,
    command: formCommand,
    args: formArgs,
    env: formEnv,
    url: formUrl,
  });
  const formDirty = editingServer !== null && formBaseline.current !== formKey;

  // Testing connection state
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testingForm, setTestingForm] = useState(false);
  const [savingForm, setSavingForm] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [discardFormOpen, setDiscardFormOpen] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message?: string;
    toolsCount?: number;
  } | null>(null);

  useEffect(() => {
    onBusyChange?.(mutating || savingForm || testingForm || testingId !== null);
    return () => onBusyChange?.(false);
  }, [mutating, onBusyChange, savingForm, testingForm, testingId]);

  useEffect(() => {
    onDirtyChange?.(formDirty);
    return () => onDirtyChange?.(false);
  }, [formDirty, onDirtyChange]);

  const fetchServers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = cwd ? `/api/mcp?cwd=${encodeURIComponent(cwd)}` : "/api/mcp";
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setServers(data.servers || []);
    } catch (err: unknown) {
      setError(authorMode ? novelUserError(err, copy.loadError) : err instanceof Error ? err.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [authorMode, copy.loadError, cwd]);

  useEffect(() => {
    fetchServers();
  }, [fetchServers]);

  const handleToggle = async (server: McpServerStatus) => {
    setMutating(true);
    try {
      const res = await fetch("/api/mcp/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: server.id,
          scope: server.scope,
          disabled: !server.disabled,
          cwd,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fetchServers();
    } catch (err: unknown) {
      setError(authorMode ? novelUserError(err, copy.toggleError) : err instanceof Error ? err.message : copy.toggleError);
    } finally {
      setMutating(false);
    }
  };

  const handleDelete = async (server: McpServerStatus) => {
    if (!confirm(copy.removeConfirm.replace("{name}", server.name || server.id))) return;
    setMutating(true);
    try {
      const res = await fetch("/api/mcp", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: server.id,
          scope: server.scope,
          cwd,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fetchServers();
    } catch (err: unknown) {
      setError(authorMode ? novelUserError(err, copy.deleteError) : err instanceof Error ? err.message : copy.deleteError);
    } finally {
      setMutating(false);
    }
  };

  const handleTestServer = async (server: McpServerStatus) => {
    setTestingId(server.id);
    setTestResult(null);
    try {
      const res = await fetch("/api/mcp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          command: server.command,
          args: server.args,
          env: server.env,
          url: server.url,
        }),
      });
      const data = await res.json();
      setTestResult({
        success: data.success ?? false,
        message: authorMode
          ? (data.success ? `已连接（${data.toolsCount ?? 0} 个工具可用）` : novelUserError(data.message, "连接失败，请检查配置后重试。"))
          : data.message || (data.success ? `Connected! (${data.toolsCount ?? 0} tools available)` : "Connection failed"),
        toolsCount: data.toolsCount,
      });
    } catch (err: unknown) {
      setTestResult({
        success: false,
        message: authorMode ? novelUserError(err, copy.testError) : err instanceof Error ? err.message : copy.testError,
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleTestFormServer = async () => {
    setTestingForm(true);
    setTestResult(null);
    try {
      let parsedEnv: Record<string, string> | undefined;
      if (formEnv.trim()) {
        parsedEnv = {};
        for (const line of formEnv.split("\n")) {
          const eqIndex = line.indexOf("=");
          if (eqIndex > 0) {
            const k = line.slice(0, eqIndex).trim();
            const v = line.slice(eqIndex + 1).trim();
            if (k) parsedEnv[k] = v;
          }
        }
      }

      const res = await fetch("/api/mcp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          command: formTransport === "stdio" ? formCommand.trim() : undefined,
          args: formTransport === "stdio" ? formArgs.split(/\s+/).filter(Boolean) : undefined,
          env: parsedEnv,
          url: formTransport === "sse" ? formUrl.trim() : undefined,
        }),
      });
      const data = await res.json();
      setTestResult({
        success: data.success ?? false,
        message: authorMode
          ? (data.success ? `已连接（发现 ${data.toolsCount ?? 0} 个工具）` : novelUserError(data.message, "连接失败，请检查配置后重试。"))
          : data.message || (data.success ? `Connection successful! (${data.toolsCount ?? 0} tools found)` : "Connection failed"),
        toolsCount: data.toolsCount,
      });
    } catch (err: unknown) {
      setTestResult({
        success: false,
        message: authorMode ? novelUserError(err, copy.testError) : err instanceof Error ? err.message : copy.testError,
      });
    } finally {
      setTestingForm(false);
    }
  };

  const openAddForm = () => {
    setIsNew(true);
    setEditingServer({});
    setFormScope("project");
    setFormTransport("stdio");
    setFormId("");
    setFormName("");
    setFormCommand("");
    setFormArgs("");
    setFormEnv("");
    setFormUrl("");
    formBaseline.current = JSON.stringify({ scope: "project", transport: "stdio", id: "", name: "", command: "", args: "", env: "", url: "" });
    setTestResult(null);
  };

  const openEditForm = (server: McpServerStatus) => {
    setIsNew(false);
    setEditingServer(server);
    setFormScope(server.scope);
    setFormTransport(server.transport || "stdio");
    setFormId(server.id);
    setFormName(server.name || "");
    setFormCommand(server.command || "");
    setFormArgs((server.args || []).join(" "));
    setFormEnv(
      server.env
        ? Object.entries(server.env)
            .map(([k, v]) => `${k}=${v}`)
            .join("\n")
        : ""
    );
    setFormUrl(server.url || "");
    formBaseline.current = JSON.stringify({
      scope: server.scope,
      transport: server.transport || "stdio",
      id: server.id,
      name: server.name || "",
      command: server.command || "",
      args: (server.args || []).join(" "),
      env: server.env ? Object.entries(server.env).map(([k, v]) => `${k}=${v}`).join("\n") : "",
      url: server.url || "",
    });
    setTestResult(null);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formId.trim()) {
      setError(copy.idRequired);
      return;
    }

    let parsedEnv: Record<string, string> | undefined;
    if (formEnv.trim()) {
      parsedEnv = {};
      for (const line of formEnv.split("\n")) {
        const eqIndex = line.indexOf("=");
        if (eqIndex > 0) {
          const k = line.slice(0, eqIndex).trim();
          const v = line.slice(eqIndex + 1).trim();
          if (k) parsedEnv[k] = v;
        }
      }
    }

    const serverConfig: McpServerConfig = {
      id: formId.trim(),
      name: formName.trim() || undefined,
      transport: formTransport,
      command: formTransport === "stdio" ? formCommand.trim() || undefined : undefined,
      args: formTransport === "stdio" ? formArgs.split(/\s+/).filter(Boolean) : undefined,
      env: parsedEnv,
      url: formTransport === "sse" ? formUrl.trim() || undefined : undefined,
      disabled: editingServer?.disabled ?? false,
    };

    setSavingForm(true);
    try {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: formScope,
          cwd,
          server: serverConfig,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      formBaseline.current = null;
      setEditingServer(null);
      fetchServers();
    } catch (err: unknown) {
      setError(authorMode ? novelUserError(err, copy.saveError) : err instanceof Error ? err.message : copy.saveError);
    } finally {
      setSavingForm(false);
    }
  };

  const discardForm = () => {
    setDiscardFormOpen(false);
    formBaseline.current = null;
    setEditingServer(null);
    setTestResult(null);
  };

  const closeForm = () => {
    if (savingForm || testingForm) return;
    if (formDirty) setDiscardFormOpen(true);
    else discardForm();
  };

  return (
    <div className="flex flex-col h-full bg-bg text-text text-[13px]">
      {/* Header bar */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-divider bg-bg-elevated shrink-0">
        <div>
          <h3 className="font-semibold text-text text-[14px]">{copy.title}</h3>
          <p className="text-[11px] text-text-muted">
            {copy.description}
          </p>
        </div>
        {!editingServer && (
          <button
            onClick={openAddForm}
            className="px-3 py-1.5 rounded-control bg-accent text-accent-contrast font-medium hover:opacity-90 transition-opacity cursor-pointer text-[12px]"
          >
            {copy.add}
          </button>
        )}
      </div>

      {error && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-control bg-red-500/10 border border-red-500/20 text-red-400 text-[12px] flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-red-400 font-bold ml-2">
            ×
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4">
        {editingServer ? (
          /* Add / Edit Form */
          <form onSubmit={handleSaveForm} className="flex flex-col gap-3 max-w-xl mx-auto bg-bg-panel p-4 rounded-panel border border-border">
            <h4 className="font-semibold text-text text-[13px] border-b border-divider pb-2">
              {isNew ? copy.addForm : `${copy.editForm}${authorMode ? "：" : ": "}${editingServer.id}`}
            </h4>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-text-muted mb-1">
                  {copy.serverId}
                </label>
                <input
                  type="text"
                  value={formId}
                  onChange={(e) => setFormId(e.target.value)}
                  disabled={!isNew}
                  aria-label={copy.serverId}
                  placeholder={authorMode ? "例如 github" : "e.g. github"}
                  className="w-full px-2.5 py-1.5 rounded-control bg-bg border border-border text-text font-mono text-[12px] focus:outline-none focus:border-accent disabled:opacity-50"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-text-muted mb-1">
                  {copy.displayName}
                </label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  aria-label={copy.displayName}
                  placeholder={authorMode ? "例如 GitHub MCP" : "e.g. GitHub MCP"}
                  className="w-full px-2.5 py-1.5 rounded-control bg-bg border border-border text-text text-[12px] focus:outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-text-muted mb-1">
                  {copy.scope}
                </label>
                <select
                  value={formScope}
                  onChange={(e) => setFormScope(e.target.value as "global" | "project")}
                  className="w-full px-2.5 py-1.5 rounded-control bg-bg border border-border text-text text-[12px] focus:outline-none focus:border-accent"
                >
                  <option value="project">{copy.projectScope}</option>
                  <option value="global">{copy.globalScope}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-text-muted mb-1">
                  {copy.transport}
                </label>
                <select
                  value={formTransport}
                  onChange={(e) => setFormTransport(e.target.value as "stdio" | "sse")}
                  className="w-full px-2.5 py-1.5 rounded-control bg-bg border border-border text-text text-[12px] focus:outline-none focus:border-accent"
                >
                  <option value="stdio">{copy.stdio}</option>
                  <option value="sse">{copy.sse}</option>
                </select>
              </div>
            </div>

            {formTransport === "stdio" ? (
              <>
                <div>
                  <label className="block text-[11px] font-medium text-text-muted mb-1">
                    {copy.command}
                  </label>
                  <input
                    type="text"
                    value={formCommand}
                    onChange={(e) => setFormCommand(e.target.value)}
                    placeholder={authorMode ? "例如 npx 或 node" : "e.g. npx or node"}
                    className="w-full px-2.5 py-1.5 rounded-control bg-bg border border-border text-text font-mono text-[12px] focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-text-muted mb-1">
                    {copy.arguments}
                  </label>
                  <input
                    type="text"
                    value={formArgs}
                    onChange={(e) => setFormArgs(e.target.value)}
                    placeholder={authorMode ? "例如 -y @modelcontextprotocol/server-github" : "e.g. -y @modelcontextprotocol/server-github"}
                    className="w-full px-2.5 py-1.5 rounded-control bg-bg border border-border text-text font-mono text-[12px] focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-text-muted mb-1">
                    {copy.environment}
                  </label>
                  <textarea
                    value={formEnv}
                    onChange={(e) => setFormEnv(e.target.value)}
                    rows={3}
                    placeholder="GITHUB_PERSONAL_ACCESS_TOKEN=ghp_..."
                    className="w-full px-2.5 py-1.5 rounded-control bg-bg border border-border text-text font-mono text-[12px] focus:outline-none focus:border-accent resize-y"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="block text-[11px] font-medium text-text-muted mb-1">
                  {copy.endpoint}
                </label>
                <input
                  type="url"
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  placeholder="https://mcp-server.example.com/sse"
                  className="w-full px-2.5 py-1.5 rounded-control bg-bg border border-border text-text font-mono text-[12px] focus:outline-none focus:border-accent"
                />
              </div>
            )}

            {/* Test connection output in form */}
            {testResult && (
              <div
                className={`p-2.5 rounded-control text-[12px] border ${
                  testResult.success
                    ? "bg-green-500/10 border-green-500/20 text-green-400"
                    : "bg-red-500/10 border-red-500/20 text-red-400"
                }`}
              >
                {testResult.message}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-divider mt-2">
              <button
                type="button"
                onClick={handleTestFormServer}
                disabled={testingForm || savingForm}
                className="px-3 py-1.5 rounded-control border border-border text-text-muted hover:text-text hover:bg-bg-hover transition-colors cursor-pointer text-[12px] disabled:opacity-50"
              >
                {testingForm ? copy.testing : copy.test}
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                   onClick={closeForm}
                   disabled={savingForm || testingForm}
                  className="px-3 py-1.5 rounded-control border border-border text-text-muted hover:text-text hover:bg-bg-hover transition-colors cursor-pointer text-[12px]"
                >
                  {copy.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingForm || testingForm}
                  className="px-4 py-1.5 rounded-control bg-accent text-accent-contrast font-medium hover:opacity-90 transition-opacity cursor-pointer text-[12px]"
                >
                  {savingForm ? copy.saving : copy.save}
                </button>
              </div>
            </div>
          </form>
        ) : loading ? (
          <div className="flex items-center justify-center h-40 text-text-muted text-[13px]">
            {copy.loading}
          </div>
        ) : servers.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-text-muted gap-2 border border-dashed border-border rounded-panel p-6">
            <span className="text-[14px]">{copy.empty}</span>
            <p className="text-[12px] text-text-dim text-center max-w-sm">
              {copy.emptyHint}
            </p>
            <button
              onClick={openAddForm}
              className="mt-2 px-3 py-1.5 rounded-control bg-accent text-accent-contrast text-[12px] font-medium hover:opacity-90"
            >
              {copy.addFirst}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {testResult && (
              <div
                className={`p-2.5 rounded-control text-[12px] border ${
                  testResult.success
                    ? "bg-green-500/10 border-green-500/20 text-green-400"
                    : "bg-red-500/10 border-red-500/20 text-red-400"
                }`}
              >
                {testResult.message}
              </div>
            )}

            {servers.map((server) => {
              const isTesting = testingId === server.id;
              const isDisabled = server.disabled;

              return (
                <div
                  key={`${server.scope}-${server.id}`}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-panel border transition-[background-color,border-color,color] duration-150 ${
                    isDisabled
                      ? "bg-bg-panel/40 border-border/50 opacity-65"
                      : "bg-bg-panel border-border"
                  }`}
                >
                  <div className="flex flex-col gap-1 pr-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-text text-[13px]">
                        {server.name || server.id}
                      </span>
                      {server.name && (
                        <span className="font-mono text-[11px] text-text-dim">
                          ({server.id})
                        </span>
                      )}

                      {/* Scope Badge */}
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono border uppercase tracking-wider ${
                          server.scope === "global"
                            ? "bg-indigo-500/10 text-indigo-400 border-indigo-500/20"
                            : "bg-amber-500/10 text-amber-400 border-amber-500/20"
                        }`}
                      >
                        {authorMode ? (server.scope === "global" ? "全局" : "项目") : server.scope}
                      </span>

                      {/* Transport Badge */}
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-bg-elevated text-text-dim border border-border">
                        {server.transport || "stdio"}
                      </span>

                      {/* Status Badge */}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium border flex items-center gap-1 ${
                          isDisabled
                            ? "bg-gray-500/10 text-gray-400 border-gray-500/20"
                            : server.status === "connected"
                            ? "bg-green-500/10 text-green-400 border-green-500/20"
                            : server.status === "error"
                            ? "bg-red-500/10 text-red-400 border-red-500/20"
                            : "bg-yellow-500/10 text-yellow-400 border-yellow-500/20"
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isDisabled
                              ? "bg-gray-400"
                              : server.status === "connected"
                              ? "bg-green-400"
                              : server.status === "error"
                              ? "bg-red-400"
                              : "bg-yellow-400"
                          }`}
                        />
                        {isDisabled
                          ? copy.disabled
                          : server.status === "connected"
                          ? (authorMode ? `${copy.connected}${server.toolsCount ? `（${server.toolsCount} 个工具）` : ""}` : `Connected ${server.toolsCount ? `(${server.toolsCount} tools)` : ""}`)
                          : server.status === "error"
                          ? copy.error
                          : copy.disconnected}
                      </span>
                    </div>

                    {/* Command / URL details */}
                    <div className="font-mono text-[11px] text-text-muted truncate max-w-lg mt-0.5">
                      {server.transport === "sse" ? (
                        <span>{server.url}</span>
                      ) : (
                        <span>
                          {server.command} {(server.args || []).join(" ")}
                        </span>
                      )}
                    </div>

                    {server.errorMessage && !isDisabled && (
                      <div className="text-[11px] text-red-400 mt-1">
                        {authorMode ? novelUserError(server.errorMessage, "连接出现错误，请检查配置后重试。") : server.errorMessage}
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 mt-3 sm:mt-0 shrink-0">
                    <button
                      onClick={() => handleTestServer(server)}
                      disabled={isTesting || isDisabled}
                      className="px-2.5 py-1 rounded-control border border-border text-text-muted hover:text-text hover:bg-bg-hover transition-colors text-[11px] disabled:opacity-40 cursor-pointer"
                    >
                      {isTesting ? copy.testing : authorMode ? copy.test : "Test"}
                    </button>
                    <button
                      onClick={() => handleToggle(server)}
                      className={`px-2.5 py-1 rounded-control text-[11px] font-medium transition-colors cursor-pointer border ${
                        isDisabled
                          ? "bg-accent/10 text-accent border-accent/30 hover:bg-accent/20"
                          : "bg-bg-elevated text-text-muted border-border hover:text-text"
                      }`}
                    >
                      {isDisabled ? copy.enable : copy.disable}
                    </button>
                    <button
                      onClick={() => openEditForm(server)}
                      className="px-2.5 py-1 rounded-control border border-border text-text-muted hover:text-text hover:bg-bg-hover transition-colors text-[11px] cursor-pointer"
                    >
                      {copy.edit}
                    </button>
                    <button
                      onClick={() => handleDelete(server)}
                      className="px-2.5 py-1 rounded-control border border-red-500/30 text-red-400 hover:bg-red-500/10 transition-colors text-[11px] cursor-pointer"
                    >
                      {copy.remove}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {discardFormOpen && <AppDialog title={authorMode ? "放弃未保存的连接？" : "Discard unsaved connection?"} onClose={() => setDiscardFormOpen(false)} style={{ maxWidth: 420, padding: 24, gap: 16 }}>
        <p>{authorMode ? "连接配置尚未保存。继续编辑可保留填写内容。" : "This connection has unsaved changes. Continue editing to keep your input."}</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setDiscardFormOpen(false)} className="rounded-control border border-border px-3 py-2">{authorMode ? "继续编辑" : "Continue editing"}</button>
          <button type="button" onClick={discardForm} className="rounded-control border border-danger-border px-3 py-2 text-danger">{authorMode ? "放弃修改" : "Discard changes"}</button>
        </div>
      </AppDialog>}
    </div>
  );
}

export function McpConfigModal({ isOpen, onClose, cwd }: McpConfigModalProps) {
  const [busy, setBusy] = useState(false);
  if (!isOpen) return null;

  return (
    <AppDialog title="MCP Server Settings" onClose={onClose} closeBlocked={busy}
      style={{ maxWidth: 860, height: "80vh", maxHeight: 700, padding: 0 }}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-divider bg-bg-elevated shrink-0">
          <span className="font-semibold text-text text-[14px]">MCP Server Settings</span>
          <button
            onClick={onClose}
            disabled={busy}
            aria-label="Close modal"
            className="text-text-muted hover:text-text text-[18px] leading-none px-2 py-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
        <div className="flex-1 min-h-0">
          <McpConfigContent cwd={cwd} onBusyChange={setBusy} />
        </div>
    </AppDialog>
  );
}
