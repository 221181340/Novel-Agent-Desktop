import type { NovelNote } from "@/lib/novel/notes";

export type NotesViewportMode = "desktop" | "compact" | "single";
export type NotesMobileView = "categories" | "notes" | "editor";

export interface NoteDraft {
  title: string;
  content: string;
  richContent: string;
  categoryId: string;
  pinned: boolean;
}

export function countNoteCharacters(content: string): number {
  return [...content.replace(/\s/gu, "")].length;
}

export function queueSerializedNoteSave(previous: Promise<void>, save: () => Promise<void>): Promise<void> {
  return previous.catch(() => undefined).then(save);
}

export interface NoteListGroup {
  id: "pinned" | "today" | "week" | "older";
  label: string;
  notes: NovelNote[];
}

const DAY = 86_400_000;

export function resolveNotesViewportMode(width: number): NotesViewportMode {
  if (width >= 1040) return "desktop";
  if (width >= 700) return "compact";
  return "single";
}

export function groupNotesForList(notes: NovelNote[], now = Date.now()): NoteListGroup[] {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const weekBoundary = startOfToday.getTime() - (6 * DAY);
  const groups: NoteListGroup[] = [
    { id: "pinned", label: "已置顶", notes: [] },
    { id: "today", label: "今天", notes: [] },
    { id: "week", label: "最近 7 天", notes: [] },
    { id: "older", label: "更早", notes: [] },
  ];

  for (const note of notes) {
    if (note.pinned) {
      groups[0].notes.push(note);
      continue;
    }
    const updatedAt = new Date(note.updatedAt).getTime();
    if (Number.isNaN(updatedAt) || updatedAt < weekBoundary) groups[3].notes.push(note);
    else if (updatedAt >= startOfToday.getTime()) groups[1].notes.push(note);
    else groups[2].notes.push(note);
  }

  return groups.filter((group) => group.notes.length > 0);
}

export function formatNoteUpdatedAt(value: string, now = Date.now()): string {
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "刚刚";
  const age = Math.max(0, now - timestamp);
  if (age < 60_000) return "刚刚";
  if (age < 3_600_000) return `${Math.max(1, Math.floor(age / 60_000))} 分钟前`;
  if (age < DAY) return `${Math.max(1, Math.floor(age / 3_600_000))} 小时前`;
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(timestamp);
}

export function formatEditorTimestamp(value: string): string {
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return "刚刚编辑";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp);
}

export function noteExcerpt(content: string): string {
  const normalized = content.replace(/\s+/gu, " ").trim();
  return normalized || "还没有正文";
}

export function clampPaneWidth(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}
