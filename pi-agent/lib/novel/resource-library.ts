import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import path from "node:path";

import type { NovelModuleType } from "./project-types.ts";

const RESOURCE_EXTENSIONS = new Set([".txt", ".md", ".markdown"]);
const RESOURCE_ID_PATTERN = /^[a-f0-9]{24}$/u;
const MAX_RESOURCE_FILES = 2_500;
const MAX_RESOURCE_BYTES = 16 * 1024 * 1024;
const MAX_IMPORT_FILES = 100;
const MAX_IMPORT_BYTES = 128 * 1024 * 1024;
const CACHE_TTL_MS = 30_000;
const INDEX_CONCURRENCY = 8;
const INDEX_CACHE_FILE = ".novel-resource-index.json";

interface ResourceFileCacheEntry {
  fingerprint: string;
  resource: InternalResource;
}

export const NOVEL_RESOURCE_IMPORT_REQUEST_LIMIT_BYTES = MAX_IMPORT_BYTES + (2 * 1024 * 1024);

export interface NovelResourceSummary {
  id: string;
  moduleType: NovelModuleType;
  title: string;
  author: string | null;
  category: NovelResourceCategory;
  tags: string[];
  format: "TXT" | "MD";
  characterCount: number;
  chapterCount: number;
  fileSize: number;
  updatedAt: string;
  excerpt: string;
  encoding: "utf8" | "gb18030";
}

export interface NovelResourceChapter {
  id: string;
  title: string;
  content: string;
  characterCount: number;
}

export interface NovelResourceDetail extends NovelResourceSummary {
  chapters: NovelResourceChapter[];
}

export interface NovelResourceDownload {
  fileName: string;
  contentType: "text/plain; charset=utf-8" | "text/markdown; charset=utf-8";
  bytes: Uint8Array;
}

export interface NovelResourceLibraryResult {
  resources: NovelResourceSummary[];
  stats: {
    total: number;
    long: number;
    short: number;
    characterCount: number;
  };
  diagnostics: Array<{ reason: string }>;
}

export type NovelResourceCategory =
  | "现代情感"
  | "女性成长"
  | "悬疑推理"
  | "家庭现实"
  | "青春校园"
  | "古风幻想"
  | "都市职场"
  | "科幻未来"
  | "历史人文"
  | "其他故事";

export interface NovelResourceImportInput {
  name: string;
  bytes: Uint8Array;
}

export interface NovelResourceImportResult {
  imported: Array<{
    originalName: string;
    storedName: string;
    moduleType: NovelModuleType;
  }>;
  duplicates: Array<{
    originalName: string;
    resource: NovelResourceSummary;
  }>;
}

export class NovelResourceImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NovelResourceImportError";
  }
}

interface ResourceSource {
  moduleType: NovelModuleType;
  directory: string;
  idNamespace?: string;
}

interface ResourceFile {
  source: ResourceSource;
  sourceRoot: string;
  absolutePath: string;
  relativePath: string;
}

interface InternalResource extends NovelResourceSummary {
  sourceRoot: string;
  absolutePath: string;
  contentHash: string;
  isUserImport: boolean;
}

interface ResourceCacheEntry {
  loadedAt: number;
  result: NovelResourceLibraryResult;
  internal: InternalResource[];
}

const cache = new Map<string, ResourceCacheEntry>();
const loading = new Map<string, { force: boolean; promise: Promise<ResourceCacheEntry> }>();
let cacheGeneration = 0;

function validFileCacheEntry(value: unknown): value is ResourceFileCacheEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<ResourceFileCacheEntry>;
  const resource = entry.resource;
  return typeof entry.fingerprint === "string" && Boolean(resource)
    && typeof resource?.title === "string" && resource.title.length <= 160
    && (resource.author === null || typeof resource.author === "string")
    && typeof resource.excerpt === "string" && resource.excerpt.length <= 180
    && typeof resource.updatedAt === "string"
    && (resource.category === "其他故事" || CATEGORY_RULES.some(rule => rule.category === resource.category))
    && Array.isArray(resource.tags) && resource.tags.length <= 5 && resource.tags.every(tag => typeof tag === "string")
    && [resource.characterCount, resource.chapterCount, resource.fileSize].every(number => Number.isSafeInteger(number) && number >= 0)
    && (resource.encoding === "utf8" || resource.encoding === "gb18030")
    && (resource.format === "TXT" || resource.format === "MD")
    && typeof resource.contentHash === "string" && /^[a-f0-9]{64}$/u.test(resource.contentHash);
}

