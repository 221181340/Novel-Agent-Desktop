import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const DISALLOWED_NEW_TROPE_LAYERS = new Set([
	"world_entry",
	"identity_secret",
	"relationship_binding",
	"relationship_mode",
	"inciting_event",
	"setting_conflict",
	"character_identity",
]);
const IDENTITY_PROOF_TROPE_IDS = new Set(["UTS-016", "UTS-037"]);

function parseArguments(args) {
	const values = new Map();
	for (let index = 0; index < args.length; index += 2) {
		const key = args[index];
		const value = args[index + 1];
		if (!key?.startsWith("--") || value === undefined) throw new Error(`Invalid argument near ${key ?? "<end>"}`);
		values.set(key.slice(2), value);
	}
	return values;
}

function splitIds(value) {
	return [...new Set((value ?? "").split(",").map((item) => item.trim()).filter(Boolean))];
}

function loadJsonl(filePath, label) {
	return fs
		.readFileSync(filePath, "utf8")
		.split(/\r?\n/)
		.filter(Boolean)
		.map((line, index) => {
			try {
				return JSON.parse(line);
			} catch (error) {
				throw new Error(`Invalid ${label} JSON at line ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
			}
		});
}

function catalog(records) {
	return new Map(records.map((record) => [record.id, record]));
}

function validateIds(ids, records, label) {
	const missing = ids.filter((id) => !records.has(id));
	if (missing.length > 0) throw new Error(`Unknown ${label} IDs: ${missing.join(",")}`);
}

function hashSeed(value) {
	let hash = 2166136261;
	for (const character of value) {
		hash ^= character.codePointAt(0);
		hash = Math.imul(hash, 16777619);
	}
	return hash >>> 0;
}

function createRandom(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let value = state;
		value = Math.imul(value ^ (value >>> 15), value | 1);
		value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
		return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
	};
}

function sample(values, count, random) {
	const shuffled = [...values];
	for (let index = shuffled.length - 1; index > 0; index -= 1) {
		const target = Math.floor(random() * (index + 1));
		[shuffled[index], shuffled[target]] = [shuffled[target], shuffled[index]];
	}
	return shuffled.slice(0, Math.min(count, shuffled.length));
}

function parseCount(value, fallback, label) {
	const count = value === undefined ? fallback : Number.parseInt(value, 10);
	if (!Number.isInteger(count) || count < 0) throw new Error(`${label} must be a non-negative integer`);
	return count;
}

function sampleTropeFamilies(ids, count, random, records) {
	const byFamily = new Map();
	for (const id of [...ids].sort()) {
		const record = records.get(id);
		const familyId = record.family_id ?? id;
		const members = byFamily.get(familyId) ?? [];
		members.push(id);
		byFamily.set(familyId, members);
	}
	return sample([...byFamily.keys()].sort(), count, random).map((familyId) => {
		const members = byFamily.get(familyId);
		return members[Math.floor(random() * members.length)];
	});
}

try {
	const args = parseArguments(process.argv.slice(2));
	const seed = args.get("seed");
	const volumeId = args.get("volume-id");
	if (!seed) throw new Error("--seed is required");
	if (!volumeId) throw new Error("--volume-id is required");

	const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
	const references = path.resolve(scriptDirectory, "../references");
	const innovationReferences = path.resolve(scriptDirectory, "../../novel-story-innovation/references");
	const eventFunctions = catalog(loadJsonl(path.join(references, "volume-drama-event-functions.jsonl"), "event function"));
	const tropeRecords = catalog(loadJsonl(path.join(innovationReferences, "user-trope-source.jsonl"), "trope"));
	const atomRecords = catalog(loadJsonl(path.join(innovationReferences, "drama-atoms.jsonl"), "atom"));
	const mutationRecords = catalog(loadJsonl(path.join(innovationReferences, "mutation-operators.jsonl"), "mutation"));
	const relationshipRecords = catalog(loadJsonl(path.join(references, "volume-story-relationship-chain-index.jsonl"), "relationship index"));
	const emotionRecords = catalog(loadJsonl(path.join(references, "volume-emotion-chain-index.jsonl"), "emotion index"));

	const eventFunctionIds = splitIds(args.get("event-function-ids"));
	const tropeIds = splitIds(args.get("trope-ids"));
	const atomIds = splitIds(args.get("atom-ids"));
	const mutationIds = splitIds(args.get("mutation-ids"));
	const relationshipIds = splitIds(args.get("relationship-ids"));
	const emotionIds = splitIds(args.get("emotion-ids"));
	if (eventFunctionIds.length === 0) throw new Error("--event-function-ids must contain compatible IDs");
	if (atomIds.length === 0) throw new Error("--atom-ids must contain compatible IDs");
	if (relationshipIds.length === 0) throw new Error("--relationship-ids must contain compatible IDs");
	if (emotionIds.length === 0) throw new Error("--emotion-ids must contain compatible IDs");

	validateIds(eventFunctionIds, eventFunctions, "event function");
	validateIds(tropeIds, tropeRecords, "trope");
	validateIds(atomIds, atomRecords, "atom");
	validateIds(mutationIds, mutationRecords, "mutation");
	validateIds(relationshipIds, relationshipRecords, "relationship");
	validateIds(emotionIds, emotionRecords, "emotion");

	for (const id of tropeIds) {
		const trope = tropeRecords.get(id);
		if (DISALLOWED_NEW_TROPE_LAYERS.has(trope.primary_layer) || IDENTITY_PROOF_TROPE_IDS.has(id)) {
			throw new Error(`Volume innovation cannot introduce whole-book trope ${id} (${trope.raw_name})`);
		}
	}

	const effectiveSeed = `${seed}:volume-innovation:${volumeId}`;
	const random = createRandom(hashSeed(effectiveSeed));
	const sampledTropeIds = sampleTropeFamilies(
		tropeIds,
		parseCount(args.get("trope-count"), 2, "trope-count"),
		random,
		tropeRecords,
	);
	process.stdout.write(
		`${JSON.stringify(
			{
				seed,
				volume_id: volumeId,
				effective_seed: effectiveSeed,
				event_functions: sample([...eventFunctionIds].sort(), parseCount(args.get("event-function-count"), 3, "event-function-count"), random).map((id) => eventFunctions.get(id)),
				tropes: sampledTropeIds.map((id) => tropeRecords.get(id)),
				drama_atoms: sample([...atomIds].sort(), parseCount(args.get("atom-count"), 3, "atom-count"), random).map((id) => atomRecords.get(id)),
				mutation_operators: sample([...mutationIds].sort(), parseCount(args.get("mutation-count"), 2, "mutation-count"), random).map((id) => mutationRecords.get(id)),
				relationship_candidates: sample([...relationshipIds].sort(), parseCount(args.get("relationship-count"), 4, "relationship-count"), random).map((id) => relationshipRecords.get(id)),
				emotion_candidates: sample([...emotionIds].sort(), parseCount(args.get("emotion-count"), 6, "emotion-count"), random).map((id) => emotionRecords.get(id)),
			},
			null,
			2,
		)}\n`,
	);
} catch (error) {
	process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
}
