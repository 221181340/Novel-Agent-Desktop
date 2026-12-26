import { novelProseReasoningOptions } from "./novel-prose-runtime.mjs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { planModelResponseBudget, modelResponseTimeout } from "../../pi-agent/lib/model-response-budget.mjs";

/**
 * Build provider options without pretending that an output cap is supported.
 * The receipt is persisted with the stage job by callers and separates what
 * the writer requested from what this provider adapter can actually express.
 */
export function resolveNovelProseModelOptions({ model, stage, thinkingLevel = "off", maxTokens, estimatedInputTokens = 0, profile = "legacy", longCreationProfile = "legacy", generationVariantId = "default-v1", requireHardLimit = false, serviceTier, timeoutMs = 180000, maxRetries = 0 }) {
	if (!model || typeof model !== "object") throw new Error("model is required");
	if (!["planner", "learning", "draft", "review", "revision", "continuity"].includes(stage)) throw new Error("invalid prose stage");
	if (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 1)) throw new Error("invalid maxTokens");
	if (!["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(thinkingLevel)) throw new Error("invalid reasoning level");
	if (!["legacy", "explicit-v1"].includes(profile)) throw new Error("invalid stage profile");
	if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || maxRetries !== 0) throw new Error("stage requires bounded timeout and no automatic retry");
	if (serviceTier !== undefined && !["auto", "default", "flex", "priority"].includes(serviceTier)) throw new Error("invalid service tier");
	const requestedReasoning = thinkingLevel === "off" ? null : thinkingLevel;
	const requestedMaxTokens = maxTokens;
	const responseBudget = maxTokens !== undefined && model.contextWindow && model.maxTokens
		? planModelResponseBudget(model, estimatedInputTokens) : null;
	if (responseBudget) maxTokens = responseBudget.maxTokens;
	timeoutMs = modelResponseTimeout(thinkingLevel, timeoutMs);
	const options = { ...novelProseReasoningOptions(model, thinkingLevel), ...(maxTokens === undefined ? {} : { maxTokens }) };
	const nativeCodex = model.api === "openai-codex-responses";
	// Independent workers have no reusable WebSocket conversation. Use the
	// HTTP stream from the first request, as standalone short tasks do; never
	// retry an interrupted paid response through another transport. Keep the
	// persisted model/effort receipt stable so original jobs remain recoverable.
	if (nativeCodex) options.transport = "sse";
	const responses = model.api === "openai-responses";
	const completions = model.api === "openai-completions";
	const deepseek = completions && model.provider === "deepseek"
		&& /^https:\/\/api\.deepseek\.com(?:\/|$)/u.test(model.baseUrl ?? "");
	if (profile === "explicit-v1" || nativeCodex || responses || completions) {
		if (!(nativeCodex || responses || completions)) throw new Error("explicit reasoning profile unsupported for this adapter");
		delete options.reasoning;
		options.reasoningEffort = thinkingLevel === "off" ? undefined : thinkingLevel;
	}
	if (serviceTier !== undefined) {
		if (!(nativeCodex || responses)) throw new Error("service tier unsupported by verified adapter mapping");
		options.serviceTier = serviceTier;
	}
	// DeepSeek documents max_tokens; the current SDK otherwise emits the OpenAI-only field.
	// Apply to both fiction domains; switching models must keep the same wire contract.
	if (deepseek && maxTokens !== undefined) options.onPayload = payload => {
		if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("invalid DeepSeek request payload");
		const { max_completion_tokens: _unsupported, ...rest } = payload;
		return { ...rest, max_tokens: maxTokens };
	};
	const hardOutputLimitSupported = responses || deepseek;
	if (requireHardLimit && (!hardOutputLimitSupported || maxTokens === undefined)) throw new Error("required hard output limit unsupported or missing for this adapter; no request sent");
	if (requireHardLimit && maxTokens < 1024) throw new Error("hard output limit below minimum reasoning and visible output reserve");
	options.timeoutMs = timeoutMs; options.maxRetries = maxRetries;
	const effort = options.reasoningEffort;
	const mappedEffort = effort === undefined ? null : model.thinkingLevelMap?.[effort] === null ? null : (model.thinkingLevelMap?.[effort] ?? effort);
	const reasoning = nativeCodex ? mappedEffort : deepseek && model.reasoning && effort ? (model.thinkingLevelMap?.[effort] ?? effort) : responses && model.reasoning
		? (effort ? mappedEffort : model.provider === "github-copilot" || model.thinkingLevelMap?.off === null ? null : model.thinkingLevelMap?.off ?? "none") : null;
	return {
		options,
		receipt: {
			schemaVersion: "novel-prose-model-options-v1", stage, profile, generationVariantId,
			model: { id: model.id ?? null, provider: model.provider, api: model.api, endpointSha256: createHash("sha256").update(model.baseUrl ?? "").digest("hex") },
			requested: { reasoning: requestedReasoning, maxTokens: requestedMaxTokens ?? null, serviceTier: serviceTier ?? null, timeoutMs, maxRetries },
			responseBudget,
			effective: { reasoning, reasoningEffort: reasoning, maxTokens: deepseek ? maxTokens ?? null : responses && maxTokens !== undefined ? Math.max(16, maxTokens) : null,
				serviceTier: serviceTier ?? null, timeoutMs, maxRetries, endpointEnforcement: "unverified" },
			capabilities: { nativeCodex, hardOutputLimitSupported, hardOutputLimitReason: nativeCodex ? "native Codex adapter does not serialize maxTokens" : deepseek ? "payload serializes documented DeepSeek max_tokens; remote enforcement not measured" : responses ? "local adapter serializes max_output_tokens; remote enforcement not measured" : "endpoint-dependent completions/options mapping not verified" },
			diagnostics: [],
			status: "local-adapter-mapping-only",
		},
	};
}

