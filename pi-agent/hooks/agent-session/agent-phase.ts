export type AgentPhase =
  | { kind: "waiting_model"; startedAt?: number }
  | { kind: "running_tools"; tools: { id: string; name: string }[]; status?: string; startedAt?: number }
  | null;

export function addRunningTool(phase: AgentPhase, id: string, name: string): AgentPhase {
  const tools = phase?.kind === "running_tools" ? [...phase.tools] : [];
  if (tools.some((tool) => tool.id === id)) return phase;
  tools.push({ id, name });
  return phase?.kind === "running_tools" ? { ...phase, tools } : { kind: "running_tools", tools };
}

export function removeRunningTool(phase: AgentPhase, id: string): AgentPhase {
  if (phase?.kind !== "running_tools") return phase;
  if (!phase.tools.some((tool) => tool.id === id)) return phase;
  const tools = phase.tools.filter((tool) => tool.id !== id);
  if (tools.length === 0) return { kind: "waiting_model", ...(phase.startedAt !== undefined ? { startedAt: phase.startedAt } : {}) };
  return { ...phase, tools };
}
