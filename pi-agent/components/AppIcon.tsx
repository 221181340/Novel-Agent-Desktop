import type { SVGProps } from "react";

export type AppIconName =
  | "workspace"
  | "long-fiction"
  | "short-fiction"
  | "book-analysis"
  | "notes"
  | "submission-guides"
  | "hook-studio"
  | "library"
  | "refresh"
  | "sun"
  | "moon"
  | "settings"
  | "close"
  | "command"
  | "puzzle"
  | "download"
  | "panel-left"
  | "panel-right"
  | "search"
  | "trash"
  | "arrow-right"
  | "chevron-right"
  | "plus"
  | "bookmark"
  | "quill"
  | "sparkles"
  | "leaf"
  | "moon-story"
  | "draft"
  | "document"
  | "chapter"
  | "sliders";

type AppIconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  name: AppIconName;
  size?: number;
};

const NOVEL_SECTION_ICONS: Record<string, AppIconName> = {
  "long-fiction": "long-fiction",
  "short-fiction": "short-fiction",
  "book-analysis": "book-analysis",
  notes: "notes",
  "submission-guides": "submission-guides",
  "hook-studio": "sparkles",
  "resource-library": "library",
};

const PROJECT_MARK_ICONS: readonly AppIconName[] = ["bookmark", "quill", "sparkles", "leaf", "moon-story"];

export function getNovelSectionIcon(section: string): AppIconName {
  return NOVEL_SECTION_ICONS[section] ?? "workspace";
}

/** Stable per-project motif: varied in shape without changing when a list reorders. */
export function getNovelProjectIcon(seed: string): AppIconName {
  let hash = 0;
  for (const character of seed) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return PROJECT_MARK_ICONS[hash % PROJECT_MARK_ICONS.length] ?? "bookmark";
}

