import type { NovelArtifactDescriptor } from "./project-types.ts";
export function projectDocumentKey(a: NovelArtifactDescriptor): string {
  return [["chapter_draft", "chapter_final"].includes(a.type) ? "chapter_prose" : a.type, a.chapter ?? 0, a.volume ?? 0].join(":");
}
/** Linear comparison: changed region is explicit; never claims semantic equivalence. */
export function changedRegion(before: string, after: string) {
  const a = Array.from(before), b = Array.from(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  return { prefix: a.slice(0, start).join(""), before: a.slice(start, endA).join(""), after: b.slice(start, endB).join(""), suffix: a.slice(endA).join("") };
}
export function moveStudioItem(order: string[], id: string, direction: -1 | 1): string[] {
  const from = order.indexOf(id), to = from + direction;
  if (from < 0 || to < 0 || to >= order.length) return order;
  const next = [...order]; [next[from], next[to]] = [next[to], next[from]]; return next;
}
export async function textVersion(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return "sha256:" + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