async function readFileIndex(workspaceRoot: string): Promise<Map<string, ResourceFileCacheEntry>> {
  try {
    const filePath = path.join(workspaceRoot, INDEX_CACHE_FILE);
    const state = await lstat(filePath);
    if (!state.isFile() || state.isSymbolicLink() || state.size > 16 * 1024 * 1024) return new Map();
    const value: unknown = JSON.parse(await readFile(filePath, "utf8"));
    if (!value || typeof value !== "object") return new Map();
    const data = value as { schemaVersion?: unknown; entries?: unknown };
    if (data.schemaVersion !== 1 || !Array.isArray(data.entries) || data.entries.length > MAX_RESOURCE_FILES) return new Map();
    return new Map(data.entries.filter((pair): pair is [string, ResourceFileCacheEntry] => Array.isArray(pair)
      && pair.length === 2 && typeof pair[0] === "string" && validFileCacheEntry(pair[1])));
  } catch { return new Map(); }
}

async function saveFileIndex(workspaceRoot: string, entries: Map<string, ResourceFileCacheEntry>): Promise<void> {
  const target = path.join(workspaceRoot, INDEX_CACHE_FILE);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({ schemaVersion: 1, entries: [...entries] }), { flag: "wx", mode: 0o600 });
    await rename(temporary, target);
  } catch {
    // Index persistence is optional; read-only workspaces still remain readable.
  } finally { await unlink(temporary).catch(() => undefined); }
}

const SOURCE_CANDIDATES: ReadonlyArray<ReadonlyArray<ResourceSource>> = [
  [
    {
      moduleType: "long-fiction",
      directory: "novel-library/long",
    },
    {
      moduleType: "long-fiction",
      directory: "learning-sources",
    },
  ],
  [
    {
      moduleType: "short-fiction",
      directory: "novel-library/short",
    },
    {
      moduleType: "short-fiction",
      directory: "短篇学习",
    },
  ],
];

const IMPORT_SOURCES: ReadonlyArray<ResourceSource> = [
  {
    moduleType: "long-fiction",
    directory: "novel-library-imports/long",
    idNamespace: "user-imports/long",
  },
  {
    moduleType: "short-fiction",
    directory: "novel-library-imports/short",
    idNamespace: "user-imports/short",
  },
];

function isWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function normalizeRelativePath(value: string): string {
  return value.split(path.sep).join("/");
}

function resourceId(moduleType: NovelModuleType, relativePath: string): string {
  return createHash("sha256")
    .update(`${moduleType}\0${normalizeRelativePath(relativePath).normalize("NFC")}`)
    .digest("hex")
    .slice(0, 24);
}

function decodeResource(bytes: Uint8Array): { text: string; encoding: "utf8" | "gb18030" } {
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      encoding: "utf8",
    };
  } catch {
    try {
      return {
        text: new TextDecoder("gb18030", { fatal: true }).decode(bytes),
        encoding: "gb18030",
      };
    } catch {
      throw new Error("小说文本编码无法识别，请使用 UTF-8 或 GB18030");
    }
  }
}

function normalizedText(value: string): string {
  return value.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").trim();
}

function contentHashFromText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function contentHashFromBytes(bytes: Uint8Array): string {
  return contentHashFromText(normalizedText(decodeResource(bytes).text));
}

function titleFromFileName(fileName: string): string {
  const base = path.basename(fileName, path.extname(fileName)).normalize("NFKC").trim();
  const bracketed = base.match(/^《([^》]{1,160})》/u)?.[1]?.trim();
  if (bracketed) return bracketed;
  const withoutNumber = base.replace(/^\d{1,4}(?:[.、_\-\s]+)?/u, "").trim();
  return (withoutNumber || base || "未命名小说").slice(0, 160);
}