export function AppIcon({ name, size = 18, strokeWidth = 1.8, ...props }: AppIconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    focusable: "false" as const,
    "aria-hidden": true,
    ...props,
  };

  switch (name) {
    case "workspace":
      return <svg {...common}><path d="M4 20h5.3c2.2-1.5 4-3.2 5.7-5l4.1-4.1a2.2 2.2 0 0 0-3.1-3.1l-4.1 4.1c-1.8 1.7-3.5 3.5-5 5.7Z" /><path d="m14.1 8.9 3 3M6.2 17.8l-1.7 1.7" /></svg>;
    case "long-fiction":
      return <svg {...common}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5Z" /><path d="M4 5.5v16M9 7.5h7M9 11.5h6" /><path d="M15.5 3v4" /></svg>;
    case "short-fiction":
      return <svg {...common}><path d="M6 3.5h8l4 4v13H6z" /><path d="M14 3.5v4h4M9 14h4" /><path d="M18.5 13.5v4M16.5 15.5h4" /></svg>;
    case "book-analysis":
      return <svg {...common}><path d="M5 4h9v16H5z" /><path d="M8 8h3.5M8 11h3" /><circle cx="16.5" cy="15.5" r="3.5" /><path d="m19.2 18.2 2.3 2.3" /></svg>;
    case "notes":
      return <svg {...common}><path d="M5 4h14v13.5L15 21H5z" /><path d="M15 17.5V21M8 15.5l6-6 2 2-6 6H8z" /></svg>;
    case "submission-guides":
      return <svg {...common}><path d="m3.5 11.5 17-7-5.5 15-3.1-6-8.4-2Z" /><path d="m11.9 13.5 4.6-5.1" /></svg>;
    case "library":
      return <svg {...common}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22Z" /><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22Z" /><path d="M7.5 7H9M15 7h1.5M7.5 10H9M15 10h1.5" /></svg>;
    case "refresh":
      return <svg {...common}><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></svg>;
    case "sun":
      return <svg {...common}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
    case "moon":
      return <svg {...common}><path d="M20.7 15.3A8.65 8.65 0 0 1 8.7 3.3 8.7 8.7 0 1 0 20.7 15.3Z" /></svg>;
    case "settings":
      return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.08A1.7 1.7 0 0 0 8.94 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.57 15 1.7 1.7 0 0 0 3 14H3v-4h.08A1.7 1.7 0 0 0 4.6 8.94a1.7 1.7 0 0 0-.34-1.88L4.2 7l2.83-2.83.06.06A1.7 1.7 0 0 0 8.97 4.6 1.7 1.7 0 0 0 10 3.08V3h4v.08a1.7 1.7 0 0 0 1.03 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06L19.8 7l-.06.06a1.7 1.7 0 0 0-.34 1.88A1.7 1.7 0 0 0 20.92 10H21v4h-.08A1.7 1.7 0 0 0 19.4 15Z" /></svg>;
    case "close":
      return <svg {...common}><path d="M6 6l12 12M18 6 6 18" /></svg>;
    case "command":
      return <svg {...common}><rect x="5" y="5" width="14" height="14" rx="3" /><path d="M9 9h6v6H9zM9 5v4M15 5v4M9 15v4M15 15v4M5 9h4M15 9h4M5 15h4M15 15h4" /></svg>;
    case "puzzle":
      return <svg {...common}><path d="M9 4.5A2.5 2.5 0 1 1 13.8 6H18v4.2a2.5 2.5 0 1 1 0 4.8V19H13.8a2.5 2.5 0 1 0-4.8 0H5v-4.2a2.5 2.5 0 1 0 0-4.8V6h4.2A2.5 2.5 0 0 1 9 4.5Z" /></svg>;
    case "download":
      return <svg {...common}><path d="M12 3v12M7.5 11.5 12 16l4.5-4.5M5 20h14" /></svg>;
    case "panel-left":
      return <svg {...common}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" /></svg>;
    case "panel-right":
      return <svg {...common}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M15 3v18" /></svg>;
    case "search":
      return <svg {...common}><circle cx="10.8" cy="10.8" r="6.5" /><path d="m16 16 4.2 4.2" /></svg>;
    case "trash":
      return <svg {...common}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
    case "arrow-right":
      return <svg {...common}><path d="M5 12h13M13 6l6 6-6 6" /></svg>;
    case "chevron-right":
      return <svg {...common}><path d="m9 5 7 7-7 7" /></svg>;
    case "plus":
      return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>;
    case "bookmark":
      return <svg {...common}><path d="M6 4.5A2.5 2.5 0 0 1 8.5 2H18v19l-5-3-5 3V4.5Z" /></svg>;
    case "quill":
      return <svg {...common}><path d="M19.5 4.5c-4.9-.7-8.5 1.2-10.7 4.4-1.2 1.8-1.7 4-1.6 6.4 2.4.1 4.6-.4 6.4-1.6 3.2-2.2 5.1-5.8 4.4-10.7Z" /><path d="M4.5 20c2.3-4.2 5.3-7.2 9.2-9.2M7.2 15.3l-2.7.7.7-2.7" /></svg>;
    case "sparkles":
      return <svg {...common}><path d="m12 3 1.2 4.8L18 9l-4.8 1.2L12 15l-1.2-4.8L6 9l4.8-1.2Z" /><path d="m19 14 .6 2.4L22 17l-2.4.6L19 20l-.6-2.4L16 17l2.4-.6Z" /><path d="m5 14 .5 1.5L7 16l-1.5.5L5 18l-.5-1.5L3 16l1.5-.5Z" /></svg>;
    case "leaf":
      return <svg {...common}><path d="M19.5 4.5C12 4.2 6.2 7.2 5.1 12.6 4.4 16.1 7 19 10.4 18.9 15.8 18.8 19.8 13 19.5 4.5Z" /><path d="M5 20c2.2-3.4 5.2-5.7 9.2-7.6" /></svg>;
    case "moon-story":
      return <svg {...common}><path d="M19.5 15.8A7.5 7.5 0 0 1 8.2 4.5 8 8 0 1 0 19.5 15.8Z" /><path d="m17 4 .4 1.4L19 6l-1.6.6L17 8l-.4-1.4L15 6l1.6-.6Z" /></svg>;
    case "draft":
      return <svg {...common}><path d="M14 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8Z" /><path d="M14 4v6h6M8 16l6-6 2 2-6 6H8z" /></svg>;
    case "document":
      return <svg {...common}><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v5h4M9 13h6M9 17h5" /></svg>;
    case "chapter":
      return <svg {...common}><path d="M5 4h14v16H5z" /><path d="M9 4v16M12 8h4M12 12h4M12 16h3" /></svg>;
    case "sliders":
      return <svg {...common}><path d="M4 6h16M4 12h16M4 18h16" /><path d="M9 4v4M15 10v4M11 16v4" /></svg>;
  }
}
