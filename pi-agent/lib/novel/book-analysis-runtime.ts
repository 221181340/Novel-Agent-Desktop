import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface ParsedBookChapter {
  title: string;
  text: string;
  hasReliableHeading: boolean;
}

export interface BookAnalysisUsage {
  provider: string;
  modelId: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number | null;
  cost: number | null;
  elapsedMs: number;
  recordedAt: string;
}

export interface BookAnalysisChapterState {
  chapterId: string;
  ordinal: number;
  title: string;
  sourcePath: string;
  characterCount: number;
  hasReliableHeading: boolean;
  status: "pending" | "running" | "completed" | "failed";
  attempts: number;
  startedAt?: string;
  completedAt?: string;
  failedAt?: string;
  resultPath?: string;
  usage?: BookAnalysisUsage;
  error?: { code: string; message: string; retryable: boolean };
}

export type BookAnalysisRunPhase = "queued" | "reading" | "analyzing" | "saving" | "summarizing";

export interface BookAnalysisState {
  schemaVersion: "1.0";
  analysisMode: "short-book-analysis";
  projectId: string;
  status: "awaiting_import" | "ready" | "running" | "paused" | "completed";
  createdAt: string;
  updatedAt: string;
  source: null | {
    originalFileName: string;
    originalPath: "source/original.txt";
    normalizedPath: "source/normalized.txt";
    encoding: "utf8" | "gb18030";
    rawSha256: string;
    characterCount: number;
    nonWhitespaceCharacterCount: number;
    importedAt: string;
    sourceResourceId?: string;
  };
  importIntent: null | { idempotencyKey: string; requestHash: string };
  chapters: BookAnalysisChapterState[];
  run: null | {
    runId: string;
    provider: string;
    modelId: string;
    thinkingLevel?: string;
    chapterIds: string[];
    currentChapterId?: string;
    phase?: BookAnalysisRunPhase;
    activity?: "thinking" | "writing";
    generatedCharacters?: number;
    currentReportSection?: number;
    progressPercent?: number;
    startedAt: string;
    updatedAt: string;
  };
  summary: null | {
    status: "pending" | "running" | "completed" | "failed";
    startedAt?: string;
    completedAt?: string;
    failedAt?: string;
    usage?: BookAnalysisUsage;
    error?: { code: string; message: string; retryable: boolean };
  };
  lastError?: { code: string; message: string; retryable: boolean };
}

export interface BookAnalysisResultFile {
  chapterId?: string;
  kind: "chapter" | "book-summary";
  result: unknown;
  usage?: BookAnalysisUsage;
}

export interface BookAnalysisDetail {
  analysis: BookAnalysisState;
  chapterResults: BookAnalysisResultFile[];
  summaryResult: BookAnalysisResultFile | null;
}

// Chapter headings in user supplied TXT files are not consistent: some use
// `第 1 章`, some are Markdown headings (`## 第1章`), and many web exports use
// a bare numbered line (`1.` or `1. 失控的电话`).  Keep the match line based
// so ordinary numbered prose paragraphs are not split in the middle.
const HEADING_PATTERN = /^[ \t]*(?:#{1,6}[ \t]*)?(?:(?:第[ \t]*[零〇一二三四五六七八九十百千万两0-9]{1,12}[ \t]*[章节回篇][^\r\n]{0,80})|(?:chapter[ \t]+\d+[^\r\n]{0,80})|(?:\d{1,4}[ \t]*[.、．](?:[ \t]+[^\r\n]{0,32})?))[ \t]*$/gimu;

function countCharacters(value: string): number {
  return [...value].length;
}

export function parseBookChapters(source: string): ParsedBookChapter[] {
  const text = source.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").trim();
  if (!text) return [];
  const headings = [...text.matchAll(HEADING_PATTERN)].map((match) => ({
    index: match.index ?? 0,
    heading: match[0].trim().replace(/^#{1,6}\s*/u, ""),
  }));
  if (headings.length === 0) return [{ title: "全文", text, hasReliableHeading: false }];

  const chapters: ParsedBookChapter[] = [];
  for (let index = 0; index < headings.length; index += 1) {
    const current = headings[index]!;
    const next = headings[index + 1];
    const chapterText = text.slice(current.index, next?.index ?? text.length).trim();
    if (chapterText) chapters.push({ title: current.heading, text: chapterText, hasReliableHeading: true });
  }
  return chapters;
}

function decodeSource(bytes: Uint8Array): { text: string; encoding: "utf8" | "gb18030" } {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf8" };
  } catch {
    try {
      return { text: new TextDecoder("gb18030", { fatal: true }).decode(bytes), encoding: "gb18030" };
    } catch {
      throw new Error("TXT 编码无法识别，请使用 UTF-8 或 GB18030");
    }
  }
}

async function writeAtomic(filePath: string, contents: string | Uint8Array): Promise<void> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { flag: "wx", mode: 0o600 });
    // Windows may briefly deny replacing a file that a concurrent status
    // poll has just opened. Retry only those transient rename failures so a
    // normal read cannot turn a healthy analysis run into a false pause.
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rename(temporaryPath, filePath);
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        const code = error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
        if (!(code === "EPERM" || code === "EACCES" || code === "EBUSY") || attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 25 * (2 ** attempt)));
      }
    }
    if (lastError) throw lastError;
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

