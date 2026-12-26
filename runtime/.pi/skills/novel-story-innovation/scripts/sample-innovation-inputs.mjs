import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ALLOWED_ARGUMENTS = new Set([
	"seed",
	"candidate-id",
	"trope-ids",
	"atom-ids",
	"trope-count",
	"atom-count",
	"trope-categories",
	"weak-dimensions",
	"raw-requirements-json",
	"trope-source",
	"atom-source",
]);

export const TROPE_CATEGORIES = Object.freeze(["setting", "character", "plot", "emotion", "payoff"]);
const TROPE_CATEGORY_SET = new Set(TROPE_CATEGORIES);
export const WEAK_DIMENSION_CATEGORY = Object.freeze({
	character: "character",
	plot_engine: "plot",
	payoff: "payoff",
	emotion: "emotion",
	setting: "setting",
});

function parseArguments(args) {
	const values = new Map();
	for (let index = 0; index < args.length; index += 2) {
		const key = args[index];
		const value = args[index + 1];
		if (!key?.startsWith("--") || value === undefined) throw new Error(`Invalid argument near ${key ?? "<end>"}`);
		const name = key.slice(2);
		if (!ALLOWED_ARGUMENTS.has(name)) throw new Error(`Unsupported argument: --${name}`);
		values.set(name, value);
	}
	return values;
}

function splitIds(value) {
	return [...new Set((value ?? "").split(",").map((item) => item.trim()).filter(Boolean))];
}

function validateNamedValues(values, allowed, label) {
	const invalid = values.filter((value) => !allowed.has(value));
	if (invalid.length > 0) throw new Error(`Unknown ${label}: ${invalid.join(",")}`);
}

export function categoriesForWeakDimensions(dimensions) {
	validateNamedValues(dimensions, new Set(Object.keys(WEAK_DIMENSION_CATEGORY)), "weak dimensions");
	return [...new Set(dimensions.map((dimension) => WEAK_DIMENSION_CATEGORY[dimension]))];
}

export function filterTropeRecordsByCategories(records, categories) {
	validateNamedValues(categories, TROPE_CATEGORY_SET, "trope categories");
	if (categories.length === 0) return records;
	return records.filter((record) => Array.isArray(record.categories) && record.categories.some((category) => categories.includes(category)));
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

function sample(ids, count, random) {
	const shuffled = [...ids].sort();
	for (let index = shuffled.length - 1; index > 0; index -= 1) {
		const target = Math.floor(random() * (index + 1));
		[shuffled[index], shuffled[target]] = [shuffled[target], shuffled[index]];
	}
	return shuffled.slice(0, Math.min(count, shuffled.length));
}

function loadJsonLines(filePath, label) {
	return fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean).map((line, index) => {
		try {
			return JSON.parse(line);
		} catch (error) {
			throw new Error(`Invalid ${label} JSON at line ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
		}
	});
}

function parseCount(value, fallback, label) {
	const parsed = value === undefined ? fallback : Number.parseInt(value, 10);
	if (!Number.isInteger(parsed) || parsed < 0 || parsed > 1) throw new Error(`${label} must be 0 or 1`);
	return parsed;
}

function validateIds(ids, catalog, label) {
	const missing = ids.filter((id) => !catalog.has(id));
	if (missing.length > 0) throw new Error(`Unknown ${label} IDs: ${missing.join(",")}`);
}

function parseRawRequirements(value) {
	if (value === undefined) return [];
	const parsed = JSON.parse(value);
	if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string" || !item.trim())) {
		throw new Error("--raw-requirements-json must be a JSON array of non-empty strings");
	}
	return parsed;
}

export function findExactP1Matches(rawRequirements, records) {
	const byRawName = new Map(records.map((record) => [record.raw_name, record.id]));
	return rawRequirements.flatMap((rawRequirement) => {
		const matchedId = byRawName.get(rawRequirement);
		return matchedId
			? [{ raw_requirement: rawRequirement, matched_p1: matchedId, match_type: "exact" }]
			: [];
	});
}

export function runSampler(argv) {
	const args = parseArguments(argv);
	const seed = args.get("seed");
	const candidateId = args.get("candidate-id");
	if (!seed) throw new Error("--seed is required");
	if (!candidateId) throw new Error("--candidate-id is required");

	const tropeIds = splitIds(args.get("trope-ids"));
	const atomIds = splitIds(args.get("atom-ids"));
	const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
	const tropeSource = args.get("trope-source") ?? path.resolve(scriptDirectory, "../references/user-trope-source.jsonl");
	const atomSource = args.get("atom-source") ?? path.resolve(scriptDirectory, "../references/drama-atoms.jsonl");
	const tropeRecords = loadJsonLines(tropeSource, "P1 trope");
	const atomRecords = loadJsonLines(atomSource, "drama atom");
	validateIds(tropeIds, new Map(tropeRecords.map((record) => [record.id, record])), "P1 trope");
	validateIds(atomIds, new Map(atomRecords.map((record) => [record.id, record])), "drama atom");
	const requestedCategories = splitIds(args.get("trope-categories"));
	validateNamedValues(requestedCategories, TROPE_CATEGORY_SET, "trope categories");
	const weakDimensions = splitIds(args.get("weak-dimensions"));
	const effectiveCategories = [...new Set([...requestedCategories, ...categoriesForWeakDimensions(weakDimensions)])];
	const categoryCompatibleRecords = filterTropeRecordsByCategories(tropeRecords, effectiveCategories);
	const categoryCompatibleIds = new Set(categoryCompatibleRecords.map((record) => record.id));
	const eligibleTropeIds = tropeIds.length > 0
		? tropeIds.filter((id) => effectiveCategories.length === 0 || categoryCompatibleIds.has(id))
		: effectiveCategories.length > 0
			? categoryCompatibleRecords.map((record) => record.id)
			: [];
	const tropeCount = parseCount(args.get("trope-count"), eligibleTropeIds.length > 0 ? 1 : 0, "trope-count");
	const atomCount = parseCount(args.get("atom-count"), atomIds.length > 0 ? 1 : 0, "atom-count");

	const candidateSeed = `${seed}:${candidateId}`;
	const random = createRandom(hashSeed(candidateSeed));
	return {
		seed,
		candidate_id: candidateId,
		candidate_seed: candidateSeed,
		weak_dimensions: weakDimensions,
		requested_trope_categories: requestedCategories,
		effective_trope_categories: effectiveCategories,
		eligible_trope_ids: [...eligibleTropeIds].sort(),
		sampled_trope_ids: sample(eligibleTropeIds, tropeCount, random),
		sampled_atom_ids: sample(atomIds, atomCount, random),
		exact_p1_annotations: findExactP1Matches(parseRawRequirements(args.get("raw-requirements-json")), tropeRecords),
		source_fingerprints: [
			{ source: path.basename(tropeSource), sha256: createHash("sha256").update(fs.readFileSync(tropeSource)).digest("hex") },
			{ source: path.basename(atomSource), sha256: createHash("sha256").update(fs.readFileSync(atomSource)).digest("hex") },
		],
	};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		process.stdout.write(`${JSON.stringify(runSampler(process.argv.slice(2)), null, 2)}\n`);
	} catch (error) {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}
