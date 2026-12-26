import { parseStudioScope } from "@/lib/novel/studio-scope";
import { resolveNovelWorkspaceRoot } from "@/lib/novel/workspace-root";
import { StudioError } from "@/lib/novel/studio-store";
import { listShortStudioVersions, readShortStudioVersion, restoreShortStudioVersion } from "@/lib/novel/studio-versions";
import { listProjectStudioVersions, restoreProjectStudioVersion } from "@/lib/novel/project-studio-versions";
function fail(error: unknown) { return Response.json({ error: { code: error instanceof StudioError ? error.code : "VERSION_UNAVAILABLE", message: error instanceof StudioError ? error.message : "版本操作未完成，请检查当前来源和计划；已有稿件仍保留" } }, { status: error instanceof StudioError ? error.status : 409 }); }
export async function GET(request: Request) {
  try { const scope = parseStudioScope(request.url); const root = await resolveNovelWorkspaceRoot(); if (!root) throw new StudioError("STUDIO_NOT_FOUND", "工作区不存在", 404);
    const version = new URL(request.url).searchParams.get("version");
    if (scope.kind === "long-fiction" || scope.kind === "short-fiction") return Response.json(await listProjectStudioVersions(scope, root, new URL(request.url).searchParams.get("document") ?? "", version));
    return Response.json(version ? await readShortStudioVersion(scope, root, version) : await listShortStudioVersions(scope, root));
  } catch (e) { return fail(e); }
}
export async function POST(request: Request) {
  try {
    const raw = await request.text(); if (raw.length > 4000) throw new StudioError("STUDIO_INVALID", "请求过长");
    const input = JSON.parse(raw); if (!input || ["version", "expectedCurrentVersion", "expectedHash"].some(key => typeof input[key] !== "string" || input[key].length > 160)) throw new StudioError("STUDIO_INVALID", "版本参数无效");
    const root = await resolveNovelWorkspaceRoot(); if (!root) throw new StudioError("STUDIO_NOT_FOUND", "工作区不存在", 404);
    const scope = parseStudioScope(request.url);
    return Response.json(scope.kind === "long-fiction" || scope.kind === "short-fiction"
      ? await restoreProjectStudioVersion(scope, root, new URL(request.url).searchParams.get("document") ?? "", input)
      : await restoreShortStudioVersion(scope, root, input));
  } catch (e) { return fail(e); }
}