function statePath(projectPath: string): string {
  return path.join(path.resolve(projectPath), "analysis-manifest.json");
}

export async function readBookAnalysisState(projectPath: string): Promise<BookAnalysisState> {
  const state = JSON.parse(await readFile(statePath(projectPath), "utf8")) as BookAnalysisState;
  if (state.schemaVersion !== "1.0" || state.analysisMode !== "short-book-analysis" || !Array.isArray(state.chapters)) {
    throw new Error("拆书项目状态无效");
  }
  return state;
}

export async function writeBookAnalysisState(projectPath: string, state: BookAnalysisState): Promise<void> {
  await writeAtomic(statePath(projectPath), `${JSON.stringify(state, null, 2)}\n`);
}

export async function importBookAnalysisText(options: {
  projectPath: string;
  fileName: string;
  bytes: Uint8Array;
  idempotencyKey?: string;
  sourceResourceId?: string;
}): Promise<BookAnalysisState> {
  const projectPath = path.resolve(options.projectPath);
  const fileName = path.basename(options.fileName.trim());
  if (!fileName.toLocaleLowerCase("en-US").endsWith(".txt") || fileName !== options.fileName.trim()) {
    throw new Error("请选择一个 TXT 文件");
  }
  const current = await readBookAnalysisState(projectPath);
  if (current.source) throw new Error("该项目已经导入原文；如需拆另一部作品，请新建拆书项目");
  const decoded = decodeSource(options.bytes);
  const normalized = decoded.text.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").trim();
  const chapters = parseBookChapters(normalized);
  if (chapters.length === 0) throw new Error("TXT 没有可分析的正文");
  if (chapters.length > 2_000) throw new Error("识别到的章节数量过多");
  await writeAtomic(path.join(projectPath, "source", "original.txt"), options.bytes);
  await writeAtomic(path.join(projectPath, "source", "normalized.txt"), normalized);
  const chapterStates: BookAnalysisChapterState[] = [];
  for (let index = 0; index < chapters.length; index += 1) {
    const chapter = chapters[index]!;
    const chapterId = `chapter-${String(index + 1).padStart(4, "0")}`;
    await writeAtomic(path.join(projectPath, "chapters", `${chapterId}.txt`), chapter.text);
    chapterStates.push({
      chapterId,
      ordinal: index + 1,
      title: chapter.title,
      sourcePath: `chapters/${chapterId}.txt`,
      characterCount: countCharacters(chapter.text),
      hasReliableHeading: chapter.hasReliableHeading,
      status: "pending",
      attempts: 0,
    });
  }
  const now = new Date().toISOString();
  const rawSha256 = createHash("sha256").update(options.bytes).digest("hex");
  const idempotencyKey = options.idempotencyKey?.trim() || randomUUID();
  const next: BookAnalysisState = {
    ...current,
    status: "ready",
    updatedAt: now,
    source: {
      originalFileName: fileName,
      originalPath: "source/original.txt",
      normalizedPath: "source/normalized.txt",
      encoding: decoded.encoding,
      rawSha256,
      characterCount: countCharacters(normalized),
      nonWhitespaceCharacterCount: [...normalized].filter((character) => !/\s/u.test(character)).length,
      importedAt: now,
      ...(options.sourceResourceId ? { sourceResourceId: options.sourceResourceId } : {}),
    },
    importIntent: {
      idempotencyKey,
      requestHash: createHash("sha256").update(fileName).update("\0").update(rawSha256).digest("hex"),
    },
    chapters: chapterStates,
    run: null,
    summary: null,
  };
  await writeBookAnalysisState(projectPath, next);
  return next;
}

