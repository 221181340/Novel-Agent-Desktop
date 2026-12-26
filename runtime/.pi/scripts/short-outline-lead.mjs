import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

/** The outline owns the reader lead; the separate file is only a projection. */
export function shortOutlineLead(content) {
	const sections = [...content.matchAll(/^## 一、故事导语[^\S\r\n]*\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/gmu)];
	if (sections.length !== 1 || !sections[0][1].trim()) throw new Error("full outline requires one nonempty reader lead section");
	return `${sections[0][1].trim()}\n`;
}

/** Called inside the project mutation lock, including idempotent save recovery. */
export async function syncShortOutlineLead(projectDirectory, outlinePath, content, writeAtomic) {
	const planning = resolve(projectDirectory, "planning");
	const names = await readdir(planning);
	const version = name => Number(/-v(\d+)\.md$/u.exec(name)?.[1] ?? 0);
	const latest = names.filter(name => /^full-outline(?:-v\d+)?\.md$/u.test(name)).sort((a, b) => version(b) - version(a))[0];
	if (!latest || resolve(planning, latest) !== resolve(outlinePath) || await readFile(outlinePath, "utf8") !== content) {
		throw new Error("cannot project a lead from a stale or unsaved full outline");
	}
	const lead = shortOutlineLead(content);
	const previous = names.filter(name => /^story-lead(?:-v\d+)?\.md$/u.test(name)).sort((a, b) => version(b) - version(a))[0];
	let path = previous ? resolve(planning, previous) : null;
	if (!path || await readFile(path, "utf8") !== lead) {
		path = resolve(planning, `story-lead-v${String(previous ? version(previous) + 1 : 1).padStart(2, "0")}.md`);
		await writeAtomic(path, lead);
	}
	if (await readFile(path, "utf8") !== lead) throw new Error("derived reader lead readback mismatch");
	return { path, sha256: createHash("sha256").update(lead).digest("hex"), source: outlinePath };
}
