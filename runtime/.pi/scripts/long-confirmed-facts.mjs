import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { writeAtomic } from "../extensions/novel-project.ts";
import { readLongContinuityFactProjection } from "./long-continuity-persistence.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");

// A small source-bound projection for machine reconciliation. continuity.md
// remains the actual ledger; this file cannot establish an unconfirmed event.
export async function recordConfirmedLongFacts({ projectDirectory, chapter, facts, readConfirmedSource }) {
	if (!Number.isSafeInteger(chapter) || chapter < 1 || !Array.isArray(facts) || facts.length > 100) throw new Error("invalid confirmed facts");
	if (typeof readConfirmedSource !== "function") throw new Error("confirmed prose reader is required");
	const source = await readConfirmedSource(chapter);
	const ids = new Set();
	const boundFacts = [];
	for (const fact of facts) {
		if (!fact || typeof fact !== "object") throw new Error("invalid confirmed fact");
		const evidenceChapter = fact.evidenceChapter ?? chapter;
		if (!Number.isSafeInteger(evidenceChapter) || evidenceChapter < 1 || evidenceChapter > chapter) throw new Error("fact evidence must be from a confirmed chapter at or before the cutoff");
		const evidenceSource = evidenceChapter === chapter ? source : await readConfirmedSource(evidenceChapter);
		if (!fact || typeof fact.factId !== "string" || !fact.factId.trim() || ids.has(fact.factId)
			|| !(fact.value === null || ["string", "number", "boolean"].includes(typeof fact.value))
			|| typeof fact.evidenceText !== "string" || !fact.evidenceText.trim() || !evidenceSource.content.includes(fact.evidenceText)) throw new Error("fact requires unique id and exact confirmed prose evidence");
		ids.add(fact.factId);
		boundFacts.push({ ...fact, evidenceChapter, source: { path: evidenceSource.path, sha256: evidenceSource.sha256 } });
	}
	const value = { schemaVersion: "confirmed-long-facts-v1", status: "confirmed", chapter,
		source: { path: source.path, sha256: source.sha256 }, facts: boundFacts };
	const path = `state/confirmed-long-facts/chapter-${String(chapter).padStart(4, "0")}.json`;
	const root = await realpath(projectDirectory);
	await mkdir(resolve(root, "state/confirmed-long-facts"), { recursive: true });
	const directory = await realpath(resolve(root, "state/confirmed-long-facts"));
	const rel = relative(root, directory);
	if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("confirmed facts escape project");
	const text = `${JSON.stringify(value, null, 2)}\n`;
	try { await writeFile(resolve(root, path), text, { encoding: "utf8", flag: "wx", mode: 0o600 }); }
	catch (error) { if (error.code !== "EEXIST" || await readFile(resolve(root, path), "utf8") !== text) throw error; }
	return { ...value, path, sha256: hash(text) };
}

