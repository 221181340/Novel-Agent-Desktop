import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

const CHAPTER_HEADING = /^(?:\s*)(?:第[零一二三四五六七八九十百千万两\d]+[章节回卷部篇]|Chapter\s+\d+|CHAPTER\s+\d+)[^\r\n]*$/gimu;
const CHAPTER_TITLE_PREFIX = /^\s*(?:第?[零一二三四五六七八九十百千万两\d]+[章节回卷部篇]|Chapter\s+\d+)\s*/iu;

function decodeSource(buffer) {
	const utf8 = buffer.toString("utf8");
	const replacementRatio = (utf8.match(/�/gu)?.length ?? 0) / Math.max(1, utf8.length);
	if (replacementRatio < 0.002) return { text: utf8.replace(/^\uFEFF/u, ""), encoding: "utf8" };
	return { text: new TextDecoder("gb18030").decode(buffer).replace(/^\uFEFF/u, ""), encoding: "gb18030" };
}

export function splitChapters(text) {
	const matches = [...text.matchAll(CHAPTER_HEADING)];
	if (matches.length === 0) {
		const body = text.trim();
		return body ? [{ chapter_id: "CH0001", chapter_index: 1, chapter_title: "全文", text: body, source_status: "complete" }] : [];
	}
	const chapters = [];
	for (let index = 0; index < matches.length; index += 1) {
		const match = matches[index];
		const end = index + 1 < matches.length ? matches[index + 1].index : text.length;
		const body = text.slice(match.index, end).trim();
		if (!body || body.length < match[0].trim().length + 2) continue;
		chapters.push({
			chapter_id: `CH${String(chapters.length + 1).padStart(4, "0")}`,
			chapter_index: chapters.length + 1,
			chapter_title: match[0].trim(),
			text: body,
			source_status: "complete",
		});
	}
	return chapters;
}

export async function loadNovelSource(path) {
	const buffer = await readFile(path);
	const { text, encoding } = decodeSource(buffer);
	const chapters = splitChapters(text);
	if (chapters.length === 0) throw new Error(`Source has no valid chapters: ${path}`);
	return {
		source_path: path,
		source_name: basename(path),
		source_sha256: createHash("sha256").update(buffer).digest("hex"),
		encoding,
		chapters,
	};
}

export function chapterTitlesEquivalent(left, right) {
	const normalize = (value) => String(value)
		.replace(CHAPTER_TITLE_PREFIX, "")
		.replace(/[\s　]+/gu, "")
		.replace(/^[\p{P}~～]+/u, "")
		.replace(/[\p{P}~～]+$/u, "")
		.trim();
	return normalize(left) === normalize(right);
}

export function chapterBatches(chapters, maximumCharacters = 60_000, maximumChapters = Number.POSITIVE_INFINITY) {
	const batches = [];
	let current = [];
	let size = 0;
	for (const chapter of chapters) {
		if (current.length > 0 && (size + chapter.text.length > maximumCharacters || current.length >= maximumChapters)) {
			batches.push(current);
			current = [];
			size = 0;
		}
		current.push(chapter);
		size += chapter.text.length;
	}
	if (current.length > 0) batches.push(current);
	return batches;
}

export function renderChapters(chapters) {
	return chapters.map((chapter) => `<<<${chapter.chapter_id}｜${chapter.chapter_title}>>>\n${chapter.text}`).join("\n\n");
}
