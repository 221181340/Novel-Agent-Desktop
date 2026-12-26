import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { deleteNovelNoteImage, isNovelNoteImageId, referencedNovelNoteImages } from "./note-images.ts";

import {
  NOVEL_NOTE_MAX_PLAIN_TEXT,
  NOVEL_NOTE_MAX_RICH_HTML,
  novelNoteHtmlToPlainText,
  plainTextToNovelNoteHtml,
  sanitizeNovelNoteHtml,
} from "./note-rich-text.ts";

export const NOTE_CATEGORY_COLORS = ["amber", "sky", "rose", "violet", "mint", "slate"] as const;
export type NoteCategoryColor = typeof NOTE_CATEGORY_COLORS[number];

export interface NovelNoteCategory {
  id: string;
  name: string;
  color: NoteCategoryColor;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NovelNote {
  id: string;
  title: string;
  content: string;
  richContent: string;
  categoryId: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NovelNotesStore {
  schemaVersion: 1;
  categories: NovelNoteCategory[];
  notes: NovelNote[];
  pendingImageDeletes?: string[];
}

export interface CreateNovelNoteInput {
  title?: unknown;
  content?: unknown;
  richContent?: unknown;
  categoryId?: unknown;
  pinned?: unknown;
}

export interface UpdateNovelNoteInput {
  title?: unknown;
  content?: unknown;
  richContent?: unknown;
  categoryId?: unknown;
  pinned?: unknown;
}

export interface UpdateNovelNoteCategoryInput {
  name?: unknown;
  pinned?: unknown;
}

export class NovelNoteValidationError extends Error {
  override name = "NovelNoteValidationError";
}

const MAX_STORE_BYTES = 10 * 1024 * 1024;
const MAX_NOTE_TITLE = 160;
const MAX_CATEGORY_NAME = 40;
const mutationQueues = new Map<string, Promise<void>>();

function notesStorePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, "data", "client", "novel-notes.json");
}

function isNoteCategoryColor(value: unknown): value is NoteCategoryColor {
  return typeof value === "string" && (NOTE_CATEGORY_COLORS as readonly string[]).includes(value);
}

function isNovelNoteCategory(value: unknown): value is NovelNoteCategory {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<NovelNoteCategory>;
  return typeof item.id === "string"
    && typeof item.name === "string"
    && isNoteCategoryColor(item.color)
    && (item.pinned === undefined || typeof item.pinned === "boolean")
    && typeof item.createdAt === "string"
    && typeof item.updatedAt === "string";
}

function isNovelNote(value: unknown): value is NovelNote {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<NovelNote>;
  return typeof item.id === "string"
    && typeof item.title === "string"
    && typeof item.content === "string"
    && (item.richContent === undefined || typeof item.richContent === "string")
    && typeof item.categoryId === "string"
    && typeof item.pinned === "boolean"
    && typeof item.createdAt === "string"
    && typeof item.updatedAt === "string";
}

function isNovelNotesStore(value: unknown): value is NovelNotesStore {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<NovelNotesStore>;
  return item.schemaVersion === 1
    && Array.isArray(item.categories)
    && item.categories.every(isNovelNoteCategory)
    && Array.isArray(item.notes)
    && item.notes.every(isNovelNote)
    && (item.pendingImageDeletes === undefined || (Array.isArray(item.pendingImageDeletes)
      && item.pendingImageDeletes.every(isNovelNoteImageId)));
}

function defaultStore(): NovelNotesStore {
  const now = new Date().toISOString();
  const categories: NovelNoteCategory[] = [
    { id: "inspiration", name: "灵感碎片", color: "amber", pinned: false, createdAt: now, updatedAt: now },
    { id: "plot", name: "情节与大纲", color: "sky", pinned: false, createdAt: now, updatedAt: now },
    { id: "character", name: "人物设定", color: "rose", pinned: false, createdAt: now, updatedAt: now },
    { id: "draft", name: "片段草稿", color: "violet", pinned: false, createdAt: now, updatedAt: now },
  ];
  return { schemaVersion: 1, categories, notes: [] };
}

async function ensureStoreDirectory(workspaceRoot: string): Promise<string> {
  const clientDirectory = path.join(workspaceRoot, "data", "client");
  await mkdir(clientDirectory, { recursive: true });
  const stats = await lstat(clientDirectory);
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    throw new Error("笔记存储目录不安全");
  }
  return clientDirectory;
}

