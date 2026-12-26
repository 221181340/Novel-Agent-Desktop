import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { assertNovelResourceAllowed } from "./novel-domain-router.mjs";

const execute = promisify(execFile);
export const NOVEL_WORKFLOW_HELPERS = {
	resolve_story_brief: {
		script: ".pi/scripts/resolve-story-brief.mjs", resource: "artifact-contract:long-v1",
		parameters: ["specified", "consumer"],
	},
	story_innovation: {
		script: ".pi/skills/novel-story-innovation/scripts/sample-innovation-inputs.mjs", resource: "skill:novel-story-innovation",
		parameters: ["seed", "candidate-id", "trope-ids", "atom-ids", "trope-count", "atom-count", "trope-categories", "weak-dimensions", "raw-requirements-json"],
	},
	outline_innovation: {
		script: ".pi/skills/novel-outline-planner/scripts/sample-stage-innovation.mjs", resource: "skill:novel-outline-planner",
		parameters: ["seed", "stage-id", "trope-ids", "atom-ids", "mutation-ids", "trope-count", "atom-count", "mutation-count"],
	},
	volume_innovation: {
		script: ".pi/skills/novel-volume-planner/scripts/sample-volume-innovation.mjs", resource: "skill:novel-volume-planner",
		parameters: ["seed", "volume-id", "event-function-ids", "trope-ids", "atom-ids", "mutation-ids", "relationship-ids", "emotion-ids", "event-function-count", "trope-count", "atom-count", "mutation-count", "relationship-count", "emotion-count"],
	},
};
export const NOVEL_WORKFLOW_HELPER_MAX_COUNT = 20;

export async function runNovelWorkflowHelper({ workspaceRoot, projectId, helper, parameters = {} }, { signal } = {}) {
	if (!Object.hasOwn(NOVEL_WORKFLOW_HELPERS, helper)) throw new Error("unknown novel workflow helper");
	if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) throw new Error("helper parameters must be an object");
	const definition = NOVEL_WORKFLOW_HELPERS[helper];
	for (const [key, value] of Object.entries(parameters)) {
		if (!definition.parameters.includes(key)) throw new Error(`unsupported helper parameter: ${key}`);
		if (Array.isArray(value) ? value.some(item => typeof item !== "string") : !["string", "number"].includes(typeof value)) {
			throw new Error(`invalid helper parameter: ${key}`);
		}
		if (key.endsWith("-count") && (!Number.isSafeInteger(Number(value)) || Number(value) < 0 || Number(value) > NOVEL_WORKFLOW_HELPER_MAX_COUNT)) {
			throw new Error(`invalid helper count: ${key}`);
		}
	}
	const runtime = assertNovelResourceAllowed({ workspaceRoot, projectId, resourceId: definition.resource });
	if (runtime.story_mode !== "long" || !runtime.runtime_ready) throw new Error("long novel runtime is not ready");
	if (helper === "volume_innovation") {
		const volumeId = parameters["volume-id"];
		const volume = typeof volumeId === "string" ? Number(volumeId.slice("volume-".length)) : NaN;
		if (typeof volumeId !== "string" || !/^volume-\d{4,}$/u.test(volumeId) || !Number.isSafeInteger(volume) || volume < 1
			|| volumeId !== `volume-${String(volume).padStart(4, "0")}`) throw new Error("volume-id must be a canonical volume ID such as volume-0001");
		if (parameters.seed !== undefined && parameters.seed !== runtime.project_id) throw new Error("volume seed must equal the bound project ID; omit seed to use it automatically");
		// The original sampler appends the same suffix as save_volume_innovation_trace.
		parameters = { ...parameters, seed: runtime.project_id };
	}
	const root = await realpath(workspaceRoot);
	const project = await realpath(runtime.project_directory);
	const script = await realpath(resolve(root, definition.script));
	const scriptRelative = relative(root, script);
	if (scriptRelative.startsWith("..") || isAbsolute(scriptRelative)) throw new Error("workflow helper script escapes the workspace");
	const args = [script];
	if (helper === "resolve_story_brief") args.push("--project-id", runtime.project_id);
	for (const [key, value] of Object.entries(parameters)) {
		let argument = Array.isArray(value) ? (key === "raw-requirements-json" ? JSON.stringify(value) : value.join(",")) : String(value);
		if (key === "specified") {
			argument = await realpath(resolve(project, argument));
			const within = relative(project, argument);
			if (within.startsWith("..") || isAbsolute(within)) throw new Error("specified Story Brief escapes the bound project");
		}
		args.push(`--${key}`, argument);
	}
	const scriptSha256 = createHash("sha256").update(await readFile(script)).digest("hex");
	const { stdout } = await execute(process.execPath, args, {
		cwd: root, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 30000, signal,
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
	});
	return { ...JSON.parse(stdout), execution: { helper, project_id: runtime.project_id, script: definition.script, script_sha256: scriptSha256 } };
}
