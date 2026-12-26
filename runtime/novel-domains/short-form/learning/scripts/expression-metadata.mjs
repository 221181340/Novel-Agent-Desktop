import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

const dimensions = [
	["voice", /叙述口吻|主观评价|叙述语气|旁白语气|人物声音|口吻/u],
	["interiority", /心理直述|心理描写|内心独白|主观感受|情绪传达|情绪表达|感染力/u],
	["dialogue", /对白语气|对话语气|台词|称呼|说话方式/u],
	["rhythm", /句间|句式|长短句|停顿|段落节奏|叙述节奏/u],
	["perspective", /叙述距离|视角|第一人称|第三人称|有限视角/u],
];

export function expressionDimensions(text) {
	return dimensions.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

export function expressionMetadata({ workId, path, range, content }) {
	const sha256 = (text) => createHash("sha256").update(text).digest("hex");
	const tags = expressionDimensions(content);
	return {
		source_span_id: sha256(`${workId}\0${path}\0${range}`),
		content_sha256: sha256(content),
		...(tags.length ? { expression: { schema_version: "expression-index-v1", dimensions: tags, range } } : {}),
	};
}

/** Build-time source verification. Published snapshots contain only approved bounded excerpts. */
export async function readApprovedExpressionReference(workspaceRoot, reference, report) {
	if (!/^novel-domains\/short-form\/learning\/corpus\/SHORT-\d+\.txt$/u.test(reference?.source_path ?? "")) throw new Error("invalid expression source path");
	const base = await realpath(resolve(workspaceRoot, "novel-domains/short-form/learning/corpus"));
	const file = await realpath(resolve(workspaceRoot, reference.source_path));
	const local = relative(base, file);
	if (!local || local.startsWith("..") || isAbsolute(local)) throw new Error("expression source path escapes corpus");
	const source = await readFile(file, "utf8");
	const hash = text => createHash("sha256").update(text).digest("hex");
	if (hash(source) !== reference.source_sha256) throw new Error("expression source hash mismatch");
	const lines = source.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
	const { start_line: start, end_line: end } = reference;
	if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > lines.length || end - start >= 60) throw new Error("invalid expression source range");
	const text = lines.slice(start - 1, end).join("\n");
	if (!text.trim() || [...text].length > 1800 || hash(text) !== reference.text_sha256) throw new Error("expression text hash or capacity mismatch");
	if (!report.replaceAll("\r\n", "\n").includes(text)) throw new Error("expression report does not preserve original text");
	if (typeof reference.applicability !== "string" || !reference.applicability.trim()) throw new Error("expression applicability is missing");
	return { kind: "source-original", text, textSha256: hash(text), sourcePath: reference.source_path, sourceSha256: reference.source_sha256,
		sourceRange: `L${start}-L${end}`, applicability: reference.applicability, establishesStoryFacts: false };
}
