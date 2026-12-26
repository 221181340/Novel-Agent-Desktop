/**
 * Server-only, read-only compatibility indexer for Novel-agent projects.
 *
 * Adapted from the previous client behind the new client's novel-domain boundary.
 * This module deliberately imports Node filesystem APIs and must not be pulled
 * into a client component. It never creates, updates, renames, or removes a
 * file. Callers provide the projects root explicitly so this layer has no
 * machine-specific workspace assumption.
 */

import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type {
  NovelArtifactDescriptor,
  NovelArtifactType,
  NovelChapterArtifacts,
  NovelModuleType,
  NovelProjectDetail,
  NovelProjectIndexResult,
  NovelProjectStage,
  NovelProjectStatus,
  NovelProjectSummary,
  NovelStoryMode,
} from "./project-types.ts";

const RECENT_ARTIFACT_LIMIT = 5;
const IGNORED_SEGMENTS = new Set([".history", ".recovery", ".temp", ".tmp", "temp", "tmp"]);

interface ProjectManifest {
  schemaVersion: "1.0";
  projectId: string;
  storyMode: NovelStoryMode;
  moduleType: NovelModuleType;
  title: string;
  createdAt: string;
  updatedAt: string;
  proseChapters?: Record<string, { version: number; path: string; sha256: string; reviewStatus?: string; exportStatus?: string; acceptedReviewId?: string; reviewPath?: string; reviewSha256?: string }>;
  proseExport?: { path: string; sha256: string; scope: "all-chapters" | "selected-chapters"; chapters: Array<{ chapter: number; version: number; sha256: string; reviewId: string }> };
}

interface SafeFile {
  name: string;
  absolutePath: string;
  modifiedMs: number;
}

interface ArtifactCandidate extends SafeFile {
  version: number | null;
  chapter: number | null;
  volume: number | null;
}

interface IndexedArtifact extends NovelArtifactDescriptor {
  modifiedMs: number;
}

interface IndexedChapterArtifacts {
  chapter: number;
  status: NovelChapterArtifacts["status"];
  outline: IndexedArtifact | null;
  draft: IndexedArtifact | null;
  final: IndexedArtifact | null;
  prose: IndexedArtifact | null;
  proseSource: NovelChapterArtifacts["proseSource"];
}

function isPathWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isIgnoredName(name: string): boolean {
  const lower = name.toLowerCase();
  return IGNORED_SEGMENTS.has(lower)
    || lower.endsWith(".tmp")
    || lower.includes(".tmp-")
    || lower.startsWith("~$");
}

async function safeDirectory(projectRoot: string, candidate: string): Promise<string | null> {
  const resolvedCandidate = resolve(candidate);
  if (!isPathWithin(projectRoot, resolvedCandidate)) return null;
  try {
    const lexicalStat = await lstat(resolvedCandidate);
    if (lexicalStat.isSymbolicLink() || !lexicalStat.isDirectory()) return null;
    const canonical = await realpath(resolvedCandidate);
    if (!isPathWithin(projectRoot, canonical)) return null;
    const canonicalStat = await lstat(canonical);
    return canonicalStat.isSymbolicLink() || !canonicalStat.isDirectory() ? null : canonical;
  } catch {
    return null;
  }
}

async function safeFile(projectRoot: string, candidate: string): Promise<SafeFile | null> {
  const resolvedCandidate = resolve(candidate);
  if (!isPathWithin(projectRoot, resolvedCandidate) || isIgnoredName(resolvedCandidate.split(sep).at(-1) ?? "")) {
    return null;
  }
  try {
    const lexicalStat = await lstat(resolvedCandidate);
    if (lexicalStat.isSymbolicLink() || !lexicalStat.isFile()) return null;
    const canonical = await realpath(resolvedCandidate);
    if (!isPathWithin(projectRoot, canonical)) return null;
    const canonicalStat = await lstat(canonical);
    if (canonicalStat.isSymbolicLink() || !canonicalStat.isFile()) return null;
    return {
      name: resolvedCandidate.split(sep).at(-1) ?? "",
      absolutePath: canonical,
      modifiedMs: canonicalStat.mtimeMs,
    };
  } catch {
    return null;
  }
}

async function listSafeFiles(projectRoot: string, relativeDirectory: string): Promise<SafeFile[]> {
  if (relativeDirectory.split(/[\\/]/u).some(isIgnoredName)) return [];
  const directory = await safeDirectory(projectRoot, join(projectRoot, relativeDirectory));
  if (!directory) return [];
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = await Promise.all(entries
      .filter((entry) => entry.isFile() && !entry.isSymbolicLink() && !isIgnoredName(entry.name))
      .map((entry) => safeFile(projectRoot, join(directory, entry.name))));
    return files.filter((file): file is SafeFile => file !== null);
  } catch {
    return [];
  }
}

