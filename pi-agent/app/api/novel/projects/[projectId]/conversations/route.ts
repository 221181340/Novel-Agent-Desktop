import { unlink } from "node:fs/promises";
import path from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";

import { findNovelProjectManifest } from "../../../../../../lib/novel/project-index.ts";
import { bindNovelSession, readNovelSessionBindings } from "../../../../../../lib/novel/session-bindings.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../../lib/novel/workspace-root.ts";
import { persistSessionManager } from "../../../../../../lib/rpc-manager.ts";
import {
  invalidateSessionPathCache,
  listSessionsByIdsForCwd,
} from "../../../../../../lib/session-reader.ts";
import type { NovelModuleType } from "../../../../../../lib/novel/project-types.ts";

function moduleTypeFromUrl(request: Request): NovelModuleType | null {
  const value = new URL(request.url).searchParams.get("moduleType");
  return value === "long-fiction" || value === "short-fiction" ? value : null;
}

function samePath(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === "win32"
    ? normalizedLeft.toLocaleLowerCase("en-US") === normalizedRight.toLocaleLowerCase("en-US")
    : normalizedLeft === normalizedRight;
}

async function resolveProject(request: Request, projectId: string) {
  const workspaceRoot = await resolveNovelWorkspaceRoot();
  if (!workspaceRoot) return { error: Response.json({ error: "Novel workspace is not configured" }, { status: 404 }) };
  const moduleType = moduleTypeFromUrl(request);
  if (!moduleType) return { error: Response.json({ error: "moduleType is invalid" }, { status: 400 }) };
  // Conversation resolution only needs the target directory and module
  // identity. Avoid the full artifact index here: the library page already
  // performs that heavier read, while a click should be able to enter the
  // workbench after a manifest-only check.
  const project = await findNovelProjectManifest(
    path.join(workspaceRoot, "novel-projects"),
    projectId,
    moduleType,
  );
  if (!project) return { error: Response.json({ error: "Novel project not found" }, { status: 404 }) };
  return { workspaceRoot, moduleType, project };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const projectId = (await context.params).projectId.trim();
  // Resolve the project through the requested module before reading bindings.
  // Without this guard, asking for a short project through the long endpoint
  // returned a misleading 200 with an empty list and made module boundaries
  // dependent on whether a session happened to be bound.
  const resolved = await resolveProject(request, projectId);
  if ("error" in resolved && resolved.error) return resolved.error;
  const { workspaceRoot, moduleType } = resolved;
  const bindings = await readNovelSessionBindings();
  const matchingIds = new Set(Object.entries(bindings)
    .filter(([, binding]) => (
      binding.projectId === projectId
      && binding.moduleType === moduleType
      && samePath(binding.workspaceRoot, workspaceRoot)
      // A stale binding with the right id/root but another directory must not
      // make that session appear in this project's conversation list.
      && samePath(binding.projectDirectory, resolved.project.projectPath)
    ))
    .map(([sessionId]) => sessionId));
  if (matchingIds.size === 0) return Response.json({ sessions: [] });
  // The binding store can change while the bounded session files are being
  // parsed. Re-check the authoritative metadata on the returned summaries so
  // a concurrent rebind/removal cannot make a session from another project or
  // fiction module appear in this conversation list.
  const sessions = (await listSessionsByIdsForCwd(workspaceRoot, matchingIds)).filter((session) => (
    session.projectId === projectId
    && session.moduleType === moduleType
    && typeof session.projectDirectory === "string"
    && samePath(session.projectDirectory, resolved.project.projectPath)
  ));
  return Response.json({ sessions });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const projectId = (await context.params).projectId.trim();
  const resolved = await resolveProject(request, projectId);
  if ("error" in resolved && resolved.error) return resolved.error;
  const body = await request.json().catch(() => ({})) as { name?: unknown };
  const defaultName = resolved.moduleType === "short-fiction" ? "短篇总控" : "小说总控";
  const name = body.name === undefined ? defaultName : typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 100) {
    return Response.json({ error: "name must be between 1 and 100 characters" }, { status: 400 });
  }

  let sessionFile: string | null = null;
  let sessionId: string | null = null;
  try {
    const manager = SessionManager.create(resolved.workspaceRoot, undefined);
    manager.appendSessionInfo(name);
    sessionId = manager.getSessionId();
    sessionFile = await persistSessionManager(manager);
    if (!sessionFile) throw new Error("Failed to persist project conversation");
    await bindNovelSession(sessionId, {
      projectId,
      moduleType: resolved.moduleType,
      workspaceRoot: resolved.workspaceRoot,
      projectDirectory: resolved.project.projectPath,
    });
    globalThis.__piAllowedRootsCache?.roots.add(resolved.workspaceRoot);
    const now = new Date().toISOString();
    return Response.json({
      success: true,
      session: {
        id: sessionId,
        path: sessionFile,
        cwd: resolved.workspaceRoot,
        name,
        created: now,
        modified: now,
        messageCount: 0,
        firstMessage: "(no messages)",
        projectId,
        moduleType: resolved.moduleType,
        projectWorkspaceRoot: resolved.workspaceRoot,
        projectDirectory: resolved.project.projectPath,
      },
    }, { status: 201 });
  } catch (error) {
    // persistSessionManager caches the generated path before binding. If a
    // later bind/response step fails, evict that entry together with the file
    // so a retry cannot resolve an orphaned conversation.
    if (sessionId) invalidateSessionPathCache(sessionId);
    if (sessionFile) await unlink(sessionFile).catch(() => undefined);
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