function metadataFromText(text: string, fileName: string): { title: string; author: string | null } {
  const metadataSample = text.slice(0, 12_000);
  const bookTitle = metadataSample.match(/^\s*书名[：:]\s*([^\n]{1,160})/mu)?.[1]?.trim();
  const author = metadataSample.match(/^\s*作者[：:]\s*([^\n]{1,120})/mu)?.[1]?.trim() ?? null;
  if (bookTitle) return { title: bookTitle, author };

  const nonEmptyLines = metadataSample.split("\n").map((line) => line.trim()).filter(Boolean);
  const firstLine = nonEmptyLines[0] ?? "";
  const normalizedFirstLine = firstLine.replace(/^#{1,6}\s*/u, "").trim();
  const bracketed = normalizedFirstLine.match(/^《([^》]{1,160})》/u)?.[1]?.trim();
  if (bracketed) return { title: bracketed, author };

  // Several imported short-story corpora begin with counters such as `'1`
  // while the actual title is preserved in the bracketed filename. Prefer
  // that stable metadata instead of displaying a corpus sequence marker.
  const fileBase = path.basename(fileName, path.extname(fileName)).normalize("NFKC").trim();
  const bracketedFileTitle = fileBase.match(/^《([^》]{1,160})》/u)?.[1]?.trim();
  if (bracketedFileTitle) return { title: bracketedFileTitle, author };

  if (
    nonEmptyLines.length > 1
    && /^#{1,6}\s+/u.test(firstLine)
    && normalizedFirstLine.length >= 2
    && normalizedFirstLine.length <= 80
    && !/^作者[：:]/u.test(normalizedFirstLine)
    && !isChapterHeading(normalizedFirstLine)
  ) {
    return { title: normalizedFirstLine, author };
  }
  return { title: titleFromFileName(fileName), author };
}

const CATEGORY_RULES: ReadonlyArray<{
  category: NovelResourceCategory;
  pattern: RegExp;
}> = [
  { category: "悬疑推理", pattern: /悬疑|推理|刑侦|犯罪|破案|谜案|侦探|凶手|谋杀|惊悚|诡异|证据/u },
  { category: "科幻未来", pattern: /科幻|未来|星际|赛博|机器人|人工智能|末世|废土|穿梭时空/u },
  { category: "青春校园", pattern: /青春|校园|同桌|学霸|校草|高考|大学|暗恋成真/u },
  { category: "古风幻想", pattern: /古言|古风|宫斗|权谋|王爷|王妃|皇帝|皇后|父皇|侯府|嫡女|庶女|主母|仙侠|修仙|玄幻|仙尊|江湖/u },
  { category: "历史人文", pattern: /历史|年代|民国|战争|军事|抗战|传记|人文/u },
  { category: "女性成长", pattern: /女性成长|大女主|独立女性|女生生活|逆袭|打脸|觉醒|全能|马甲|大小姐|事业女性/u },
  { category: "家庭现实", pattern: /家庭|亲情|婆媳|全家|父母|母亲|父亲|月子|养老|儿女|兄弟姐妹|原生家庭/u },
  { category: "现代情感", pattern: /现代言情|都市情感|婚恋|甜宠|追妻|联姻|闪婚|离婚|前夫|夫妻|夫人|太太|娇妻|相亲|男友|女友|老公|小三|青梅|竹马/u },
  { category: "都市职场", pattern: /都市|职场|商战|总裁|首富|豪门|京圈|公司|老板|娱乐圈|影帝|明星/u },
];

function topicTagsFromText(text: string): string[] {
  const tags: string[] = [];
  const sample = text.slice(0, 12_000);
  for (const match of sample.matchAll(/^\s*(?:分类|标签|类型|题材)[：:]\s*([^\n]{1,180})/gmu)) {
    for (const raw of (match[1] ?? "").split(/[\/|、，,;；]+/u)) {
      const tag = raw.normalize("NFKC").replace(/[【】\[\]()（）]/gu, "").trim().slice(0, 24);
      if (tag && !tags.includes(tag)) tags.push(tag);
      if (tags.length >= 5) return tags;
    }
  }
  return tags;
}

function categoryFromStory(title: string, tags: string[]): NovelResourceCategory {
  const explicitTopics = tags.join(" ");
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(explicitTopics)) return rule.category;
  }
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(title)) return rule.category;
  }
  if (/杀人犯|藏尸|命案|离奇死亡|失踪|真凶|谜团|毒师|尸体/u.test(title)) return "悬疑推理";
  if (/权臣|外室|御状|贵妃|皇嗣|太后|太监|公主|陛下|将军|世子|国公|王府|卿/u.test(title)) return "古风幻想";
  if (/爸妈|妈妈|儿子|女儿|孩子|弟弟|哥哥|姐姐|姐夫|全家|养妹|婆婆|公婆|月子|夫妻|老婆|丈夫/u.test(title)) return "家庭现实";
  if (/悔疯|后悔|反杀|逆袭|打脸|觉醒|新生|收回一切|不再做|吊打|自作自受|重生后我/u.test(title)) return "女性成长";
  if (/裁员|实习生|职场|公司|老板|同事|商战|创业|工程|直播|节目|全网/u.test(title)) return "都市职场";
  if (/校园|同桌|室友|学霸|校草|高考|大学|毕业/u.test(title)) return "青春校园";
  if (/爱|恋|婚|情|缘|相思|心动|失控|沦陷|温柔|白月光|名分|怀孕|前任|未婚|嫁|总裁|京圈|豪门/u.test(title)) return "现代情感";
  return "其他故事";
}

