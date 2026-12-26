import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { runNovelWorkflowHelper } from "./novel-workflow-helpers.mjs";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { withNovelProseProfileLock } from "./novel-prose-profile.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { renderLongChapterSemantics } from "./long-chapter-semantics.mjs";
import { readLongContinuityFactProjection } from "./long-continuity-persistence.mjs";
import { validateLongVolumeChapterBatch, verifyBoundBatch } from "./long-chapter-plan-contract.mjs";
import { validateLongForeshadowDefinitions } from "./long-plan-dependencies.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const json = value => `${JSON.stringify(value, null, 2)}\n`;

export function longContinuityCutoff(content) {
	const values = [];
	const pattern = /^(?:[-*]\s*)?(?:连续性状态\s*[：:]\s*)?(?:确认截至|连续性\s*cutoff|continuity_cutoff)\s*[：:]?\s*`?第?\s*([0-9零〇一二两三四五六七八九十百千]+)\s*章/gmu;
	for (const match of content.matchAll(pattern)) {
		let value = Number(match[1]);
		if (!Number.isSafeInteger(value)) {
			value = 0;
			let digit = 0;
			for (const character of match[1]) {
				const unit = { 十: 10, 百: 100, 千: 1000 }[character];
				if (unit) { value += (digit || 1) * unit; digit = 0; }
				else digit = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }[character];
			}
			value += digit;
		}
		if (!Number.isSafeInteger(value) || value < 0) throw new Error("invalid continuity cutoff; update Continuity first");
		values.push(value);
	}
	if (new Set(values).size > 1) throw new Error("conflicting continuity cutoffs; update Continuity first");
	return values[0] ?? null;
}

async function source(root, path, optional = false) {
	try {
		const target = await realpath(resolve(root, path));
		const rel = relative(await realpath(root), target);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("planning source escapes project");
		const content = await readFile(target, "utf8");
		if (!content.trim()) throw new Error("empty planning source");
		return { path: rel.replaceAll("\\", "/"), sha256: hash(content), content };
	} catch (error) { if (optional && error.code === "ENOENT") return { path, sha256: null, content: null }; throw error; }
}

export async function captureLongPlanningBinding({ workspaceRoot, projectId, volume, chapterStart, chapterEnd, planPath, specifiedStoryBrief, patchChapters, proseTargets }) {
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
	if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("volume planning task requires the long fusion profile");
	if (![volume, chapterStart, chapterEnd].every(value => Number.isSafeInteger(value) && value > 0) || chapterEnd < chapterStart) throw new Error("invalid whole-volume range");
	if (typeof planPath !== "string" || !(new RegExp(`^planning/volumes/volume-${String(volume).padStart(4, "0")}-outline(?:-v\\d+)?\\.md$`, "u").test(planPath)
		|| (volume === 1 && /^planning\/internal-outline(?:-v\d+)?\.md$/u.test(planPath)))) throw new Error("planPath must identify the current volume or undivided full-book outline");
	const root = runtime.project_directory;
	const resolved = await runNovelWorkflowHelper({ workspaceRoot, projectId, helper: "resolve_story_brief", parameters: { consumer: "chapter", ...(specifiedStoryBrief ? { specified: specifiedStoryBrief } : {}) } });
	const brief = await source(root, "planning/creation-brief.json");
	const value = JSON.parse(brief.content);
	if (value.project_id !== projectId || value.status !== "confirmed") throw new Error("creation brief is not confirmed for this project");
	const plan = await source(root, planPath);
	if (!/^\s*(?:-\s*)?状态\s*[：:]\s*已确认\s*$/mu.test(plan.content)) throw new Error("planning source must be the user-confirmed outline");
	const declared = /章节范围\s*[：:]\s*(\d+)\s*[-—至]\s*(\d+)/u.exec(plan.content);
	if (!declared || Number(declared[1]) > chapterStart || Number(declared[2]) < chapterEnd || Number(declared[1]) > Number(declared[2])) throw new Error("confirmed outline needs matching explicit 章节范围：start—end containing the requested batch");
	const storyBrief = await source(root, resolved.selected.path);
	const fullNames = (await readdir(resolve(root, "planning"))).filter(name => /^internal-outline(?:-v\d+)?\.md$/u.test(name)).sort((left, right) => Number(/-v(\d+)/u.exec(right)?.[1] ?? 0) - Number(/-v(\d+)/u.exec(left)?.[1] ?? 0));
	const fullOutline = await source(root, `planning/${fullNames[0] ?? "internal-outline.md"}`);
	const premise = await source(root, "planning/premise-contract.json", true);
	const storyState = await source(root, "state/novel-story-state.md", true);
	const continuity = await source(root, "state/continuity.md", true);
	const cutoff = continuity.content === null ? 0 : longContinuityCutoff(continuity.content);
	if (cutoff === null || cutoff < chapterStart - 1 || cutoff >= chapterEnd) throw new Error("confirmed cutoff does not cover the volume entry or leaves no unwritten chapters");
	let previousProse = null;
	if (cutoff > 0) {
		const pointer = await readCommittedProsePointer(root, "long", cutoff);
		if (!pointer || pointer.exportStatus !== "accepted") throw new Error("volume planning needs the accepted prose source at its confirmed cutoff");
		previousProse = await source(root, pointer.path);
		if (previousProse.sha256 !== pointer.sha256) throw new Error("accepted preceding prose changed");
	}
	const mapping = await source(root, "state/approved-long-chapter-plans.json", true);
	if (patchChapters !== undefined && (!Array.isArray(patchChapters) || !patchChapters.length || new Set(patchChapters).size !== patchChapters.length || patchChapters.some(number => !Number.isSafeInteger(number) || number <= cutoff || number < chapterStart || number > chapterEnd))) throw new Error("patchChapters must identify unique unwritten chapters in this volume");
	const preserve = [], pointer = mapping.content ? JSON.parse(mapping.content) : null;
	for (let number = chapterStart; number <= chapterEnd; number += 1) {
		if (number > cutoff && (patchChapters === undefined || patchChapters.includes(number))) continue;
		const approved = pointer?.chapters?.[String(number)];
		if (!approved || approved.volume !== volume || pointer.invalidated?.[String(number)]) throw new Error(`chapter ${number} cannot be preserved; include its unwritten dependent plan in the patch`);
		const outline = await source(root, approved.outlinePath), sidecar = await source(root, approved.sidecarPath);
		if (outline.sha256 !== approved.outlineSha256 || sidecar.sha256 !== approved.sidecarSha256) throw new Error("preserved approved chapter changed");
		preserve.push({ chapter: number, version: approved.version, content: outline.content, sidecar: JSON.parse(sidecar.content) });
	}
	const canonicalFacts = cutoff > 0 ? await readLongContinuityFactProjection({ projectDirectory: root, chapter: cutoff }) : null;
	const facts = await source(root, canonicalFacts?.path ?? `state/confirmed-long-facts/chapter-${String(cutoff).padStart(4, "0")}.json`, !canonicalFacts);
	const sources = [brief, storyBrief, plan, continuity, mapping, facts, fullOutline, premise, storyState, ...(previousProse ? [previousProse] : [])].filter((item, index, all) => all.findIndex(previous => previous.path === item.path) === index).map(({ content: _content, ...binding }) => binding);
	const inputs = [brief, storyBrief, fullOutline, plan, continuity, premise, storyState, ...(canonicalFacts ? [facts] : []), ...(previousProse ? [previousProse] : [])].filter((item, index, all) => item.content !== null && all.findIndex(previous => previous.path === item.path) === index);
	const preserved = preserve.map(entry => ({ chapter: entry.chapter, version: entry.version, sha256: hash(json(entry)) }));
	if (proseTargets !== undefined && (!Array.isArray(proseTargets) || !proseTargets.length
		|| new Set(proseTargets.map(item => item?.chapter)).size !== proseTargets.length
		|| proseTargets.some(item => !item || Object.keys(item).some(key => !["chapter", "targetChars"].includes(key))
			|| !Number.isSafeInteger(item.chapter) || item.chapter < chapterStart || item.chapter > chapterEnd
			|| preserved.some(entry => entry.chapter === item.chapter) || !Number.isSafeInteger(item.targetChars) || item.targetChars < 1))) throw new Error("invalid prose targets; specify explicit positive lengths for newly planned chapters only");
	const binding = { schemaVersion: "long-planning-source-binding-v1", projectId, volume, chapterStart, chapterEnd, confirmedCutoff: cutoff, confirmedSource: previousProse ? { path: previousProse.path, sha256: previousProse.sha256 } : null, specifiedStoryBrief: specifiedStoryBrief ?? null, selectedFullOutline: fullOutline.path, inputPaths: inputs.map(item => item.path), preservedChapters: preserved, sources,
		volumeChapterStart: Number(declared[1]), volumeChapterEnd: Number(declared[2]),
		...(proseTargets !== undefined ? { proseTargets } : {}) };
	return { binding: { ...binding, sha256: hash(json(binding)) }, inputs, preserve };
}

export async function verifyLongPlanningBinding({ projectDirectory, binding }) {
	if (binding?.schemaVersion !== "long-planning-source-binding-v1" || !Array.isArray(binding.sources)) throw new Error("planning source binding is missing");
	const { sha256, ...body } = binding;
	if (sha256 !== hash(json(body))) throw new Error("planning source binding changed");
	if (binding.volumeChapterStart !== undefined || binding.volumeChapterEnd !== undefined) {
		if (![binding.volumeChapterStart, binding.volumeChapterEnd].every(value => Number.isSafeInteger(value) && value > 0)
			|| binding.chapterStart < binding.volumeChapterStart || binding.chapterEnd > binding.volumeChapterEnd) throw new Error("planning batch escapes confirmed volume range");
		const planBinding = binding.sources.find(item => /^planning\/volumes\//u.test(item.path))
			?? binding.sources.find(item => item.path === binding.selectedFullOutline);
		const plan = await source(projectDirectory, planBinding?.path);
		const declared = /章节范围\s*[：:]\s*(\d+)\s*[-—至]\s*(\d+)/u.exec(plan.content);
		if (!declared || Number(declared[1]) !== binding.volumeChapterStart || Number(declared[2]) !== binding.volumeChapterEnd) throw new Error("planning source changed: confirmed volume range");
	}
	if (binding.confirmedCutoff > 0) {
		const accepted = await readCommittedProsePointer(projectDirectory, "long", binding.confirmedCutoff);
		if (accepted?.exportStatus !== "accepted" || accepted.path !== binding.confirmedSource?.path || accepted.sha256 !== binding.confirmedSource?.sha256) throw new Error("planning confirmed prose authorization changed");
	}
	for (const expected of binding.sources) {
		const current = await source(projectDirectory, expected.path, expected.sha256 === null);
		if (current.sha256 !== expected.sha256) throw new Error(`planning source changed: ${expected.path}; prepare a new task`);
	}
	const resolved = await runNovelWorkflowHelper({ workspaceRoot: resolve(projectDirectory, "../.."), projectId: binding.projectId, helper: "resolve_story_brief", parameters: { consumer: "chapter", ...(binding.specifiedStoryBrief ? { specified: binding.specifiedStoryBrief } : {}) } });
	const selected = await source(projectDirectory, resolved.selected.path);
	if (!binding.sources.some(item => item.path === selected.path && item.sha256 === selected.sha256)) throw new Error("selected Story Brief changed; prepare a new task");
	const fullNames = (await readdir(resolve(projectDirectory, "planning"))).filter(name => /^internal-outline(?:-v\d+)?\.md$/u.test(name)).sort((left, right) => Number(/-v(\d+)/u.exec(right)?.[1] ?? 0) - Number(/-v(\d+)/u.exec(left)?.[1] ?? 0));
	if (`planning/${fullNames[0]}` !== binding.selectedFullOutline) throw new Error("selected full-book outline changed; prepare a new task");
}

function taskPath(root, taskId) {
	if (typeof taskId !== "string" || !/^[a-f0-9-]{36}$/u.test(taskId)) throw new Error("invalid planning task id");
	return resolve(root, "state/long-volume-planning", `${taskId}.json`);
}

async function completedBatch(projectDirectory, task, candidate) {
	const chapters = [...task.preserve], definitions = new Map();
	for (const chunk of task.chunks) {
		let parsed;
		if (candidate?.index === chunk.index) parsed = candidate.payload;
		else {
			const stored = await source(projectDirectory, chunk.path);
			if (!chunk.sha256 || stored.sha256 !== chunk.sha256) throw new Error("saved planning chunk changed");
			parsed = JSON.parse(stored.content);
		}
		chapters.push(...parsed.chapters);
		for (const definition of parsed.foreshadowPlan) {
			if (definitions.has(definition.id) && !isDeepStrictEqual(definitions.get(definition.id), definition)) throw new Error("foreshadow definition changed between chunks");
			definitions.set(definition.id, definition);
		}
	}
	return { schemaVersion: "long-volume-chapter-batch-v2", batchId: task.taskId, volume: task.volume, chapterStart: task.chapterStart, chapterEnd: task.chapterEnd, binding: task.binding, chapters, foreshadowPlan: [...definitions.values()] };
}

export async function prepareLongVolumePlanningTask(options) {
	const runtime = resolveNovelRuntime(options);
	if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("volume planning task requires the long fusion profile");
	const root = runtime.project_directory;
	return withNovelProseProfileLock(root, async () => {
		if (options.taskId) {
			const task = JSON.parse(await readFile(taskPath(root, options.taskId), "utf8"));
			if (task.projectId !== runtime.project_id || task.schemaVersion !== "long-volume-planning-task-v1") throw new Error("invalid planning task");
			if (options.proseTargets !== undefined && json(options.proseTargets) !== json(task.binding.proseTargets)) throw new Error("planning prose targets changed; prepare a new task");
			await verifyLongPlanningBinding({ projectDirectory: root, binding: task.binding });
			const chunks = [];
			for (const chunk of task.chunks) {
				const stored = chunk.sha256 ? await source(root, chunk.path) : null;
				if (stored && stored.sha256 !== chunk.sha256) throw new Error("saved planning chunk changed");
				chunks.push({ ...chunk, completed: Boolean(stored), ...(stored ? { savedOutput: JSON.parse(stored.content) } : {}) });
			}
			const inputs = [];
			for (const path of task.binding.inputPaths) inputs.push(await source(root, path));
			return { ...task, chunks, inputs, resumed: true,
				batch: task.status === "complete_unapproved" ? await completedBatch(root, task) : null };
		}
		const captured = await captureLongPlanningBinding(options);
		const limit = options.outputTokenLimit ?? 20000, chars = options.estimatedChapterCharacters ?? 1000;
		if (!Number.isSafeInteger(limit) || limit < 2048 || !Number.isSafeInteger(chars) || chars < 600) throw new Error("invalid planning capacity estimate");
		const chunkSize = Math.floor((limit - 1024) / (chars * 2));
		if (chunkSize < 1) throw new Error("model output capacity cannot fit one full chapter plan; no content was truncated");
		const taskId = randomUUID(), chunks = [], preserved = new Set(captured.preserve.map(entry => entry.chapter));
		for (let start = options.chapterStart; start <= options.chapterEnd;) {
			if (preserved.has(start)) { start += 1; continue; }
			let end = start;
			while (end + 1 <= options.chapterEnd && end - start + 1 < chunkSize && !preserved.has(end + 1)) end += 1;
			chunks.push({ index: chunks.length + 1, chapterStart: start, chapterEnd: end, path: `state/long-volume-planning/${taskId}/chunk-${chunks.length + 1}.json`, sha256: null });
			start = end + 1;
		}
		const task = { schemaVersion: "long-volume-planning-task-v1", taskId, projectId: runtime.project_id, volume: options.volume, chapterStart: options.chapterStart, chapterEnd: options.chapterEnd, binding: captured.binding, preserve: captured.preserve, capacity: { outputTokenLimit: limit, estimatedChapterCharacters: chars, chunkSize, estimated: true }, status: "prepared", chunks };
		const path = taskPath(root, taskId);
		await mkdir(resolve(path, ".."), { recursive: true });
		await writeFile(path, json(task), { encoding: "utf8", flag: "wx", mode: 0o600 });
		return { ...task, inputs: captured.inputs };
	});
}

export async function saveLongPlanningChunk({ projectDirectory, projectId, taskId, chunkIndex, chapters, foreshadowPlan, validateChapter }) {
	return withNovelProseProfileLock(projectDirectory, async () => {
		const path = taskPath(projectDirectory, taskId), task = JSON.parse(await readFile(path, "utf8"));
		if (task.projectId !== projectId || task.schemaVersion !== "long-volume-planning-task-v1") throw new Error("invalid planning task");
		await verifyLongPlanningBinding({ projectDirectory, binding: task.binding });
		const chunk = task.chunks.find(item => item.index === chunkIndex);
		if (!chunk || !Array.isArray(chapters) || chapters.length !== chunk.chapterEnd - chunk.chapterStart + 1 || !Array.isArray(foreshadowPlan)) throw new Error("chunk does not cover its declared range");
		if (chunk.path !== `state/long-volume-planning/${taskId}/chunk-${chunkIndex}.json`) throw new Error("invalid planning chunk path");
		chapters = chapters.map(entry => ({ ...renderLongChapterSemantics(entry, task) }));
		const numbers = new Set();
		for (const entry of chapters) {
			if (entry.chapter < chunk.chapterStart || entry.chapter > chunk.chapterEnd || numbers.has(entry.chapter)) throw new Error("invalid planning chunk chapter range");
			numbers.add(entry.chapter);
			const outline = validateChapter(entry.content, { chapter: entry.chapter, volume: task.volume });
			if (!Number.isSafeInteger(entry.version) || entry.version < 1 || entry.sidecar?.schemaVersion !== "long-chapter-plan-sidecar-v2" || entry.sidecar.status !== "planned" || entry.sidecar.chapter !== entry.chapter) throw new Error("invalid chunk version or sidecar");
			const target = task.binding.proseTargets?.find(item => item.chapter === entry.chapter);
			if (!target && entry.sidecar.targetChars !== undefined) throw new Error("chapter prose target was not supplied in the prepared planning task");
			if (target) {
				if (entry.sidecar.targetChars !== undefined && entry.sidecar.targetChars !== target.targetChars) throw new Error("chapter prose target does not match the prepared planning task");
				entry.sidecar = { ...entry.sidecar, targetChars: target.targetChars };
			}
			if (outline.isVolumeFinal !== (entry.chapter === (task.binding.volumeChapterEnd ?? task.chapterEnd)) || (outline.isStoryFinal && !outline.isVolumeFinal)) throw new Error("chunk final markers must refer to the whole volume");
		}
		validateLongVolumeChapterBatch({ schemaVersion: "long-volume-chapter-batch-v2", batchId: taskId, volume: task.volume, chapterStart: chunk.chapterStart, chapterEnd: chunk.chapterEnd, binding: task.binding, chapters });
		validateLongForeshadowDefinitions(foreshadowPlan);
		const payload = { chapters, foreshadowPlan };
		let content = json(payload);
		if (chunk.sha256) {
			const stored = await source(projectDirectory, chunk.path);
			if (stored.sha256 !== chunk.sha256) throw new Error("saved planning chunk changed");
			if (!isDeepStrictEqual(JSON.parse(stored.content), payload)) throw new Error("completed planning chunk is immutable; prepare a new task");
			content = stored.content;
		}
		// Reject an invalid completed graph before freezing the submitted chunk.
		// A corrected final submission can reuse this task and all earlier bytes.
		if (task.chunks.every(item => item.index === chunkIndex || item.sha256)) {
			const candidate = await completedBatch(projectDirectory, task, { index: chunkIndex, payload });
			await verifyBoundBatch(projectDirectory, validateLongVolumeChapterBatch(candidate));
		}
		await mkdir(resolve(projectDirectory, chunk.path, ".."), { recursive: true });
		try { await writeFile(resolve(projectDirectory, chunk.path), content, { encoding: "utf8", flag: "wx", mode: 0o600 }); }
		catch (error) {
			if (error.code !== "EEXIST") throw error;
			const stored = await source(projectDirectory, chunk.path);
			if (!isDeepStrictEqual(JSON.parse(stored.content), payload)) throw error;
			content = stored.content;
		}
		chunk.sha256 = hash(content);
		task.status = task.chunks.every(item => item.sha256) ? "complete_unapproved" : "partial_unapproved";
		const temp = `${path}.${randomUUID()}.tmp`;
		await writeFile(temp, json(task), { encoding: "utf8", flag: "wx", mode: 0o600 });
		await rename(temp, path);
		if (task.status !== "complete_unapproved") return { status: task.status, taskId, completedChunks: task.chunks.filter(item => item.sha256).length, remainingChunks: task.chunks.filter(item => !item.sha256).map(item => item.index), batch: null };
		return { status: task.status, taskId, batch: await completedBatch(projectDirectory, task) };
	});
}
