import { NextResponse } from "next/server";
import { stat, unlink } from "fs/promises";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  resolveSessionPath,
  invalidateSessionPathCache,
  buildSessionTranscript,
  getSessionEntriesAsync,
  getLeafId,
  getSessionName,
  readFirstLineAsync,
} from "@/lib/session-reader";
import {
  novelBindingMatchesSessionCwd,
  readNovelSessionBindings,
  removeNovelSessionBinding,
} from "@/lib/novel/session-bindings";
import { getRpcSession } from "@/lib/rpc-manager";
import { recordDeletedSessionParent, resolveSessionParent } from "@/lib/session-relations";
import { withFileLock } from "@/lib/session-lock";
import { errorMessage, getRequestId, logApiError } from "@/lib/api-error";
import { flattenSessionTree, pageSessionTranscript } from "@/lib/session-history";
import { FollowUpQueue } from "@/lib/follow-up-queue";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const requestId = getRequestId(req);
  try {
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404, headers: { "x-request-id": requestId } });
    }

    const entries = await getSessionEntriesAsync(filePath);
    const tree = flattenSessionTree(entries);
    const leafId = getLeafId(entries);
    const context = buildSessionTranscript(entries, leafId);

    const header = entries.length > 0 && (entries[0] as unknown as { type: string }).type === "session"
      ? entries[0] as unknown as { id: string; cwd?: string; timestamp: string; parentSession?: string }
      : null;
    let modified = header?.timestamp ?? new Date().toISOString();
    try {
      const fileStat = await stat(filePath);
      modified = fileStat.mtime.toISOString();
    } catch { /* use header timestamp */ }
    let parentSessionId: string | undefined;
    if (header?.parentSession) {
      try {
        const parentPath = await resolveSessionParent(header.parentSession);
        const parentHeader = JSON.parse(parentPath ? await readFirstLineAsync(parentPath) ?? "" : "null") as { type?: string; id?: unknown } | null;
        if (parentHeader?.type === "session" && typeof parentHeader.id === "string") {
          parentSessionId = parentHeader.id;
        }
      } catch {
        // A deleted or malformed parent is equivalent to no parent metadata.
      }
    }
    const info = header ? {
      path: filePath,
      id: header.id,
      cwd: header.cwd ?? "",
      name: getSessionName(entries),
      created: header.timestamp,
      modified,
      messageCount: context.messages.length,
      firstMessage: context.messages.find((m) => m.role === "user")
        ? (() => {
            const msg = context.messages.find((m) => m.role === "user")!;
            const c = (msg as { content: unknown }).content;
            return typeof c === "string" ? c : (Array.isArray(c) ? (c.find((b: { type: string }) => b.type === "text") as { text: string } | undefined)?.text ?? "" : "") || "(no messages)";
          })()
        : "(no messages)",
      parentSessionId,
    } : null;
    // Session restore is also used by the novel error fallback. Include the
    // server-owned binding metadata so a failed short-fiction session can
    // return to its own library instead of the long-fiction default.
    const candidateNovelBinding = header ? (await readNovelSessionBindings())[header.id] : undefined;
    const novelBinding = header && candidateNovelBinding && novelBindingMatchesSessionCwd(candidateNovelBinding, header.cwd)
      ? candidateNovelBinding
      : undefined;
    const decoratedInfo = info && novelBinding ? {
      ...info,
      projectId: novelBinding.projectId,
      moduleType: novelBinding.moduleType,
      projectWorkspaceRoot: novelBinding.workspaceRoot,
      projectDirectory: novelBinding.projectDirectory,
    } : info;

    const url = new URL(req.url);
    let agentState: { running: boolean; state?: unknown } | undefined;
    if (url.searchParams.has("includeState")) {
      const rpc = getRpcSession(id);
      if (rpc?.isAlive()) {
        // peekState() is read-only and does NOT reset the idle timer —
        // polling this endpoint must not keep idle sessions alive forever.
        const state = rpc.peekState();
        agentState = { running: true, state };
      } else {
        const queue = new FollowUpQueue(`${filePath}.follow-ups.json`);
        const followUpQueue = queue.snapshot();
        agentState = { running: false, state: {
          followUpQueue,
          pendingMessageCount: queue.canDispatch() ? followUpQueue.items.length : 0,
        } };
      }
    }

    return NextResponse.json({
      sessionId: id,
      filePath,
      info: decoratedInfo,
      tree,
      leafId,
      ...pageSessionTranscript(context, leafId, url.searchParams),
      ...(agentState !== undefined ? { agentState } : {}),
    });
  } catch (error) {
    logApiError({ route: "/api/sessions/[id]", method: "GET", requestId, error, params: { id } });
    return NextResponse.json(
      { error: errorMessage(error) },
      { status: error instanceof Error && error.message === "Invalid history pagination" ? 400 : 500, headers: { "x-request-id": requestId } }
    );
  }
}

// PATCH /api/sessions/[id]  body: { name: string }
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const requestId = getRequestId(req);
  try {
    const { name } = await req.json() as { name?: string };
    if (typeof name !== "string") {
      return NextResponse.json({ error: "name is required" }, { status: 400, headers: { "x-request-id": requestId } });
    }
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404, headers: { "x-request-id": requestId } });
    }
    const sm = SessionManager.open(filePath);
    sm.appendSessionInfo(name.trim());
    return NextResponse.json({ ok: true });
  } catch (error) {
    logApiError({ route: "/api/sessions/[id]", method: "PATCH", requestId, error, params: { id } });
    return NextResponse.json(
      { error: errorMessage(error) },
      { status: 500, headers: { "x-request-id": requestId } }
    );
  }
}

// DELETE /api/sessions/[id]
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const requestId = getRequestId(_req);
  try {
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404, headers: { "x-request-id": requestId } });
    }

    // 1. Read parent's first line to get grandparent path
    let parentSessionPath: string | null = null;
    try {
      const firstLine = await readFirstLineAsync(filePath);
      if (firstLine) {
        const header = JSON.parse(firstLine) as { type?: string; parentSession?: string };
        if (header.type === "session") parentSessionPath = header.parentSession ?? null;
      }
    } catch { /* malformed parent — grandparent remains null */ }

    // Destroy any active RPC wrapper for this session.
    // Done before unlink so no new commands can race into a half-deleted session.
    // Awaited so destroy fully completes before unlink executes — fire-and-forget
    // would leave a race window where new commands could still execute during cleanup.
    await getRpcSession(id)?.destroy();

    // Persist the ancestry before unlink. Failed unlink leaves an inert record;
    // successful unlink activates it for all children, including concurrent forks.
    await withFileLock(filePath, async () => {
      try { await stat(filePath); }
      catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
        throw error;
      }
      await recordDeletedSessionParent(filePath, parentSessionPath);
      try { await unlink(filePath); } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
      }
    });
    invalidateSessionPathCache(id);
    await removeNovelSessionBinding(id);

    return NextResponse.json({ ok: true });
  } catch (error) {
    logApiError({ route: "/api/sessions/[id]", method: "DELETE", requestId, error, params: { id } });
    return NextResponse.json(
      { error: errorMessage(error) },
      { status: 500, headers: { "x-request-id": requestId } }
    );
  }
}