const CHAPTER_HEADING_PATTERN = /^(?:#{1,6}\s*)?(?:第[〇零一二三四五六七八九十百千万两\d]+[章节卷回部篇](?:\s+[^\n]{1,80})?|\d{1,4}[.、](?:\s*[^\n]{0,80})?)\s*$/u;

function isChapterHeading(line: string): boolean {
  return CHAPTER_HEADING_PATTERN.test(line.trim());
}

function chapterDisplayTitle(value: string): string {
  const title = value.replace(/^#{1,6}\s*/u, "").trim();
  const numbered = title.match(/^(\d{1,4})[.、]\s*(.*)$/u);
  if (!numbered) return title;
  const suffix = numbered[2]?.trim();
  return suffix ? `第 ${numbered[1]} 章 · ${suffix}` : `第 ${numbered[1]} 章`;
}

function chaptersFromText(text: string): NovelResourceChapter[] {
  const lines = text.split("\n");
  const headings: Array<{ line: number; title: string }> = [];
  for (let index = 0; index < lines.length && headings.length < 1_200; index += 1) {
    const candidate = lines[index]?.trim() ?? "";
    if (candidate && isChapterHeading(candidate)) {
      headings.push({ line: index, title: candidate.replace(/^#{1,6}\s*/u, "").trim() });
    }
  }
  if (headings.length === 0) {
    return [{ id: "chapter-full", title: "全文", content: text, characterCount: countStoryCharacters(text) }];
  }

  return headings.map((heading, index) => {
    const endLine = headings[index + 1]?.line ?? lines.length;
    const content = lines.slice(heading.line + 1, endLine).join("\n").trim();
    return {
      id: `chapter-${index + 1}`,
      title: chapterDisplayTitle(heading.title),
      content,
      characterCount: countStoryCharacters(content),
    };
  });
}

function excerptFromText(text: string, title: string): string {
  const excerpts: string[] = [];
  let excerptLength = 0;
  for (const match of text.matchAll(/[^\n]+/gu)) {
    const line = match[0].trim();
    if (line
      && !/^书名[：:]/u.test(line)
      && !/^作者[：:]/u.test(line)
      && !/^(?:分类|标签|类型|题材)[：:]/u.test(line)
      && !/^={3,}.*={3,}$/u.test(line)
      && !/^['"“”‘’]?\d{1,4}[.'"“”‘’]?$/u.test(line)
      && line !== title
      && line !== `《${title}》`
      && !isChapterHeading(line)) {
      const normalized = line.replace(/\s+/gu, " ");
      excerpts.push(normalized);
      excerptLength += normalized.length + 1;
      if (excerptLength >= 240) break;
    }
  }
  return excerpts.join(" ").trim().slice(0, 180);
}

function countChapters(text: string): number {
  let chapterCount = 0;
  for (const match of text.matchAll(/[^\n]+/gu)) {
    if (isChapterHeading(match[0]) && ++chapterCount >= 1_200) break;
  }
  return Math.max(1, chapterCount);
}

function countStoryCharacters(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code > 32 && code !== 0xa0 && code !== 0x3000 && code !== 0xfeff) count += 1;
  }
  return count;
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>,
): Promise<R[]> {
  const result = new Array<R>(values.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      result[index] = await mapper(values[index]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, () => worker()));
  return result;
}

async function firstAvailableSource(workspaceRoot: string, candidates: ReadonlyArray<ResourceSource>): Promise<ResourceSource | null> {
  for (const candidate of candidates) {
    const directory = path.join(workspaceRoot, ...candidate.directory.split("/"));
    try {
      const state = await lstat(directory);
      if (state.isDirectory() && !state.isSymbolicLink()) return candidate;
    } catch {
      // Optional collection. Continue to the legacy fallback.
    }
  }
  return null;
}

async function collectSourceFiles(
  workspaceRoot: string,
  source: ResourceSource,
  diagnostics: NovelResourceLibraryResult["diagnostics"],
): Promise<ResourceFile[]> {
  const lexicalRoot = path.join(workspaceRoot, ...source.directory.split("/"));
  const sourceRoot = await realpath(lexicalRoot);
  if (!isWithin(workspaceRoot, sourceRoot)) return [];
  const files: ResourceFile[] = [];

  async function visit(directory: string, relativePrefix: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
    for (const entry of entries) {
      if (files.length >= MAX_RESOURCE_FILES) return;
      const absolutePath = path.join(directory, entry.name);
      const relativePath = relativePrefix ? path.join(relativePrefix, entry.name) : entry.name;
      const state = await lstat(absolutePath);
      if (state.isSymbolicLink()) {
        diagnostics.push({
          reason: "有一个符号链接文件，已安全跳过",
        });
        continue;
      }
      if (entry.isDirectory()) {
        await visit(absolutePath, relativePath);
        continue;
      }
      if (!entry.isFile() || !RESOURCE_EXTENSIONS.has(path.extname(entry.name).toLocaleLowerCase("en-US"))) continue;
      files.push({ source, sourceRoot, absolutePath, relativePath });
    }
  }

  await visit(sourceRoot, "");
  return files;
}

async function indexResourceFile(
  file: ResourceFile,
  diagnostics: NovelResourceLibraryResult["diagnostics"],
  previous: Map<string, ResourceFileCacheEntry>,
  next: Map<string, ResourceFileCacheEntry>,
): Promise<InternalResource | null> {
  try {
    const state = await lstat(file.absolutePath);
    if (!state.isFile() || state.isSymbolicLink()) return null;
    if (state.size > MAX_RESOURCE_BYTES) {
      diagnostics.push({
        reason: "有一本小说超过 16 MB，已跳过",
      });
      return null;
    }
    const canonicalPath = await realpath(file.absolutePath);
    if (!isWithin(file.sourceRoot, canonicalPath)) return null;
    const fingerprint = [state.dev, state.ino, state.size, state.mtimeMs, state.ctimeMs].join(":");
    const cached = previous.get(canonicalPath);
    const identityPath = file.source.idNamespace
      ? `${file.source.idNamespace}/${normalizeRelativePath(file.relativePath)}`
      : file.relativePath;
    if (cached?.fingerprint === fingerprint) {
      // Paths, identity and source ownership always come from the current scan.
      const resource: InternalResource = { ...cached.resource,
        id: resourceId(file.source.moduleType, identityPath), moduleType: file.source.moduleType,
        sourceRoot: file.sourceRoot, absolutePath: canonicalPath, isUserImport: Boolean(file.source.idNamespace) };
      next.set(canonicalPath, { fingerprint, resource });
      return resource;
    }
    const decoded = decodeResource(await readFile(canonicalPath));
    const text = normalizedText(decoded.text);
    if (!text) return null;
    const metadata = metadataFromText(text, file.relativePath);
    const tags = topicTagsFromText(text);
    const extension = path.extname(file.relativePath).toLocaleLowerCase("en-US");
    const resource: InternalResource = {
      id: resourceId(file.source.moduleType, identityPath),
      moduleType: file.source.moduleType,
      title: metadata.title,
      author: metadata.author,
      category: categoryFromStory(metadata.title, tags),
      tags,
      format: extension === ".txt" ? "TXT" : "MD",
      characterCount: countStoryCharacters(text),
      chapterCount: countChapters(text),
      fileSize: state.size,
      updatedAt: state.mtime.toISOString(),
      excerpt: excerptFromText(text, metadata.title),
      encoding: decoded.encoding,
      sourceRoot: file.sourceRoot,
      absolutePath: canonicalPath,
      contentHash: contentHashFromText(text),
      isUserImport: Boolean(file.source.idNamespace),
    };
    next.set(canonicalPath, { fingerprint, resource });
    // A first index of a large shelf must allow other local UI requests to run.
    await setImmediate();
    return resource;
  } catch (error) {
    diagnostics.push({
      reason: error instanceof Error ? error.message : "有一本小说无法读取，已跳过",
    });
    return null;
  }
}

function publicSummary(resource: InternalResource): NovelResourceSummary {
  return {
    id: resource.id,
    moduleType: resource.moduleType,
    title: resource.title,
    author: resource.author,
    category: resource.category,
    tags: resource.tags,
    format: resource.format,
    characterCount: resource.characterCount,
    chapterCount: resource.chapterCount,
    fileSize: resource.fileSize,
    updatedAt: resource.updatedAt,
    excerpt: resource.excerpt,
    encoding: resource.encoding,
  };
}

async function buildLibrary(workspaceRoot: string, force: boolean): Promise<ResourceCacheEntry> {
  const canonicalWorkspace = await realpath(workspaceRoot);
  const diagnostics: NovelResourceLibraryResult["diagnostics"] = [];
  const baseSources = (await Promise.all(
    SOURCE_CANDIDATES.map((candidates) => firstAvailableSource(canonicalWorkspace, candidates)),
  )).filter((source): source is ResourceSource => source !== null);
  const importSources = (await Promise.all(
    IMPORT_SOURCES.map((source) => firstAvailableSource(canonicalWorkspace, [source])),
  )).filter((source): source is ResourceSource => source !== null);
  const sources = [...baseSources, ...importSources];
  const files = (await Promise.all(
    sources.map((source) => collectSourceFiles(canonicalWorkspace, source, diagnostics)),
  )).flat().slice(0, MAX_RESOURCE_FILES);
  const previous = force ? new Map<string, ResourceFileCacheEntry>() : await readFileIndex(canonicalWorkspace);
  const next = new Map<string, ResourceFileCacheEntry>();
  const indexed = await mapWithConcurrency(files, INDEX_CONCURRENCY, (file) => indexResourceFile(file, diagnostics, previous, next));
  const candidates = indexed
    .filter((resource): resource is InternalResource => resource !== null)
    .sort((left, right) => (
      Number(left.isUserImport) - Number(right.isUserImport)
      || left.moduleType.localeCompare(right.moduleType, "en")
      || left.title.localeCompare(right.title, "zh-CN")
      || left.absolutePath.localeCompare(right.absolutePath, "zh-CN")
    ));
  const seenContent = new Set<string>();
  const internal = candidates.filter((resource) => {
    if (seenContent.has(resource.contentHash)) return false;
    seenContent.add(resource.contentHash);
    return true;
  }).sort((left, right) => (
      left.moduleType.localeCompare(right.moduleType, "en")
      || left.title.localeCompare(right.title, "zh-CN")
      || left.absolutePath.localeCompare(right.absolutePath, "zh-CN")
    ));
  const resources = internal.map(publicSummary);
  const result: NovelResourceLibraryResult = {
    resources,
    stats: {
      total: resources.length,
      long: resources.filter((resource) => resource.moduleType === "long-fiction").length,
      short: resources.filter((resource) => resource.moduleType === "short-fiction").length,
      characterCount: resources.reduce((total, resource) => total + resource.characterCount, 0),
    },
    diagnostics,
  };
  await saveFileIndex(canonicalWorkspace, next);
  return { loadedAt: Date.now(), result, internal };
}

export function clearNovelResourceLibraryCache(): void {
  cache.clear();
  loading.clear();
  cacheGeneration++;
}

export async function loadNovelResourceLibrary(
  workspaceRoot: string,
  options: { force?: boolean } = {},
): Promise<NovelResourceLibraryResult> {
  const canonicalWorkspace = await realpath(workspaceRoot);
  const pending = loading.get(canonicalWorkspace);
  if (pending) {
    if (!options.force || pending.force) return (await pending.promise).result;
    await pending.promise;
    return loadNovelResourceLibrary(canonicalWorkspace, options);
  }
  const cached = cache.get(canonicalWorkspace);
  if (!options.force && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.result;
  const generation = cacheGeneration;
  const promise = buildLibrary(canonicalWorkspace, Boolean(options.force)).then(entry => {
    if (generation === cacheGeneration) cache.set(canonicalWorkspace, entry);
    return entry;
  });
  loading.set(canonicalWorkspace, { force: Boolean(options.force), promise });
  try { return (await promise).result; }
  finally { if (loading.get(canonicalWorkspace)?.promise === promise) loading.delete(canonicalWorkspace); }
}

export async function getNovelResourceDetail(
  workspaceRoot: string,
  id: string,
): Promise<NovelResourceDetail | null> {
  const resolved = await resolveInternalResourceFile(workspaceRoot, id);
  if (!resolved) return null;

  try {
    const decoded = decodeResource(resolved.bytes);
    const text = normalizedText(decoded.text);
    return {
      ...publicSummary(resolved.resource),
      encoding: decoded.encoding,
      chapters: chaptersFromText(text),
    };
  } catch {
    return null;
  }
}

async function resolveInternalResourceFile(
  workspaceRoot: string,
  id: string,
): Promise<{ resource: InternalResource; canonicalPath: string; bytes: Uint8Array } | null> {
  if (!RESOURCE_ID_PATTERN.test(id)) return null;
  const canonicalWorkspace = await realpath(workspaceRoot);
  await loadNovelResourceLibrary(canonicalWorkspace);
  const entry = cache.get(canonicalWorkspace);
  const resource = entry?.internal.find((candidate) => candidate.id === id);
  if (!resource) return null;

  try {
    const state = await lstat(resource.absolutePath);
    if (!state.isFile() || state.isSymbolicLink() || state.size > MAX_RESOURCE_BYTES) return null;
    const canonicalPath = await realpath(resource.absolutePath);
    if (!isWithin(resource.sourceRoot, canonicalPath)) return null;
    return { resource, canonicalPath, bytes: await readFile(canonicalPath) };
  } catch {
    return null;
  }
}

export async function getNovelResourceDownload(
  workspaceRoot: string,
  id: string,
): Promise<NovelResourceDownload | null> {
  const resolved = await resolveInternalResourceFile(workspaceRoot, id);
  if (!resolved) return null;
  const extension = path.extname(resolved.canonicalPath).toLocaleLowerCase("en-US");
  return {
    fileName: path.basename(resolved.canonicalPath),
    contentType: extension === ".md" || extension === ".markdown"
      ? "text/markdown; charset=utf-8"
      : "text/plain; charset=utf-8",
    bytes: resolved.bytes,
  };
}

export async function findNovelResourceByContent(
  workspaceRoot: string,
  bytes: Uint8Array,
): Promise<NovelResourceSummary | null> {
  const canonicalWorkspace = await realpath(workspaceRoot);
  await loadNovelResourceLibrary(canonicalWorkspace);
  const entry = cache.get(canonicalWorkspace);
  if (!entry) return null;
  const hash = contentHashFromBytes(bytes);
  const resource = entry.internal.find((candidate) => candidate.contentHash === hash);
  return resource ? publicSummary(resource) : null;
}

function validatedImportName(value: string): string {
  const name = value.normalize("NFKC").trim();
  if (
    !name
    || name.length > 180
    || path.basename(name) !== name
    || path.win32.basename(name) !== name
    || /[<>:"/\\|?*\u0000-\u001f]/u.test(name)
    || /[. ]$/u.test(name)
  ) {
    throw new NovelResourceImportError("小说文件名不安全，请重新命名后导入");
  }
  const extension = path.extname(name).toLocaleLowerCase("en-US");
  if (!RESOURCE_EXTENSIONS.has(extension)) {
    throw new NovelResourceImportError("目前只支持导入 TXT、MD 或 MARKDOWN 小说文件");
  }
  return name;
}

function importDirectoryForModule(workspaceRoot: string, moduleType: NovelModuleType): string {
  return path.join(
    workspaceRoot,
    "novel-library-imports",
    moduleType === "long-fiction" ? "long" : "short",
  );
}

async function writeImportedFileWithoutOverwrite(
  directory: string,
  name: string,
  bytes: Uint8Array,
): Promise<{ path: string; storedName: string }> {
  const extension = path.extname(name);
  const base = path.basename(name, extension);
  for (let index = 1; index <= 10_000; index += 1) {
    const storedName = index === 1 ? name : `${base} (${index})${extension}`;
    const destination = path.join(directory, storedName);
    try {
      await writeFile(destination, bytes, { flag: "wx", mode: 0o600 });
      return { path: destination, storedName };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
  }
  throw new NovelResourceImportError("同名小说过多，请重新命名后导入");
}

/** Writes user-selected originals to an isolated shelf owned by the client. */
export async function importNovelResources(
  workspaceRoot: string,
  moduleType: NovelModuleType,
  files: NovelResourceImportInput[],
): Promise<NovelResourceImportResult> {
  if (moduleType !== "long-fiction" && moduleType !== "short-fiction") {
    throw new NovelResourceImportError("请选择导入到长篇或短篇资源库");
  }
  if (files.length < 1 || files.length > MAX_IMPORT_FILES) {
    throw new NovelResourceImportError(`每次可以导入 1–${MAX_IMPORT_FILES} 本小说`);
  }

  let totalBytes = 0;
  const prepared = files.map((file) => {
    const name = validatedImportName(file.name);
    if (file.bytes.byteLength < 1 || file.bytes.byteLength > MAX_RESOURCE_BYTES) {
      throw new NovelResourceImportError(`《${name}》为空或超过 16 MB`);
    }
    totalBytes += file.bytes.byteLength;
    const decoded = decodeResource(file.bytes);
    if (!normalizedText(decoded.text)) throw new NovelResourceImportError(`《${name}》没有可读取的正文`);
    return { name, bytes: file.bytes };
  });
  if (totalBytes > MAX_IMPORT_BYTES) throw new NovelResourceImportError("本次导入总大小不能超过 128 MB");

  const canonicalWorkspace = await realpath(workspaceRoot);
  await loadNovelResourceLibrary(canonicalWorkspace);
  const existingEntry = cache.get(canonicalWorkspace);
  const existingByHash = new Map(
    (existingEntry?.internal ?? []).map((resource) => [resource.contentHash, publicSummary(resource)]),
  );
  const duplicates: NovelResourceImportResult["duplicates"] = [];
  const seenHashes = new Set(existingByHash.keys());
  const duplicateBatchItems: Array<{ originalName: string; contentHash: string }> = [];
  const uniquePrepared = prepared.filter((file) => {
    const contentHash = contentHashFromBytes(file.bytes);
    if (!seenHashes.has(contentHash)) {
      seenHashes.add(contentHash);
      return true;
    }
    const existing = existingByHash.get(contentHash);
    if (existing) duplicates.push({ originalName: file.name, resource: existing });
    else duplicateBatchItems.push({ originalName: file.name, contentHash });
    return false;
  });
  if (uniquePrepared.length === 0) {
    return { imported: [], duplicates };
  }
  const importDirectory = importDirectoryForModule(canonicalWorkspace, moduleType);
  await mkdir(importDirectory, { recursive: true, mode: 0o700 });
  const canonicalImportDirectory = await realpath(importDirectory);
  const importState = await lstat(importDirectory);
  if (
    !importState.isDirectory()
    || importState.isSymbolicLink()
    || !isWithin(canonicalWorkspace, canonicalImportDirectory)
  ) {
    throw new NovelResourceImportError("小说导入目录不安全");
  }

  const writtenPaths: string[] = [];
  const imported: NovelResourceImportResult["imported"] = [];
  try {
    for (const file of uniquePrepared) {
      const written = await writeImportedFileWithoutOverwrite(canonicalImportDirectory, file.name, file.bytes);
      writtenPaths.push(written.path);
      imported.push({ originalName: file.name, storedName: written.storedName, moduleType });
    }
  } catch (error) {
    await Promise.all(writtenPaths.map((filePath) => unlink(filePath).catch(() => undefined)));
    throw error;
  }
  clearNovelResourceLibraryCache();
  if (duplicateBatchItems.length > 0) {
    await loadNovelResourceLibrary(canonicalWorkspace, { force: true });
    const refreshed = cache.get(canonicalWorkspace);
    const importedByHash = new Map(
      (refreshed?.internal ?? []).map((resource) => [resource.contentHash, publicSummary(resource)]),
    );
    for (const item of duplicateBatchItems) {
      const resource = importedByHash.get(item.contentHash);
      if (resource) duplicates.push({ originalName: item.originalName, resource });
    }
  }
  return { imported, duplicates };
}
