import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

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
	const stageId = args.get("stage-id");
	if (!seed) throw new Error("--seed is required");
	if (!stageId) throw new Error("--stage-id is required");

	const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
	const innovationReferences = path.resolve(scriptDirectory, "../../novel-story-innovation/references");
	const tropeRecords = catalog(loadJsonl(path.join(innovationReferences, "user-trope-source.jsonl"), "trope"));
	const atomRecords = catalog(loadJsonl(path.join(innovationReferences, "drama-atoms.jsonl"), "atom"));
	const mutationRecords = catalog(loadJsonl(path.join(innovationReferences, "mutation-operators.jsonl"), "mutation"));

	const tropeIds = splitIds(args.get("trope-ids"));
	const atomIds = splitIds(args.get("atom-ids"));
	const mutationIds = splitIds(args.get("mutation-ids"));
	if (atomIds.length === 0) throw new Error("--atom-ids must contain at least one compatible drama atom ID");
	validateIds(tropeIds, tropeRecords, "trope");
	validateIds(atomIds, atomRecords, "atom");
	validateIds(mutationIds, mutationRecords, "mutation");
	const excludedTropeIds = tropeIds.filter((id) => tropeRecords.get(id).primary_layer === "world_entry");
	const stageTropeIds = tropeIds.filter((id) => tropeRecords.get(id).primary_layer !== "world_entry");
	const requestedTropeCount = parseCount(args.get("trope-count"), 2, "trope-count");

	const effectiveSeed = `${seed}:outline-stage:${stageId}`;
	const random = createRandom(hashSeed(effectiveSeed));
	const selectedTropeIds = sampleTropeFamilies(
		stageTropeIds,
		requestedTropeCount,
		random,
		tropeRecords,
	);
	const selectedAtomIds = sample(
		[...atomIds].sort(),
		parseCount(args.get("atom-count"), 3, "atom-count"),
		random,
	);
	const selectedMutationIds = sample(
		[...mutationIds].sort(),
		parseCount(args.get("mutation-count"), 2, "mutation-count"),
		random,
	);

	process.stdout.write(
		`${JSON.stringify(
			{
				seed,
				stage_id: stageId,
				effective_seed: effectiveSeed,
				excluded_tropes: excludedTropeIds.map((id) => ({
					id,
					primary_layer: tropeRecords.get(id).primary_layer,
					reason: "world_entry_not_allowed_for_stage_innovation",
				})),
				trope_sampling: {
					requested_count: requestedTropeCount,
					eligible_count: stageTropeIds.length,
					selected_count: selectedTropeIds.length,
					reduced: selectedTropeIds.length < requestedTropeCount,
				},
				tropes: selectedTropeIds.map((id) => tropeRecords.get(id)),
				drama_atoms: selectedAtomIds.map((id) => atomRecords.get(id)),
				mutation_operators: selectedMutationIds.map((id) => mutationRecords.get(id)),
			},
			null,
			2,
		)}\n`,
	);
} catch (error) {
	process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
}
