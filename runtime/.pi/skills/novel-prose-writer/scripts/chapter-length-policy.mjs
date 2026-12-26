import fs from "node:fs";
import process from "node:process";

export const STRENGTHENING_ORDER = Object.freeze([
	"plot_event_or_action",
	"complete_conflict_round",
	"emotional_process_or_aftermath",
	"information_foreshadowing_or_hook_setup",
	"limited_natural_transition_action_or_reaction",
]);

function roundToNearest(value, unit) {
	return Math.round(value / unit) * unit;
}

export function createLengthPolicy(targetCharacters) {
	if (!Number.isFinite(targetCharacters) || targetCharacters <= 0) throw new Error("targetCharacters must be a positive number");
	const target = Math.round(targetCharacters);
	return {
		target_characters: target,
		strengthening_threshold: roundToNearest(target * 0.9, 50),
		ideal_minimum: roundToNearest(target * 0.93, 50),
		ideal_maximum: roundToNearest(target * 1.13, 50),
		strengthening_order: [...STRENGTHENING_ORDER],
	};
}

export function countReaderCharacters(text) {
	return Array.from(text
		.replace(/^\uFEFF/u, "")
		.split(/\r?\n/u)
		.filter((line) => !/^\s*#\s+/u.test(line))
		.join("")
		.replace(/\s/gu, ""))
		.length;
}

export function assessChapterLength(text, targetCharacters) {
	const policy = createLengthPolicy(targetCharacters);
	const actual = countReaderCharacters(text);
	const status = actual < policy.strengthening_threshold
		? "strengthen_content"
		: actual < policy.ideal_minimum
			? "acceptable_low"
			: actual <= policy.ideal_maximum
				? "ideal_range"
				: "above_ideal";
	return { ...policy, actual_characters: actual, status };
}

function parseCli(args) {
	const values = new Map();
	for (let index = 0; index < args.length; index += 2) {
		const key = args[index];
		const value = args[index + 1];
		if (!key?.startsWith("--") || value === undefined) throw new Error(`Invalid argument near ${key ?? "<end>"}`);
		values.set(key.slice(2), value);
	}
	const file = values.get("file");
	const target = Number(values.get("target"));
	if (!file) throw new Error("--file is required");
	if (!Number.isFinite(target) || target <= 0) throw new Error("--target must be a positive number");
	return { file, target };
}

if (process.argv[1]?.endsWith("chapter-length-policy.mjs")) {
	try {
		const { file, target } = parseCli(process.argv.slice(2));
		process.stdout.write(`${JSON.stringify(assessChapterLength(fs.readFileSync(file, "utf8"), target), null, 2)}\n`);
	} catch (error) {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}
