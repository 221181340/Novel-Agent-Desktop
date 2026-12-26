import { createHash } from "node:crypto";
import { readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { canonicalStageJson, isRetryableNovelStageRejection, stageJobKey } from "./novel-stage-job.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const unknown = preparationId => Object.assign(new Error(`Writer request has an unknown outcome (UNKNOWN_OUTCOME); preserve preparation ${preparationId} instead of creating another paid request`), { code: "UNKNOWN_OUTCOME", preparationId });
const modelId = model => typeof model === "string" ? model : model && typeof model.provider === "string" && typeof model.id === "string" ? `${model.provider}/${model.id}` : null;

async function load(root, path) {
	try {
		const target = await realpath(resolve(root, path)), rel = relative(await realpath(root), target);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("writer recovery path escapes project");
		return JSON.parse(await readFile(target, "utf8"));
	} catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

async function jobs(root) {
	let names;
	try { names = await readdir(resolve(root, "state/stage-jobs")); }
	catch (error) { if (error.code === "ENOENT") return []; throw error; }
	const records = [];
	for (const key of names.filter(name => /^[a-f0-9]{64}$/u.test(name))) {
		const path = `state/stage-jobs/${key}`, identity = await load(root, `${path}/identity.json`);
		if (identity?.domain !== "long" || identity.stage !== "draft") continue;
		if (stageJobKey(identity) !== key) throw new Error("saved Writer identity hash mismatch");
		records.push({ key, path, identity });
	}
	return records;
}

async function artifacts(root, record) {
	const request = await load(root, `${record.path}/request.json`), status = await load(root, `${record.path}/status.json`);
	const response = await load(root, `${record.path}/response.json`), result = await load(root, `${record.path}/result.json`);
	if (request && (!/^[a-f0-9-]{36}$/u.test(request.attemptId ?? "") || typeof request.createdAt !== "string")) throw new Error("saved Writer attempt identity is invalid");
	if (request && request.requestSha256 !== hash(canonicalStageJson(request.request))) throw new Error("saved Writer request hash mismatch");
	if (response && (!request || response.attemptId !== request.attemptId || response.responseSha256 !== hash(canonicalStageJson(response.response)))) throw new Error("saved Writer response hash mismatch");
	if (result && (!response || result.resultSha256 !== hash(canonicalStageJson(result.result)))) throw new Error("saved Writer result hash mismatch");
	if (result && (result.result.attemptId !== request.attemptId || result.result.preparationId !== record.identity.preparationId
		|| result.result.chapter !== record.identity.chapter || result.result.jobKey !== record.key)) throw new Error("saved Writer result binding mismatch");
	return { ...record, request, status, response, result };
}

/** Do not let a changed policy/run ID turn an unresolved chapter into a new purchase. */
export async function findExistingLongWriterPreparation(root, options, inputs) {
	const variant = options.generationVariantId ?? "default-v1";
	const matches = (await jobs(root)).filter(record => record.identity.projectId === options.projectId
		&& record.identity.chapter === options.chapter && record.identity.generationVariantId === variant);
	const completed = [];
	for (const record of matches) {
		const saved = await artifacts(root, record);
		if (saved.status && !saved.response) throw unknown(record.identity.preparationId);
		if (!saved.response) continue;
		const preparationId = record.identity.preparationId;
		if (!/^[a-f0-9-]{36}$/u.test(preparationId ?? "")) throw new Error("saved Writer preparation ID is invalid");
		const prepared = await load(root, `state/prose-inputs/${preparationId}.json`);
		if (!prepared || prepared.projectId !== options.projectId || prepared.mode !== "long"
			|| prepared.inputFingerprint !== record.identity.inputFingerprint) throw new Error("saved Writer preparation binding mismatch");
		if (record.identity.runId !== (options.runId ?? `project-${options.projectId}`)
			|| prepared.chapter !== options.chapter || prepared.version !== (options.version ?? 1)
			|| prepared.model !== options.model || (prepared.thinkingLevel ?? "off") !== (options.thinkingLevel ?? "off")
			|| prepared.targetChars !== options.targetChars || prepared.isFinal !== options.isFinal
			|| prepared.proseProfileSha256 !== options.proseProfileSha256
			|| JSON.stringify(prepared.capturedInput?.expressionNeeds ?? []) !== JSON.stringify(options.expressionNeeds ?? [])
			|| JSON.stringify(prepared.inputs) !== JSON.stringify(inputs.map(({ content, ...binding }) => binding))) continue;
		completed.push({ preparationId, prepared, createdAt: saved.request.createdAt });
	}
	completed.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	return completed[0] ?? null;
}

/** A replay is tied to the original preparation, request text and independent response. */
export async function findLongWriterReplay(root, { prepared, preparationId, unit, prompt, runId, generationVariantId, attemptId }) {
	const expectedLogicalId = `draft-${prepared.chapter}-${unit.generationUnitId}-${prepared.inputFingerprint}`;
	const candidates = [];
	for (const record of await jobs(root)) {
		const identity = record.identity;
		if (identity.projectId !== prepared.projectId || identity.chapter !== prepared.chapter || identity.preparationId !== preparationId
			|| identity.inputFingerprint !== prepared.inputFingerprint || identity.instructionHash !== hash(prepared.prompt)
			|| !(identity.logicalJobId === expectedLogicalId || identity.logicalJobId.startsWith(`${expectedLogicalId}:retry-429:`)
				|| identity.logicalJobId.startsWith(`${expectedLogicalId}:retry-overloaded:`))
			|| (generationVariantId !== undefined && identity.generationVariantId !== generationVariantId)) continue;
		const saved = await artifacts(root, record);
		if (runId !== undefined && identity.runId !== runId) continue;
		if (!saved.request || (attemptId !== undefined && saved.request.attemptId !== attemptId)) continue;
		const request = saved.request.request;
		if (request.requestedModel !== prepared.model || (request.thinkingLevel ?? "off") !== (prepared.thinkingLevel ?? "off")
			|| request.systemPrompt !== prepared.systemPrompt || request.messages?.length !== 1
			|| request.messages[0].role !== "user" || request.messages[0].content?.length !== 1
			|| request.messages[0].content[0].type !== "text" || request.messages[0].content[0].text !== prompt
			|| identity.templateHash !== hash(prepared.systemPrompt + "\n" + prompt)
			|| identity.modelConfig?.model !== undefined && modelId(identity.modelConfig.model) !== prepared.model) throw new Error("saved Writer request differs from bound preparation");
		if (!saved.response && !saved.status) continue;
		const responseText = (saved.response?.response.content ?? []).filter(part => part.type === "text").map(part => part.text).join("\n");
		// Rejected service requests cannot authorize a retry under a changed policy.
		if (saved.response && isRetryableNovelStageRejection(saved.response.response)) continue;
		candidates.push({ identity, request, attemptId: saved.request.attemptId, response: saved.response?.response,
			responseText, createdAt: saved.request.createdAt, hasResult: Boolean(saved.result) });
	}
	candidates.sort((a, b) => Number(b.hasResult) - Number(a.hasResult) || b.createdAt.localeCompare(a.createdAt));
	return candidates[0] ?? null;
}
