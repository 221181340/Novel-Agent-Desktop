import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

export const digest = (value) => createHash("sha256").update(value).digest("hex");
const indexFiles = { pointer: "SHORT-CREATION-PROBLEM-INDEX.jsonl", evidence: "SHORT-CREATION-EVIDENCE-INDEX.jsonl", eligibility: "eligibility.json" };

function assertAnalysisPath(name) {
	if (typeof name !== "string" || !/^novel-domains\/short-form\/learning\/(?:cases|reviewed|focused-incremental\/studies|final-completion\/studies)\/[A-Za-z0-9][A-Za-z0-9_-]*\.md$/u.test(name)) throw new Error("analysis path is outside the short evidence domain");
}

export async function readCreationAnalysis(workspaceRoot, name) {
	assertAnalysisPath(name);
	return readFile(await regularFile(workspaceRoot, name), "utf8");
}

function inside(root, name) {
	const target = resolve(root, name);
	const rel = relative(root, target);
	if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || /^(?:[A-Za-z]:|[\\/])/u.test(rel)) throw new Error("unsafe evidence path");
	return target;
}

async function regularFile(root, name) {
	const target = inside(root, name);
	let cursor = resolve(root);
	for (const part of relative(root, target).split(sep)) {
		cursor = resolve(cursor, part);
		if ((await lstat(cursor)).isSymbolicLink()) throw new Error("symlink in evidence path");
	}
	if (!(await lstat(target)).isFile()) throw new Error("evidence resource must be a regular file");
	return target;
}

export function substantiveParagraphs(content) {
	return content.replaceAll("\r\n", "\n").split(/\n\s*\n/u)
		.filter((paragraph) => !/^\s*(?:#{1,6}\s|\||【[^】]+】\s*$)/u.test(paragraph))
		.map((paragraph) => paragraph.replace(/\[P\d+(?:[-–]P?\d+)?\]/gu, "").replace(/SHORT-\d+/gu, "SHORT").replace(/\s+/gu, " ").trim())
		.filter((paragraph) => /[。！？；]/u.test(paragraph) && paragraph.length >= 30);
}

export async function auditLearningReports(workspaceRoot) {
	const learning = resolve(workspaceRoot, "novel-domains/short-form/learning");
	const manifest = (await readFile(resolve(learning, "corpus-manifest.jsonl"), "utf8")).split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line));
	const sources = new Map(manifest.map((row) => [row.work_id, row]));
	const reports = [];
	const paragraphs = new Map();
	const counts = { case: 0, focused: 0, final: 0 };
	for (const [stage, directory] of [["case", "cases"], ["focused", "focused-incremental/studies"], ["final", "final-completion/studies"]]) {
		let entries;
		try { entries = await readdir(resolve(learning, directory)); }
		catch (error) { if (error.code === "ENOENT") continue; throw error; }
		for (const name of entries.sort().filter((entry) => /^SHORT-\d+\.md$/u.test(entry))) {
			const file = resolve(learning, directory, name);
			const content = await readFile(file, "utf8");
			const workId = name.slice(0, -3);
			const source = sources.get(workId);
			let sourceStatus = "unavailable";
			if (source?.corpus_path) {
				try { await regularFile(workspaceRoot, source.corpus_path); sourceStatus = "unchecked"; }
				catch (error) { if (error.code !== "ENOENT") throw error; }
			}
			const report = { path: relative(workspaceRoot, file).replaceAll("\\", "/"), workId, stage, sha256: digest(content), sourceStatus, duplicateParagraphs: [] };
			reports.push(report);
			counts[stage] += 1;
			for (const paragraph of new Set(substantiveParagraphs(content))) {
				const hash = digest(paragraph);
				if (!paragraphs.has(hash)) paragraphs.set(hash, []);
				paragraphs.get(hash).push(report);
			}
		}
	}
	for (const [sha256, occurrences] of paragraphs) {
		if (new Set(occurrences.map((report) => report.workId)).size < 2) continue;
		for (const report of occurrences) report.duplicateParagraphs.push({ sha256, occurrences: occurrences.map(({ path, workId }) => ({ path, workId })) });
	}
	return { schema_version: "short-learning-review-audit-v1", domain: "short", scope: "short_only", counts, reports,
		boundary: "Duplicate substantive paragraphs are review signals; neither structural completion nor a duplicate alone determines source support or eligibility." };
}

function parseRows(content, label) {
	if (typeof content !== "string") throw new Error(`${label} must be JSONL text`);
	return content.split(/\r?\n/u).filter((line) => line.trim()).map((line) => {
		const row = JSON.parse(line);
		if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`invalid ${label} row`);
		return row;
	});
}

