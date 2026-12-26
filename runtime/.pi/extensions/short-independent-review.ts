import type { Context } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { recoverShortProseReview, runShortProseReview, shortReviewRecoveryReceipt as reviewRecoveryReceipt } from "../scripts/short-prose-review-worker.mjs";
import { resolveNovelProseModelOptions, readShortStageProfile } from "../scripts/novel-prose-model-options.mjs";

import { completeNovelWithResearch, CREATIVE_RESEARCH_VERSION } from "../scripts/novel-web-research.mjs";
import { resolveNovelRuntime } from "../scripts/novel-domain-router.mjs";
import { prepareShortPlanningReview, recoverShortPlanningReview, runShortPlanningReview, shortPlanningReviewBlock, shortPlanningReviewStage } from "../scripts/short-planning-review.mjs";
import { shortPlanningRecoveryReceipt } from "../scripts/short-planning-review-recovery.mjs";
import { observeNovelProviderRequest } from "../scripts/novel-provider-transport.mjs";
import { novelStageRetryAuthorizer } from "../scripts/novel-stage-retry-ui.ts";

export default function shortIndependentReview(pi: ExtensionAPI) {
  const correctedCalls = new Map<string, { status: string; originalReviewId: string; independentlyRechecked: false; next: string }>();
  pi.on("tool_call", async (event, context) => {
    correctedCalls.delete(event.toolCallId);
    if (!shortPlanningReviewStage(event.toolName, event.input)) return;
    try {
      const input = structuredClone(event.input);
      const prepared = await prepareShortPlanningReview({ workspaceRoot: context.cwd, toolName: event.toolName, input });
      if (!prepared) return;
      const model = context.model;
      if (!model) throw new Error("No model selected for short planning check");
      const profile = await readShortStageProfile(context.cwd, "planner");
      const selected = resolveNovelProseModelOptions({ model, stage: "planner", ...profile, thinkingLevel: pi.getThinkingLevel(),
        maxTokens: model.maxTokens, estimatedInputTokens: Math.ceil(JSON.stringify(prepared.data).length / 1.5) });
      const result = await runShortPlanningReview({ workspaceRoot: context.cwd, toolName: event.toolName, input,
        modelConfig: selected.receipt, signal: context.signal }, async (request: Context) => {
        const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
        if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
        // This is a local manuscript check. It needs no search or research tools.
        return observeNovelProviderRequest((options: Parameters<typeof context.modelRegistry.complete>[2]) => context.modelRegistry.complete(model, request, options), {
          ...selected.options, apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal: context.signal,
        });
      });
      const reason = shortPlanningReviewBlock(result);
      if (reason) return { block: true, reason };
      if (result?.status === "revised-after-review") correctedCalls.set(event.toolCallId, {
        status: result.status, originalReviewId: result.originalReview.jobKey, independentlyRechecked: false, next: result.next,
      });
    } catch (error) {
      const recovery = shortPlanningRecoveryReceipt(error, "projectId" in event.input ? event.input.projectId : undefined);
      if (recovery) return { block: true, reason: JSON.stringify(recovery) };
      return { block: true, reason: `SHORT_PLANNING_CHECK_FAILED: ${error instanceof Error ? error.message : String(error)}。本次未保存规划；检查结果不能当作通过。核对现有检查记录后恢复，不绕过检查、不重调Writer。` };
    }
  });
  pi.on("tool_result", async event => {
    const planningReview = correctedCalls.get(event.toolCallId);
    correctedCalls.delete(event.toolCallId);
    if (!planningReview || event.isError) return;
    return { content: [...event.content, { type: "text" as const, text: JSON.stringify({ planningReview }) }],
      details: { ...(event.details && typeof event.details === "object" ? event.details : {}), planningReview } };
  });
  pi.registerTool(defineTool({
    name: "recover_short_planning_review", label: "恢复短篇大纲的原独立检查",
    description: "恢复原短篇大纲检查。请求连接失败时传retryFailedRequest=true，沿原runId和原大纲重试检查，不重写大纲；程序仅自动重试明确未发送或服务拒绝，结果未知会明确询问是否重试，取消则保留原进度。jobKey省略时定位唯一未完成检查，多任务时返回选择列表。完整响应的引用问题用evidenceRepairs修定位，保持原诊断和裁决，不再调用模型。成功后按返回saveArguments原样保存大纲，继续原确认节点。不得伪造通过、改剧情绕过失败或重复调用Writer。",
    parameters: Type.Object({
      projectId: Type.String({ minLength: 1 }), jobKey: Type.Optional(Type.String({ pattern: "^[a-f0-9]{64}$" })),
      retryFailedRequest: Type.Optional(Type.Boolean({ description: "只恢复失败的原大纲检查。结果未知时由程序明确询问，不能自行填写重试确认。" })),
      evidenceRepairs: Type.Optional(Type.Array(Type.Object({
        field: Type.String({ pattern: "^(inspected\\.[0-9]+\\.storyQuote|findings\\.[0-9]+\\.(requirementQuote|evidence\\.[0-9]+\\.quote))$" }),
        quote: Type.String({ minLength: 1, maxLength: 3000 }),
        target: Type.Optional(Type.Union([Type.Literal("full_outline"), Type.Literal("creation_brief"), Type.Literal("premise")])),
      }, { additionalProperties: false }), { description: "逐字定位对应完整来源中的连续原文，保留原问题含义。只修引证，不改诊断。空数组仅执行已可自动恢复的原响应。" })),
    }),
    async execute(_id, params, signal, _update, context) {
      try {
        const model = context.model;
        const profile = await readShortStageProfile(context.cwd, "planner");
        const thinkingLevel = pi.getThinkingLevel();
        const selectOptions = (data: unknown) => {
          if (!model) throw new Error("No model selected for short planning check");
          return resolveNovelProseModelOptions({ model, stage: "planner", ...profile, thinkingLevel,
            maxTokens: model.maxTokens, estimatedInputTokens: Math.ceil(JSON.stringify(data).length / 1.5) });
        };
        const originalSaveInputs = context.sessionManager?.getBranch().flatMap(entry => entry.type === "message" && entry.message.role === "assistant"
          ? entry.message.content.flatMap(part => part.type === "toolCall" && part.name === "save_novel_artifact" ? [part.arguments] : []) : []) ?? [];
        const value = await recoverShortPlanningReview({ ...params, workspaceRoot: context.cwd, signal, originalSaveInputs,
          resolveModelConfig: (data: unknown) => selectOptions(data).receipt,
          authorizeRetry: async (detail: { requestDelivery: string }) => {
            const message = detail.requestDelivery === "not-sent" || detail.requestDelivery === "rejected"
              ? "检查连接尚未恢复，自动重试已停止。原大纲会保留，本次只再检查一次。是否重试？"
              : "上次检查连接中断，未取得审查结论。原大纲及失败记录会保留，本次只重新检查；上次请求的用量未知，重试可能产生额外用量。是否重试？";
            if (!context.hasUI) return null;
            if (!await context.ui.confirm("重新检查当前大纲", message)) return { source: "interactive-cancelled", retryDeclined: true };
            return { source: "interactive-retry", sessionId: context.sessionManager.getSessionId() };
          },
        }, async (request: Context) => {
          if (!model) throw new Error("No model selected for short planning check");
          const selected = selectOptions(JSON.parse((request.messages[0].content as { type: string; text: string }[])[0].text));
          const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
          if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
          return observeNovelProviderRequest((options: Parameters<typeof context.modelRegistry.complete>[2]) => context.modelRegistry.complete(model, request, options), {
            ...selected.options, apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal,
          });
        });
        return { content: [{ type: "text" as const, text: JSON.stringify(value) }], details: value };
      } catch (error) {
        const value = shortPlanningRecoveryReceipt(error, params.projectId);
        if (!value) throw error;
        return { content: [{ type: "text" as const, text: JSON.stringify(value) }], details: value, isError: value.status !== "retry-cancelled" };
      }
    },
  }));
  pi.registerTool(defineTool({
    name: "run_short_prose_review", label: "独立审查当前短篇完整稿",
    description: "短篇完整正文或修订稿保存后，用本入口完成既有的一次完整独立Editor审稿，学习关闭也不能跳过。实际读取完整当前稿、大纲章纲、可用学习材料及完整反AI终检；Writer规则保留来源绑定，不向Editor发送写作执行指令。返回反AI依据、审稿状态、必要局部修订与普通建议。后台绑定真实模型响应；外层自行填写pass不能替代。影响阅读的具体问题进入changes_required，普通措辞偏好只作建议，不按评分循环润色。同一当前版本已有真实独立审稿时复用原结论，只有用户明确要求重新审稿才传新generationVariantId；集中局部修订后按实际补丁链定向复核，不逐项审改。只审稿，不新增确认或轮次。已返回完整响应的格式问题优先传recoverPreparationId恢复同一审稿准备，程序直接读取原响应并校验，不调用模型、不重抄诊断；此编号不是Writer准备编号。原JSON语法损坏无法自动恢复时，才按错误回执用record_novel_prose_review及responseRepairJson只修语法，不改结论、不重新付费审稿。",
    parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapter: Type.Integer({ minimum: 1 }),
      isFinal: Type.Boolean(), reviewInstruction: Type.String({ minLength: 1, maxLength: 4000 }),
      generationVariantId: Type.Optional(Type.String({ minLength: 1, maxLength: 120, description: "只有用户明确要求对同一当前稿重新独立审稿时才使用新变体；正常重复调用复用已有真实审稿。格式恢复不得换变体。" })),
      recoverPreparationId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$", description: "仅恢复已完成独立Editor响应，不调用模型；使用审稿准备编号。" })),
      evidenceRepairs: Type.Optional(Type.Array(Type.Object({
        field: Type.String({ pattern: "^(antiAi\\.evidence|(revisionRequests|blockingRisks)\\.[0-9]+\\.evidence)$" }),
        quote: Type.String({ minLength: 1, maxLength: 4000 }),
      }), { minItems: 1, maxItems: 101, description: "仅recoverPreparationId恢复时提交需纠正的引证。后台直接保留原全部诊断，不重抄findings、结论或问题；quote逐字取自当前稿。" })) }),
    async execute(_id, params, signal, _update, context) {
      if (params.recoverPreparationId) {
        const review = await recoverShortProseReview({ ...params, workspaceRoot: context.cwd, signal }).catch(reviewRecoveryReceipt);
        return { content: [{ type: "text" as const, text: JSON.stringify(review) }],
          ...(review.status === "response-requires-repair" ? { isError: true } : {}), details: review };
      }
      if (params.evidenceRepairs) throw new Error("evidence repairs require the original recoverPreparationId; do not request another Editor call");
      const model = context.model;
      if (!model) throw new Error("No model selected");
      const profile = await readShortStageProfile(context.cwd, "review");
      const thinkingLevel = pi.getThinkingLevel();
      const selectOptions = (budget: { maxTokens: number; estimatedInputTokens?: number }) => resolveNovelProseModelOptions({ model, stage: "review", ...profile, thinkingLevel,
        estimatedInputTokens: budget.estimatedInputTokens ?? 0,
        maxTokens: profile.maxTokens === undefined ? budget.maxTokens : Math.min(profile.maxTokens, budget.maxTokens) });
      const modelOptions = (budget: { maxTokens: number; estimatedInputTokens?: number }) => {
        const selected = selectOptions(budget);
        return { ...selected, receipt: { ...selected.receipt, researchPolicyVersion: CREATIVE_RESEARCH_VERSION } };
      };
      const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
      const review = await runShortProseReview({ ...params, workspaceRoot: context.cwd, authorizeRetry: novelStageRetryAuthorizer(context, signal), model: `${model.provider}/${model.id}`, thinkingLevel, signal,
        capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens }, resolveModelOptions: modelOptions },
        async (request: Context, budget: { maxTokens: number }) => {
          const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
          if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
          return completeNovelWithResearch({ registry: context.modelRegistry, model, input: request,
            options: { apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...modelOptions(budget).options },
            schema: Type, projectDirectory: runtime.project_directory, domain: runtime.story_mode, stage: "review" });
        }).catch(reviewRecoveryReceipt);
      if (["response-requires-repair", "request-recovery-required", "retry-cancelled"].includes(review.status)) {
        return { content: [{ type: "text" as const, text: JSON.stringify(review) }], isError: review.status !== "retry-cancelled", details: review };
      }
      return { content: [{ type: "text" as const, text: JSON.stringify(review) }], details: review };
    },
  }));
}
