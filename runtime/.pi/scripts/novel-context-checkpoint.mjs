import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, readdir, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";

const SCHEMA_VERSION = "novel-context-checkpoint-v1";
const DEFAULT_THRESHOLDS = Object.freeze({ warn: 0.70, checkpoint: 0.85, block: 0.95 });

const hash = (value) => createHash("sha256").update(value).digest("hex");
const within = (parent, child) => { const path = relative(resolve(parent), resolve(child)); return path === "" || (!path.startsWith("..") && !isAbsolute(path)); };

function finitePositive(value, name) {
	if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be positive`);
	return value;
}

function thresholdsOf(value = {}) {
	const thresholds = { ...DEFAULT_THRESHOLDS, ...value };
	if (!(thresholds.warn > 0 && thresholds.warn < thresholds.checkpoint && thresholds.checkpoint < thresholds.block && thresholds.block <= 1)) {
		throw new Error("context thresholds must satisfy 0 < warn < checkpoint < block <= 1");
	}
	return thresholds;
}

/** Admission includes output reservation and safety margin in the ratio. */
export function assessNovelContextAdmission({ inputTokens, contextWindow, outputReserveTokens = 4096, safetyMarginTokens = 0, thresholds } = {}) {
	finitePositive(inputTokens, "inputTokens");
	finitePositive(contextWindow, "contextWindow");
	if (!Number.isFinite(outputReserveTokens) || outputReserveTokens < 0 || !Number.isFinite(safetyMarginTokens) || safetyMarginTokens < 0) throw new Error("context reserves must be non-negative");
	const configured = thresholdsOf(thresholds);
	const reservedInputTokens = inputTokens + outputReserveTokens + safetyMarginTokens;
	const ratio = reservedInputTokens / contextWindow;
	const status = ratio >= configured.block ? "blocked" : ratio >= configured.checkpoint ? "checkpoint_required" : ratio >= configured.warn ? "warn" : "admit";
	return { schemaVersion: "novel-context-admission-v1", inputTokens, contextWindow, outputReserveTokens, safetyMarginTokens, reservedInputTokens, ratio, thresholds: configured, status, canSend: status !== "blocked", requiresCheckpoint: status === "checkpoint_required" || status === "blocked" };
}

function validProjectId(value) {
	if (typeof value !== "string" || !value.trim()) throw new Error("projectId must be a non-empty string");
	return value.trim();
}

async function fileHash(path) {
	const content = await readFile(path);
	return hash(content);
}

async function boundPath(root, file) {
	const target = await realpath(resolve(root, file));
	if (!within(await realpath(root), target)) throw new Error("checkpoint source escapes project");
	return target;
}

async function pendingAttempts(root) {
	let names;
	try { names = await readdir(await boundPath(root, "state/stage-jobs")); }
	catch (error) { if (error.code === "ENOENT") return []; throw error; }
	const pending = [];
	for (const name of names.filter(value => /^[a-f0-9]{64}$/u.test(value))) {
		let status;
		try { status = JSON.parse(await readFile(await boundPath(root, `state/stage-jobs/${name}/status.json`), "utf8")); }
		catch (error) { if (error.code === "ENOENT") continue; throw error; }
		try { await boundPath(root, `state/stage-jobs/${name}/response.json`); }
		catch (error) { if (error.code !== "ENOENT") throw error; pending.push({ jobKey: name, attemptId: status.attemptId, status: "unknown" }); }
	}
	return pending;
}

function assertCheckpointHash(checkpoint) {
	const { checkpointSha256, ...payload } = checkpoint;
	if (checkpointSha256 !== hash(JSON.stringify(payload))) throw new Error("checkpoint hash mismatch");
}

/** Create a small checkpoint containing references and hashes, never a prose summary. */
export async function createNovelContextCheckpoint(options = {}) {
	const workspaceRoot = resolve(options.workspaceRoot ?? process.cwd());
	const projectId = validProjectId(options.projectId);
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
	if (runtime.story_mode !== "long") throw new Error("context checkpoint only supports long projects");
	if (!Number.isSafeInteger(options.chapter) || options.chapter < 1) throw new Error("chapter must be a positive integer");
	const sourceRefs = [];
	for (const source of options.sources ?? []) {
		if (typeof source?.path !== "string" || typeof source?.sha256 !== "string") throw new Error("checkpoint source references require path and sha256");
		const absolute = await boundPath(runtime.project_directory, source.path);
		if (!within(runtime.project_directory, absolute)) throw new Error("checkpoint source escapes project");
		const actual = await fileHash(absolute);
		if (actual !== source.sha256) throw new Error(`checkpoint source hash mismatch: ${source.path}`);
		sourceRefs.push({ role: source.role ?? null, path: source.path.replaceAll("\\", "/"), sha256: source.sha256 });
	}
	const manifestHash = await fileHash(runtime.manifest_path);
	const artifacts = [];
	for (const artifact of options.artifacts ?? []) {
		if (typeof artifact?.path !== "string" || await fileHash(await boundPath(runtime.project_directory, artifact.path)) !== artifact.sha256) throw new Error("checkpoint artifact hash mismatch");
		artifacts.push({ path: artifact.path, sha256: artifact.sha256 });
	}
	const checkpoint = {
		schemaVersion: SCHEMA_VERSION,
		projectId,
		domain: "long",
		chapter: options.chapter,
		createdAt: new Date().toISOString(),
		resolver: { projectDirectory: runtime.project_directory, manifestPath: runtime.manifest_path, manifestSha256: manifestHash, storyMode: runtime.story_mode },
		sources: sourceRefs,
		artifacts,
		task: options.task ?? { stage: "unknown", status: "paused" },
		pendingDecisions: Array.isArray(options.pendingDecisions) ? options.pendingDecisions : [],
		pendingRemoteAttempts: [...(Array.isArray(options.pendingRemoteAttempts) ? options.pendingRemoteAttempts : []), ...await pendingAttempts(runtime.project_directory)],
		cost: options.cost ?? { inputTokens: null, outputTokens: null, totalTokens: null, cost: null, status: "unknown" },
		admission: options.admission ?? null,
	};
	checkpoint.checkpointSha256 = hash(JSON.stringify(checkpoint));
	return checkpoint;
}

export async function saveNovelContextCheckpoint({ checkpoint, workspaceRoot = process.cwd(), filePath } = {}) {
	if (!checkpoint || checkpoint.schemaVersion !== SCHEMA_VERSION || typeof checkpoint.projectId !== "string") throw new Error("invalid context checkpoint");
	assertCheckpointHash(checkpoint);
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId: checkpoint.projectId });
	const target = resolve(filePath ?? resolve(runtime.project_directory, "state", `context-checkpoint-chapter-${String(checkpoint.chapter).padStart(4, "0")}-${randomUUID()}.json`));
	if (!within(runtime.project_directory, target)) throw new Error("checkpoint path escapes project");
	const directory = resolve(target, "..");
	await mkdir(directory, { recursive: true });
	await boundPath(runtime.project_directory, directory);
	await writeFile(target, JSON.stringify(checkpoint, null, 2), { encoding: "utf8", flag: "wx", mode: 0o600 });
	return { path: target, sha256: await fileHash(target) };
}

/**
 * Re-resolves the project and validates every persisted hash. A pending remote
 * attempt remains pending; recovery never turns it into a new model call.
 */
export async function restoreNovelContextCheckpoint({ checkpoint, workspaceRoot = process.cwd() } = {}) {
	if (!checkpoint || checkpoint.schemaVersion !== SCHEMA_VERSION) throw new Error("invalid context checkpoint schema");
	assertCheckpointHash(checkpoint);
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId: checkpoint.projectId });
	if (runtime.story_mode !== "long" || runtime.project_id !== checkpoint.projectId) throw new Error("checkpoint project/domain mismatch");
	const manifestSha256 = await fileHash(runtime.manifest_path);
	if (manifestSha256 !== checkpoint.resolver?.manifestSha256) throw new Error("checkpoint project manifest changed");
	const sources = [];
	for (const source of checkpoint.sources ?? []) {
		const absolute = await boundPath(runtime.project_directory, source.path);
		if (!within(runtime.project_directory, absolute)) throw new Error("checkpoint source escapes project");
		const actual = await fileHash(absolute);
		if (actual !== source.sha256) throw new Error(`checkpoint source changed: ${source.path}`);
		sources.push(source);
	}
	for (const artifact of checkpoint.artifacts ?? []) {
		if (await fileHash(await boundPath(runtime.project_directory, artifact.path)) !== artifact.sha256) throw new Error("checkpoint artifact changed");
	}
	const livePending = await pendingAttempts(runtime.project_directory);
	const attempts = [...(checkpoint.pendingRemoteAttempts ?? []).filter(item => !item.jobKey), ...livePending];
	return { checkpoint, runtime, sources, canResume: attempts.length === 0, pendingRemoteAttempts: attempts, reason: attempts.length ? "pending_remote_attempt_requires_resolution" : null };
}

export const novelContextCheckpointSchemaVersion = SCHEMA_VERSION;
