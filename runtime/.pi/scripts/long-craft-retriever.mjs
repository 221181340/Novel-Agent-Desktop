import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { assertNovelResourceAllowed } from "./novel-domain-router.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const selectionCache = new Map();
const terms = (text) => {
	const parts = String(text ?? "").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	return [...new Set(parts.flatMap((part) => /\p{Script=Han}/u.test(part) ? [...part].slice(0, -1).map((_, i) => [...part].slice(i, i + 2).join("")) : [part]))];
};

function within(root, candidate) {
	const rel = relative(root, candidate);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function matchesLongCraftContext(filter, context = {}) {
	if (!filter) return false;
	return ["genres", "povs", "relationships"].every(field => Array.isArray(filter[field]) && filter[field].length
		&& (filter[field].includes("*") || (Array.isArray(context[field]) && context[field].some(value => filter[field].includes(value)))))
		&& !(filter.contentTags ?? []).some(tag => (context.excludedContent ?? []).includes(tag));
}

export async function retrieveLongCraftEvidence(options) {
	const runtime = assertNovelResourceAllowed({ ...options, resourceId: "knowledge:long-adapted-craft" });
	if (runtime.story_mode !== "long") throw new Error("long craft evidence requires a long project");
	const root = await realpath(options.workspaceRoot);
	const pointerPath = resolve(root, "novel-domains/long-form/learning/active-learning-index.json");
	let pointer;
	try {
		if (!within(root, await realpath(pointerPath))) throw new Error("long learning pointer escapes workspace");
		pointer = JSON.parse(await readFile(pointerPath, "utf8"));
	}
	catch (error) { if (error.code === "ENOENT") return { evidence: [], resources: [], reason: "index-unavailable" }; throw error; }
	if (pointer?.schemaVersion !== "long-learning-active-pointer-v1" || pointer.runtimeDomain !== "long") throw new Error("invalid long learning active pointer");
	if (!/^[A-Za-z0-9.-]+$/u.test(pointer.releaseId) || pointer.releaseId === "." || pointer.releaseId === "..") throw new Error("invalid long learning release id");
	const releaseId = runtime.long_configuration?.learningRelease ?? pointer.releaseId;
	if (!/^[A-Za-z0-9.-]+$/u.test(releaseId) || [".", ".."].includes(releaseId)) throw new Error("invalid pinned long learning release");
	const expectedManifestHash = runtime.long_configuration?.learningManifestSha256 ?? (releaseId === pointer.releaseId ? pointer.manifestSha256 : null);
	if (!expectedManifestHash) throw new Error("pinned learning release has no manifest hash; explicitly bind the reviewed release first");
	const domainRoot = await realpath(resolve(root, "novel-domains/long-form/learning"));
	if (!within(root, domainRoot)) throw new Error("long learning domain escapes workspace");
	const releaseRoot = await realpath(resolve(domainRoot, "releases", releaseId));
	if (!within(domainRoot, releaseRoot)) throw new Error("long learning release escapes domain");
	const manifestPath = resolve(releaseRoot, "manifest.json");
	if (!within(releaseRoot, await realpath(manifestPath))) throw new Error("long learning manifest escapes release");
	const manifestText = await readFile(manifestPath, "utf8");
	if (hash(manifestText) !== expectedManifestHash) throw new Error("long learning release manifest changed");
	const manifest = JSON.parse(manifestText);
	if (manifest.schemaVersion !== "long-learning-release-v1" || manifest.status !== "active" || manifest.runtimeDomain !== "long" || !["short", "long", "mixed"].includes(manifest.originDomain)) throw new Error("invalid long learning release");
	const resources = [...(runtime.long_configuration?.learningManifestSha256 ? [] : [{ path: relative(root, pointerPath).replaceAll("\\", "/"), sha256: hash(await readFile(pointerPath, "utf8")) }]), { path: relative(root, manifestPath).replaceAll("\\", "/"), sha256: hash(manifestText) }];
	const cardPath = resolve(releaseRoot, "evidence-cards.jsonl");
	const indexPath = resolve(releaseRoot, "craft-index.jsonl");
	for (const path of [cardPath, indexPath]) if (!within(releaseRoot, await realpath(path))) throw new Error("long learning asset escapes release");
	const [cardsText, indexText] = await Promise.all([readFile(cardPath, "utf8"), readFile(indexPath, "utf8")]);
	for (const [path, content] of [[cardPath, cardsText], [indexPath, indexText]]) {
		const rel = relative(root, path).replaceAll("\\", "/");
		if (!within(root, path) || manifest.files?.[path.split(/[\\/]/u).at(-1)]?.sha256 !== hash(content)) throw new Error(`long learning release file changed: ${rel}`);
		resources.push({ path: rel, sha256: hash(content) });
	}
	const cards = cardsText.split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line));
	let context = options.compatibility;
	if (runtime.project_directory) {
		const briefPath = resolve(runtime.project_directory, "planning/creation-brief.json");
		try {
			if (!within(await realpath(runtime.project_directory), await realpath(briefPath))) throw new Error("learning context escapes project");
			const briefText = await readFile(briefPath, "utf8"), brief = JSON.parse(briefText);
			if (brief.status === "confirmed" && brief.project_id === runtime.project_id && brief.requirements?.learning_context) {
				const confirmed = brief.requirements.learning_context;
				context = { ...confirmed, excludedContent: [...new Set([...(confirmed.excludedContent ?? []), ...(context?.excludedContent ?? [])])] };
				resources.push({ path: relative(root, briefPath).replaceAll("\\", "/"), sha256: hash(briefText) });
			}
		} catch (error) { if (error.code !== "ENOENT") throw error; }
	}
	context ??= {};
	const allowedStages = new Set(options.stage ? [options.stage] : ["prose", "revision"]);
	const needs = terms([...(options.expressionNeeds ?? []), options.currentScope ?? "", options.genre ?? ""].join(" "));
	const scope = [options.currentScope ?? "", ...(options.expressionNeeds ?? [])].join(" ");
	// Validate release bytes before using a cache. A changed or corrupt release
	// cannot be hidden by an earlier successful lookup, including a negative hit.
	const cacheKey = hash(JSON.stringify({ root, project: runtime.project_id, resources, context, stage: [...allowedStages],
		needs, scope, scale: options.scale, limit: options.limit, maxCharacters: options.maxCharacters }));
	const cached = selectionCache.get(cacheKey);
	if (cached) return { ...structuredClone(cached), diagnostics: { ...cached.diagnostics, cacheHit: true } };
	const ranked = cards.filter((card) => card.runtimeDomain === "long" && card.transferEligibility === "approved"
		&& Array.isArray(card.stage) && card.stage.some((stage) => allowedStages.has(stage)) && (options.scale === undefined || card.scale === options.scale)
		&& (!card.compatibility || matchesLongCraftContext(card.compatibility, context))
		&& (!card.requiredSignals?.length || card.requiredSignals.some(signal => scope.includes(signal)))
		&& (!card.excludedSignals?.length || !card.excludedSignals.some(signal => scope.includes(signal))))
		.map((card) => ({ card, score: terms([card.observation, card.applicableWhen, ...(card.tags ?? []), ...(card.problems ?? [])].join(" ")).filter((term) => needs.includes(term)).length }))
		.filter((item) => needs.length === 0 || item.score > 0)
		.sort((left, right) => right.score - left.score || left.card.assetId.localeCompare(right.card.assetId));
	const evidence = [];
	let characters = 0, budgetSkipped = 0;
	for (const { card } of ranked) {
		if (evidence.length >= Math.min(options.limit ?? 8, 8)) break;
		const expressionAllowed = options.expressionNeeds?.length && matchesLongCraftContext(card.expressionCompatibility, context);
		const selectedCard = { ...card, expressionSpanRef: expressionAllowed ? card.expressionSpanRef : null };
		const content = { assetId: card.assetId, sourceWorkId: card.sourceWorkId, observation: card.observation, applicableWhen: card.applicableWhen, concreteCase: card.concreteCase ?? null, boundary: card.doNotTransfer ?? [], ...(selectedCard.expressionSpanRef ? { expressionReference: selectedCard.expressionSpanRef } : {}) };
		const size = [...JSON.stringify(content)].length;
		if (characters + size > (options.maxCharacters ?? 10000)) { budgetSkipped += 1; continue; }
		characters += size;
		evidence.push({ evidenceId: card.assetId, content: JSON.stringify(content), source: { path: relative(root, cardPath).replaceAll("\\", "/"), sha256: hash(JSON.stringify(card)) }, card: selectedCard });
	}
	const result = { evidence, resources, releaseId, reason: evidence.length ? "selected" : "noRelevantEvidence",
		diagnostics: { cacheHit: false, releaseId, availableCards: cards.length, eligibleRankedCards: ranked.length,
			filteredOrUnmatchedCards: cards.length - ranked.length, budgetSkipped, selectedCards: evidence.length,
			selectedCharacters: characters, reason: evidence.length ? "selected" : ranked.length ? "budget-or-limit" : "no-compatible-relevant-card" } };
	if (selectionCache.size >= 128) selectionCache.delete(selectionCache.keys().next().value);
	selectionCache.set(cacheKey, structuredClone(result));
	return result;
}
