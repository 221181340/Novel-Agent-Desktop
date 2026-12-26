import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";

const SCHEMA_VERSION = "novel-chapter-context-v1";

const hash = (value) => createHash("sha256").update(value).digest("hex");

function within(parent, child) {
	const path = relative(resolve(parent), resolve(child));
	return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

function requiredString(value, name) {
	if (typeof value !== "string" || !value.trim()) throw new Error(`${name} must be a non-empty string`);
	return value;
}

function chapterNumber(value) {
	if (!Number.isSafeInteger(value) || value < 1) throw new Error("chapter must be a positive integer");
	return value;
}

function sourceRole(role) {
	return ["creation_brief", "story_brief", "current_chapter_outline", "continuity", "previous_chapter", "story_state"].includes(role);
}

function normalizeSource(source, root) {
	if (!source || !sourceRole(source.role)) throw new Error("invalid chapter context source role");
	const path = requiredString(source.path, "source.path").replaceAll("\\", "/");
	const absolutePath = resolve(root, path);
	if (!within(root, absolutePath)) throw new Error("chapter context source escapes project");
	if (source.role === "previous_chapter" && path.includes("/drafts/")) throw new Error("previous chapter must be a confirmed final artifact");
	return { role: source.role, path, absolutePath, confirmed: source.confirmed !== false, planned: source.planned === true, confirmedChapter: source.confirmedChapter ?? null };
}

async function readBoundSource(source, root) {
	const item = normalizeSource(source, root);
	const information = await stat(item.absolutePath).catch((error) => {
		if (error.code === "ENOENT") throw new Error(`chapter context source is missing: ${item.path}`);
		throw error;
	});
	if (!information.isFile()) throw new Error(`chapter context source is not a file: ${item.path}`);
	const content = await readFile(item.absolutePath, "utf8");
	if (!content.trim()) throw new Error(`chapter context source is empty: ${item.path}`);
	const sha256 = hash(content);
	if (source.sha256 !== undefined && source.sha256 !== sha256) throw new Error(`chapter context source hash mismatch: ${item.path}`);
	if (item.role === "previous_chapter" && item.confirmed === false) throw new Error("unconfirmed previous chapter cannot enter context");
	return { role: item.role, path: item.path, sha256, characters: [...content].length, content, confirmed: item.confirmed, planned: item.planned, confirmedChapter: item.confirmedChapter };
}

function cutoffFromText(content) {
	const match = content.match(/(?:确认截至|continuity[_ ]cutoff)\s*[：:]?\s*第?\s*(\d+)\s*章/iu);
	return match ? Number(match[1]) : null;
}

async function latestPath(root, directory, pattern) {
	const names = await readdir(resolve(root, directory));
	const selected = names.filter((name) => pattern.test(name)).sort((left, right) => Number(right.match(/-v(\d+)/u)?.[1] ?? 0) - Number(left.match(/-v(\d+)/u)?.[1] ?? 0))[0];
	if (!selected) throw new Error(`chapter context source is missing: ${directory}`);
	return `${directory}/${selected}`;
}

async function defaultSourcePaths(root, chapter) {
	const width = String(chapter).padStart(4, "0");
	const brief = await latestPath(root, "planning", /^story-brief(?:-v\d+)?\.md$/u);
	const outline = await latestPath(root, "planning/chapters", new RegExp(`^chapter-${width}-outline(?:-v\\d+)?\\.md$`, "u"));
	const previous = chapter > 1 ? await latestPath(root, "chapters/final", new RegExp(`^chapter-${String(chapter - 1).padStart(4, "0")}(?:-v\\d+)?\\.md$`, "u")) : null;
	return [
		{ role: "creation_brief", path: "planning/creation-brief.json", confirmed: true },
		{ role: "story_brief", path: brief, confirmed: true },
		{ role: "current_chapter_outline", path: outline, confirmed: true, planned: true },
		{ role: "continuity", path: "state/continuity.md", confirmed: true },
		...(previous ? [{ role: "previous_chapter", path: previous, confirmed: true, confirmedChapter: chapter - 1 }] : []),
	];
}

function splitLines(content) {
	return content.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
}

function lineFacts(source) {
	const lines = splitLines(source.content);
	if (source.role === "current_chapter_outline") return lines.map((content) => ({ content, sourcePath: source.path, sourceSha256: source.sha256, kind: "plan" }));
	const facts = lines.map((content) => ({ content, sourcePath: source.path, sourceSha256: source.sha256, kind: source.confirmed ? "confirmed" : "unconfirmed" }));
	return facts;
}

/**
 * Build a source-bound, conservative chapter context. This is a compiler for
 * inputs, not a semantic truth oracle: when a fact cannot be classified, its
 * exact source text remains in sourcePayloads and is never silently discarded.
 */
export async function compileNovelChapterContext(options = {}) {
	const workspaceRoot = resolve(options.workspaceRoot ?? process.cwd());
	const projectId = requiredString(options.projectId, "projectId");
	const chapter = chapterNumber(options.chapter);
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
	if (runtime.story_mode !== "long" || runtime.runtime_ready !== true) throw new Error("chapter context requires a ready long runtime");
	const root = runtime.project_directory;
	const supplied = Array.isArray(options.sources) && options.sources.length ? options.sources : await defaultSourcePaths(root, chapter);
	const sources = [];
	for (const source of supplied) {
		if (sources.some((item) => item.role === source.role)) continue;
		sources.push(await readBoundSource(source, root));
	}
	if (chapter > 1 && !sources.some((source) => source.role === "previous_chapter")) throw new Error("previous confirmed chapter is required");
	const continuity = sources.find((source) => source.role === "continuity");
	const cutoff = cutoffFromText(continuity?.content ?? "");
	if (cutoff !== null && cutoff > chapter - 1) throw new Error("continuity contains future confirmed facts");
	const plans = sources.filter((source) => source.planned || source.role === "current_chapter_outline");
	const confirmed = sources.filter((source) => !plans.includes(source) && source.confirmed);
	const notEstablished = sources.filter((source) => !source.confirmed || source.planned).flatMap(lineFacts);
	const coreInvariants = confirmed.filter((source) => ["creation_brief", "story_brief"].includes(source.role)).flatMap(lineFacts);
	const activeCastVoice = confirmed.filter((source) => source.role === "story_brief").flatMap(lineFacts);
	const knownFacts = confirmed.filter((source) => ["continuity", "story_state"].includes(source.role)).flatMap(lineFacts);
	const timelineItems = confirmed.filter((source) => ["continuity", "previous_chapter"].includes(source.role)).flatMap(lineFacts);
	const unresolvedObligations = knownFacts.filter((item) => /未|待|尚|伏笔|未解|待回收|未确认/u.test(item.content));
	const knowledgeBoundaries = sources.filter((source) => source.role === "continuity" || source.role === "story_brief").flatMap(lineFacts)
		.filter((item) => /知道|不知|不清楚|未告知|知情|秘密|隐瞒|误以为/u.test(item.content));
	const foreshadows = sources.filter((source) => source.role === "continuity").flatMap(lineFacts)
		.filter((item) => /伏笔|回收|线索|承诺|未解|待/u.test(item.content));
	const currentChapterIntent = plans.flatMap(lineFacts);
	const context = {
		schemaVersion: SCHEMA_VERSION,
		projectId,
		storyMode: "long",
		chapter,
		confirmedCutoff: cutoff,
		sections: { coreInvariants, currentChapterIntent, activeCastVoice, knownFacts, knowledgeBoundaries, notEstablished, timelineItems, foreshadows, unresolvedObligations },
		// Exact previous prose is retained as a complete, independently bound source.
		previousChapter: sources.find((source) => source.role === "previous_chapter")?.content ?? null,
		sourcePayloads: sources.map(({ content, ...source }) => source),
		plannedSources: plans.map(({ content, ...source }) => source),
		budget: { requestedMaxInputTokens: options.maxInputTokens ?? null, safeToSlice: false, reason: "semantic coverage is not proven by this compiler" },
	};
	const serialized = JSON.stringify(context);
	return { ...context, contextSha256: hash(serialized), sourceContents: sources.map((source) => ({ ...source })) };
}

export const novelChapterContextSchemaVersion = SCHEMA_VERSION;
