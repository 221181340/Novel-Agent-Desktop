export type StudioKind = "long-fiction" | "short-fiction" | "short-continuation" | "short-imitation";
export interface StudioScope { kind: StudioKind; id: string }
export interface StudioClip { origin?: "quote" | "author" | "unknown"; id: string; title: string; text: string; sourceLabel: string; documentId: string; version: string; createdAt: string }
export interface StudioAnnotation { id: string; documentId: string; version: string; quote: string; note: string; createdAt: string }
export interface StudioNode { id: string; kind: "character" | "event" | "foreshadow" | "chapter"; label: string; description: string; x: number; y: number }
export interface StudioEdge { id: string; source: string; target: string; label: string }
export interface StudioData { clips: StudioClip[]; annotations: StudioAnnotation[]; nodes: StudioNode[]; edges: StudioEdge[]; order: string[] }
export interface StudioState extends StudioData { schemaVersion: "novel-studio-v1"; revision: number; updatedAt: string | null }
export function emptyStudioState(): StudioState {
  return { schemaVersion: "novel-studio-v1", revision: 0, updatedAt: null, clips: [], annotations: [], nodes: [], edges: [], order: [] };
}
export function studioQuery(scope: StudioScope): string { return new URLSearchParams({ kind: scope.kind, id: scope.id }).toString(); }
export function locateStudioAnnotation(text: string, version: string, annotation: Pick<StudioAnnotation, "version" | "quote">): { status: "attached" | "stale" | "missing" | "ambiguous"; start?: number; end?: number } {
  if (annotation.version !== version) return { status: "stale" };
  const quote = annotation.quote.trim();
  const start = quote ? text.indexOf(quote) : -1;
  if (start < 0) return { status: "missing" };
  if (text.indexOf(quote, start + 1) >= 0) return { status: "ambiguous" };
  return { status: "attached", start, end: start + quote.length };
}
