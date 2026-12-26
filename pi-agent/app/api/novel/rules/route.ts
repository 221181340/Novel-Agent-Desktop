import { listRuleFiles, listRuleHistory, readRuleFile, readRuleHistory, RuleEditorError, saveRuleFile } from "../../../../lib/novel/rule-editor.ts";
import { resolveNovelWorkspaceRoot } from "../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function failure(error: unknown) {
  if (error instanceof RuleEditorError) return Response.json({ error: error.message }, { status: error.status });
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return Response.json({ error: "本地规则文件不存在，请刷新列表。" }, { status: 404 });
  console.error("Rule editor failed", error);
  return Response.json({ error: "无法读写本地规则，请检查文件权限后重试。" }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const root = await resolveNovelWorkspaceRoot();
    if (!root) throw new RuleEditorError("未找到当前小说工作区。", 404);
    const query = new URL(request.url).searchParams;
    const file = query.get("path");
    if (!file) return Response.json({ workspaceRoot: root, files: await listRuleFiles(root) });
    if (query.has("version")) return Response.json({ content: await readRuleHistory(root, file, query.get("version")!) });
    if (query.has("history")) return Response.json({ versions: await listRuleHistory(root, file) });
    return Response.json(await readRuleFile(root, file));
  } catch (error) { return failure(error); }
}

export async function PUT(request: Request) {
  try {
    const root = await resolveNovelWorkspaceRoot();
    if (!root) throw new RuleEditorError("未找到当前小说工作区。", 404);
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || !("path" in body) || !("content" in body) || !("revision" in body)
      || typeof body.path !== "string" || typeof body.content !== "string" || typeof body.revision !== "string") throw new RuleEditorError("保存参数不完整。");
    return Response.json(await saveRuleFile(root, body.path, body.content, body.revision));
  } catch (error) { return failure(error); }
}
