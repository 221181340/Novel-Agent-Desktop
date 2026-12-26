import {
  NovelResourceImportError,
  NOVEL_RESOURCE_IMPORT_REQUEST_LIMIT_BYTES,
  importNovelResources,
} from "../../../../../lib/novel/resource-library.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../lib/novel/workspace-root.ts";
import {
  parseFormDataWithinLimit,
  RequestBodyTooLargeError,
} from "../../../../../lib/bounded-form-data.ts";
import type { NovelModuleType } from "../../../../../lib/novel/project-types.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) {
      return Response.json({ error: "小说资源工作区尚未配置" }, { status: 404 });
    }

    const form = await parseFormDataWithinLimit(request, NOVEL_RESOURCE_IMPORT_REQUEST_LIMIT_BYTES);
    const rawModuleType = form.get("moduleType");
    if (rawModuleType !== "long-fiction" && rawModuleType !== "short-fiction") {
      return Response.json({ error: "请选择导入到长篇或短篇资源库" }, { status: 400 });
    }
    const moduleType: NovelModuleType = rawModuleType;
    const files = form.getAll("files");
    if (files.some((file) => !(file instanceof File))) {
      return Response.json({ error: "请选择有效的小说文件" }, { status: 422 });
    }

    const result = await importNovelResources(
      workspaceRoot,
      moduleType,
      await Promise.all((files as File[]).map(async (file) => ({
        name: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      }))),
    );
    return Response.json({ success: true, ...result }, {
      status: result.imported.length > 0 ? 201 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "本次导入文件过大，请减少文件后重试" }, { status: 413 });
    }
    if (error instanceof NovelResourceImportError) {
      return Response.json({ error: error.message }, { status: 422 });
    }
    return Response.json({ error: "小说导入失败，请检查文件后重试" }, { status: 500 });
  }
}
