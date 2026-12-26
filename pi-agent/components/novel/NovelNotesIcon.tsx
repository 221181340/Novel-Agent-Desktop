export type NovelNotesIconName =
  | "back"
  | "check"
  | "close"
  | "folder"
  | "more"
  | "note"
  | "pencil"
  | "pin"
  | "plus"
  | "search"
  | "sidebar"
  | "trash";

export function NovelNotesIcon({ name }: { name: NovelNotesIconName }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  if (name === "back") return <svg {...common}><path d="m15 18-6-6 6-6" /></svg>;
  if (name === "check") return <svg {...common}><path d="m5 12 4 4L19 6" /></svg>;
  if (name === "close") return <svg {...common}><path d="m6 6 12 12M18 6 6 18" /></svg>;
  if (name === "folder") return <svg {...common}><path d="M3.5 6.5h6l2 2h9v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11Z" /></svg>;
  if (name === "more") return <svg {...common}><circle cx="5" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.25" fill="currentColor" stroke="none" /></svg>;
  if (name === "note") return <svg {...common}><path d="M6 3.5h9l3 3V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" /><path d="M14 3.5V7h4M8 11h8M8 15h6" /></svg>;
  if (name === "pencil") return <svg {...common}><path d="m4 20 4.2-1 10.6-10.6a2.1 2.1 0 0 0-3-3L5.2 16 4 20Z" /><path d="m14.6 6.6 3 3" /></svg>;
  if (name === "pin") return <svg {...common}><path d="M8 4h8M9 4v5l-3 4h12l-3-4V4M12 13v7" /></svg>;
  if (name === "plus") return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>;
  if (name === "search") return <svg {...common}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.2 4.2" /></svg>;
  if (name === "sidebar") return <svg {...common}><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M9 4v16" /></svg>;
  return <svg {...common}><path d="M5 7h14M10 11v6M14 11v6M8 7l1-3h6l1 3M7 7l1 14h8l1-14" /></svg>;
}
