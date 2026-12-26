import path from "node:path";

import { readNovelProjectAtDirectory } from "../../../../lib/novel/project-index.ts";
import {
  novelBindingMatchesSessionCwd,
  readNovelSessionBindings,
} from "../../../../lib/novel/session-bindings.ts";
import { getHeaderAsync, resolveSessionPath } from "../../../../lib/session-reader.ts";

export const dynamic = "force-dynamic";

function samePath(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === "win32"
    ? normalizedLeft.toLocaleLowerCase("en-US") === normalizedRight.toLocaleLowerCase("en-US")
    : normalizedLeft === normalizedRight;
}

/** Resolve server-owned novel session metadata; arbitrary client paths are never accepted. */
export async function GET(request: Request): Promise<Response> {
  try {
    const sessionId = new URL(request.url).searchParams.get("sessionId")?.trim() ?? "";
    if (!sessionId || sessionId.length > 200 || /[\u0000-\u001f]/u.test(sessionId)) {
      return Response.json({ error: "sessionId is invalid" }, { status: 400 });
    }

    const binding = (await readNovelSessionBindings())[sessionId];
    if (!binding) return Response.json({ context: null });

    // The binding store is separate from Pi's JSONL sessions. Never trust an
    // id-only match: a stale binding (or a manually copied store) must not
    // expose another workspace's project context before the RPC layer gets a
    // chance to reject it.
    const sessionPath = await resolveSessionPath(sessionId);
    if (!sessionPath) {
      return Response.json({ error: "The bound novel session no longer exists" }, { status: 404 });
    }
    const header = await getHeaderAsync(sessionPath);
    if (!header || header.id !== sessionId) {
      return Response.json({ error: "The novel session header id mismatch" }, { status: 409 });
    }
    if (!novelBindingMatchesSessionCwd(binding, header.cwd)) {
      return Response.json({ error: "The novel session workspace binding mismatch" }, { status: 409 });
    }

    const project = await readNovelProjectAtDirectory(
      path.join(binding.workspaceRoot, "novel-projects"),
      binding.projectDirectory,
      binding.moduleType,
    );
    if (!project) {
      return Response.json({ error: "The bound novel project no longer exists" }, { status: 404 });
    }
    // A binding carries both the stable manifest id and the absolute project
    // directory. Treat either value as authoritative only when they agree;
    // otherwise a stale/corrupt binding could expose one project's context
    // under another project's session id.
    if (project.projectId !== binding.projectId) {
      return Response.json({ error: "The novel session binding does not match the project" }, { status: 409 });
    }
    if (!samePath(project.projectPath, binding.projectDirectory)) {
      return Response.json({ error: "The novel session binding is stale" }, { status: 409 });
    }

    return Response.json({ context: { binding, project } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