function normalizedRelativePath(projectRoot: string, absolutePath: string): string {
  return relative(projectRoot, absolutePath).split(sep).join("/");
}

function parseVersion(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function chooseNewest(candidates: ArtifactCandidate[]): ArtifactCandidate | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort((left, right) => {
    // Explicit versions are the durable ordering contract. Mtime resolves ties
    // and multiple unversioned candidates (for example root vs exports).
    const versionDelta = (right.version ?? 0) - (left.version ?? 0);
    if (versionDelta !== 0) return versionDelta;
    if (right.modifiedMs !== left.modifiedMs) return right.modifiedMs - left.modifiedMs;
    return left.absolutePath.localeCompare(right.absolutePath);
  })[0] ?? null;
}

function candidatesFor(
  files: SafeFile[],
  pattern: RegExp,
  chapterGroup?: number,
  versionGroup?: number,
  volumeGroup?: number,
): ArtifactCandidate[] {
  const candidates: ArtifactCandidate[] = [];
  for (const file of files) {
    const match = pattern.exec(file.name);
    pattern.lastIndex = 0;
    if (!match) continue;
    let chapter: number | null = null;
    if (chapterGroup !== undefined) {
      const parsedChapter = Number.parseInt(match[chapterGroup] ?? "", 10);
      if (!Number.isSafeInteger(parsedChapter) || parsedChapter < 1) continue;
      chapter = parsedChapter;
    }
    let volume: number | null = null;
    if (volumeGroup !== undefined) {
      const parsedVolume = Number.parseInt(match[volumeGroup] ?? "", 10);
      if (!Number.isSafeInteger(parsedVolume) || parsedVolume < 1) continue;
      volume = parsedVolume;
    }
    candidates.push({
      ...file,
      chapter,
      volume,
      version: parseVersion(versionGroup === undefined ? undefined : match[versionGroup]),
    });
  }
  return candidates;
}

function newestByChapter(candidates: ArtifactCandidate[]): Map<number, ArtifactCandidate> {
  const grouped = new Map<number, ArtifactCandidate[]>();
  for (const candidate of candidates) {
    if (candidate.chapter === null) continue;
    const current = grouped.get(candidate.chapter) ?? [];
    current.push(candidate);
    grouped.set(candidate.chapter, current);
  }
  return new Map([...grouped].map(([chapter, versions]) => [chapter, chooseNewest(versions)!]));
}

function newestByVolume(candidates: ArtifactCandidate[]): Map<number, ArtifactCandidate> {
  const grouped = new Map<number, ArtifactCandidate[]>();
  for (const candidate of candidates) {
    if (candidate.volume === null) continue;
    const current = grouped.get(candidate.volume) ?? [];
    current.push(candidate);
    grouped.set(candidate.volume, current);
  }
  return new Map([...grouped].map(([volume, versions]) => [volume, chooseNewest(versions)!]));
}

async function readArtifactMetadata(filePath: string): Promise<{ characterCount: number; volume: number | null }> {
  const decoder = new StringDecoder("utf8");
  const stream = createReadStream(filePath);
  let count = 0;
  let header = "";
  for await (const chunk of stream) {
    const text = decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    count += text.match(/\S/gu)?.length ?? 0;
    if (header.length < 8192) header += text.slice(0, 8192 - header.length);
  }
  count += decoder.end().match(/\S/gu)?.length ?? 0;
  const frontMatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(header)?.[1];
  const volumes = [...(frontMatter?.matchAll(/^volume:[ \t]*([1-9][0-9]*)[ \t]*\r?$/gmu) ?? [])];
  const volume = volumes.length === 1 ? Number(volumes[0][1]) : null;
  return { characterCount: count, volume: Number.isSafeInteger(volume) ? volume : null };
}

async function materializeArtifact(
  projectRoot: string,
  type: NovelArtifactType,
  candidate: ArtifactCandidate | null,
): Promise<IndexedArtifact | null> {
  if (!candidate) return null;
  // Revalidate immediately before reading to reject a path swapped for a link
  // after directory enumeration.
  const verified = await safeFile(projectRoot, candidate.absolutePath);
  if (!verified) return null;
  try {
    const relativePath = normalizedRelativePath(projectRoot, verified.absolutePath);
    const metadata = await readArtifactMetadata(verified.absolutePath);
    return {
      id: `${type}:${candidate.chapter ?? "project"}:${relativePath}`,
      type,
      relativePath,
      absolutePath: verified.absolutePath,
      modifiedAt: new Date(verified.modifiedMs).toISOString(),
      modifiedMs: verified.modifiedMs,
      characterCount: metadata.characterCount,
      version: candidate.version,
      chapter: candidate.chapter,
      volume: candidate.volume ?? (type === "chapter_outline" ? metadata.volume : null),
    };
  } catch {
    return null;
  }
}

