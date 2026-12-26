import { parseStudioScope } from "@/lib/novel/studio-scope";
import { resolveNovelWorkspaceRoot } from "@/lib/novel/workspace-root";
import { readProjectManuscript, saveProjectManuscript } from "@/lib/novel/project-studio-versions";
import { StudioError } from "@/lib/novel/studio-store";

function fail(error: unknown) {
  return Response.json({ error: { message: error instanceof StudioError ? error.message : "整本文稿暂时无法同步，请保留输入后重试" } },
    { status: error instanceof StudioError ? error.status : 409 });
}
async function binding(request: Request) {
  const scope = parseStudioScope(request.url), workspace = await resolveNovelWorkspaceRoot();
  if (!workspace) throw new StudioError("STUDIO_NOT_FOUND", "工作区不可用", 404);
  return { scope, workspace };
}
export async function GET(request: Request) {
  try { const { scope, workspace } = await binding(request); return Response.json(await readProjectManuscript(scope, workspace)); }
  catch (error) { return fail(error); }
}
export async function PUT(request: Request) {
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 16 * 1024 * 1024) throw new StudioError("STUDIO_INVALID", "整本文稿保存请求过大", 413);
    const { scope, workspace } = await binding(request);
    return Response.json(await saveProjectManuscript(scope, workspace, JSON.parse(raw)));
  } catch (error) { return fail(error); }
}
