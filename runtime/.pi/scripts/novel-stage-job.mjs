import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { withNovelProcessLock } from "./novel-process-lock.mjs";
import { assertNovelTaskModel } from "./novel-task-model-lock.mjs";

const STAGES = new Set(["planner", "learning", "draft", "review", "revision", "continuity"]);
const hash = value => createHash("sha256").update(value).digest("hex");
export function canonicalStageJson(value) {
	if (Array.isArray(value)) return `[${value.map(item => canonicalStageJson(item ?? null)).join(",")}]`;
	if (value && typeof value === "object") return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${canonicalStageJson(value[key])}`).join(",")}}`;
	return JSON.stringify(value);
}
function assertIdentity(value) {
	if (!value || !["long", "short"].includes(value.domain) || !STAGES.has(value.stage)
		|| !Number.isSafeInteger(value.chapter) || value.chapter < 1
		|| ["runId", "projectId", "logicalJobId", "inputFingerprint", "instructionHash", "policyVersion", "generationVariantId"].some(key => typeof value[key] !== "string" || !value[key])) throw new Error("stage job identity is incomplete");
}
export function stageJobKey(identity) { assertIdentity(identity); return hash(canonicalStageJson(identity)); }

export function normalizedStageUsage(response) {
	const raw = response?.usage;
	const fields = ["input", "output", "reasoning", "cacheRead", "cacheWrite", "totalTokens"];
	const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
	const present = raw && fields.some(key => number(raw[key]));
	const hasPositive = fields.some(key => number(raw?.[key]) && raw[key] > 0) || (number(raw?.cost?.total) && raw.cost.total > 0);
	if (!present || !hasPositive) return { status: "unknown", fields: null, raw: raw ?? null, reason: !present ? "provider omitted usable usage" : "provider reported only zero usage" };
	return { status: ["input", "output", "totalTokens"].every(key => number(raw[key])) ? "reported" : "partial",
		fields: Object.fromEntries(fields.map(key => [key, number(raw[key]) ? raw[key] : null])), raw,
		cost: number(raw.cost?.total) ? raw.cost : null,
		semantics: ["openai-codex-responses", "openai-responses", "openai-completions"].includes(response.api)
			? { inputIncludesCache: false, outputIncludesReasoning: true, cacheWriteSeparatelyPriced: null,
				reason: "local pi adapter subtracts cache from input and includes reasoning in output; endpoint billing remains unverified" }
			: { inputIncludesCache: null, outputIncludesReasoning: null, cacheWriteSeparatelyPriced: null,
				reason: "usage adapter semantics require provider-specific verification; raw fields must not be summed blindly" } };
}

/** Only a definitive empty rejection may be retried by a later invocation. */
export function isRetryableNovelStageRejection(response) {
	if (response?.stopReason !== "error" || normalizedStageUsage(response).status !== "unknown"
		|| Object.values(response.usage?.cost ?? {}).some(value => typeof value === "number" && Number.isFinite(value) && value > 0)
		|| !Array.isArray(response.content ?? [])
		|| (response.content ?? []).some(block => block.type !== "text" || block.text?.trim())) return false;
	const message = response.errorMessage ?? "";
	return /\b429\b/u.test(message)
		|| /^(?:Codex error:\s*)?Our servers are currently overloaded\. Please try again later\.$/iu.test(message.trim());
}

