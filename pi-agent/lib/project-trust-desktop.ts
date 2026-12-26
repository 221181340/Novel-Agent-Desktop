/**
 * Project trust helpers for desktop session start (HTTP 409 handshake).
 * Uses pi's ProjectTrustStore + hasTrustRequiringProjectResources when available.
 * Server-only — do not import from client components (use lib/trust-types.ts).
 */
import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "path";
import {
  hasTrustRequiringProjectResources,
  ProjectTrustStore,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import type { NeedsTrustPayload, TrustOptionDto, TrustOptionId } from "./trust-types.ts";

export type { NeedsTrustPayload, TrustOptionDto, TrustOptionId } from "./trust-types.ts";
export { isTrustOptionId } from "./trust-types.ts";

/** Desktop-owned runtime resources are part of the installed application.
 * This capability is issued by Electron after preparation, never by a request
 * or an on-disk trust file. It applies to the exact root, not its descendants.
 */
function isManagedNovelWorkspace(cwd: string, environment: Record<string, string | undefined>): boolean {
  const managedRoot = environment.PI_DESKTOP_MANAGED_WORKSPACE_ROOT;
  const workspaceRoot = environment.NOVEL_AGENT_WORKSPACE_ROOT;
  if (!environment.PI_DESKTOP_API_TOKEN || !managedRoot || !workspaceRoot
    || !isAbsolute(cwd) || !isAbsolute(managedRoot) || !isAbsolute(workspaceRoot)) return false;
  try {
    for (const candidate of [cwd, managedRoot, workspaceRoot]) {
      const state = lstatSync(candidate);
      if (!state.isDirectory() || state.isSymbolicLink()) return false;
    }
    const canonicalRoot = realpathSync(managedRoot);
    return realpathSync(resolve(cwd)) === canonicalRoot && realpathSync(workspaceRoot) === canonicalRoot;
  } catch {
    return false;
  }
}

export function getTrustParentPath(cwd: string): string | undefined {
  const parent = dirname(cwd);
  return parent === cwd ? undefined : parent;
}

/** Options mirrored from pi's getProjectTrustOptions (includeSessionOnly: true). */
export function buildTrustOptions(cwd: string): TrustOptionDto[] {
  const parentPath = getTrustParentPath(cwd);
  const options: TrustOptionDto[] = [
    { id: "trust", label: "信任此项目", trusted: true, persist: true, path: cwd },
  ];
  if (parentPath) {
    options.push({
      id: "trust-parent",
      label: `信任上级文件夹（${parentPath}）`,
      trusted: true,
      persist: true,
      path: cwd,
      parentPath,
    });
  }
  options.push({
    id: "trust-session",
    label: "仅本次信任此项目",
    trusted: true,
    persist: false,
  });
  options.push({
    id: "deny",
    label: "不信任此项目",
    trusted: false,
    persist: true,
    path: cwd,
  });
  options.push({
    id: "deny-session",
    label: "仅本次不信任",
    trusted: false,
    persist: false,
  });
  return options;
}

export type TrustGateResult =
  | { action: "proceed"; trusted: boolean }
  | { action: "prompt"; payload: NeedsTrustPayload };

/**
 * Decide whether session start can proceed or client must show trust UI.
 * @param sessionOnlyTrust — optional in-memory decision for this process (session-only options)
 */
export function evaluateProjectTrust(
  cwd: string,
  options?: {
    agentDir?: string;
    sessionOnlyTrust?: Map<string, boolean>;
    /** When true, skip prompt and force trusted (e.g. after session-only trust). */
    forceTrusted?: boolean;
    environment?: Record<string, string | undefined>;
  }
): TrustGateResult {
  if (options?.forceTrusted) {
    return { action: "proceed", trusted: true };
  }

  if (!hasTrustRequiringProjectResources(cwd)) {
    return { action: "proceed", trusted: true };
  }

  const sessionMap = options?.sessionOnlyTrust;
  if (sessionMap?.has(cwd)) {
    return { action: "proceed", trusted: sessionMap.get(cwd)! };
  }

  const agentDir = options?.agentDir ?? getAgentDir();
  const store = new ProjectTrustStore(agentDir);
  const decision = store.get(cwd);
  if (decision === true || decision === false) {
    return { action: "proceed", trusted: decision };
  }

  if (isManagedNovelWorkspace(cwd, options?.environment ?? process.env)) {
    return { action: "proceed", trusted: true };
  }

  // No saved decision — desktop always has UI → prompt (defaultProjectTrust "ask")
  return {
    action: "prompt",
    payload: {
      needsTrust: true,
      cwd,
      options: buildTrustOptions(cwd),
    },
  };
}

export function applyTrustDecision(
  cwd: string,
  optionId: TrustOptionId,
  options?: {
    agentDir?: string;
    sessionOnlyTrust?: Map<string, boolean>;
  }
): { trusted: boolean; persisted: boolean } {
  const agentDir = options?.agentDir ?? getAgentDir();
  const store = new ProjectTrustStore(agentDir);
  const parentPath = getTrustParentPath(cwd);

  switch (optionId) {
    case "trust":
      store.set(cwd, true);
      return { trusted: true, persisted: true };
    case "trust-parent":
      if (parentPath) {
        store.setMany([
          { path: parentPath, decision: true },
          { path: cwd, decision: null },
        ]);
      } else {
        store.set(cwd, true);
      }
      return { trusted: true, persisted: true };
    case "trust-session":
      options?.sessionOnlyTrust?.set(cwd, true);
      return { trusted: true, persisted: false };
    case "deny":
      store.set(cwd, false);
      return { trusted: false, persisted: true };
    case "deny-session":
      options?.sessionOnlyTrust?.set(cwd, false);
      return { trusted: false, persisted: false };
    default:
      throw new Error(`Unknown trust option: ${optionId}`);
  }
}

