import {
  loadNovelResourceLibrary,
} from "../../../../lib/novel/resource-library.ts";
import { resolveNovelWorkspaceRoot } from "../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

/** Read-only catalog of packaged or local long/short fiction sources. */
export async function GET(request: Request): Promise<Response> {
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) {
      return Response.json({ error: "小说资源工作区尚未配置" }, { status: 404 });
    }
    const force = new URL(request.url).searchParams.get("refresh") === "1";
    const library = await loadNovelResourceLibrary(workspaceRoot, { force });
    return Response.json(library, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "小说资源库暂时无法读取，请稍后重试" }, { status: 500 });
  }
}
