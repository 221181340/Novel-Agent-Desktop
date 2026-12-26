import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { resolve, relative, isAbsolute } from "node:path";
import { assertNovelResourceAllowed } from "./novel-domain-router.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");
const ROOT = "novel-knowledge/";
const INDEX = `${ROOT}skill-indexes/novel-prose-writer.jsonl`;
function terms(text) {
	const parts = text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	return [...new Set(parts.flatMap((part) => /\p{Script=Han}/u.test(part)
		? [...part].slice(0, -1).map((_, i) => [...part].slice(i, i + 2).join("")) : [part]))];
}

/** Read analysis records only. No source paths from records are followed. */
export async function retrieveLongProseEvidence(options) {
	assertNovelResourceAllowed({ ...options, resourceId: "knowledge:long-learned" });
	const base = await realpath(options.workspaceRoot);
	const resources = [];
	async function read(path) {
		const file = await realpath(resolve(base, path));
		const rel = relative(base, file).replaceAll("\\", "/");
		if (isAbsolute(rel) || !rel.startsWith(ROOT)) throw new Error("long analysis path escapes domain");
		const content = await readFile(file, "utf8");
		resources.push({ path, sha256: hash(content) });
		return content;
	}
	let index;
	try { index = await read(INDEX); }
	catch (error) { if (error.code === "ENOENT") return { evidence: [], resources, reason: "index-unavailable" }; throw error; }
	const state = JSON.parse(await read(`${ROOT}skill-indexes/index_state.json`));
	const cache = JSON.parse(await read(`${ROOT}knowledge-packs/cache_state.json`));
	if (!Number.isSafeInteger(state.generation) || state.generation < 1 || state.generation !== cache.current_generation) throw new Error("long prose index is stale");
	const scope = options.currentScope ?? "";
	const genre = options.genre ?? "";
	const needs = terms((options.expressionNeeds ?? []).join(" "));
	const story = terms(scope);
	const ranked = index.split(/\r?\n/u).filter((line) => line.trim()).map((line, i) => {
		const entry = JSON.parse(line);
		if (typeof entry.id !== "string" || !entry.record || typeof entry.record !== "object") throw new Error("invalid long analysis index row");
		if (entry.kind === "rule" && !["active", "challenged"].includes(entry.status)) return null;
		const categories = entry.formal_category_tags ?? [];
		if (!Array.isArray(categories)) throw new Error("invalid long analysis categories");
		if (categories.length && !categories.some((category) => {
			if (typeof category !== "string" || !category) return false;
			let cursor = genre.indexOf(category);
			while (cursor >= 0) {
				if (!/(?:不|非|禁止|避免|排除)[^，。；、\n]{0,6}$/u.test(genre.slice(Math.max(0, cursor - 10), cursor))) return true;
				cursor = genre.indexOf(category, cursor + category.length);
			}
			return false;
		})) return null;
		const record = entry.record;
		const allowed = ["observation", "description", "writing_problem", "goal", "conditions", "inapplicable_conditions", "applicable_tasks", "mechanism", "mechanism_chain", "execution_steps", "failure_boundary", "boundary", "common_misuses", "reader_effect", "target_reader_effect", "source_span", "source_location"];
		const analysis = Object.fromEntries(allowed.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));
		const content = JSON.stringify(analysis);
		if (content === "{}") return null;
		const searchable = content.toLocaleLowerCase();
		return { evidenceId: entry.id, content, source: { path: INDEX, line: i + 1, sha256: hash(line) },
			expressionScore: needs.filter((term) => searchable.includes(term)).length,
			storyScore: story.filter((term) => searchable.includes(term)).length };
	}).filter((item) => item && (item.expressionScore > 0 || item.storyScore > 0))
		.sort((a, b) => b.expressionScore - a.expressionScore || b.storyScore - a.storyScore || a.source.line - b.source.line);
	const evidence = [];
	const seen = new Set();
	let used = 0;
	for (const item of ranked) {
		const identity = hash(item.content);
		const size = [...item.content].length;
		if (seen.has(identity) || used + size > 10000 || evidence.length >= 7) continue;
		seen.add(identity); used += size;
		evidence.push({ evidenceId: item.evidenceId, content: item.content, source: item.source });
	}
	return { evidence, resources };
}