function validateSnapshot(contents) {
	const pointers = parseRows(contents.pointer, "pointer");
	const evidence = parseRows(contents.evidence, "evidence");
	const eligibility = JSON.parse(contents.eligibility);
	if (!eligibility || eligibility.schema_version !== "short-evidence-eligibility-v1" || !Array.isArray(eligibility.reviews)) throw new Error("invalid eligibility metadata");
	const ids = new Set();
	for (const row of evidence) {
		assertAnalysisPath(row["文件位置"]);
		if (!row["证据ID"] || ids.has(row["证据ID"]) || !/^L\d+-L\d+$/u.test(row["证据位置"] ?? "") || !row["文件位置"] || !Array.isArray(row["适用问题"])) throw new Error("invalid or duplicate evidence row");
		const state = row.eligibility;
		if (!state || !["eligible", "quarantined"].includes(state.usage) || !["supported", "unchecked", "unavailable", "contradicted"].includes(state.source_status)
			|| !["supported", "unsupported", "unchecked"].includes(state.function_status) || !state.reason?.trim()) throw new Error("missing or invalid evidence eligibility");
		if (state.usage === "eligible" && (state.source_status !== "supported" || state.function_status !== "supported")) throw new Error("eligible evidence requires checked source support and function support");
		ids.add(row["证据ID"]);
	}
	for (const row of pointers) if (!row["文件位置"] || !/^L\d+-L\d+:/u.test(row["证据位置"] ?? "")) throw new Error("invalid pointer row");
	return { pointers, evidence, eligibility };
}

export async function publishEvidenceSnapshot(learningRoot, { pointerContent, evidenceContent, eligibilityContent }) {
	const contents = { pointer: pointerContent, evidence: evidenceContent, eligibility: eligibilityContent };
	validateSnapshot(contents);
	const version = digest(JSON.stringify(contents));
	const directory = inside(learningRoot, `index-versions/${version}`);
	let cursor = resolve(learningRoot);
	for (const part of ["index-versions", version]) {
		cursor = resolve(cursor, part);
		try { if ((await lstat(cursor)).isSymbolicLink()) throw new Error("symlink in evidence publication path"); }
		catch (error) { if (error.code === "ENOENT") break; throw error; }
	}
	await mkdir(directory, { recursive: true });
	const files = {};
	for (const [kind, name] of Object.entries(indexFiles)) {
		const content = contents[kind];
		const path = `index-versions/${version}/${name}`;
		const target = inside(learningRoot, path);
		try { await writeFile(target, content, { encoding: "utf8", flag: "wx" }); }
		catch (error) { if (error.code !== "EEXIST") throw error; }
		if (digest(await readFile(await regularFile(learningRoot, path))) !== digest(content)) throw new Error("immutable evidence snapshot conflict");
		files[kind] = { path, sha256: digest(content) };
	}
	const manifest = { schema_version: "short-evidence-index-v2", version, domain: "short", scope: "short_only", files };
	const temporary = inside(learningRoot, `.active-evidence-${randomUUID()}.tmp`);
	await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
	// Only this final rename changes the production snapshot. Legacy files stay immutable.
	await rename(temporary, resolve(learningRoot, "active-evidence-index.json"));
	return manifest;
}

export async function loadEvidenceSnapshot(learningRoot) {
	const manifest = JSON.parse(await readFile(await regularFile(learningRoot, "active-evidence-index.json"), "utf8"));
	if (manifest.schema_version !== "short-evidence-index-v2" || manifest.domain !== "short" || manifest.scope !== "short_only" || !/^[a-f0-9]{64}$/u.test(manifest.version)) throw new Error("invalid active evidence index");
	const contents = {};
	const paths = {};
	for (const [kind, name] of Object.entries(indexFiles)) {
		const resource = manifest.files?.[kind];
		if (!resource || resource.path !== `index-versions/${manifest.version}/${name}`) throw new Error("missing or invalid snapshot resource metadata");
		const path = await regularFile(learningRoot, resource.path);
		const content = await readFile(path, "utf8");
		if (digest(content) !== resource.sha256) throw new Error(`evidence ${kind} hash mismatch`);
		contents[kind] = content;
		paths[`${kind}Path`] = path;
	}
	validateSnapshot(contents);
	if (digest(JSON.stringify(contents)) !== manifest.version) throw new Error("evidence snapshot version mismatch");
	return { pointerPath: paths.pointerPath, evidencePath: paths.evidencePath, eligibilityPath: paths.eligibilityPath, manifest };
}

// Legacy installations remain readable; an activated installation must never
// fall back to its historical index when v2 metadata is missing or corrupt.
export async function loadCurrentEvidenceIndex(learningRoot) {
	try { await lstat(resolve(learningRoot, "active-evidence-index.json")); }
	catch (error) {
		if (error.code !== "ENOENT") throw error;
		try { await lstat(resolve(learningRoot, "short-quality-policy.json")); }
		catch (missing) {
			if (missing.code !== "ENOENT") throw missing;
			return { evidencePath: await regularFile(learningRoot, "SHORT-CREATION-EVIDENCE-INDEX.jsonl"), manifest: null };
		}
		throw new Error("quality-v2 active evidence index is missing");
	}
	return loadEvidenceSnapshot(learningRoot);
}