/** Explicit transport mapping for the new long profile; legacy and short callers retain their defaults. */
export async function readNovelStageProfile(workspaceRoot, stage, configuration = {}) {
	const fallback = configuration.longCreationProfile === "short-craft-v1" ? { profile: "explicit-v1" } : {};
	let config;
	try { config = JSON.parse(await readFile(resolve(workspaceRoot, ".pi/long-fiction-budget.json"), "utf8")); }
	catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
	if (config.schemaVersion !== 1 || typeof config.enabled !== "boolean") throw new Error("invalid long-fiction budget config");
	if (!config.enabled) return fallback;
	if (config.stages?.[stage] === undefined) return fallback;
	const selected = config.stages[stage];
	if (!selected || typeof selected !== "object" || Array.isArray(selected)
		|| Object.keys(selected).some(key => !["thinkingLevel", "maxTokens", "requireHardLimit", "serviceTier", "timeoutMs", "maxRetries"].includes(key))) throw new Error("invalid stage profile fields");
	return { ...selected, profile: "explicit-v1" };
}

/** Independent short-stage overrides; missing/disabled configuration retains the stable route. */
export async function readShortStageProfile(workspaceRoot, stage) {
	let config;
	try { config = JSON.parse(await readFile(resolve(workspaceRoot, ".pi/short-fiction-budget.json"), "utf8")); }
	catch (error) { if (error.code === "ENOENT") return {}; throw error; }
	if (config.schemaVersion !== 1 || config.domain !== "short" || config.scope !== "short_only" || typeof config.enabled !== "boolean") throw new Error("invalid short-fiction stage config");
	if (!config.enabled || config.stages?.[stage] === undefined) return {};
	const selected = config.stages[stage];
	if (!selected || typeof selected !== "object" || Array.isArray(selected)
		|| Object.keys(selected).some(key => !["thinkingLevel", "maxTokens", "timeoutMs", "maxRetries"].includes(key))) throw new Error("invalid short stage profile fields");
	return { ...selected, profile: "explicit-v1" };
}
