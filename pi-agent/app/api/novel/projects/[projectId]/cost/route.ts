import { readNovelProjectCosts } from "../../../../../../lib/novel/project-cost.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ projectId: string }> }): Promise<Response> {
  const workspaceRoot = await resolveNovelWorkspaceRoot();
  if (!workspaceRoot) return Response.json({ error: "Novel workspace is not configured" }, { status: 404 });
  const { projectId } = await context.params;
  try { return Response.json(await readNovelProjectCosts({ workspaceRoot, projectId })); }
  catch (error) {
    const missing = error instanceof Error && error.message === "Novel project cost binding is invalid";
    return Response.json({ error: missing ? "Novel project was not found" : "Project cost records could not be read" }, { status: missing ? 404 : 500 });
  }
}
