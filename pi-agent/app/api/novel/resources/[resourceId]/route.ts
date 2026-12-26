import {
  getNovelResourceDetail,
  getNovelResourceDownload,
} from "../../../../../lib/novel/resource-library.ts";
import { resolveNovelWorkspaceRoot } from "../../../../../lib/novel/workspace-root.ts";

export const dynamic = "force-dynamic";

function contentDispositionFilename(fileName: string, resourceId: string): string {
  const cleaned = fileName
    .normalize("NFKC")
    .replace(/[\r\n"]/gu, "_")
    .trim();
  const extension = /\.(?:txt|md|markdown)$/iu.test(cleaned)
    ? cleaned.slice(cleaned.lastIndexOf(".")).toLocaleLowerCase("en-US")
    : ".txt";
  const fallback = `novel-${resourceId}${extension === ".markdown" ? ".md" : extension}`;
  const encoded = encodeURIComponent(cleaned || fallback);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/** Resolve an opaque catalog id inside the server-owned fiction shelves. */
export async function GET(
  request: Request,
  context: { params: Promise<{ resourceId: string }> },
): Promise<Response> {
  const resourceId = (await context.params).resourceId.trim();
  if (!/^[a-f0-9]{24}$/u.test(resourceId)) {
    return Response.json({ error: "小说资源编号无效" }, { status: 400 });
  }
  try {
    const workspaceRoot = await resolveNovelWorkspaceRoot();
    if (!workspaceRoot) {
      return Response.json({ error: "小说资源工作区尚未配置" }, { status: 404 });
    }
    const downloadRequested = ["1", "true"].includes(new URL(request.url).searchParams.get("download") ?? "");
    if (downloadRequested) {
      const download = await getNovelResourceDownload(workspaceRoot, resourceId);
      if (!download) return Response.json({ error: "没有找到这本小说" }, { status: 404 });
      const body = new ArrayBuffer(download.bytes.byteLength);
      new Uint8Array(body).set(download.bytes);
      return new Response(body, {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": download.contentType,
          "Content-Disposition": contentDispositionFilename(download.fileName, resourceId),
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const resource = await getNovelResourceDetail(workspaceRoot, resourceId);
    if (!resource) return Response.json({ error: "没有找到这本小说" }, { status: 404 });
    return Response.json({ resource }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "小说正文暂时无法读取，请稍后重试" }, { status: 500 });
  }
}
