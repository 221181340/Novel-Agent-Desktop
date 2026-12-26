import type { Nodes, Root } from "mdast";
import { encodeFilePathForApi } from "../file-paths.ts";
import { redactNovelLocalPaths } from "./user-facing-error.ts";

/** Local links use the existing realpath/allowed-roots gate, never file:// or shell.openPath. */
export function novelDocumentUrl(value: string): string | null {
  let path = value;
  if (/^file:\/\//iu.test(path)) {
    try {
      const url = new URL(path);
      if (url.hostname && url.hostname !== "localhost") return null;
      path = url.pathname.replace(/^\/([a-z]:\/)/iu, "$1");
    } catch { return null; }
  }
  if (!/^(?:[a-z]:[\\/]|\/(?!\/))/iu.test(path) || /[\u0000-\u001f]/u.test(path)) return null;
  try { path = decodeURIComponent(path); } catch { return null; }
  if (!/\.(?:md|txt|pdf|docx)$/iu.test(path) || /[\u0000-\u001f]/u.test(path)) return null;
  return `/api/files/${encodeFilePathForApi(path)}?type=document`;
}

/** Redact visible text after parsing so link destinations and Markdown syntax stay intact. */
export function remarkNovelFiles() {
  return (tree: Root) => {
    function visit(node: Nodes) {
      if ("value" in node && typeof node.value === "string") node.value = redactNovelLocalPaths(node.value);
      if ("title" in node && typeof node.title === "string") node.title = redactNovelLocalPaths(node.title);
      if ("alt" in node && typeof node.alt === "string") node.alt = redactNovelLocalPaths(node.alt);
      if (node.type === "link" || node.type === "definition") {
        const local = novelDocumentUrl(node.url);
        if (local) node.url = local;
      }
      if ("children" in node) for (const child of node.children) visit(child);
    }
    visit(tree);
  };
}
