import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export const NOVEL_WORKSPACE_ROOT_ENV = "NOVEL_AGENT_WORKSPACE_ROOT";
export const LEGACY_NOVEL_WORKSPACE_ROOT_ENV = "BEUP_NOVEL_WORKSPACE_ROOT";

interface ResolveNovelWorkspaceRootOptions {
  environment?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  fallbackCandidates?: string[];
}

function isAbsolutePath(value: string): boolean {
  return path.isAbsolute(value) || path.win32.isAbsolute(value);
}

async function validateWorkspaceCandidate(candidate: string): Promise<string | null> {
  const trimmed = candidate.trim();
  if (!trimmed || !isAbsolutePath(trimmed)) return null;

  try {
    const lexicalRoot = await lstat(trimmed);
    if (!lexicalRoot.isDirectory() || lexicalRoot.isSymbolicLink()) return null;

    const canonicalRoot = await realpath(trimmed);
    const projectsRoot = path.join(canonicalRoot, "novel-projects");
    const lexicalProjectsRoot = await lstat(projectsRoot);
    if (!lexicalProjectsRoot.isDirectory() || lexicalProjectsRoot.isSymbolicLink()) return null;
    return canonicalRoot;
  } catch {
    return null;
  }
}

export function defaultNovelWorkspaceCandidates(): string[] {
  const candidates = [path.join(homedir(), "Novel-Agent-Workspace")];
  return candidates;
}

/**
 * Finds the creative workspace without accepting an arbitrary request path.
 * An explicitly configured but invalid path fails closed instead of falling
 * through to a different workspace.
 */
export async function resolveNovelWorkspaceRoot(
  options: ResolveNovelWorkspaceRootOptions = {},
): Promise<string | null> {
  const environment = options.environment ?? process.env;
  const explicit = environment[NOVEL_WORKSPACE_ROOT_ENV]?.trim()
    || environment[LEGACY_NOVEL_WORKSPACE_ROOT_ENV]?.trim();
  if (explicit) return validateWorkspaceCandidate(explicit);

  const candidates = options.fallbackCandidates ?? defaultNovelWorkspaceCandidates();
  for (const candidate of candidates) {
    const validated = await validateWorkspaceCandidate(candidate);
    if (validated) return validated;
  }
  return null;
}
