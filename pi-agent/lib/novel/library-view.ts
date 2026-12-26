export interface LibraryView { mode: "list" | "cards"; status: string; sort: "updated" | "title" | "length"; saved: Array<{ name: string; query: string; status: string; sort: "updated" | "title" | "length" }> }
export const DEFAULT_LIBRARY_VIEW: LibraryView = { mode: "list", status: "all", sort: "updated", saved: [] };
export function createDefaultLibraryView(mode: LibraryView["mode"] = DEFAULT_LIBRARY_VIEW.mode): LibraryView {
  return { ...DEFAULT_LIBRARY_VIEW, mode };
}
export function parseLibraryView(input: unknown): LibraryView {
  const v = input && typeof input === "object" ? input as Partial<LibraryView> : {};
  return { mode: v.mode === "cards" ? "cards" : "list", status: typeof v.status === "string" ? v.status.slice(0, 80) : "all", sort: v.sort === "title" || v.sort === "length" ? v.sort : "updated",
    saved: Array.isArray(v.saved) ? v.saved.filter(s => s && typeof s.name === "string" && s.name.trim() && s.name.length <= 40 && typeof s.query === "string" && s.query.length <= 200 && typeof s.status === "string" && ["title", "updated", "length"].includes(s.sort)).slice(0, 12) : [] };
}
export function libraryKeyAction(e: { key: string; isComposing?: boolean; repeat?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }, editing = false) {
  if (editing || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null;
  return ({ " ": "preview", ArrowDown: "next", ArrowUp: "previous", Home: "first", End: "last" } as const)[e.key as " " | "ArrowDown" | "ArrowUp" | "Home" | "End"] ?? null;
}