async function readStore(filePath: string): Promise<NovelNotesStore> {
  try {
    const stats = await lstat(filePath);
    if (!stats.isFile() || stats.isSymbolicLink()) throw new Error("笔记存储文件不安全");
    if (stats.size > MAX_STORE_BYTES) throw new Error("笔记存储文件过大");
    const parsed = JSON.parse(await readFile(filePath, "utf8")) as unknown;
    if (!isNovelNotesStore(parsed)) throw new Error("笔记存储格式无效");
    return parsed;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";
    if (code === "ENOENT") return defaultStore();
    throw error;
  }
}

async function writeStore(filePath: string, store: NovelNotesStore): Promise<void> {
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(store, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await rename(temporaryPath, filePath);
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

async function mutateStore<T>(workspaceRoot: string, mutation: (store: NovelNotesStore) => Promise<T> | T): Promise<T> {
  const filePath = notesStorePath(workspaceRoot);
  const previous = mutationQueues.get(filePath) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const queued = previous.then(() => gate, () => gate);
  mutationQueues.set(filePath, queued);
  await previous.catch(() => undefined);
  try {
    const directory = await ensureStoreDirectory(workspaceRoot);
    const store = await readStore(path.join(directory, "novel-notes.json"));
    const previousImages = referencedNovelNoteImages(store.notes);
    const result = await mutation(store);
    const referencedImages = referencedNovelNoteImages(store.notes);
    const pending = [...new Set([...(store.pendingImageDeletes ?? []), ...previousImages])]
      .filter((id) => !referencedImages.has(id));
    if (pending.length) store.pendingImageDeletes = pending;
    else delete store.pendingImageDeletes;
    // Persist the cleanup queue with the note edit, so a failed unlink can be
    // retried without keeping deleted content or losing attachment ownership.
    await writeStore(filePath, store);
    if (pending.length) {
      for (const id of pending) await deleteNovelNoteImage(workspaceRoot, id);
      delete store.pendingImageDeletes;
      await writeStore(filePath, store);
    }
    return result;
  } finally {
    release();
    if (mutationQueues.get(filePath) === queued) mutationQueues.delete(filePath);
  }
}

function text(value: unknown, label: string, maximum: number, required = true): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if ((required && !normalized) || normalized.length > maximum) {
    throw new NovelNoteValidationError(`${label} 长度必须在 ${required ? 1 : 0} 到 ${maximum} 个字符之间`);
  }
  return normalized;
}

function noteContent(value: unknown): string {
  const content = typeof value === "string" ? value : "";
  if (content.length > NOVEL_NOTE_MAX_PLAIN_TEXT) {
    throw new NovelNoteValidationError(`content 长度必须在 0 到 ${NOVEL_NOTE_MAX_PLAIN_TEXT} 个字符之间`);
  }
  return content;
}

function noteRichContent(value: unknown): { content: string; richContent: string } {
  const source = typeof value === "string" ? value : "";
  if (source.length > NOVEL_NOTE_MAX_RICH_HTML) {
    throw new NovelNoteValidationError(`richContent 长度必须在 0 到 ${NOVEL_NOTE_MAX_RICH_HTML} 个字符之间`);
  }
  const richContent = sanitizeNovelNoteHtml(source);
  return { content: noteContent(novelNoteHtmlToPlainText(richContent)), richContent };
}

function noteId(value: unknown): string {
  const normalized = text(value, "noteId", 100);
  if (!/^[A-Za-z0-9_-]+$/u.test(normalized)) throw new NovelNoteValidationError("noteId 无效");
  return normalized;
}

function categoryId(value: unknown): string {
  const normalized = text(value, "categoryId", 100);
  if (!/^[A-Za-z0-9_-]+$/u.test(normalized)) throw new NovelNoteValidationError("categoryId 无效");
  return normalized;
}

function ensureCategory(store: NovelNotesStore, value: unknown): string {
  const id = categoryId(value ?? "inspiration");
  if (!store.categories.some((category) => category.id === id)) {
    throw new NovelNoteValidationError("所选分类不存在");
  }
  return id;
}

export async function listNovelNotes(workspaceRoot: string): Promise<NovelNotesStore> {
  const directory = await ensureStoreDirectory(workspaceRoot);
  const filePath = path.join(directory, "novel-notes.json");
  const store = await readStore(filePath);
  const validCategoryIds = new Set(store.categories.map((category) => category.id));
  return {
    ...store,
    categories: store.categories.map((category) => ({ ...category, pinned: category.pinned === true })),
    notes: store.notes
      .filter((note) => validCategoryIds.has(note.categoryId))
      .map((note) => ({
        ...note,
        richContent: typeof note.richContent === "string"
          ? sanitizeNovelNoteHtml(note.richContent)
          : plainTextToNovelNoteHtml(note.content),
      })),
  };
}

export async function createNovelNote(workspaceRoot: string, input: CreateNovelNoteInput): Promise<NovelNote> {
  return mutateStore(workspaceRoot, (store) => {
    const now = new Date().toISOString();
    const note: NovelNote = {
      id: randomUUID(),
      title: text(input.title ?? "", "title", MAX_NOTE_TITLE, false),
      ...(input.richContent !== undefined
        ? noteRichContent(input.richContent)
        : {
            content: noteContent(input.content ?? ""),
            richContent: plainTextToNovelNoteHtml(noteContent(input.content ?? "")),
          }),
      categoryId: ensureCategory(store, input.categoryId ?? "inspiration"),
      pinned: input.pinned === true,
      createdAt: now,
      updatedAt: now,
    };
    store.notes.unshift(note);
    return note;
  });
}

export async function updateNovelNote(workspaceRoot: string, id: string, input: UpdateNovelNoteInput): Promise<NovelNote | null> {
  const normalizedId = noteId(id);
  return mutateStore(workspaceRoot, (store) => {
    const note = store.notes.find((item) => item.id === normalizedId);
    if (!note) return null;
    if (input.title !== undefined) {
      note.title = text(input.title, "title", MAX_NOTE_TITLE, false);
    }
    if (input.richContent !== undefined) {
      const rich = noteRichContent(input.richContent);
      note.content = rich.content;
      note.richContent = rich.richContent;
    } else if (input.content !== undefined) {
      note.content = noteContent(input.content);
      note.richContent = plainTextToNovelNoteHtml(note.content);
    } else if (typeof note.richContent !== "string") {
      note.richContent = plainTextToNovelNoteHtml(note.content);
    }
    if (input.categoryId !== undefined) note.categoryId = ensureCategory(store, input.categoryId);
    if (input.pinned !== undefined) {
      if (typeof input.pinned !== "boolean") throw new NovelNoteValidationError("pinned 必须是布尔值");
      note.pinned = input.pinned;
    }
    note.updatedAt = new Date().toISOString();
    return note;
  });
}

export async function deleteNovelNote(workspaceRoot: string, id: string): Promise<boolean> {
  const normalizedId = noteId(id);
  return mutateStore(workspaceRoot, (store) => {
    const index = store.notes.findIndex((note) => note.id === normalizedId);
    if (index < 0) return false;
    store.notes.splice(index, 1);
    return true;
  });
}

export async function createNovelNoteCategory(workspaceRoot: string, input: { name?: unknown; color?: unknown }): Promise<NovelNoteCategory> {
  return mutateStore(workspaceRoot, (store) => {
    const name = text(input.name, "name", MAX_CATEGORY_NAME);
    if (store.categories.some((category) => category.name === name)) {
      throw new NovelNoteValidationError("分类名称已存在");
    }
    const now = new Date().toISOString();
    const category: NovelNoteCategory = {
      id: randomUUID(),
      name,
      color: isNoteCategoryColor(input.color) ? input.color : "slate",
      pinned: false,
      createdAt: now,
      updatedAt: now,
    };
    store.categories.push(category);
    return category;
  });
}

export async function updateNovelNoteCategory(
  workspaceRoot: string,
  id: string,
  input: UpdateNovelNoteCategoryInput,
): Promise<NovelNoteCategory | null> {
  const normalizedId = categoryId(id);
  return mutateStore(workspaceRoot, (store) => {
    const category = store.categories.find((item) => item.id === normalizedId);
    if (!category) return null;
    if (input.name !== undefined) {
      const name = text(input.name, "name", MAX_CATEGORY_NAME);
      if (store.categories.some((item) => item.id !== normalizedId && item.name === name)) {
        throw new NovelNoteValidationError("分类名称已存在");
      }
      category.name = name;
    }
    if (input.pinned !== undefined) {
      if (typeof input.pinned !== "boolean") throw new NovelNoteValidationError("pinned 必须是布尔值");
      category.pinned = input.pinned;
    }
    category.updatedAt = new Date().toISOString();
    return { ...category, pinned: category.pinned === true };
  });
}

export async function deleteNovelNoteCategory(workspaceRoot: string, id: string): Promise<boolean> {
  const normalizedId = categoryId(id);
  return mutateStore(workspaceRoot, (store) => {
    if (store.categories.length <= 1) throw new NovelNoteValidationError("至少保留一个分类");
    const index = store.categories.findIndex((category) => category.id === normalizedId);
    if (index < 0) return false;
    const fallback = store.categories.find((category) => category.id !== normalizedId);
    if (!fallback) return false;
    store.notes.forEach((note) => {
      if (note.categoryId === normalizedId) note.categoryId = fallback.id;
    });
    store.categories.splice(index, 1);
    return true;
  });
}