function publicArtifact(artifact: IndexedArtifact): NovelArtifactDescriptor {
  return {
    id: artifact.id,
    type: artifact.type,
    relativePath: artifact.relativePath,
    absolutePath: artifact.absolutePath,
    modifiedAt: artifact.modifiedAt,
    characterCount: artifact.characterCount,
    version: artifact.version,
    chapter: artifact.chapter,
    volume: artifact.volume,
  };
}

function parseManifest(content: string, manifestPath: string): ProjectManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new Error(`invalid JSON manifest: ${manifestPath}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`invalid novel project manifest: ${manifestPath}`);
  }
  const parsed = raw as Record<string, unknown>;
  const projectId = typeof parsed.project_id === "string" ? parsed.project_id.trim() : "";
  const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
  const createdMs = typeof parsed.created_at === "string" ? Date.parse(parsed.created_at) : NaN;
  const updatedMs = typeof parsed.updated_at === "string" ? Date.parse(parsed.updated_at) : NaN;
  const storyMode: NovelStoryMode = parsed.story_mode === undefined ? "long" : parsed.story_mode === "short" ? "short" : "long";
  const moduleType: NovelModuleType = storyMode === "short" ? "short-fiction" : "long-fiction";
  if (
    parsed.schema_version !== "1.0"
    || !projectId
    || projectId === "."
    || projectId === ".."
    || /[\\/\u0000-\u001f]/u.test(projectId)
    || !title
    || !Number.isFinite(createdMs)
    || !Number.isFinite(updatedMs)
    || (parsed.story_mode !== undefined && parsed.story_mode !== "long" && parsed.story_mode !== "short")
    || (parsed.module_type !== undefined && parsed.module_type !== moduleType)
    || (parsed.premise_contract_required !== undefined && typeof parsed.premise_contract_required !== "boolean")
  ) {
    throw new Error(`invalid novel project manifest: ${manifestPath}`);
  }
  const proseChapters: NonNullable<ProjectManifest["proseChapters"]> = {};
  if (parsed.prose_chapters !== undefined) {
    if (!parsed.prose_chapters || typeof parsed.prose_chapters !== "object" || Array.isArray(parsed.prose_chapters)) throw new Error("invalid committed prose pointers");
    for (const [chapter, value] of Object.entries(parsed.prose_chapters)) {
      if (!/^[1-9]\d*$/u.test(chapter) || !value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid committed prose pointer");
      const item = value as Record<string, unknown>;
      const directory = storyMode === "short" ? "chapters" : "chapters/(?:drafts|final)";
      if (!Number.isSafeInteger(item.version) || Number(item.version) < 0 || typeof item.path !== "string"
        || !new RegExp(`^${directory}/chapter-${chapter.padStart(4, "0")}(?:-v\\d+)?\\.md$`, "u").test(item.path)
        || typeof item.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(item.sha256)) throw new Error("invalid committed prose pointer");
      proseChapters[chapter] = { version: Number(item.version), path: item.path, sha256: item.sha256,
        ...(typeof item.reviewStatus === "string" ? { reviewStatus: item.reviewStatus } : {}),
        ...(typeof item.exportStatus === "string" ? { exportStatus: item.exportStatus } : {}),
        ...(typeof item.acceptedReviewId === "string" ? { acceptedReviewId: item.acceptedReviewId } : {}),
        ...(typeof item.reviewPath === "string" ? { reviewPath: item.reviewPath } : {}),
        ...(typeof item.reviewSha256 === "string" ? { reviewSha256: item.reviewSha256 } : {}) };
    }
  }
  let proseExport: ProjectManifest["proseExport"];
  if (parsed.prose_export !== undefined) {
    const item = parsed.prose_export as Record<string, unknown>;
    if (!item || typeof item !== "object" || item.schemaVersion !== "novel-prose-export-v1"
      || typeof item.path !== "string" || !/^exports\/full-text-[a-f0-9-]{36}\.md$/u.test(item.path)
      || typeof item.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(item.sha256)
      || !["all-chapters", "selected-chapters"].includes(String(item.scope)) || !Array.isArray(item.chapters) || !item.chapters.length) throw new Error("invalid prose export binding");
    const chapters = item.chapters.map((value: unknown) => {
      const entry = value as Record<string, unknown>;
      if (!entry || typeof entry !== "object" || !Number.isSafeInteger(entry.chapter) || Number(entry.chapter) < 1
        || !Number.isSafeInteger(entry.version) || Number(entry.version) < 0 || typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(entry.sha256)
        || typeof entry.reviewId !== "string" || !/^[a-f0-9-]{36}$/u.test(entry.reviewId)) throw new Error("invalid prose export chapter binding");
      return { chapter: Number(entry.chapter), version: Number(entry.version), sha256: entry.sha256, reviewId: entry.reviewId };
    });
    if (new Set(chapters.map(item => item.chapter)).size !== chapters.length) throw new Error("duplicate prose export chapters");
    proseExport = { path: item.path, sha256: item.sha256, scope: item.scope as "all-chapters" | "selected-chapters", chapters };
  }
  return {
    schemaVersion: "1.0",
    projectId,
    storyMode,
    moduleType,
    title,
    createdAt: new Date(createdMs).toISOString(),
    updatedAt: new Date(updatedMs).toISOString(),
    ...(parsed.prose_chapters === undefined ? {} : { proseChapters }),
    ...(proseExport ? { proseExport } : {}),
  };
}

function deriveProjectState(options: {
  storyMode: NovelStoryMode;
  premise: IndexedArtifact | null;
  internalOutline: IndexedArtifact | null;
  fullText: IndexedArtifact | null;
  chapters: NovelChapterArtifacts[];
}): { status: NovelProjectStatus; stage: NovelProjectStage } {
  const { storyMode, premise, internalOutline, fullText, chapters } = options;
  const hasProse = chapters.some((chapter) => chapter.prose !== null);
  const hasChapterOutline = chapters.some((chapter) => chapter.outline !== null);
  const allKnownChaptersFinal = chapters.length > 0 && chapters.every((chapter) => chapter.final !== null);
  const allKnownShortChaptersDrafted = storyMode === "short"
    && chapters.length > 0
    && chapters.every((chapter) => chapter.prose !== null);
  if (fullText || allKnownChaptersFinal || allKnownShortChaptersDrafted) {
    return { status: "completed", stage: "completed" };
  }
  if (hasProse) return { status: "drafting", stage: "chapter_drafting" };
  if (hasChapterOutline) return { status: "planning", stage: "chapter_planning" };
  if (internalOutline) return { status: "planning", stage: "outlining" };
  if (premise) return { status: "planning", stage: "premise" };
  return { status: "not_started", stage: "not_started" };
}

async function indexProject(projectsRoot: string, projectDirectory: string): Promise<NovelProjectDetail> {
  const projectPath = await safeDirectory(projectsRoot, join(projectsRoot, projectDirectory));
  if (!projectPath) throw new Error("project directory is not a safe real directory");

  const manifestFile = await safeFile(projectPath, join(projectPath, "project.json"));
  if (!manifestFile) throw new Error("project.json is missing, linked, or outside the project");
  const manifest = parseManifest(await readFile(manifestFile.absolutePath, "utf8"), manifestFile.absolutePath);

  const [
    projectFiles,
    planningFiles,
    volumeOutlineFiles,
    longChapterOutlineFiles,
    shortChapterOutlineFiles,
    longDraftFiles,
    shortDraftFiles,
    finalFiles,
    stateFiles,
    exportFiles,
  ] = await Promise.all([
    listSafeFiles(projectPath, "."),
    listSafeFiles(projectPath, "planning"),
    listSafeFiles(projectPath, "planning/volumes"),
    listSafeFiles(projectPath, "planning/chapters"),
    listSafeFiles(projectPath, "planning/chapter-outline"),
    listSafeFiles(projectPath, "chapters/drafts"),
    listSafeFiles(projectPath, "chapters"),
    listSafeFiles(projectPath, "chapters/final"),
    listSafeFiles(projectPath, "state"),
    listSafeFiles(projectPath, "exports"),
  ]);

  const premiseCandidate = chooseNewest(candidatesFor(
    planningFiles,
    /^premise-contract(?:-v(\d+))?\.json$/iu,
    undefined,
    1,
  ));
  const storyLeadCandidate = manifest.storyMode === "short"
    ? chooseNewest(candidatesFor(
        planningFiles,
        /^story-lead(?:-v(\d+))?\.md$/iu,
        undefined,
        1,
      ))
    : null;
  const outlineCandidate = chooseNewest(candidatesFor(
    planningFiles,
    manifest.storyMode === "short"
      ? /^full-outline(?:-v(\d+))?\.md$/iu
      : /^internal-outline(?:-v(\d+))?\.md$/iu,
    undefined,
    1,
  ));
  const volumeOutlinesByVolume = newestByVolume(candidatesFor(
    volumeOutlineFiles,
    /^volume-(\d+)-outline(?:-v(\d+))?\.md$/iu,
    undefined,
    2,
    1,
  ));
  const continuityCandidate = chooseNewest(candidatesFor(
    stateFiles,
    /^continuity(?:-v(\d+))?\.md$/iu,
    undefined,
    1,
  ));
  const fullTextPattern = /^(?:(?:full[-_ ]?(?:text|novel))|(?:complete(?:[-_ ]?(?:text|novel))?)|(?:完整正文|全文)|(?:.+-整本))(?:-v(\d+))?\.md$/iu;
  let fullTextCandidate = chooseNewest(candidatesFor(
    [...projectFiles, ...exportFiles],
    fullTextPattern,
    undefined,
    1,
  ));

  const outlinesByChapter = newestByChapter(candidatesFor(
    manifest.storyMode === "short" ? shortChapterOutlineFiles : longChapterOutlineFiles,
    /^chapter-(\d+)-outline(?:-v(\d+))?\.md$/iu,
    1,
    2,
  ));
  const draftsByChapter = newestByChapter(candidatesFor(
    manifest.storyMode === "short" ? shortDraftFiles : longDraftFiles,
    /^chapter-(\d+)(?:-v(\d+))?\.md$/iu,
    1,
    2,
  ));
  const finalsByChapter = newestByChapter(candidatesFor(
    finalFiles,
    /^chapter-(\d+)(?:-v(\d+))?\.md$/iu,
    1,
    2,
  ));
  for (const [chapter, pointer] of Object.entries(manifest.proseChapters ?? {})) {
    const file = await safeFile(projectPath, join(projectPath, pointer.path));
    if (!file || createHash("sha256").update(await readFile(file.absolutePath)).digest("hex") !== pointer.sha256) throw new Error("committed prose hash mismatch");
    const version = parseVersion(/-v(\d+)\.md$/u.exec(file.name)?.[1]);
    if ((version ?? 0) !== pointer.version) throw new Error("committed prose version mismatch");
    const candidate = { ...file, chapter: Number(chapter), volume: null, version };
    if (pointer.exportStatus === "accepted") {
      if (!pointer.acceptedReviewId || pointer.reviewPath !== `state/prose-revisions/review-${pointer.acceptedReviewId}.json`
        || !pointer.reviewSha256 || pointer.reviewStatus !== "reviewed") throw new Error("invalid accepted prose review");
      const reviewFile = await safeFile(projectPath, join(projectPath, pointer.reviewPath));
      if (!reviewFile) throw new Error("accepted prose review is missing");
      const reviewText = await readFile(reviewFile.absolutePath, "utf8");
      const review = JSON.parse(reviewText);
      if (createHash("sha256").update(reviewText).digest("hex") !== pointer.reviewSha256 || review.reviewId !== pointer.acceptedReviewId
        || review.binding?.projectId !== manifest.projectId || review.binding?.mode !== manifest.storyMode || review.binding?.chapter !== Number(chapter)
        || review.binding?.version !== pointer.version || review.binding?.sha256 !== pointer.sha256
        || !Array.isArray(review.blockingRisks) || review.blockingRisks.length) throw new Error("accepted prose review binding mismatch");
    }
    if (pointer.path.startsWith("chapters/final/")) {
      finalsByChapter.set(Number(chapter), candidate);
      if ((draftsByChapter.get(Number(chapter))?.version ?? 0) > pointer.version) draftsByChapter.delete(Number(chapter));
    } else {
      draftsByChapter.set(Number(chapter), candidate);
    }
    if (pointer.reviewStatus === "invalidated" || pointer.exportStatus === "requires-full-review") {
      finalsByChapter.delete(Number(chapter));
      // Review invalidation changes authority, not document visibility. A
      // restored final remains the current draft until a fresh review passes.
      draftsByChapter.set(Number(chapter), candidate);
    }
    else if (pointer.exportStatus === "accepted") finalsByChapter.set(Number(chapter), candidate);
  }

  if (manifest.proseChapters !== undefined) {
    // Old loose full-text filenames cannot certify a managed current version.
    fullTextCandidate = null;
    const exported = manifest.proseExport;
    if (exported?.scope === "all-chapters" && exported.chapters.length === Object.keys(manifest.proseChapters).length
      && exported.chapters.every((item, index) => {
        const pointer = manifest.proseChapters?.[String(item.chapter)];
        return item.chapter === index + 1 && pointer?.exportStatus === "accepted" && pointer.version === item.version
          && pointer.sha256 === item.sha256 && pointer.acceptedReviewId === item.reviewId;
      })) {
      const file = await safeFile(projectPath, join(projectPath, exported.path));
      if (!file || createHash("sha256").update(await readFile(file.absolutePath)).digest("hex") !== exported.sha256) throw new Error("prose export content hash mismatch");
      fullTextCandidate = { ...file, version: null, chapter: null, volume: null };
    }
  }

  const [premise, storyLead, internalOutline, fullText, continuity] = await Promise.all([
    materializeArtifact(projectPath, "premise", premiseCandidate),
    materializeArtifact(projectPath, "story_lead", storyLeadCandidate),
    materializeArtifact(projectPath, "internal_outline", outlineCandidate),
    materializeArtifact(projectPath, "full_text", Object.values(manifest.proseChapters ?? {}).some((pointer) => pointer.exportStatus === "requires-full-review") ? null : fullTextCandidate),
    materializeArtifact(projectPath, "continuity", continuityCandidate),
  ]);
  const volumeNumbers = [...new Set([
    ...volumeOutlinesByVolume.keys(),
    ...volumeOutlineFiles.flatMap((file) => {
      const match = /^volume-(\d+)-/iu.exec(file.name);
      const volume = Number.parseInt(match?.[1] ?? "", 10);
      return Number.isSafeInteger(volume) && volume > 0 ? [volume] : [];
    }),
  ])].sort((left, right) => left - right);
  const volumeOutlines = await Promise.all(volumeNumbers.map(async (volume) => ({
    volume,
    outline: await materializeArtifact(projectPath, "volume_outline", volumeOutlinesByVolume.get(volume) ?? null),
  })));

  const chapterNumbers = [...new Set([
    ...outlinesByChapter.keys(),
    ...draftsByChapter.keys(),
    ...finalsByChapter.keys(),
  ])].sort((left, right) => left - right);

  const indexedChapters = await Promise.all(chapterNumbers.map(async (chapter) => {
    const [outline, draft, final] = await Promise.all([
      materializeArtifact(projectPath, "chapter_outline", outlinesByChapter.get(chapter) ?? null),
      materializeArtifact(projectPath, "chapter_draft", draftsByChapter.get(chapter) ?? null),
      materializeArtifact(projectPath, "chapter_final", finalsByChapter.get(chapter) ?? null),
    ]);
    if (!outline && !draft && !final) return null;
    const prose = final ?? draft;
    const status = final ? "final" : draft ? "draft" : "outlined";
    return {
      chapter,
      status,
      outline,
      draft,
      final,
      prose,
      proseSource: final ? "final" : draft ? "draft" : null,
    } satisfies IndexedChapterArtifacts;
  }));
  const validIndexedChapters = indexedChapters.filter(
    (chapter): chapter is IndexedChapterArtifacts => chapter !== null,
  );
  const chapters: NovelChapterArtifacts[] = validIndexedChapters.map((chapter) => ({
    chapter: chapter.chapter,
    status: chapter.status,
    outline: chapter.outline ? publicArtifact(chapter.outline) : null,
    draft: chapter.draft ? publicArtifact(chapter.draft) : null,
    final: chapter.final ? publicArtifact(chapter.final) : null,
    prose: chapter.prose ? publicArtifact(chapter.prose) : null,
    proseSource: chapter.proseSource,
  }));

  const indexedArtifacts = [
    premise,
    storyLead,
    internalOutline,
    ...volumeOutlines.map((volume) => volume.outline),
    ...validIndexedChapters.flatMap((chapter) => [
      chapter.outline,
      chapter.draft,
      chapter.final,
    ]),
    continuity,
    fullText,
  ].filter((artifact): artifact is IndexedArtifact => artifact !== null);
  const artifacts = indexedArtifacts.map(publicArtifact);
  const recentArtifacts = [...indexedArtifacts]
    .sort((left, right) => right.modifiedMs - left.modifiedMs || left.relativePath.localeCompare(right.relativePath))
    .slice(0, RECENT_ARTIFACT_LIMIT)
    .map(publicArtifact);

  const manifestUpdatedMs = Date.parse(manifest.updatedAt);
  const latestArtifactMs = indexedArtifacts.reduce((latest, artifact) => Math.max(latest, artifact.modifiedMs), 0);
  const updatedAt = new Date(Math.max(manifestUpdatedMs, latestArtifactMs)).toISOString();
  const { status, stage } = deriveProjectState({
    storyMode: manifest.storyMode,
    premise,
    internalOutline,
    fullText,
    chapters,
  });
  const proseCharacterCount = chapters.reduce((total, chapter) => total + (chapter.prose?.characterCount ?? 0), 0);

  return {
    projectId: manifest.projectId,
    storyMode: manifest.storyMode,
    moduleType: manifest.moduleType,
    projectDirectory,
    projectPath,
    manifestPath: manifestFile.absolutePath,
    title: manifest.title,
    schemaVersion: manifest.schemaVersion,
    createdAt: manifest.createdAt,
    updatedAt,
    status,
    stage,
    chapterCount: chapters.length,
    draftedChapterCount: chapters.filter((chapter) => chapter.prose !== null).length,
    completedChapterCount: manifest.storyMode === "short"
      ? chapters.filter((chapter) => chapter.prose !== null).length
      : chapters.filter((chapter) => chapter.final !== null).length,
    characterCount: proseCharacterCount > 0 ? proseCharacterCount : (fullText?.characterCount ?? 0),
    recentArtifacts,
    premise: premise ? publicArtifact(premise) : null,
    storyLead: storyLead ? publicArtifact(storyLead) : null,
    internalOutline: internalOutline ? publicArtifact(internalOutline) : null,
    volumeOutlines: volumeOutlines.map((volume) => ({
      volume: volume.volume,
      outline: volume.outline ? publicArtifact(volume.outline) : null,
    })),
    fullText: fullText ? publicArtifact(fullText) : null,
    continuity: continuity ? publicArtifact(continuity) : null,
    chapters,
    artifacts,
  };
}

/** Index every valid immediate child project without following links. */
export async function indexNovelProjects(projectsRoot: string): Promise<NovelProjectIndexResult> {
  const diagnostics: NovelProjectIndexResult["diagnostics"] = [];
  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(resolve(projectsRoot));
    const rootStat = await lstat(canonicalRoot);
    if (!rootStat.isDirectory()) return { projects: [], diagnostics };
  } catch {
    return { projects: [], diagnostics };
  }

  let entries: Dirent[];
  try {
    entries = await readdir(canonicalRoot, { withFileTypes: true });
  } catch {
    return { projects: [], diagnostics };
  }

  const candidates = entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && !isIgnoredName(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name));
  const outcomes = await Promise.all(candidates.map(async (entry) => {
    try {
      return { entry, project: await indexProject(canonicalRoot, entry.name) };
    } catch (error) {
      return {
        entry,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }));
  const projects: NovelProjectDetail[] = [];
  const seenProjectIds = new Set<string>();
  for (const outcome of outcomes) {
    if (!outcome.project) {
      diagnostics.push({ projectDirectory: outcome.entry.name, reason: outcome.error });
      continue;
    }
    if (seenProjectIds.has(outcome.project.projectId)) {
      diagnostics.push({ projectDirectory: outcome.entry.name, reason: `duplicate project_id: ${outcome.project.projectId}` });
      continue;
    }
    seenProjectIds.add(outcome.project.projectId);
    projects.push(outcome.project);
  }

  projects.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.title.localeCompare(right.title));
  return { projects, diagnostics };
}

export function toNovelProjectSummary(project: NovelProjectDetail): NovelProjectSummary {
  return {
    projectId: project.projectId,
    storyMode: project.storyMode,
    moduleType: project.moduleType,
    projectDirectory: project.projectDirectory,
    projectPath: project.projectPath,
    title: project.title,
    schemaVersion: project.schemaVersion,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    status: project.status,
    stage: project.stage,
    chapterCount: project.chapterCount,
    draftedChapterCount: project.draftedChapterCount,
    completedChapterCount: project.completedChapterCount,
    characterCount: project.characterCount,
    recentArtifacts: project.recentArtifacts,
  };
}

export async function listNovelProjects(
  projectsRoot: string,
  moduleType?: NovelModuleType,
): Promise<NovelProjectSummary[]> {
  const index = await indexNovelProjects(projectsRoot);
  return index.projects
    .filter((project) => !moduleType || project.moduleType === moduleType)
    .map(toNovelProjectSummary);
}

/** Resolve by manifest id, not by directory name. */
export async function readNovelProject(
  projectsRoot: string,
  projectId: string,
  moduleType?: NovelModuleType,
): Promise<NovelProjectDetail | null> {
  const normalizedId = projectId.trim();
  if (!normalizedId) return null;
  const index = await indexNovelProjects(projectsRoot);
  return index.projects.find((project) => (
    project.projectId === normalizedId
    && (!moduleType || project.moduleType === moduleType)
  )) ?? null;
}

/**
 * Resolve a server-owned binding directly by its absolute project directory.
 *
 * Opening an already-bound novel does not need to enumerate every sibling
 * project. Keep the same safe path checks as the indexer, but only materialize
 * the one directory recorded in the binding store.
 */
export async function readNovelProjectAtDirectory(
  projectsRoot: string,
  projectDirectory: string,
  moduleType?: NovelModuleType,
): Promise<NovelProjectDetail | null> {
  if (!isAbsolute(projectDirectory)) return null;
  const canonicalRoot = await safeDirectory(resolve(projectsRoot), resolve(projectsRoot));
  if (!canonicalRoot) return null;
  const candidate = resolve(projectDirectory);
  if (!isPathWithin(canonicalRoot, candidate)) return null;
  const relativeDirectory = relative(canonicalRoot, candidate);
  if (!relativeDirectory || relativeDirectory.includes(sep)) return null;
  try {
    const project = await indexProject(canonicalRoot, relativeDirectory);
    return !moduleType || project.moduleType === moduleType ? project : null;
  } catch {
    return null;
  }
}

export interface NovelProjectManifestTarget {
  projectId: string;
  moduleType: NovelModuleType;
  /** Canonical absolute project directory. */
  projectPath: string;
}

/**
 * Validate a persisted session binding without enumerating or reading project
 * artifacts. This is intentionally separate from readNovelProjectAtDirectory:
 * session startup is on the click-to-workbench path and must not count every
 * chapter in a large novel merely to establish its module identity.
 */
export async function readNovelProjectManifestAtDirectory(
  projectsRoot: string,
  projectDirectory: string,
  moduleType?: NovelModuleType,
): Promise<NovelProjectManifestTarget | null> {
  if (!isAbsolute(projectDirectory)) return null;
  const canonicalRoot = await safeDirectory(resolve(projectsRoot), resolve(projectsRoot));
  if (!canonicalRoot) return null;
  const candidate = resolve(projectDirectory);
  if (!isPathWithin(canonicalRoot, candidate)) return null;
  const relativeDirectory = relative(canonicalRoot, candidate);
  // Novel projects must be direct children of novel-projects. Do not allow a
  // stale binding to escape into a nested directory or a sibling workspace.
  if (!relativeDirectory || relativeDirectory.split(/[\\/]/u).length !== 1) return null;
  const projectPath = await safeDirectory(canonicalRoot, candidate);
  if (!projectPath) return null;
  const manifestFile = await safeFile(projectPath, join(projectPath, "project.json"));
  if (!manifestFile) return null;
  try {
    const manifest = parseManifest(await readFile(manifestFile.absolutePath, "utf8"), manifestFile.absolutePath);
    if (moduleType && manifest.moduleType !== moduleType) return null;
    return {
      projectId: manifest.projectId,
      moduleType: manifest.moduleType,
      projectPath,
    };
  } catch {
    return null;
  }
}

/**
 * Resolve a project id using only direct-child manifests.
 *
 * The full project index intentionally reads and counts every known artifact,
 * which is appropriate for the library view but unnecessarily expensive on
 * the click-to-workbench path.  Conversation/session routes only need the
 * canonical project directory and module identity, so keep this lookup
 * manifest-only and fail closed for malformed or duplicate ids.
 */
export async function findNovelProjectManifest(
  projectsRoot: string,
  projectId: string,
  moduleType?: NovelModuleType,
): Promise<NovelProjectManifestTarget | null> {
  const normalizedId = projectId.trim();
  if (!normalizedId) return null;

  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(resolve(projectsRoot));
    const rootStat = await lstat(canonicalRoot);
    if (!rootStat.isDirectory()) return null;
  } catch {
    return null;
  }

  let entries: Dirent[];
  try {
    entries = await readdir(canonicalRoot, { withFileTypes: true });
  } catch {
    return null;
  }

  const candidates = entries.filter((entry) => (
    entry.isDirectory()
    && !entry.isSymbolicLink()
    && !isIgnoredName(entry.name)
  ));
  const matches = (await Promise.all(candidates.map(async (entry) => {
    const manifest = await readNovelProjectManifestAtDirectory(
      canonicalRoot,
      join(canonicalRoot, entry.name),
      moduleType,
    );
    return manifest?.projectId === normalizedId ? manifest : null;
  }))).filter((manifest): manifest is NovelProjectManifestTarget => manifest !== null);

  // Duplicate project ids are already diagnosed by the full index. Do not
  // pick an arbitrary sibling here; an ambiguous binding must fail closed.
  return matches.length === 1 ? matches[0] : null;
}