/** Rebind an existing projection after an accepted prose revision without changing its facts. */
export async function refreshConfirmedLongFacts({ projectDirectory, chapter, expectedProjectionSha256, readConfirmedSource }) {
	if (!Number.isSafeInteger(chapter) || chapter < 1 || !/^[a-f0-9]{64}$/u.test(expectedProjectionSha256 ?? "")) throw new Error("invalid confirmed fact refresh binding");
	if (typeof readConfirmedSource !== "function") throw new Error("confirmed prose reader is required");
	const root = await realpath(projectDirectory);
	const path = `state/confirmed-long-facts/chapter-${String(chapter).padStart(4, "0")}.json`;
	const target = await realpath(resolve(root, path));
	const currentText = await readFile(target, "utf8");
	if (hash(currentText) !== expectedProjectionSha256) throw new Error("confirmed fact projection changed; reread before refresh");
	const current = JSON.parse(currentText);
	if (current.schemaVersion !== "confirmed-long-facts-v1" || current.status !== "confirmed" || current.chapter !== chapter || !Array.isArray(current.facts)) throw new Error("invalid confirmed fact projection");
	const source = await readConfirmedSource(chapter);
	const ids = new Set();
	const boundFacts = [];
	for (const fact of current.facts) {
		const evidenceChapter = fact.evidenceChapter ?? chapter;
		if (!Number.isSafeInteger(evidenceChapter) || evidenceChapter < 1 || evidenceChapter > chapter || typeof fact.factId !== "string" || !fact.factId.trim() || ids.has(fact.factId)
			|| !(fact.value === null || ["string", "number", "boolean"].includes(typeof fact.value)) || typeof fact.evidenceText !== "string" || !fact.evidenceText.trim()) throw new Error("invalid confirmed fact projection");
		const evidenceSource = evidenceChapter === chapter ? source : await readConfirmedSource(evidenceChapter);
		if (!evidenceSource.content.includes(fact.evidenceText)) throw new Error(`confirmed fact evidence changed: ${fact.factId}`);
		ids.add(fact.factId);
		boundFacts.push({ ...fact, evidenceChapter, source: { path: evidenceSource.path, sha256: evidenceSource.sha256 } });
	}
	const nextText = `${JSON.stringify({ ...current, source: { path: source.path, sha256: source.sha256 }, facts: boundFacts }, null, 2)}\n`;
	if (nextText === currentText) return { refreshed: true, idempotent: true, path, sha256: hash(nextText), factCount: boundFacts.length };
	const historyDirectory = resolve(root, ".history/state");
	await mkdir(historyDirectory, { recursive: true });
	const backup = `.history/state/confirmed-long-facts.chapter-${String(chapter).padStart(4, "0")}.${expectedProjectionSha256}.bak`;
	try { await writeFile(resolve(root, backup), currentText, { flag: "wx", mode: 0o600 }); }
	catch (error) { if (error.code !== "EEXIST" || await readFile(resolve(root, backup), "utf8") !== currentText) throw error; }
	await writeAtomic(target, nextText);
	return { refreshed: true, idempotent: false, path, sha256: hash(nextText), previousSha256: expectedProjectionSha256, backup, factCount: boundFacts.length };
}

export async function readConfirmedLongFacts({ projectDirectory, chapter, readConfirmedSource, ledgerSourcePath }) {
	if (!Number.isSafeInteger(chapter) || chapter < 1) throw new Error("confirmed facts need a preceding chapter");
	let canonical = null;
	if (/^\.history\/state\/continuity\.md\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.bak$/u.test(ledgerSourcePath ?? "")) {
		const historyRoot = await realpath(projectDirectory);
		const target = await realpath(resolve(historyRoot, ledgerSourcePath));
		const rel = relative(historyRoot, target);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("historical continuity source escapes project");
		const content = await readFile(target, "utf8");
		// Only legacy prose ledgers used date-named backups. Receipt-backed
		// history must retain the content hash and all original source checks.
		if (content.startsWith("<!-- long-continuity-receipt:")) throw new Error("receipt-backed historical continuity requires a content-hash path");
	} else canonical = await readLongContinuityFactProjection({ projectDirectory, chapter, ledgerSourcePath });
	if (canonical) return canonical;
	const path = `state/confirmed-long-facts/chapter-${String(chapter).padStart(4, "0")}.json`;
	const root = await realpath(projectDirectory);
	const target = await realpath(resolve(root, path));
	const rel = relative(root, target);
	if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("confirmed facts escape project");
	const text = await readFile(target, "utf8");
	const value = JSON.parse(text);
	if (typeof readConfirmedSource !== "function") throw new Error("confirmed prose reader is required");
	const source = await readConfirmedSource(chapter);
	if (value.schemaVersion !== "confirmed-long-facts-v1" || value.status !== "confirmed" || value.chapter !== chapter
		|| value.source?.path !== source.path || value.source?.sha256 !== source.sha256 || !Array.isArray(value.facts)) throw new Error("confirmed fact projection or prose source changed");
	const ids = new Set();
	for (const fact of value.facts) {
		if (!Number.isSafeInteger(fact.evidenceChapter) || fact.evidenceChapter < 1 || fact.evidenceChapter > chapter
			|| typeof fact.factId !== "string" || !fact.factId || ids.has(fact.factId)
			|| !(fact.value === null || ["string", "number", "boolean"].includes(typeof fact.value))) throw new Error("invalid confirmed fact projection");
		const evidenceSource = fact.evidenceChapter === chapter ? source : await readConfirmedSource(fact.evidenceChapter);
		if (fact.source?.path !== evidenceSource.path || fact.source?.sha256 !== evidenceSource.sha256
			|| typeof fact.evidenceText !== "string" || !fact.evidenceText.trim() || !evidenceSource.content.includes(fact.evidenceText)) throw new Error("confirmed fact projection or prose source changed");
		ids.add(fact.factId);
	}
	return { ...value, path, sha256: hash(text) };
}
