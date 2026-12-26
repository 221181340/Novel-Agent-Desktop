import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { withNovelProseProfileLock } from "./novel-prose-profile.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { verifyLongPlanningBinding } from "./long-volume-planning-task.mjs";
import { validateLongPlanDependencies } from "./long-plan-dependencies.mjs";
import { checkLongForeshadowPrerequisites } from "./long-foreshadow-continuity.mjs";

const BATCH_SCHEMA = "long-volume-chapter-batch-v1";
const CONTRACT = "long-chapter-plan-v2";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const labels = [
	"本章承接什么局面",
	"关键人物此刻想要什么",
	"本章实际发生的事件、选择或关系变化",
	"结尾相较开头改变了什么",
	"必须保留的事实、本章范围与不能提前揭示的信息",
];

function within(root, candidate) {
	const rel = relative(root, candidate);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function json(value) { return `${JSON.stringify(value, null, 2)}\n`; }

function asPositiveInt(value, field) {
	if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${field} must be a positive integer`);
	return value;
}

function frontMatter(content) {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(content);
	if (!match) throw new Error("long chapter outline front matter is missing");
	const fields = {};
	for (const line of match[1].split(/\r?\n/u)) {
		const item = /^([A-Za-z_]+):\s*(.+)$/u.exec(line.trim());
		if (!item) continue;
		const [, key, raw] = item;
		fields[key] = raw === "true" ? true : raw === "false" ? false : /^\d+$/u.test(raw) ? Number(raw) : raw.replace(/^['"]|['"]$/gu, "");
	}
	return fields;
}

function hasLabel(content, label) {
	return new RegExp(`^-\\s*${label}[：:]\\s*\\S`, "mu").test(content);
}

function fieldValue(content, label) {
	const match = new RegExp(`^-\\s*${label}[：:]\\s*(.*?)(?=\\n^-\\s*[^\\n：:]+[：:]|$)`, "mus").exec(content);
	return match?.[1]?.replace(/\\s+/gu, " ").trim() ?? "";
}

function lexicalTerms(value) {
	const terms = [];
	for (const run of value.match(/[\p{Script=Han}]+/gu) ?? []) {
		const characters = [...run];
		for (let index = 0; index <= characters.length - 3; index += 1) terms.push(characters.slice(index, index + 3).join(""));
	}
	terms.push(...(value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []));
	return new Set(terms);
}

function lexicalRepeatSignals(batch, fields) {
	const signals = [];
	for (let leftIndex = 0; leftIndex < batch.chapters.length; leftIndex += 1) {
		for (let rightIndex = leftIndex + 1; rightIndex < batch.chapters.length; rightIndex += 1) {
			for (const field of fields) {
				const leftValue = fieldValue(batch.chapters[leftIndex].content, field), rightValue = fieldValue(batch.chapters[rightIndex].content, field);
				if (!leftValue || !rightValue) continue;
				const left = lexicalTerms(leftValue), right = lexicalTerms(rightValue);
				const shared = [...left].filter(term => right.has(term));
				const unionSize = new Set([...left, ...right]).size;
				const jaccard = unionSize ? shared.length / unionSize : 0;
				if (shared.length >= 5 && jaccard >= 0.05) signals.push({ field, chapters: [batch.chapters[leftIndex].chapter, batch.chapters[rightIndex].chapter], sharedTermCount: shared.length, jaccard: Number(jaccard.toFixed(4)), examples: shared.slice(0, 8), scope: "lexical-candidate" });
			}
		}
	}
	return signals;
}

/** Reports repeated semantic fields without inventing events or rejecting a quiet chapter. */
export function analyzeLongChapterBatch(batch) {
	if (!batch || !Array.isArray(batch.chapters)) throw new Error("chapter batch is required");
	const fields = ["本章实际发生的事件、选择或关系变化", "结尾相较开头改变了什么", "本章承接什么局面", "读者为什么继续关心", "终章如何兑现与收束"];
	const repeated = fields.flatMap(label => {
		const seen = new Map();
		for (const entry of batch.chapters) {
			const value = fieldValue(entry.content, label);
			if (!value) continue;
			const key = value.replace(/[，。；：、\s]/gu, "");
			if (!seen.has(key)) seen.set(key, []);
			seen.get(key).push(entry.chapter);
		}
		return [...seen.entries()].filter(([, chapters]) => chapters.length > 1).map(([value, chapters]) => ({ field: label, value, chapters }));
	});
	const lexicalSignals = lexicalRepeatSignals(batch, fields);
	return { schemaVersion: "long-chapter-content-audit-v2", status: repeated.length || lexicalSignals.length ? "review" : "clear", repeatedFields: repeated, lexicalRepeatSignals: lexicalSignals,
		chapterCount: batch.chapters.length, scope: "same-batch exact normalized-field comparison plus conservative lexical candidates; semantic reader review remains required" };
}

export function validateLongChapterOutline(content, expected = {}) {
	if (typeof content !== "string" || !content.trim()) throw new Error("chapter outline content is empty");
	const meta = frontMatter(content);
	if (meta.planning_contract_version !== CONTRACT) throw new Error(`planning_contract_version must be ${CONTRACT}`);
	const chapter = asPositiveInt(meta.chapter, "chapter");
	if (expected.chapter !== undefined && chapter !== expected.chapter) throw new Error(`chapter outline number mismatch: ${chapter}`);
	if (expected.version !== undefined) {
		if (meta.version === undefined) throw new Error(`chapter ${chapter} outline version mismatch: missing (expected ${expected.version})`);
		const version = asPositiveInt(meta.version, "version");
		if (version !== expected.version) throw new Error(`chapter ${chapter} outline version mismatch: ${version} (expected ${expected.version})`);
	}
	if (expected.volume !== undefined && meta.volume !== expected.volume) throw new Error("chapter outline volume mismatch");
	if (typeof meta.is_volume_final !== "boolean" || typeof meta.is_story_final !== "boolean") throw new Error("long chapter outline needs both final markers");
	if (meta.is_story_final === true && meta.is_volume_final !== true) throw new Error("story final must also be volume final");
	for (const label of labels) if (!hasLabel(content, label)) throw new Error(`chapter outline missing six-item field: ${label}`);
	const finalLabel = meta.is_story_final ? "终章如何兑现与收束" : "读者为什么继续关心";
	if (!hasLabel(content, finalLabel)) throw new Error(`chapter outline missing final field: ${finalLabel}`);
	if (meta.is_story_final && !/全篇结束，无下一章/u.test(content)) throw new Error("story final must state that there is no next chapter");
	const title = /^#\s*第\s*\d+\s*章[：:]([^\r\n]+)/mu.exec(content)?.[1]?.trim();
	if (!title) throw new Error("chapter outline title is missing");
	return { contract: CONTRACT, chapter, volume: meta.volume ?? null, isVolumeFinal: meta.is_volume_final, isStoryFinal: meta.is_story_final, title };
}

function validateSidecar(sidecar, chapter) {
	if (!sidecar || typeof sidecar !== "object") throw new Error(`chapter ${chapter} plan sidecar is missing`);
	if (!["long-chapter-plan-sidecar-v1", "long-chapter-plan-sidecar-v2"].includes(sidecar.schemaVersion) || sidecar.status !== "planned") throw new Error(`chapter ${chapter} sidecar must remain planned`);
	if (sidecar.chapter !== chapter) throw new Error(`chapter ${chapter} sidecar number mismatch`);
	if (sidecar.targetChars !== undefined) asPositiveInt(sidecar.targetChars, `chapter ${chapter} prose target`);
	for (const field of ["entryConditions", "expectedExitState", "eventIds", "dependsOn", "foreshadowActions", "revealPermissions", "carryForward"]) {
		if (sidecar[field] === undefined) throw new Error(`chapter ${chapter} sidecar missing ${field}`);
	}
	if (!Array.isArray(sidecar.eventIds) || sidecar.eventIds.some((id) => typeof id !== "string" || !id)) throw new Error(`chapter ${chapter} sidecar eventIds invalid`);
	for (const field of ["expectedExitState", "dependsOn", "carryForward", ...(sidecar.schemaVersion.endsWith("v1") ? ["foreshadowActions", "revealPermissions"] : [])]) {
		if (!Array.isArray(sidecar[field]) || sidecar[field].some(item => typeof item !== "string")) throw new Error(`chapter ${chapter} sidecar ${field} invalid`);
	}
	if (!Array.isArray(sidecar.foreshadowActions) || !Array.isArray(sidecar.revealPermissions)) throw new Error("invalid structured sidecar arrays");
	if (!Array.isArray(sidecar.entryConditions) || new Set(sidecar.entryConditions.map(item => item?.factId)).size !== sidecar.entryConditions.length
		|| sidecar.entryConditions.some(item => typeof item?.factId !== "string" || !item.factId.trim()
			|| !(item.value === null || ["string", "number", "boolean"].includes(typeof item.value)))) throw new Error(`chapter ${chapter} entry conditions invalid`);
	return sidecar;
}

export function validateLongVolumeChapterBatch(batch) {
	if (!batch || typeof batch !== "object" || ![BATCH_SCHEMA, "long-volume-chapter-batch-v2"].includes(batch.schemaVersion)) throw new Error(`schemaVersion must be ${BATCH_SCHEMA} or v2`);
	const volume = asPositiveInt(batch.volume, "volume");
	if (typeof batch.batchId !== "string" || !/^[A-Za-z0-9._-]+$/u.test(batch.batchId) || [".", ".."].includes(batch.batchId)) throw new Error("invalid batchId");
	if (!Array.isArray(batch.chapters) || batch.chapters.length === 0) throw new Error("chapters must be a non-empty array");
	const seen = new Set();
	const validated = batch.chapters.map((entry) => {
		const chapter = asPositiveInt(entry?.chapter, "chapter");
		if (seen.has(chapter)) throw new Error(`duplicate chapter ${chapter}`);
		seen.add(chapter);
		asPositiveInt(entry.version, `chapter ${chapter} version`);
		const outline = validateLongChapterOutline(entry.content, { chapter, version: entry.version, volume });
		const sidecar = validateSidecar(entry.sidecar, chapter);
		const preserved = batch.binding?.preservedChapters?.find(item => item.chapter === chapter);
		if (preserved && (preserved.version !== entry.version || preserved.sha256 !== hash(json({ chapter, version: entry.version, content: entry.content, sidecar })))) throw new Error("preserved approved chapter must remain byte-identical");
		if (batch.schemaVersion.endsWith("v2") && !preserved && sidecar.schemaVersion !== "long-chapter-plan-sidecar-v2") throw new Error("bound batches require structured v2 sidecars");
		return { chapter, version: entry.version, content: entry.content, sidecar, outline };
	});
	validated.sort((left, right) => left.chapter - right.chapter);
	const chapters = validated.map((entry) => entry.chapter);
	if ((batch.chapterStart !== undefined && batch.chapterStart !== chapters[0])
		|| (batch.chapterEnd !== undefined && batch.chapterEnd !== chapters.at(-1))) throw new Error("chapter batch does not cover the declared volume range");
	for (let index = 1; index < chapters.length; index += 1) if (chapters[index] !== chapters[index - 1] + 1) throw new Error(`chapter batch has a gap between ${chapters[index - 1]} and ${chapters[index]}`);
	const volumeEnd = batch.binding?.volumeChapterEnd ?? chapters.at(-1);
	if (validated.some(entry => entry.outline.isVolumeFinal !== (entry.chapter === volumeEnd))) throw new Error("chapter batch must mark exactly the confirmed volume final, not the batch boundary");
	if (validated.some((entry) => entry.outline.isStoryFinal) && !validated.at(-1).outline.isStoryFinal) throw new Error("story final must be the last chapter in the batch");
	return { ...batch, volume, chapters: validated, chapterStart: chapters[0], chapterEnd: chapters.at(-1) };
}

export async function verifyBoundBatch(root, batch) {
	if (batch.schemaVersion !== "long-volume-chapter-batch-v2") return;
	await verifyLongPlanningBinding({ projectDirectory: root, binding: batch.binding });
	if (batch.binding.volume !== batch.volume || batch.binding.chapterStart !== batch.chapterStart || batch.binding.chapterEnd !== batch.chapterEnd) throw new Error("chapter batch does not match its captured planning scope");
	for (const entry of batch.chapters) {
		if (batch.binding.preservedChapters.some(item => item.chapter === entry.chapter)) continue;
		const target = batch.binding.proseTargets?.find(item => item.chapter === entry.chapter);
		if (entry.sidecar.targetChars !== target?.targetChars) throw new Error(`chapter ${entry.chapter} prose target differs from its planning binding`);
	}
	const previous = [];
	let pointer;
	try { pointer = JSON.parse(await readFile(resolve(root, "state/approved-long-chapter-plans.json"), "utf8")); }
	catch (error) { if (error.code !== "ENOENT") throw error; }
	for (const [chapter, entry] of Object.entries(pointer?.chapters ?? {})) {
		const path = resolve(root, entry.sidecarPath);
		if (!within(resolve(root), path)) throw new Error("approved plan escapes project");
		const content = await readFile(path, "utf8");
		if (hash(content) !== entry.sidecarSha256) throw new Error("approved plan sidecar changed");
		previous.push({ chapter: Number(chapter), sidecar: validateSidecar(JSON.parse(content), Number(chapter)) });
	}
	const statuses = {};
	const factsBinding = batch.binding.sources.find(item => item.path.startsWith("state/confirmed-long-facts/"));
	if (factsBinding?.sha256) {
		const projection = JSON.parse(await readFile(resolve(root, factsBinding.path), "utf8"));
		if (projection.status !== "confirmed" || projection.chapter !== batch.binding.confirmedCutoff) throw new Error("foreshadow status projection is not confirmed");
		for (const fact of projection.facts) {
			const match = /^foreshadow:(.+):status$/u.exec(fact.factId);
			if (!match) continue;
			const path = resolve(root, fact.source.path);
			if (!within(resolve(root), path)) throw new Error("foreshadow fact source escapes project");
			const source = await readFile(path, "utf8");
			if (fact.evidenceChapter > projection.chapter || hash(source) !== fact.source.sha256 || !source.includes(fact.evidenceText)) throw new Error("foreshadow status source changed");
			statuses[match[1]] = fact.value;
		}
	}
	validateLongPlanDependencies(batch, previous, statuses);
}

async function writeAtomic(path, content) {
	const temp = `${path}.${randomUUID()}.tmp`;
	await writeFile(temp, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
	await rename(temp, path);
}

async function writeImmutable(path, content) {
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temp, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
		try { await link(temp, path); }
		catch (error) {
			if (error.code !== "EEXIST") throw error;
			if (await readFile(path, "utf8") !== content) throw new Error(`published version is immutable: ${path}`);
		}
	} finally { await rm(temp, { force: true }); }
}

function outlinePath(chapter, version) { return `planning/chapters/chapter-${String(chapter).padStart(4, "0")}-outline-v${String(version).padStart(2, "0")}.md`; }
function sidecarPath(chapter, version) { return `planning/chapters/chapter-${String(chapter).padStart(4, "0")}-plan-v${String(version).padStart(2, "0")}.json`; }

function sidecarText(entry, batch) {
	if (batch.schemaVersion !== "long-volume-chapter-batch-v2" || batch.binding.preservedChapters.some(item => item.chapter === entry.chapter)) return json(entry.sidecar);
	const ids = new Set([...entry.sidecar.foreshadowActions, ...entry.sidecar.revealPermissions].map(item => item.id));
	const definitions = batch.foreshadowPlan.filter(item => ids.has(item.id)).map(item => ({ ...item,
		authorTruth: entry.sidecar.revealPermissions.some(permission => permission.id === item.id && permission.audience === "reader" && permission.level === "truth") ? item.authorTruth : null,
		authorTruthWithheld: !entry.sidecar.revealPermissions.some(permission => permission.id === item.id && permission.audience === "reader" && permission.level === "truth"),
		establishesStoryFacts: false }));
	return json({ ...entry.sidecar, foreshadowDefinitions: definitions });
}

async function stageLongVolumeChapterBatchUnlocked({ projectDirectory, batch }) {
	const checked = validateLongVolumeChapterBatch(batch);
	await verifyBoundBatch(projectDirectory, checked);
	const root = resolve(projectDirectory);
	const batchRoot = resolve(root, "planning/chapters/.batches", checked.batchId);
	if (!within(root, batchRoot)) throw new Error("chapter batch staging escapes project");
	await mkdir(batchRoot, { recursive: true });
	const manifest = { schemaVersion: "long-volume-chapter-batch-manifest-v1", batchId: checked.batchId, volume: checked.volume, status: "staged", chapters: [], ...(checked.binding ? { sourceBinding: checked.binding, foreshadowPlan: checked.foreshadowPlan } : {}) };
	for (const entry of checked.chapters) {
		const outline = `${entry.content.endsWith("\n") ? entry.content : `${entry.content}\n`}`;
		const sidecar = sidecarText(entry, checked);
		await writeAtomic(resolve(batchRoot, `chapter-${String(entry.chapter).padStart(4, "0")}-outline.md`), outline);
		await writeAtomic(resolve(batchRoot, `chapter-${String(entry.chapter).padStart(4, "0")}-plan.json`), sidecar);
		manifest.chapters.push({ chapter: entry.chapter, version: entry.version, outlinePath: outlinePath(entry.chapter, entry.version), outlineSha256: hash(outline), sidecarPath: sidecarPath(entry.chapter, entry.version), sidecarSha256: hash(sidecar) });
	}
	manifest.sha256 = hash(json(manifest));
	await writeAtomic(resolve(batchRoot, "manifest.json"), json(manifest));
	return { ...manifest, manifestPath: resolve(batchRoot, "manifest.json"), manifestSha256: manifest.sha256 };
}

async function publishLongVolumeChapterBatchUnlocked({ projectDirectory, batch }) {
	const checked = validateLongVolumeChapterBatch(batch);
	const qualityAudit = analyzeLongChapterBatch(checked);
	await verifyBoundBatch(projectDirectory, checked);
	const existingPath = resolve(projectDirectory, "planning/chapters/batches", `${checked.batchId}.json`);
	let existingText;
	try { existingText = await readFile(existingPath, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
	if (existingText) {
		const existing = JSON.parse(existingText);
		if (existing.status !== "published" || existing.volume !== checked.volume || existing.chapters.length !== checked.chapters.length) throw new Error("published batch id is immutable");
		for (const [index, entry] of checked.chapters.entries()) {
			const saved = existing.chapters[index];
			const outline = entry.content.endsWith("\n") ? entry.content : `${entry.content}\n`;
			if (saved.chapter !== entry.chapter || saved.version !== entry.version || saved.outlineSha256 !== hash(outline) || saved.sidecarSha256 !== hash(sidecarText(entry, checked))) throw new Error("published batch id is immutable");
			if (hash(await readFile(resolve(projectDirectory, saved.outlinePath), "utf8")) !== saved.outlineSha256 || hash(await readFile(resolve(projectDirectory, saved.sidecarPath), "utf8")) !== saved.sidecarSha256) throw new Error("published batch files changed");
		}
		return { ...existing, manifestPath: existingPath, manifestSha256: hash(existingText), idempotent: true };
	}
	const staged = await stageLongVolumeChapterBatchUnlocked({ projectDirectory, batch });
	const root = resolve(projectDirectory);
	for (const entry of staged.chapters) {
		const sourceRoot = resolve(root, "planning/chapters/.batches", staged.batchId);
		const outline = await readFile(resolve(sourceRoot, `chapter-${String(entry.chapter).padStart(4, "0")}-outline.md`), "utf8");
		const sidecar = await readFile(resolve(sourceRoot, `chapter-${String(entry.chapter).padStart(4, "0")}-plan.json`), "utf8");
		if (hash(outline) !== entry.outlineSha256 || hash(sidecar) !== entry.sidecarSha256) throw new Error(`staged chapter ${entry.chapter} changed`);
		const outlineTarget = resolve(root, entry.outlinePath);
		const sidecarTarget = resolve(root, entry.sidecarPath);
		if (!within(root, outlineTarget) || !within(root, sidecarTarget)) throw new Error("chapter batch target escapes project");
		await mkdir(resolve(outlineTarget, ".."), { recursive: true });
		await writeImmutable(outlineTarget, outline);
		await writeImmutable(sidecarTarget, sidecar);
	}
	const batchManifest = { ...staged, status: "published", qualityAudit, publishedAt: new Date().toISOString() };
	const publishedPath = resolve(root, "planning/chapters/batches", `${staged.batchId}.json`);
	await mkdir(resolve(publishedPath, ".."), { recursive: true });
	await writeImmutable(publishedPath, json(batchManifest));
	return { ...batchManifest, manifestPath: publishedPath, manifestSha256: hash(json(batchManifest)) };
}

async function approveLongVolumeChapterBatchUnlocked({ projectDirectory, batchId, manifestSha256 }) {
	if (typeof batchId !== "string" || !/^[A-Za-z0-9._-]+$/u.test(batchId) || batchId === "." || batchId === "..") throw new Error("invalid batchId");
	const root = resolve(projectDirectory);
	const manifestPath = resolve(root, "planning/chapters/batches", `${batchId}.json`);
	const manifestText = await readFile(manifestPath, "utf8");
	const manifest = JSON.parse(manifestText);
	if (manifest.schemaVersion !== "long-volume-chapter-batch-manifest-v1" || manifest.status !== "published") throw new Error("chapter batch is not published");
	const actualManifestSha256 = hash(manifestText);
	if (manifestSha256 && manifestSha256 !== actualManifestSha256) throw new Error("chapter batch manifest changed");
	if (manifest.sourceBinding) {
		const chapters = [];
		for (const entry of manifest.chapters) chapters.push({ ...entry, content: await readFile(resolve(root, entry.outlinePath), "utf8"), sidecar: JSON.parse(await readFile(resolve(root, entry.sidecarPath), "utf8")) });
		await verifyBoundBatch(root, { schemaVersion: "long-volume-chapter-batch-v2", binding: manifest.sourceBinding, foreshadowPlan: manifest.foreshadowPlan, volume: manifest.volume, chapterStart: chapters[0].chapter, chapterEnd: chapters.at(-1).chapter, chapters });
	}
	const pointerPath = resolve(root, "state/approved-long-chapter-plans.json");
	let pointer = { schemaVersion: "approved-long-chapter-plans-v1", batches: {}, chapters: {} };
	try { pointer = JSON.parse(await readFile(pointerPath, "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; }
	if (pointer.schemaVersion !== "approved-long-chapter-plans-v1" || typeof pointer.chapters !== "object") throw new Error("invalid approved chapter mapping");
	const changed = [], previousEvents = new Map();
	for (const entry of manifest.chapters) {
		const previous = pointer.chapters[String(entry.chapter)];
		if (previous && previous.version > entry.version) throw new Error(`chapter ${entry.chapter} approval cannot rollback a newer version`);
		if (pointer.invalidated?.[String(entry.chapter)] && previous?.version >= entry.version) throw new Error(`chapter ${entry.chapter} invalidated plan requires a newly reviewed version`);
		if (previous && (previous.outlineSha256 !== entry.outlineSha256 || previous.sidecarSha256 !== entry.sidecarSha256)) {
			const prose = await readCommittedProsePointer(root, "long", entry.chapter);
			if (prose?.exportStatus === "accepted") throw new Error(`chapter ${entry.chapter} has accepted prose; use the explicit revision workflow`);
			const oldText = await readFile(resolve(root, previous.sidecarPath), "utf8");
			if (hash(oldText) !== previous.sidecarSha256) throw new Error(`approved chapter ${entry.chapter} sidecar changed`);
			previousEvents.set(entry.chapter, JSON.parse(oldText).eventIds);
			changed.push(entry.chapter);
		}
		for (const [path, expectedHash] of [[entry.outlinePath, entry.outlineSha256], [entry.sidecarPath, entry.sidecarSha256]]) {
			const target = resolve(root, path);
			if (!within(root, target) || hash(await readFile(target, "utf8")) !== expectedHash) throw new Error(`published chapter ${entry.chapter} changed`);
		}
		pointer.chapters[String(entry.chapter)] = { batchId, volume: manifest.volume, version: entry.version, outlinePath: entry.outlinePath, outlineSha256: entry.outlineSha256, sidecarPath: entry.sidecarPath, sidecarSha256: entry.sidecarSha256, ...(manifest.sourceBinding ? { sourceBindingSha256: manifest.sourceBinding.sha256 } : {}), approvedAt: new Date().toISOString() };
		if (pointer.invalidated) delete pointer.invalidated[String(entry.chapter)];
	}
	const reviewed = new Set(manifest.chapters.filter(entry => !manifest.sourceBinding?.preservedChapters?.some(item => item.chapter === entry.chapter)).map(entry => entry.chapter));
	await invalidateDependentPlans(root, pointer, changed, reviewed, previousEvents);
	pointer.batches[batchId] = { volume: manifest.volume, manifestPath: relative(root, manifestPath).replaceAll("\\", "/"), manifestSha256: actualManifestSha256, chapterStart: manifest.chapters[0].chapter, chapterEnd: manifest.chapters.at(-1).chapter };
	await mkdir(resolve(pointerPath, ".."), { recursive: true });
	await writeAtomic(pointerPath, json(pointer));
	const requiresPlanPatch = manifest.chapters.filter(entry => pointer.invalidated?.[String(entry.chapter)]).map(entry => entry.chapter);
	return { status: "approved", batchId, manifestSha256: actualManifestSha256, approvedChapterCount: manifest.chapters.length - requiresPlanPatch.length, requiresPlanPatch, pointerPath };
}

async function invalidateDependentPlans(root, pointer, chapters, revalidated = new Set(), previousEvents = new Map()) {
	if (!chapters.length) return;
	const plans = new Map();
	for (const [number, entry] of Object.entries(pointer.chapters)) {
		if (!within(root, resolve(root, entry.sidecarPath))) throw new Error("approved chapter path escapes project");
		const text = await readFile(resolve(root, entry.sidecarPath), "utf8");
		if (hash(text) !== entry.sidecarSha256) throw new Error(`approved chapter ${number} sidecar changed`);
		plans.set(Number(number), validateSidecar(JSON.parse(text), Number(number)));
	}
	const affected = new Set(chapters), queue = [...chapters];
	pointer.invalidated ??= {};
	while (queue.length) {
		const sourceChapter = queue.shift(), source = plans.get(sourceChapter);
		const ids = new Set([`chapter:${sourceChapter}`, ...(source?.eventIds ?? []), ...(previousEvents.get(sourceChapter) ?? []), ...(source?.foreshadowActions ?? []).filter(item => typeof item === "object").map(item => `foreshadow:${item.id}`)]);
		for (const [chapter, plan] of plans) {
			const dependencies = [...plan.dependsOn, ...plan.foreshadowActions.filter(item => typeof item === "object").map(item => `foreshadow:${item.id}`)];
			if (chapter <= sourceChapter || affected.has(chapter) || !dependencies.some(id => ids.has(id))) continue;
			affected.add(chapter); queue.push(chapter);
			const prose = await readCommittedProsePointer(root, "long", chapter);
			if (revalidated.has(chapter) || prose?.exportStatus === "accepted") continue;
			pointer.invalidated[String(chapter)] = { reason: "upstream_plan_changed", sourceChapter, dependencyIds: dependencies.filter(id => ids.has(id)) };
		}
	}
}

export async function stageLongVolumeChapterBatch(options) {
	return withNovelProseProfileLock(options.projectDirectory, () => stageLongVolumeChapterBatchUnlocked(options));
}

export async function publishLongVolumeChapterBatch(options) {
	return withNovelProseProfileLock(options.projectDirectory, () => publishLongVolumeChapterBatchUnlocked(options));
}

export async function approveLongVolumeChapterBatch(options) {
	return withNovelProseProfileLock(options.projectDirectory, () => approveLongVolumeChapterBatchUnlocked(options));
}

export async function readApprovedLongChapterOutline({ projectDirectory, chapter }) {
	const root = resolve(projectDirectory);
	let pointer;
	try { pointer = JSON.parse(await readFile(resolve(root, "state/approved-long-chapter-plans.json"), "utf8")); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
	const entry = pointer?.schemaVersion === "approved-long-chapter-plans-v1" ? pointer.chapters?.[String(chapter)] : null;
	if (!entry) return null;
	if (!within(root, resolve(root, entry.outlinePath)) || !within(root, resolve(root, entry.sidecarPath))) throw new Error("approved chapter path escapes project");
	const content = await readFile(resolve(root, entry.outlinePath), "utf8");
	if (hash(content) !== entry.outlineSha256) throw new Error(`approved chapter ${chapter} outline changed`);
	const outline = validateLongChapterOutline(content, { chapter, version: entry.version, volume: entry.volume });
	const sidecarText = await readFile(resolve(root, entry.sidecarPath), "utf8");
	if (hash(sidecarText) !== entry.sidecarSha256) throw new Error(`approved chapter ${chapter} sidecar changed`);
	const sidecar = validateSidecar(JSON.parse(sidecarText), chapter);
	return { ...entry, chapter, content, outline, sidecar, invalidation: pointer.invalidated?.[String(chapter)] ?? null };
}

export async function reconcileLongChapterPlan({ projectDirectory, chapter, currentFacts = {}, persistInvalidation = true }) {
	const approved = await readApprovedLongChapterOutline({ projectDirectory, chapter });
	if (!approved) return { status: "blocked", reason: "approved_chapter_outline_missing" };
	if (approved.invalidation) return { status: "requires_plan_patch", reason: "upstream_plan_changed", approved };
	const cutoff = currentFacts.continuityCutoff;
	if (chapter > 1 && cutoff !== chapter - 1) return { status: "blocked", reason: "continuity_cutoff_missing_or_lagging", approved };
	const foreshadowIssues = checkLongForeshadowPrerequisites({ approved, facts: currentFacts });
	if (foreshadowIssues.length) return { status: "requires_plan_patch", reason: "foreshadow_actual_state_mismatch", foreshadowIssues, approved };
	const conditions = Array.isArray(approved.sidecar.entryConditions) ? approved.sidecar.entryConditions : [];
	if (conditions.some(condition => !Object.hasOwn(currentFacts, condition.factId))) return { status: "blocked", reason: "entry_condition_fact_missing", approved };
	const mismatches = conditions.filter((condition) => condition && typeof condition.factId === "string" && currentFacts[condition.factId] !== condition.value);
	if (mismatches.length) {
		if (persistInvalidation) await withNovelProseProfileLock(projectDirectory, async () => {
			const path = resolve(projectDirectory, "state/approved-long-chapter-plans.json");
			const pointer = JSON.parse(await readFile(path, "utf8"));
			if (pointer.chapters?.[String(chapter)]?.sidecarSha256 !== approved.sidecarSha256) throw new Error("plan changed during reconciliation");
			await invalidateDependentPlans(resolve(projectDirectory), pointer, [chapter]);
			await writeAtomic(path, json(pointer));
		});
		return { status: "requires_plan_patch", reason: "entry_condition_changed", mismatches, approved };
	}
	return { status: "ready", approved };
}