async function readResultFile(filePath: string): Promise<BookAnalysisResultFile | null> {
  try {
    const value = JSON.parse(await readFile(filePath, "utf8")) as BookAnalysisResultFile;
    if (!value || typeof value !== "object" || !("result" in value)) return null;
    return value;
  } catch {
    return null;
  }
}

export async function readBookAnalysisDetail(projectPath: string): Promise<BookAnalysisDetail> {
  const root = path.resolve(projectPath);
  const analysis = await readBookAnalysisState(root);
  const files = await readdir(path.join(root, "results"), { withFileTypes: true }).catch(() => []);
  const chapterResults: BookAnalysisResultFile[] = [];
  let summaryResult: BookAnalysisResultFile | null = null;
  for (const file of files) {
    if (!file.isFile() || file.isSymbolicLink() || !file.name.endsWith(".json")) continue;
    const result = await readResultFile(path.join(root, "results", file.name));
    if (!result) continue;
    if (file.name === "book-summary.json" || result.kind === "book-summary") summaryResult = result;
    else if (/^chapter-\d{4}\.json$/u.test(file.name)) chapterResults.push(result);
  }
  chapterResults.sort((left, right) => (left.chapterId ?? "").localeCompare(right.chapterId ?? ""));
  return { analysis, chapterResults, summaryResult };
}

export async function readBookAnalysisSource(projectPath: string): Promise<string> {
  const state = await readBookAnalysisState(projectPath);
  if (!state.source) throw new Error("尚未导入原文");
  return readFile(path.join(path.resolve(projectPath), state.source.normalizedPath), "utf8");
}

/** Re-run the chapter splitter for an already imported project. */
export async function reparseBookAnalysisChapters(projectPath: string): Promise<BookAnalysisState> {
  const root = path.resolve(projectPath);
  const current = await readBookAnalysisState(root);
  if (!current.source) throw new Error("尚未导入原文");
  const normalized = await readFile(path.join(root, current.source.normalizedPath), "utf8");
  const chapters = parseBookChapters(normalized);
  if (chapters.length === 0) throw new Error("TXT 没有可分析的正文");
  if (chapters.length > 2_000) throw new Error("识别到的章节数量过多");

  await rm(path.join(root, "chapters"), { recursive: true, force: true });
  await rm(path.join(root, "results"), { recursive: true, force: true });
  await mkdir(path.join(root, "chapters"), { recursive: true });
  await mkdir(path.join(root, "results"), { recursive: true });
  const chapterStates: BookAnalysisChapterState[] = [];
  for (let index = 0; index < chapters.length; index += 1) {
    const chapter = chapters[index]!;
    const chapterId = `chapter-${String(index + 1).padStart(4, "0")}`;
    await writeAtomic(path.join(root, "chapters", `${chapterId}.txt`), chapter.text);
    chapterStates.push({
      chapterId,
      ordinal: index + 1,
      title: chapter.title,
      sourcePath: `chapters/${chapterId}.txt`,
      characterCount: countCharacters(chapter.text),
      hasReliableHeading: chapter.hasReliableHeading,
      status: "pending",
      attempts: 0,
    });
  }
  const next: BookAnalysisState = {
    ...current,
    status: "ready",
    updatedAt: new Date().toISOString(),
    chapters: chapterStates,
    run: null,
    summary: null,
  };
  delete next.lastError;
  await writeBookAnalysisState(root, next);
  return next;
}

export async function readBookAnalysisChapterText(
  projectPath: string,
  chapter: BookAnalysisChapterState,
): Promise<string> {
  const root = path.resolve(projectPath);
  const target = path.resolve(root, chapter.sourcePath);
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("章节路径无效");
  return readFile(target, "utf8");
}

export async function writeBookAnalysisResult(
  projectPath: string,
  fileName: string,
  result: BookAnalysisResultFile,
): Promise<void> {
  if (!/^(?:chapter-\d{4}|book-summary)\.json$/u.test(fileName)) throw new Error("拆书结果文件名无效");
  await writeAtomic(
    path.join(path.resolve(projectPath), "results", fileName),
    `${JSON.stringify(result, null, 2)}\n`,
  );
}
