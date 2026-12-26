import { randomUUID } from "node:crypto";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { CREATIVE_RESEARCH_POLICY, CREATIVE_RESEARCH_VERSION, SHORT_CREATIVE_RESEARCH_POLICY, SHORT_CREATIVE_RESEARCH_VERSION, assertResearchOriginality, createCreativeResearchTools,
  createCreativeResearchExecutor, researchSourceTexts } from "../../pi-agent/lib/novel/creative-web-research.mjs";
import { planModelResponseBudget } from "../../pi-agent/lib/model-response-budget.mjs";
import { completeLongProseWithObservation } from "./long-prose-stream.mjs";
import { observeNovelRequestCancellation } from "./novel-request-interruption.mjs";
import { observeNovelProviderRequest } from "./novel-provider-transport.mjs";
import { novelResearchCache } from "./novel-research-cache.mjs";

export { CREATIVE_RESEARCH_VERSION };

export async function createNovelResearchRecorder(projectDirectory) {
  const root = await realpath(projectDirectory);
  const directory = resolve(root, "state", "web-research", randomUUID());
  for (const target of [resolve(root, "state"), resolve(root, "state/web-research"), directory]) {
    await mkdir(target, { recursive: true });
    const rel = relative(root, await realpath(target));
    if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("research record escapes project");
  }
  return async (name, value) => writeFile(resolve(directory, name), JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
}

/** One bounded production run; tool turns are not rewrites or retries. */
export async function completeNovelWithResearch({ registry, model, input, options, schema, projectDirectory, stage, domain = undefined, observation = undefined, onFirstText = undefined, execute = createCreativeResearchExecutor(model, options.apiKey) }) {
  const record = await createNovelResearchRecorder(projectDirectory);
  const tools = createCreativeResearchTools(schema, domain);
  const messages = [...input.messages];
  const policy = domain === "short" ? SHORT_CREATIVE_RESEARCH_POLICY : CREATIVE_RESEARCH_POLICY;
  const policyVersion = domain === "short" ? SHORT_CREATIVE_RESEARCH_VERSION : CREATIVE_RESEARCH_VERSION;
  const systemPrompt = [input.systemPrompt, policy].filter(Boolean).join("\n\n");
  const researchResults = new Map();
  const sourceTexts = [];
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const deadline = AbortSignal.timeout(options.timeoutMs ?? 180_000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const cancellation = observeNovelRequestCancellation(options.signal, deadline);
  let toolCalls = 0;
  let allUsageReported = true;
  let allReasoningReported = true;
  // Creation is governed by the selected model, cancellation and the
  // existing request deadline, not a fixed number of research turns.
  try {
  for (let round = 0; ; round++) {
    signal.throwIfAborted();
    const available = tools;
    const request = { systemPrompt, messages: [...messages], tools: available };
    const estimate = Math.ceil([...JSON.stringify(request)].length * 1.15);
    const budget = model.contextWindow && model.maxTokens ? planModelResponseBudget(model, estimate) : null;
    const selected = { ...options, signal, ...(budget ? { maxTokens: Math.min(options.maxTokens ?? budget.maxTokens, budget.maxTokens) } : {}),
      ...(available.length ? {} : { toolChoice: "none" }) };
    await record(`round-${round + 1}-request.json`, { policyVersion, domain, stage, request });
    let response;
    const modelStartedAt = Date.now();
    try {
      response = await observeNovelProviderRequest(observed => observation
        ? completeLongProseWithObservation(registry, model, request, observed, observation, onFirstText)
        : registry.complete(model, request, observed), selected);
    } catch (error) {
      await record(`round-${round + 1}-failure.json`, { status: "remote-outcome-unknown", completedUsage: usage, usageStatus: "partial", errorCode: error?.code ?? "MODEL_CALL_FAILED",
        interruption: cancellation.snapshot(), providerTransport: error?.novelProviderTransport });
      throw error;
    }
    // Persist each raw provider response before any parsing, tool, or copy check.
    await record(`round-${round + 1}-response.json`, response);
    await record(`round-${round + 1}-timing.json`, { startedAt: new Date(modelStartedAt).toISOString(), elapsedMs: Date.now() - modelStartedAt, stage, domain, stopReason: response.stopReason });
    if (response.stopReason === "aborted" || response.stopReason === "error") {
      await record(`round-${round + 1}-interruption.json`, { ...cancellation.snapshot(), stage, domain,
        stopReason: response.stopReason, timeoutMs: options.timeoutMs ?? 180_000 });
    }
    allUsageReported &&= Boolean(response.usage && (response.usage.totalTokens > 0 || response.usage.cost?.total > 0));
    allReasoningReported &&= Number.isFinite(response.usage?.reasoning) && response.usage.reasoning >= 0;
    if (allReasoningReported) usage.reasoning = (usage.reasoning ?? 0) + response.usage.reasoning;
    else delete usage.reasoning;
    for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"]) usage[key] += response.usage?.[key] ?? 0;
    for (const key of ["input", "output", "cacheRead", "cacheWrite", "total"]) usage.cost[key] += response.usage?.cost?.[key] ?? 0;
    const calls = (response.content ?? []).filter(block => block.type === "toolCall");
    if (response.stopReason !== "toolUse" || !calls.length) {
      const result = { ...response, usage: allUsageReported ? usage : { ...usage, researchUsageIncomplete: true },
        providerRequestHistory: { rounds: round + 1, toolCalls,
          ...(["error", "aborted"].includes(response.stopReason) ? { interruption: cancellation.snapshot() } : {}) } };
      if (response.stopReason === "stop" && (["draft", "revision"].includes(stage) || /^segment-\d+$/u.test(stage))) {
        try { assertResearchOriginality(response.content.filter(block => block.type === "text").map(block => block.text).join("\n"), sourceTexts); }
        catch (error) {
          await record("copying-risk.json", { code: error.code, usage, status: "blocked" });
          // The existing stage persists and rejects incomplete responses; never adopt copied text.
          return { ...result, stopReason: "error", errorMessage: error.message };
        }
      }
      return result;
    }
    messages.push(response);
    for (const call of calls) {
      signal.throwIfAborted();
      let result;
      let isError = false;
      const key = JSON.stringify([call.name, call.arguments]);
      const toolStartedAt = Date.now();
      const cached = researchResults.get(key);
      let persistentHit = false;
      try {
        if (!available.some(tool => tool.name === call.name)) throw new Error("本次只允许背景查证工具");
        if (cached) {
          ({ result, isError } = cached);
        } else {
          const saved = domain === "long" ? await novelResearchCache(projectDirectory, model, call) : null;
          persistentHit = Boolean(saved);
          result = saved?.result ?? await execute(call, signal);
          if (!persistentHit && domain === "long") await novelResearchCache(projectDirectory, model, call, { result });
        }
        sourceTexts.push(...researchSourceTexts(result));
      } catch (error) {
        signal.throwIfAborted();
        isError = true;
        result = { error: error instanceof Error ? error.message : "背景资料暂不可用", retrieved: false };
      }
      if (!cached && (domain === "short" || !isError && result.retrieved !== false && !result.unavailable)) researchResults.set(key, { result, isError });
      toolCalls++;
      const toolResult = { role: "toolResult", toolCallId: call.id, toolName: call.name,
        content: [{ type: "text", text: JSON.stringify(cached || persistentHit ? { ...result, reused: true, reuseNotice: "同项目近期同一查询的已有回执，未获得新证据；时效性仍须按来源日期核对，必要时更换查询或来源。" } : result) }], isError, timestamp: Date.now() };
      await record(`tool-${toolCalls}.json`, { call, result: toolResult, reused: Boolean(cached || persistentHit), persistentHit, elapsedMs: Date.now() - toolStartedAt });
      messages.push(toolResult);
    }
  }
  } finally {
    cancellation.dispose();
  }
}