async function safe(root, path) {
	const rel = relative(await realpath(root), await realpath(path));
	if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("stage job path escapes project");
}
async function load(path) {
	try { return JSON.parse(await readFile(path, "utf8")); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
async function save(path, value) {
	const existing = await load(path);
	if (existing !== null) {
		if (canonicalStageJson(existing) !== canonicalStageJson(value)) throw new Error("stage artifact binding changed");
		return;
	}
	const temp = `${path}.${randomUUID()}.tmp`;
	await writeFile(temp, JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
	await rename(temp, path);
}

async function assertShortStageNotRepeated(projectRoot, identity, jobKey, request) {
	if (identity.domain !== "short" || !["draft", "review", "revision"].includes(identity.stage)
		|| identity.generationVariantId !== "default-v1") return;
	const directory = resolve(projectRoot, "state/stage-jobs");
	for (const name of await readdir(directory)) {
		if (name === jobKey || !/^[a-f0-9]{64}$/u.test(name)) continue;
		const peerRoot = resolve(directory, name);
		await safe(projectRoot, peerRoot);
		const peer = await load(resolve(peerRoot, "identity.json"));
		if (!peer || peer.projectId !== identity.projectId || peer.domain !== "short" || peer.chapter !== identity.chapter
			|| peer.stage !== identity.stage || peer.generationVariantId !== identity.generationVariantId) continue;
		if (stageJobKey(peer) !== name) throw new Error("short stage identity changed");
		const status = await load(resolve(peerRoot, "status.json"));
		const response = await load(resolve(peerRoot, "response.json"));
		if (!status && !response) continue;
		if (isRetryableNovelStageRejection(response?.response)) continue;
		let sameDraft = false;
		if (identity.stage === "review" && status && !response
			&& (peer.logicalJobId !== identity.logicalJobId || peer.inputFingerprint !== identity.inputFingerprint)) {
			const previous = await load(resolve(peerRoot, "request.json"));
			const beforeText = previous?.request?.messages?.[0]?.content?.[0]?.text;
			const afterText = request?.messages?.[0]?.content?.[0]?.text;
			if (typeof beforeText === "string" && typeof afterText === "string") {
				const before = JSON.parse(beforeText), after = JSON.parse(afterText);
				sameDraft = typeof before.sourceFingerprint === "string" && before.sourceFingerprint === after.sourceFingerprint;
			}
		}
		if (!sameDraft && (peer.logicalJobId !== identity.logicalJobId || peer.inputFingerprint !== identity.inputFingerprint)) continue;
		throw Object.assign(new Error(response
			? `短篇已有本步骤响应记录（${response.response?.stopReason === "stop" ? "完整" : "失败或未完成"}），先读取原记录并按实际状态恢复，不换runId、指令或模型配置重复付费。state/stage-jobs/${name}/response.json`
			: `短篇本步骤已有结果未知的请求，先核对原记录，不能换runId、指令或模型配置再次付费。state/stage-jobs/${name}/request.json`),
			{ code: response ? "EXISTING_STAGE_RESPONSE" : "UNKNOWN_OUTCOME", jobKey: name, runId: peer.runId });
	}
}

/** Disk admission and raw-response recovery. Unknown remote outcomes require an explicit new variant. */
export async function runNovelStageJob(options) {
	const { projectRoot, identity, request, invoke, finalize, beforeInvoke, onFailure, validateResult, beforeResultSave, enabled = true } = options;
	assertIdentity(identity);
	if (enabled && identity.modelConfig?.model !== undefined) {
		await assertNovelTaskModel({ projectDirectory: await realpath(projectRoot), projectId: identity.projectId, model: identity.modelConfig.model });
	}
	// Short-fiction retains its original invocation behavior and trace shape.
	if (!enabled) {
		const meta = { attemptId: randomUUID(), identity, request, reused: false, createdAt: new Date().toISOString(), artifactId: randomUUID(), validated: async () => {} };
		await beforeInvoke?.(request, meta);
		let response;
		try { response = await invoke(request, meta); } catch (error) { await onFailure?.(error, meta); throw error; }
		return finalize({ ...meta, response });
	}
	const jobKey = stageJobKey(identity);
	const jobDir = resolve(projectRoot, "state", "stage-jobs", jobKey);
	// Check each parent before creating the next, including Windows junctions.
	for (const path of [resolve(projectRoot, "state"), dirname(jobDir), jobDir]) { await mkdir(path, { recursive: true }); await safe(projectRoot, path); }
	return withNovelProcessLock(jobDir, async () => {
		const emit = async (status, detail = {}) => appendFile(resolve(jobDir, "events.jsonl"), `${JSON.stringify({ eventId: randomUUID(), at: new Date().toISOString(), ...identity, jobKey, status, ...detail })}\n`, { mode: 0o600 });
		await save(resolve(jobDir, "identity.json"), identity);
		let prepared = await load(resolve(jobDir, "request.json"));
		if (!prepared) {
			// Older interrupted records are never admitted as a fresh request.
			if ((await load(resolve(jobDir, "status.json")))?.status === "started") throw Object.assign(new Error("stage job has an unknown outcome"), { code: "UNKNOWN_OUTCOME" });
			prepared = { request, requestSha256: hash(canonicalStageJson(request)), attemptId: randomUUID(), artifactId: randomUUID(), createdAt: new Date().toISOString() };
			await save(resolve(jobDir, "request.json"), prepared);
			await emit("prepared", { attemptId: prepared.attemptId });
		}
		if (prepared.requestSha256 !== hash(canonicalStageJson(prepared.request))) throw new Error("saved stage request hash mismatch");
		const meta = { ...prepared, jobKey, jobDir, identity, reused: false, validated: async () => emit("contract-validated", { attemptId: prepared.attemptId }) };
		const done = await load(resolve(jobDir, "result.json"));
		if (done) {
			if (done.resultSha256 !== hash(canonicalStageJson(done.result))) throw new Error("saved stage result hash mismatch");
			await validateResult?.(done.result);
			return { ...done.result, reused: true };
		}
		let saved = await load(resolve(jobDir, "response.json"));
		// A later invocation may retry a definitive, empty service rejection.
		// Keep the original attempt immutable and route every repeat to the same child job.
		if (options.retryServiceRejections !== false && isRetryableNovelStageRejection(saved?.response)) {
			if (saved.responseSha256 !== hash(canonicalStageJson(saved.response)) || saved.attemptId !== prepared.attemptId) throw new Error("saved stage response hash mismatch");
			const rejection = /\b429\b/u.test(saved.response.errorMessage ?? "") ? "429" : "overloaded";
			await emit(rejection === "429" ? "rate-limit-retry-requested" : "service-overload-retry-requested", { attemptId: saved.attemptId });
			return runNovelStageJob({ ...options, request: prepared.request,
				identity: { ...identity, logicalJobId: `${identity.logicalJobId}:retry-${rejection}:${saved.attemptId}` } });
		}
		if (!saved) {
			if (await load(resolve(jobDir, "status.json"))) throw Object.assign(new Error("stage job has an unknown outcome; resolve the pending request before retrying"), { code: "UNKNOWN_OUTCOME", attemptId: prepared.attemptId });
			await assertShortStageNotRepeated(projectRoot, identity, jobKey, prepared.request);
			await beforeInvoke?.(prepared.request, meta);
			await save(resolve(jobDir, "status.json"), { status: "started", attemptId: prepared.attemptId });
			await emit("started", { attemptId: prepared.attemptId, usage: null, usageReason: "response pending" });
			let response;
			try { response = await invoke(prepared.request, meta); }
			catch (error) {
				if (error?.status === 429) {
					response = { stopReason: "error", errorMessage: "HTTP 429: 请求暂时限流，稍后可以重新生成", content: [] };
				} else {
				await emit("remote-outcome-unknown", { attemptId: prepared.attemptId, errorCode: error?.code ?? "MODEL_CALL_FAILED", usage: null,
					providerTransport: error?.novelProviderTransport });
				await onFailure?.(error, meta); throw error;
				}
			}
			if (!response || typeof response !== "object") throw new Error("provider returned no response object");
			saved = { attemptId: prepared.attemptId, response, responseSha256: hash(canonicalStageJson(response)), usage: normalizedStageUsage(response) };
			// No parsing, trace rendering, or manuscript writes precede raw response persistence.
			await save(resolve(jobDir, "response.json"), saved);
			const completed = response.stopReason === "stop" || identity.domain === "long" && response.stopReason === "toolUse";
			await emit(completed ? "model-completed" : "provider-incomplete", { attemptId: prepared.attemptId, usage: saved.usage });
		} else meta.reused = true;
		if (saved.responseSha256 !== hash(canonicalStageJson(saved.response)) || saved.attemptId !== prepared.attemptId) throw new Error("saved stage response hash mismatch");
		try {
			const result = await finalize({ ...meta, response: saved.response });
			const receipt = { schemaVersion: "novel-stage-receipt-v1", projectId: identity.projectId, domain: identity.domain, chapter: identity.chapter, stage: identity.stage,
				status: result.status ?? "artifact-saved", jobKey, attemptId: prepared.attemptId,
				artifactPath: result.workingDraftPath ?? result.reviewPath ?? result.revisionPath ?? null, artifactSha256: result.artifactSha256 ?? result.sha256 ?? null,
				usage: saved.usage, blockers: result.blockingRisks ?? [], nextSteps: result.nextSteps ?? [] };
			const value = { ...result, jobKey, attemptId: prepared.attemptId, receipt };
			await beforeResultSave?.(value);
			await save(resolve(jobDir, "result.json"), { result: value, resultSha256: hash(canonicalStageJson(value)) });
			await emit("artifact-saved", { attemptId: prepared.attemptId, receipt });
			return { ...value, reused: meta.reused };
		} catch (error) {
			await emit(error.code === "CONTRACT_INVALID" || error.code === "REVIEW_CONTRACT_INVALID" || error instanceof SyntaxError ? "contract-failed" : "artifact-failed", { attemptId: prepared.attemptId, error: String(error.message), usage: saved.usage });
			if (identity.domain === "short" && saved.response.stopReason === "error"
				&& /\bWebSocket error\b/iu.test(saved.response.errorMessage ?? "")) {
				throw Object.assign(new Error(`模型连接中断（WebSocket error），本次没有可交付的完整结果。原请求 ${prepared.attemptId} 及响应已保留在 state/stage-jobs/${jobKey}/response.json。重复调用 prepare/generate/review 只会读到同一失败记录，不能恢复缺失正文；不要循环重试或换runId重写。先报告具体断线与已保存进度，核对原请求状态后再处理；零用量不代表服务端没有执行。`, { cause: error }),
					{ code: "SHORT_PROVIDER_CONNECTION_FAILED", jobKey, attemptId: prepared.attemptId, preparationId: identity.preparationId });
			}
			throw error;
		}
	});
}
