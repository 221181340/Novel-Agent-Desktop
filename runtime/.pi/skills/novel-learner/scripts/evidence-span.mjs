import { EVIDENCE_SCOPES } from "./constants.mjs";

function uniqueTexts(values) {
	return [...new Set((values ?? []).filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

function sceneKey(chapterNumber, sceneNumber) {
	return `${Number(chapterNumber)}:${Number(sceneNumber)}`;
}

function sceneParts(value) {
	const match = String(value ?? "").match(/^CH0*(\d+)-S(?:C)?0*(\d+)$/iu);
	return match ? { chapterNumber: Number(match[1]), sceneNumber: Number(match[2]) } : null;
}

export function canonicalSceneId(chapterId, sceneId) {
	const full = sceneParts(sceneId);
	if (full) {
		return `${chapterIdFromNumber(full.chapterNumber, [chapterId], chapterId)}-S${String(full.sceneNumber).padStart(2, "0")}`;
	}
	const relative = String(sceneId ?? "").match(/^S(?:C)?0*(\d+)$/iu);
	if (!relative || !chapterId) return String(sceneId ?? "");
	return `${chapterId}-S${String(Number(relative[1])).padStart(2, "0")}`;
}

function chapterIdFromNumber(chapterNumber, knownChapterIds, fallbackChapterId) {
	const known = knownChapterIds.find((chapterId) => Number(String(chapterId).match(/\d+/u)?.[0]) === chapterNumber);
	if (known) return known;
	const width = String(fallbackChapterId ?? "").match(/CH(\d+)/iu)?.[1].length ?? 4;
	return `CH${String(chapterNumber).padStart(width, "0")}`;
}

function referencesFromText(value, defaultChapterId, knownChapterIds, knownSceneByKey, allowRelative = true) {
	const text = String(value ?? "");
	const references = [];
	let currentChapterNumber = Number(String(defaultChapterId ?? "").match(/\d+/u)?.[0]);
	const matches = [...text.matchAll(/(?:CH0*(\d+)-)?S(?:C)?0*(\d+)/giu)];
	for (const match of matches) {
		if (!allowRelative && !match[1]) continue;
		if (match[1]) currentChapterNumber = Number(match[1]);
		if (!Number.isFinite(currentChapterNumber)) continue;
		references.push({
			chapterNumber: currentChapterNumber,
			sceneNumber: Number(match[2]),
			index: match.index ?? 0,
			length: match[0].length,
		});
	}
	const expanded = [];
	for (let index = 0; index < references.length; index += 1) {
		const current = references[index];
		expanded.push(current);
		const next = references[index + 1];
		if (!next || next.chapterNumber !== current.chapterNumber || next.sceneNumber <= current.sceneNumber + 1) continue;
		const separator = text.slice(current.index + current.length, next.index);
		if (!/(?:至|到|~|～|—|–|-)/u.test(separator)) continue;
		for (let sceneNumber = current.sceneNumber + 1; sceneNumber < next.sceneNumber; sceneNumber += 1) {
			expanded.push({ chapterNumber: current.chapterNumber, sceneNumber });
		}
	}
	return expanded.map(({ chapterNumber, sceneNumber }) =>
		knownSceneByKey.get(sceneKey(chapterNumber, sceneNumber))
		?? `${chapterIdFromNumber(chapterNumber, knownChapterIds, defaultChapterId)}-S${String(sceneNumber).padStart(2, "0")}`);
}

function chapterReferencesFromText(value, knownChapterIds, fallbackChapterId) {
	const text = String(value ?? "");
	const matches = [...text.matchAll(/CH0*(\d+)/giu)].map((match) => ({
		chapterNumber: Number(match[1]),
		index: match.index ?? 0,
		length: match[0].length,
	}));
	const expanded = [];
	for (let index = 0; index < matches.length; index += 1) {
		const current = matches[index];
		expanded.push(current.chapterNumber);
		const next = matches[index + 1];
		if (!next || next.chapterNumber <= current.chapterNumber + 1) continue;
		const separator = text.slice(current.index + current.length, next.index);
		if (!/(?:至|到|~|～|—|–|-)/u.test(separator)) continue;
		for (let chapterNumber = current.chapterNumber + 1; chapterNumber < next.chapterNumber; chapterNumber += 1) {
			expanded.push(chapterNumber);
		}
	}
	return uniqueTexts(expanded.map((chapterNumber) =>
		chapterIdFromNumber(chapterNumber, knownChapterIds, fallbackChapterId)));
}

export function normalizeEvidenceSpan(record, {
	knownChapterIds = [],
	knownSceneIds = [],
} = {}) {
	const chapterIds = uniqueTexts(knownChapterIds);
	const sceneIds = uniqueTexts(knownSceneIds);
	const knownSceneByKey = new Map();
	for (const sceneId of sceneIds) {
		const parts = sceneParts(sceneId);
		if (parts) knownSceneByKey.set(sceneKey(parts.chapterNumber, parts.sceneNumber), sceneId);
	}
	const explicitSceneValues = record.scene_ids?.length ? record.scene_ids : [record.scene_id];
	const resolvedSceneIds = uniqueTexts([
		...explicitSceneValues.flatMap((value) => referencesFromText(value, record.chapter_id, chapterIds, knownSceneByKey)),
		...(record.evidence_locations ?? []).flatMap((value) => referencesFromText(value, record.chapter_id, chapterIds, knownSceneByKey, false)),
	]);
	const referencedChapterIds = uniqueTexts([
		...(record.chapter_ids ?? []).flatMap((value) => chapterReferencesFromText(value, chapterIds, record.chapter_id)),
		...chapterReferencesFromText(record.chapter_id, chapterIds, record.chapter_id),
		...resolvedSceneIds.map((sceneId) => sceneId.match(/^(CH\d+)/iu)?.[1]),
		...(record.evidence_locations ?? []).flatMap((value) =>
			chapterReferencesFromText(value, chapterIds, record.chapter_id)),
	]);
	const anchoredScene = referencesFromText(
		record.anchor_scene_id ?? record.scene_id,
		record.chapter_id,
		chapterIds,
		knownSceneByKey,
	)[0];
	const anchorSceneId = anchoredScene && resolvedSceneIds.includes(anchoredScene)
		? anchoredScene
		: resolvedSceneIds[0] ?? "chapter_level";
	const evidenceScope = referencedChapterIds.length > 1
		? "cross_chapter"
		: resolvedSceneIds.length > 1
			? "multi_scene"
			: resolvedSceneIds.length === 1
				? "single_scene"
				: "chapter";
	return {
		...record,
		chapter_id: referencedChapterIds[0] ?? record.chapter_id,
		scene_id: anchorSceneId,
		evidence_scope: evidenceScope,
		chapter_ids: referencedChapterIds,
		scene_ids: resolvedSceneIds,
		anchor_scene_id: anchorSceneId,
	};
}

export function validateEvidenceSpan(record, {
	knownChapterIds = undefined,
	knownSceneIds = undefined,
} = {}) {
	if (!EVIDENCE_SCOPES.includes(record.evidence_scope)) throw new Error(`invalid evidence_scope: ${record.evidence_scope}`);
	if (!Array.isArray(record.chapter_ids) || record.chapter_ids.length === 0) throw new Error("evidence span requires chapter_ids");
	if (!Array.isArray(record.scene_ids)) throw new Error("evidence span requires scene_ids");
	if (new Set(record.chapter_ids).size !== record.chapter_ids.length) throw new Error("evidence span chapter_ids contain duplicates");
	if (new Set(record.scene_ids).size !== record.scene_ids.length) throw new Error("evidence span scene_ids contain duplicates");
	if (record.scene_id !== record.anchor_scene_id) throw new Error("scene_id must equal anchor_scene_id");
	if (record.evidence_scope === "single_scene" && (record.chapter_ids.length !== 1 || record.scene_ids.length !== 1)) throw new Error("single_scene evidence requires one chapter and one scene");
	if (record.evidence_scope === "multi_scene" && (record.chapter_ids.length !== 1 || record.scene_ids.length < 2)) throw new Error("multi_scene evidence requires multiple scenes in one chapter");
	if (record.evidence_scope === "chapter" && (record.chapter_ids.length !== 1 || record.scene_ids.length !== 0 || record.anchor_scene_id !== "chapter_level")) throw new Error("chapter evidence cannot claim scene IDs");
	if (record.evidence_scope === "cross_chapter" && record.chapter_ids.length < 2) throw new Error("cross_chapter evidence requires multiple chapters");
	if (record.scene_ids.length > 0 && !record.scene_ids.includes(record.anchor_scene_id)) throw new Error("anchor_scene_id must be included in scene_ids");
	if (knownChapterIds) {
		const known = new Set(knownChapterIds);
		const missing = record.chapter_ids.filter((chapterId) => !known.has(chapterId));
		if (missing.length > 0) throw new Error(`evidence span references unknown chapters: ${missing.join(", ")}`);
	}
	if (knownSceneIds) {
		const known = new Set(knownSceneIds);
		const missing = record.scene_ids.filter((sceneId) => !known.has(sceneId));
		if (missing.length > 0) throw new Error(`evidence span references unknown scenes: ${missing.join(", ")}`);
	}
	return record;
}
