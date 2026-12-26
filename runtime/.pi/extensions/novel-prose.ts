import { createHash, randomUUID } from "node:crypto";
import type { Context, Api, Model } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { generateNovelProse, inspectNovelProseInputs, prepareNovelProseInput, retrieveShortEvidence } from "../scripts/novel-prose-runtime.mjs";
import { resolveNovelProseModelOptions, readNovelStageProfile, readShortStageProfile } from "../scripts/novel-prose-model-options.mjs";
import { readNovelProseProfile, saveNovelProseProfile } from "../scripts/novel-prose-profile.mjs";
import { NovelRevisionSelectionError, readNovelRevisionDraft, reviseNovelProse } from "../scripts/novel-prose-revision.mjs";
import { readNovelProseCostReport } from "../scripts/novel-prose-cost.mjs";
import { prepareNovelProseReview, recordNovelProseReview, confirmNovelProseReview, exportReviewedNovelProse } from "../scripts/novel-prose-publication.mjs";
import { resolveNovelRuntime } from "../scripts/novel-domain-router.mjs";
import { runNovelProseReview } from "../scripts/novel-prose-review-worker.mjs";
import { appendLongProseClientEvent, runLongProseStage } from "../scripts/long-prose-stage.mjs";
import { runLongProseRevisionStage } from "../scripts/long-prose-revision-stage.mjs";
import { adoptLongProseReviewWhenAuthorized, describeLongProseBatchChapter, LONG_PROSE_REVIEW_INSTRUCTION, longProseGenerationBridge, readLongProsePreparationScope, readLongReviewResumeTarget, resolveLongProseStageArguments } from "../scripts/long-prose-dispatch.mjs";
import { recoverAcceptedLongProseReview } from "../scripts/long-prose-review-replay.mjs";
import { completeNovelWithResearch, createNovelResearchRecorder, CREATIVE_RESEARCH_VERSION } from "../scripts/novel-web-research.mjs";
import { CREATIVE_RESEARCH_POLICY, createCreativeResearchExecutor, executeCreativeResearch } from "../../pi-agent/lib/novel/creative-web-research.mjs";
import { assertNovelTaskModel } from "../scripts/novel-task-model-lock.mjs";
import { inspectShortProseLearning, bindShortProseLearningSelection } from "../scripts/short-prose-learning-selection.mjs";
import { saveShortProseResult } from "../scripts/short-prose-save-sequence.mjs";
import { saveArtifact, saveNovelProseRevision } from "./novel-project.ts";
import { assertNovelProseBatchChapter, finishNovelProseBatch } from "../scripts/novel-prose-batch.mjs";
import { confirmNovelProseBatchFromChat } from "../scripts/novel-prose-chat-confirmation.ts";
import { completeShortProseBatchStep, deliverCompletedShortProseBatch } from "../scripts/short-prose-dispatch.mjs";
import { publishShortProseDelivery } from "../scripts/short-prose-delivery.mjs";
import { runShortProseAction, readShortProsePreparationScope } from "../scripts/short-prose-action.mjs";
import { runShortProseReview, shortReviewRecoveryReceipt } from "../scripts/short-prose-review-worker.mjs";
import { novelStageRetryAuthorizer } from "../scripts/novel-stage-retry-ui.ts";

const shortLearningSelectionSchema = Type.Object({
    query: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
    catalog_sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
    selections: Type.Array(Type.Object({ unit_id: Type.String({ minLength: 1 }), scene_anchor: Type.String({ minLength: 4, maxLength: 500 }), reason: Type.String({ minLength: 1, maxLength: 800 }) }), { maxItems: 10 }),
    no_relevant_reason: Type.Optional(Type.String({ minLength: 1, maxLength: 800 })),
});
const SHORT_REQUEST_RECOVERY = " 长短篇连接明确未发送时程序有限重试。用户停止或请求结果未知时保留进度；用户之后要求继续，沿本入口原参数恢复，必要重试确认由程序弹出，取消即停止。不要换准备编号、runId、模型或generationVariantId绕过失败，不把旧失败回执说成新请求再次失败。";
const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }], details: value });
const shortRecoveryResult = (error: unknown) => ({ ...result(error instanceof NovelRevisionSelectionError ? error.receipt : shortReviewRecoveryReceipt(error)), isError: true });
const stableReviewRunId = (projectId: string, chapter: number, isFinal: boolean, draftSha256: string, generationVariantId: string) =>
	`review-${createHash("sha256").update(JSON.stringify({ projectId, chapter, isFinal, draftSha256, generationVariantId })).digest("hex").slice(0, 40)}`;

// Full details remain available to the UI; the controller receives references and decisions.
const stageResult = (value: { receipt?: unknown; runId?: string; revisionRunId?: string; chapter?: number; status?: string; revisionId?: string; preparationId?: string; generationAttemptId?: string;
	savedDraft?: { path?: string; sha256?: string }; savedRevision?: { path?: string; sha256?: string }; confirmation?: unknown;
	reviewId?: string; reviewPath?: string; version?: number; sha256?: string; reviewText?: string; summary?: string; reviewStatus?: string;
	issues?: unknown; blockingRisks?: unknown; advisory?: string[]; continuityPreparation?: unknown; continuityUpdated?: boolean; readyForUserConfirmation?: boolean; automaticallyConfirmed?: boolean }) => ({
	content: [{ type: "text" as const, text: JSON.stringify({ receipt: value.receipt, runId: value.runId, revisionRunId: value.revisionRunId, chapter: value.chapter,
		status: value.status, revisionId: value.revisionId, reviewId: value.reviewId, reviewPath: value.reviewPath,
		preparationId: value.preparationId, generationAttemptId: value.generationAttemptId,
		version: value.version, sha256: value.sha256, confirmation: value.confirmation,
		savedDraft: value.savedDraft && { path: value.savedDraft.path, sha256: value.savedDraft.sha256 },
		savedRevision: value.savedRevision && { path: value.savedRevision.path, sha256: value.savedRevision.sha256 },
		summary: value.summary, reviewStatus: value.reviewStatus, issues: value.issues,
		blockingRisks: value.blockingRisks, continuityUpdated: value.continuityUpdated ?? false,
		continuityPreparation: value.continuityPreparation,
		readyForUserConfirmation: value.readyForUserConfirmation, automaticallyConfirmed: value.automaticallyConfirmed,
		advisory: value.advisory, nextStep: value.automaticallyConfirmed ? "已按项目偏好自动确认；继续执行 Continuity"
			: value.automaticallyConfirmed === false && value.readyForUserConfirmation === false ? "按审稿问题进入原修订或规划路线；不得确认或写 Continuity"
			: "沿原确认入口处理审后版本；已有有效整卷批次授权时采用并继续Continuity，否则等待用户决定" }) }], details: value,
});

async function stageOptions(workspaceRoot: string, projectId: string, model: Model<Api>, stage: string, thinkingLevel: string) {
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
	await assertNovelTaskModel({ projectDirectory: runtime.project_directory, projectId: runtime.project_id, model });
	const profile = runtime.story_mode === "long" ? await readNovelStageProfile(workspaceRoot, stage, { longCreationProfile: runtime.long_configuration?.profile }) : await readShortStageProfile(workspaceRoot, stage);
	const selectOptions = (budget: { maxTokens: number; estimatedInputTokens?: number }) => resolveNovelProseModelOptions({ model, stage, ...profile, thinkingLevel,
		longCreationProfile: runtime.story_mode === "long" ? runtime.long_configuration?.profile : undefined,
		estimatedInputTokens: budget.estimatedInputTokens ?? 0,
		maxTokens: profile.maxTokens === undefined ? budget.maxTokens : Math.min(profile.maxTokens, budget.maxTokens) });
	const selected = (budget: { maxTokens: number; estimatedInputTokens?: number }) => {
        const value = selectOptions(budget);
        return { ...value, receipt: { ...value.receipt, researchPolicyVersion: CREATIVE_RESEARCH_VERSION } };
    };
    selected({ maxTokens: model.maxTokens }); // Invalid profiles fail before any paid stage.
	return selected;
}

async function completeStage(context: ExtensionContext, projectId: string, stage: string, model: Model<Api>, input: Context,
    options: Parameters<ExtensionContext["modelRegistry"]["complete"]>[2],
    observation?: { status: string; firstTextAt: string | null; completedAt?: string }, onFirstText?: (timestamp: string) => Promise<void>) {
    const statusKey = `novel-stage:${randomUUID()}`;
    const label = stage === "review" ? "正在审查正文…" : stage === "revision" ? "正在修订正文…"
        : stage === "learning" ? "正在整理创作资料…" : "正在生成正文…";
    try { context.ui?.setStatus?.(statusKey, label); } catch { /* Display failures cannot interrupt paid work. */ }
    try {
        if (stage === "learning") return await context.modelRegistry.complete(model, input, options);
        const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId });
        // Routine Editor checks supplied story facts; fictional terms must not start a research loop.
        // Concrete missing external evidence remains a source finding for explicit follow-up.
        if (stage === "review" && runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1") {
            return await context.modelRegistry.complete(model, input, options);
        }
        return await completeNovelWithResearch({ registry: context.modelRegistry, model, input, options, schema: Type,
            projectDirectory: runtime.project_directory, domain: runtime.story_mode, stage, observation, onFirstText });
    } finally {
        try { context.ui?.setStatus?.(statusKey, undefined); } catch { /* Observation only. */ }
    }
}

export default function novelProseExtension(pi: ExtensionAPI) {
    const deliverShortResult = async (projectId: string, completed: Awaited<ReturnType<typeof deliverCompletedShortProseBatch>>,
        signal: AbortSignal | undefined, context: ExtensionContext) => publishShortProseDelivery(pi, context,
            await deliverCompletedShortProseBatch({ workspaceRoot: context.cwd, projectId, signal }, completed), signal);
    const finishShortBatchStep = async (params: { projectId: string; chapter: number; isFinal: boolean; reviewAndAdopt?: boolean },
        saved: Awaited<ReturnType<typeof saveShortProseResult>>, signal: AbortSignal | undefined, context: ExtensionContext) => {
        if (!['saved-draft', 'saved-revision'].includes(saved.status) || params.reviewAndAdopt === false) return saved;
        const options = { ...params, workspaceRoot: context.cwd, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal) };
        if (!await assertNovelProseBatchChapter({ ...options, allowDelivered: true })) return saved;
        const model = context.model;
        if (!model) throw new Error("No model selected");
        const thinkingLevel = pi.getThinkingLevel();
        const select = await stageOptions(context.cwd, params.projectId, model, "review", thinkingLevel);
        return completeShortProseBatchStep({ ...options, model: `${model.provider}/${model.id}`, thinkingLevel,
            capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens }, resolveModelOptions: select }, saved,
            async (input: Context, budget: { maxTokens: number }) => {
                const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
                if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
                return completeStage(context, params.projectId, "review", model, input,
                    { apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...select(budget).options });
            });
    };
    for (const operation of ["search", "read"] as const) {
        pi.registerTool(defineTool({
            name: operation === "search" ? "search_novel_background" : "read_novel_background",
            label: operation === "search" ? "查证创作背景" : "读取背景资料",
            description: CREATIVE_RESEARCH_POLICY,
            parameters: Type.Object({ projectId: Type.String({ minLength: 1 }),
                query: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })), url: Type.Optional(Type.String({ maxLength: 2000 })) }, { additionalProperties: false }),
            async execute(_id, params, signal, _update, context) {
                const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
                if (!runtime.runtime_ready) throw new Error("Novel runtime is unavailable");
                const record = await createNovelResearchRecorder(runtime.project_directory);
                const call = operation === "search" ? { name: "web_search", arguments: { query: params.query } }
                    : { name: "web_fetch", arguments: { url: params.url } };
                await record("request.json", call);
                try {
                    let execute = executeCreativeResearch;
                    if (context.model?.provider === "deepseek" && new URL(context.model.baseUrl).origin === "https://api.deepseek.com") {
                        const auth = await context.modelRegistry.getApiKeyAndHeaders(context.model);
                        if (!auth.ok || !auth.apiKey) throw new Error("DeepSeek 背景查询缺少可用凭据");
                        execute = createCreativeResearchExecutor(context.model, auth.apiKey);
                    }
                    const research = await execute(call, signal, undefined);
                    await record("result.json", research);
                    return result(research);
                } catch (error) {
                    await record("failure.json", { retrieved: false, error: error instanceof Error ? error.message : "背景资料暂不可用" });
                    throw error;
                }
            },
        }));
    }
	pi.registerTool(defineTool({
		name: "run_long_prose_stage", label: "生成并审查当前长篇章节",
		description: "long short-craft-v1 正常新章的生成入口：已批准整卷内可直接传projectId、chapter，程序读取真实批准章纲、原目标篇幅、稳定runId和默认日常审稿要求；本轮明确目标可传targetChars。一次完成来源重读、Writer、原文保存、独立Editor和授权内采用，外层不再inspect/prepare/generate/save/record逐步调度。模型与强度沿用户设置，Writer使用精简材料和自然表达政策。无批次时须给齐已确认参数，不猜篇幅。第1章独立试写才用independent-sample；旧准备沿原preparationId恢复，旧runId不更换。仅实质问题触发修订，采用后仍执行原Continuity inspect/commit。" + SHORT_REQUEST_RECOVERY,
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), runId: Type.Optional(Type.String({ pattern: "^[a-zA-Z0-9_-]{1,120}$" })),
			chapter: Type.Integer({ minimum: 1 }), version: Type.Optional(Type.Integer({ minimum: 1 })), isFinal: Type.Optional(Type.Boolean()),
			expectedOutlineSha256: Type.Optional(Type.String({ pattern: "^[a-f0-9]{64}$" })), targetChars: Type.Optional(Type.Integer({ minimum: 1 })),
			targetScope: Type.Optional(Type.Union([Type.Literal("independent-sample"), Type.Literal("long-chapter")])),
			reviewInstruction: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })),
			expressionNeeds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { maxItems: 6 })),
		}),
		async execute(_id, params, signal, update, context) {
			signal?.throwIfAborted();
			params = await resolveLongProseStageArguments({ ...params, workspaceRoot: context.cwd });
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("long prose stage requires the new long fusion profile");
			const model = context.model;
			if (!model) throw new Error("No model selected");
			const thinkingLevel = pi.getThinkingLevel();
			const clickedAt = new Date().toISOString();
			const clicked = await appendLongProseClientEvent({ workspaceRoot: context.cwd, projectId: params.projectId, runId: params.runId, chapter: params.chapter,
				phase: "clicked", at: clickedAt, detail: { clickedAt, timingScope: "client-action" } });
			update?.(result(clicked));
			const profiles: Record<string, Awaited<ReturnType<typeof stageOptions>>> = {
				learning: await stageOptions(context.cwd, params.projectId, model, "learning", thinkingLevel),
				draft: await stageOptions(context.cwd, params.projectId, model, "draft", thinkingLevel),
				review: await stageOptions(context.cwd, params.projectId, model, "review", thinkingLevel),
			};
			const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
			if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
			const stage = await runLongProseStage({ ...params, workspaceRoot: context.cwd, model: `${model.provider}/${model.id}`, thinkingLevel, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal),
				capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens }, resolveStageOptions: profiles,
				modelConfigs: Object.fromEntries(Object.entries(profiles).map(([stage, select]) => [stage, select({ maxTokens: model.maxTokens }).receipt])),
				onProgress: (event: { phase: string; runId: string }) => update?.(result(event)),
			}, (stage: string, input: Context, budget: { maxTokens: number }, observation: { status: string; firstTextAt: string | null; completedAt?: string }, onFirstText?: (timestamp: string) => Promise<void>) => {
				const modelOptions = { apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...profiles[stage](budget).options };
				return completeStage(context, params.projectId, stage, model, input, modelOptions, stage === "draft" ? observation : undefined, onFirstText);
			});
			const displayedAt = new Date().toISOString();
			const finalDisplay = await appendLongProseClientEvent({ workspaceRoot: context.cwd, projectId: params.projectId, runId: params.runId, chapter: params.chapter,
				phase: "final-display", at: displayedAt, detail: { displayedAt, timingScope: "client-notification", reviewStatus: stage.reviewStatus } });
			update?.(result(finalDisplay));
			return stageResult(stage);
		},
	}));
	const independentReviewTool = defineTool({
		name: "run_novel_prose_review", label: "独立审稿或局部修订复核",
		description: "仅审已有当前稿，不重新生成。短篇按运行域转入当前独立短篇Editor，已有当前版本审稿直接复用；不会运行长篇审稿链。内部读取完整当前正文和来源并独立审查；普通小动作省略、轻微重复、措辞偏好只列建议，不引发自动改稿。修后传previousReviewId与已提交revisionId，验证旧审稿来源和局部差异后定向复核；无法证明范围则完整审查。格式恢复复用原响应，不让外层重抄报告或换ID重审。有效批次/auto授权且pass无待修问题或风险时沿原合同采用，Continuity仍按原流程完成。" + SHORT_REQUEST_RECOVERY,
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), runId: Type.Optional(Type.String({ pattern: "^[a-zA-Z0-9_-]{1,120}$" })), chapter: Type.Integer({ minimum: 1 }), isFinal: Type.Boolean(), reviewInstruction: Type.String({ minLength: 1, maxLength: 4000 }), generationVariantId: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
			preparationId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$", description: "已有审稿准备时沿原ID恢复；原正文和来源绑定必须仍有效。省略时准备新审稿。" })),
			previousReviewId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$" })), revisionId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$" })) }),
		async execute(_id, params, signal, update, context) {
			signal?.throwIfAborted();
			const model = context.model;
			if (!model) throw new Error("No model selected");
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			if (runtime.story_mode === "short") {
				const thinkingLevel = pi.getThinkingLevel();
				const select = await stageOptions(context.cwd, params.projectId, model, "review", thinkingLevel);
				const options = { ...params, workspaceRoot: context.cwd, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal), model: `${model.provider}/${model.id}`, thinkingLevel,
					capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens }, resolveModelOptions: select };
				try {
					const review = await runShortProseReview(options, async (input: Context, budget: { maxTokens: number }) => {
						const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
						if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
						return completeStage(context, params.projectId, "review", model, input,
							{ apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...select(budget).options });
					});
					const completed = await completeShortProseBatchStep(options, { ...review, status: "saved-draft" },
						() => { throw new Error("completed short review cannot request a second Editor"); }, review);
					return result(await deliverShortResult(params.projectId, completed, signal, context));
				} catch (error) { return shortRecoveryResult(error); }
			}
			const longFusion = runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1";
			if (longFusion && params.preparationId) {
				const { replayed, ...resumed } = await readLongReviewResumeTarget({ ...params, signal, workspaceRoot: context.cwd });
				if (replayed) return stageResult(replayed);
				params = { ...params, ...resumed };
			}
			const currentDraft = await readNovelRevisionDraft({ ...params, workspaceRoot: context.cwd });
			const reviewRunId = params.runId ?? stableReviewRunId(params.projectId, params.chapter, params.isFinal, currentDraft.sha256, params.generationVariantId ?? "default-v1");
			let replayed = longFusion ? await recoverAcceptedLongProseReview({ ...params, workspaceRoot: context.cwd,
				signal, runId: reviewRunId, generationVariantId: params.generationVariantId ?? "default-v1" }) : null;
			// Old recorded sessions used the project default before stable review
			// IDs were introduced. Only that known implicit identity is compatible.
			if (!replayed && longFusion && params.runId === undefined) replayed = await recoverAcceptedLongProseReview({ ...params,
				workspaceRoot: context.cwd, signal, runId: `project-${runtime.project_id}`, generationVariantId: params.generationVariantId ?? "default-v1" });
			if (longFusion) {
				const clickedAt = new Date().toISOString();
				const clicked = await appendLongProseClientEvent({ workspaceRoot: context.cwd, projectId: params.projectId, runId: reviewRunId, chapter: params.chapter,
					phase: "clicked", at: clickedAt, detail: { clickedAt, actionKind: "standalone-review", timingScope: "client-action" } });
				update?.(result(clicked));
			}
			const recordFinalDisplay = async (reviewStatus: string) => {
				if (!longFusion) return null;
				const displayedAt = new Date().toISOString();
				const event = await appendLongProseClientEvent({ workspaceRoot: context.cwd, projectId: params.projectId, runId: reviewRunId, chapter: params.chapter,
					phase: "final-display", at: displayedAt, detail: { displayedAt, actionKind: "standalone-review", timingScope: "client-notification", reviewStatus } });
				update?.(result(event));
				return event;
			};
			if (replayed) {
				await recordFinalDisplay(replayed.reviewStatus);
				return stageResult({ ...replayed, runId: reviewRunId, chapter: params.chapter });
			}
			const prepared = await prepareNovelProseReview({ ...params, workspaceRoot: context.cwd });
			const thinkingLevel = pi.getThinkingLevel();
			const modelOptions = await stageOptions(context.cwd, params.projectId, model, "review", thinkingLevel);
			const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
			if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
			if (longFusion) update?.(result({ runId: reviewRunId, phase: "reviewing", actionKind: "standalone-review" }));
			const review = await runNovelProseReview({ ...params, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal), runId: reviewRunId, allowLegacyProjectRunIdRecovery: longFusion && params.runId === undefined,
				generationVariantId: params.generationVariantId ?? "default-v1", prepared, preparationId: prepared.preparationId, workspaceRoot: context.cwd,
				model: `${model.provider}/${model.id}`, thinkingLevel, resolveModelOptions: modelOptions, capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens } },
				(request: Context, budget: { maxTokens: number }) => completeStage(context, params.projectId, "review", model, request, { apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, maxTokens: budget.maxTokens,
					...modelOptions(budget).options }));
			signal?.throwIfAborted();
			if (longFusion) update?.(result({ runId: reviewRunId, phase: "review-completed", actionKind: "standalone-review", reviewId: review.reviewId, reviewStatus: review.reviewStatus }));
			const adopted = longFusion ? await adoptLongProseReviewWhenAuthorized({ ...params, workspaceRoot: context.cwd, signal }, review) : review;
			await recordFinalDisplay(review.reviewStatus);
			return stageResult({ ...adopted, runId: reviewRunId, chapter: params.chapter });
		},
	});
	pi.registerTool(independentReviewTool);
	pi.registerTool(defineTool({
		name: "prepare_novel_prose_review", label: "读取完整新稿与复审依据",
		description: "只读审稿材料的诊断入口，不执行审稿。正常长篇已有稿直接run_novel_prose_review，不先调本工具；长篇默认只返回绑定和下一步，includeMaterial=true才将完整材料返回外层。短篇仍须run_short_prose_review实际执行Editor，不能读取后自行宣告通过。不新增确认。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapter: Type.Integer({ minimum: 1 }), isFinal: Type.Boolean(), includeMaterial: Type.Optional(Type.Boolean()) }),
		async execute(_id, params, _signal, _update, context) {
			const prepared = await prepareNovelProseReview({ ...params, workspaceRoot: context.cwd });
			const runtime = resolveNovelRuntime({ ...params, workspaceRoot: context.cwd });
			if (runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1" || params.includeMaterial) return result(prepared);
			return { ...result({ preparationId: prepared.preparationId, draft: { path: prepared.draft.path, version: prepared.draft.version, sha256: prepared.draft.sha256 },
				nextAction: { preferredTool: "run_novel_prose_review", arguments: { projectId: params.projectId, chapter: params.chapter,
					isFinal: params.isFinal, preparationId: prepared.preparationId, reviewInstruction: LONG_PROSE_REVIEW_INSTRUCTION } },
				instruction: "这里只读取绑定；尚未执行审稿。独立Editor会自行读取完整材料，外层不要手填pass。" }), details: prepared };
		},
	}));
	pi.registerTool(defineTool({
		name: "record_novel_prose_review", label: "保存当前完整稿复审",
		description: "正常长篇不要手写调用此工具，应直接run_novel_prose_review。为兼容旧控制器，long short-craft-v1调用本工具会校验旧准备绑定并执行或恢复真实独立Editor，忽略外层手填的报告和pass结论；完成后按既有授权采用。短篇仍仅恢复run_short_prose_review已落盘响应，不能删改诊断。其他旧域保存合同不变。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), preparationId: Type.String({ pattern: "^[a-f0-9-]{36}$" }),
			reviewText: Type.String({ minLength: 1, maxLength: 40000 }),
			responseRepairJson: Type.Optional(Type.String({ minLength: 1, maxLength: 80000, description: "仅原独立审稿响应的JSON语法损坏时填写；保持诊断原文字词、顺序与结论，不能删除阻断或补造审稿判断。原响应保持不变，不重新付费请求。" })),
			reviewStatus: Type.Optional(Type.Union([Type.Literal("pass"), Type.Literal("changes_required"), Type.Literal("blocked")])),
			antiAi: Type.Optional(Type.Object({ status: Type.Union([Type.Literal("pass"), Type.Literal("issues_found"), Type.Literal("blocked")]), findings: Type.String({ minLength: 1, maxLength: 4000 }), evidence: Type.String({ minLength: 1, maxLength: 4000 }) })),
			revisionRequests: Type.Optional(Type.Array(Type.Object({ description: Type.String({ minLength: 1, maxLength: 4000 }), evidence: Type.String({ minLength: 1, maxLength: 4000 }), revisionDirection: Type.String({ minLength: 1, maxLength: 4000 }) }), { maxItems: 50 })),
			blockingRisks: Type.Array(Type.Object({ kind: Type.Union(["source", "continuity", "user-constraint", "copying"].map(value => Type.Literal(value))), description: Type.String({ minLength: 1, maxLength: 4000 }), evidence: Type.String({ minLength: 1, maxLength: 4000 }) }), { maxItems: 50 }),
			advisory: Type.Array(Type.String({ minLength: 1, maxLength: 2000 }), { maxItems: 50 }) }),
		async execute(_id, params, signal, update, context) {
			signal?.throwIfAborted();
			const runtime = resolveNovelRuntime({ ...params, workspaceRoot: context.cwd });
			if (runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1") {
				const { replayed, ...target } = await readLongReviewResumeTarget({ projectId: params.projectId, preparationId: params.preparationId, signal, workspaceRoot: context.cwd });
				if (replayed) return stageResult(replayed);
				return independentReviewTool.execute(_id, { projectId: params.projectId, ...target }, signal, update, context);
			}
			return result(await recordNovelProseReview({ ...params, workspaceRoot: context.cwd }));
		},
	}));
	pi.registerTool(defineTool({
		name: "confirm_novel_prose_review", label: "确认正文批次或审后版本",
		description: "由当前模型结合完整对话、最新用户回复、已展示章纲和保存进度理解是否启动及章节范围，不按关键词或固定口令判断。只有用户实际同意启动正文才调用batchAction=start，并填写chapterStart、chapterEnd（长篇另加volume）；继续沿用上下文中的范围，用户明确改变范围才更新，不把有限章节请求扩大成整本。修改、暂停、提问、引用他人话或沉默不等于授权；确有歧义才询问。程序记录真实用户回复并核验已展示章纲版本和范围，不再解析用户措辞。失败重试复用当前章纲，不要求重贴或重复确认。成功章节沿原独立审稿核验后采用，批次内不逐章弹窗。范围内全部完成后batchAction=finish加batchId，核验原稿与审稿版本、导出交付并停止，不续写范围外章节；批次末章不等于全书终章。原单章审后确认仍可只传reviewId，场景重写不扩大授权。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), reviewId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$" })),
			batchAction: Type.Optional(Type.Union([Type.Literal("start"), Type.Literal("finish")])),
			chapterStart: Type.Optional(Type.Integer({ minimum: 1, description: "batchAction=start必填；模型根据用户意图与当前进度确定的首章。" })),
			chapterEnd: Type.Optional(Type.Integer({ minimum: 1, description: "batchAction=start必填；本次用户同意的末章，不能默认扩大到全书。" })),
			learningQuery: Type.Optional(Type.String({ minLength: 1, maxLength: 2000, description: "短篇正文启动时可同时提供本章表达检索需要；成功后直接返回完整来源和选材目录。" })),
			volume: Type.Optional(Type.Integer({ minimum: 1 })), batchId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$" })) }),
		async execute(_id, params, signal, _update, context) {
			if (params.batchAction) {
				if (params.reviewId) throw new Error("batch confirmation and individual review cannot be combined");
				if (params.batchAction === "start") {
					const batch = await confirmNovelProseBatchFromChat({ ...params, workspaceRoot: context.cwd, signal }, context);
					const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
					if (runtime.story_mode === "short" && batch.status === "approved" && !batch.idempotent) {
						signal?.throwIfAborted();
						const options = { workspaceRoot: context.cwd, projectId: params.projectId, chapter: batch.chapterStart,
							isFinal: batch.firstChapterIsFinal, learningQuery: params.learningQuery };
						try {
							const [inputs, learning] = await Promise.all([inspectNovelProseInputs(options), inspectShortProseLearning(options)]);
							return result({ ...batch, proseInputs: { ...inputs, ...(learning ? { shortLearningSelection: learning } : {}) },
								nextStep: "真实正文启动确认已记录，同时已从磁盘读取完整当前来源和选材目录。依据这些材料选择后直接 prepare_novel_prose_input(generateAndSave=true)，无需重复 inspect；需要改变检索 query 时才重新 inspect。" });
						} catch (error) {
							signal?.throwIfAborted();
							return result({ ...batch, preparation: { status: "blocked", error: error instanceof Error ? error.message : String(error) },
								nextStep: "正文启动确认已成功保存，当前是材料准备失败。保留该授权并报告具体缺失；修复后沿 inspect_novel_prose_inputs 恢复准备，不重复要求确认，不绕过来源核验或重新生成已有稿。" });
						}
					}
					const dispatch = batch.status === "approved" && !batch.idempotent
						? await describeLongProseBatchChapter({ workspaceRoot: context.cwd, projectId: params.projectId, chapter: batch.chapterStart }) : null;
					return result({ ...batch, ...(dispatch ? { nextAction: dispatch } : {}) });
				}
				const delivery = await finishNovelProseBatch({ ...params, workspaceRoot: context.cwd, signal });
				signal?.throwIfAborted();
				const exported = await exportReviewedNovelProse({ projectId: params.projectId, workspaceRoot: context.cwd,
					chapters: delivery.chapters.map((item: { chapter: number }) => item.chapter) });
				return result({ ...delivery, export: exported, nextStep: "本批已交付，直接展示正文或整本文稿并结束；不再询问验收，不自动重写。用户之后可直接提出修改。" });
			}
			if (params.batchId !== undefined || params.chapterStart !== undefined || params.chapterEnd !== undefined || params.volume !== undefined) throw new Error("batch parameters require an explicit batchAction");
			return result(await confirmNovelProseReview({ ...params, workspaceRoot: context.cwd, signal }, async (review: { chapter: number; version: number; text: string; reviewText: string; advisory: string[] }) => {
				if (!context.hasUI) throw new Error("User prose confirmation UI is unavailable");
				return context.ui.confirm("确认当前正文版本", `接受第 ${review.chapter} 章 v${review.version} 吗？\n\n${review.reviewText}\n\n建议（不作文学硬门）：\n${review.advisory.join("\n")}\n\n当前完整正文：\n${review.text}`, { signal });
			}));
		},
	}));
	pi.registerTool(defineTool({
		name: "export_reviewed_novel_prose", label: "导出已确认正文",
		description: "只导出当前已完成复审并经用户确认的版本；重新校验正文、审查和固定上游哈希。可选指定章节，否则导出全部受管理章节；输出明确区分完整作品和所选章节。旧导出不覆盖，任何过期或待审版本都拒绝。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapters: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, maxItems: 1000 })) }),
		async execute(_id, params, _signal, _update, context) { return result(await exportReviewedNovelProse({ ...params, workspaceRoot: context.cwd })); },
	}));
	pi.registerTool(defineTool({
		name: "read_novel_prose_cost", label: "读取正文链完整用量",
		description: "按 attempt 去重汇总，包括失败及未知费用；同时返回按稳定 runId 归并的外层动作、客户端时序和 StageJob 账本。规划、正文、修订及连续性调用分别保留来源与未知状态，不把未接入的提供端账单冒充为零。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapter: Type.Optional(Type.Integer({ minimum: 1 })) }),
		async execute(_id, params, _signal, _update, context) {
			return result(await readNovelProseCostReport({ ...params, workspaceRoot: context.cwd }));
		},
	}));
	pi.registerTool(defineTool({
		name: "inspect_novel_revision_draft", label: "读取当前可修订稿",
		description: "读取当前章已保存草稿及版本、哈希；无任意路径参数。短篇传userInstruction时返回修订选材目录，提交revise时将返回的revision_instruction逐字用作userInstruction，query与catalog_sha256也须同一目录。要求变化重新inspect，不改用prose目录。",
        parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapter: Type.Integer({ minimum: 1 }), userInstruction: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })), learningQuery: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })) }),
        async execute(_id, params, _signal, _update, context) {
            const { runtime, ...draft } = await readNovelRevisionDraft({ ...params, workspaceRoot: context.cwd });
            const learning = runtime.story_mode === "short" && params.userInstruction
                ? await inspectShortProseLearning({ ...params, workspaceRoot: context.cwd, stage: "revision" }) : null;
            return result(learning ? { ...draft, shortLearningSelection: learning } : draft);
		},
	}));
	pi.registerTool(defineTool({
		name: "revise_novel_prose", label: "定点修订已保存正文",
		description: "按当前稿版本和哈希局部修订；local提供1-3处精确选区，scene仍须界面确认，范围外原样保留。新长篇的日常修订优先saveResult=true并传previousReviewId，合并提交、独立复核与授权内采用。短篇有效整本批次内saveResult=true也默认连续提交、回读、定向复审并采用通过稿；同轮超过3处时分批修完再统一复审，中间批次reviewAndAdopt=false。重复动作复用同一提交和审稿，不再commit或再审一遍；reviewAndAdopt=false才仅保存。短篇选材仍用当前inspect目录和原revision_instruction，完整复制64位catalog_sha256。沿原请求恢复格式和已付费结果，不换指令或variant重买。默认saveResult=false为预览。普通建议无需修订，已有来源能纠正的草稿错误先局部恢复，不把它变成新的用户选择。" + SHORT_REQUEST_RECOVERY,
		parameters: Type.Object({
			projectId: Type.String({ minLength: 1 }), chapter: Type.Integer({ minimum: 1 }), isFinal: Type.Boolean(),
			draftVersion: Type.Integer({ minimum: 0 }), draftSha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
			userInstruction: Type.String({ minLength: 1, maxLength: 4000 }),
			generationVariantId: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
			saveResult: Type.Optional(Type.Boolean()),
			reviewAndAdopt: Type.Optional(Type.Boolean({ description: "短篇有效整本批次内，saveResult=true默认连续独立复审并采用通过稿；false仅保存，保留原恢复路径。" })),
			previousReviewId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$" })),
			runId: Type.Optional(Type.String({ pattern: "^[a-zA-Z0-9_-]{1,120}$" })),
            shortLearningSelection: Type.Optional(shortLearningSelectionSchema),
			revisionMode: Type.Optional(Type.Union([Type.Literal("local"), Type.Literal("scene")])),
			selectedSpans: Type.Optional(Type.Array(Type.Object({ spanId: Type.String({ minLength: 1 }), expectedText: Type.String({ minLength: 1, maxLength: 4000 }), occurrence: Type.Optional(Type.Integer({ minimum: 1 })) }), { minItems: 1, maxItems: 3 })),
			scene: Type.Optional(Type.Object({ sceneId: Type.String({ minLength: 1 }), expectedText: Type.String({ minLength: 1, maxLength: 24000 }), occurrence: Type.Optional(Type.Integer({ minimum: 1 })) })),
		}, { additionalProperties: false }),
		async execute(_id, params, signal, update, context) {
			signal?.throwIfAborted();
			const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId });
			const longCombined = params.saveResult && runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1";
			if (params.saveResult && runtime.story_mode !== "short" && !longCombined) throw new Error("combined revision requires the new long fusion profile");
			const execute = async (action: { working?: Awaited<ReturnType<typeof reviseNovelProse>>; sceneConfirmed?: boolean;
				checkpoint: (progress: { working?: Awaited<ReturnType<typeof reviseNovelProse>>; sceneConfirmed?: boolean }) => Promise<void> }) => {
			const model = context.model;
			if (!model) throw new Error("No model selected");
			const thinkingLevel = pi.getThinkingLevel();
			const modelOptions = await stageOptions(context.cwd, params.projectId, model, "revision", thinkingLevel);
			let sceneConfirmed = action.sceneConfirmed ?? false;
			if (params.revisionMode === "scene" && !sceneConfirmed) {
				if (!params.scene || !context.hasUI) throw new Error("User scene confirmation UI is unavailable");
				sceneConfirmed = await context.ui.confirm("确认重写单一场景", `仅重写以下范围，保留其他正文和已确认剧情。\n\n${params.scene.expectedText}\n\n修改要求：${params.userInstruction}`, { signal });
				if (!sceneConfirmed) return result({ status: "cancelled" });
				await action.checkpoint({ sceneConfirmed });
			}
			if (!action.working && params.shortLearningSelection) await bindShortProseLearningSelection({ ...params, workspaceRoot: context.cwd, stage: "revision" }, params.shortLearningSelection);
			if (longCombined) {
				const profiles = { revision: modelOptions, review: await stageOptions(context.cwd, params.projectId, model, "review", thinkingLevel) };
				const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
				if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
				return stageResult(await runLongProseRevisionStage({ ...params, sceneConfirmed, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal), workspaceRoot: context.cwd,
					model: `${model.provider}/${model.id}`, thinkingLevel, capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens },
					resolveStageOptions: profiles, modelConfigs: Object.fromEntries(Object.entries(profiles).map(([stage, select]) => [stage, select({ maxTokens: model.maxTokens }).receipt])),
					onProgress: (event: { phase: string }) => update?.(result(event)),
				}, (stage: "revision" | "review", request: Context, budget: { maxTokens: number }) => completeStage(context, params.projectId, stage, model, request,
					{ apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...profiles[stage](budget).options })));
			}
            const working = action.working ?? await reviseNovelProse({ ...params, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal), generationVariantId: params.generationVariantId ?? "default-v1", sceneConfirmed, workspaceRoot: context.cwd, model: `${model.provider}/${model.id}`, thinkingLevel, resolveModelOptions: modelOptions, capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens } }, async (input: Context, budget: { maxTokens: number }) => {
				const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
				if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
				return completeStage(context, params.projectId, "revision", model, input, { apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...modelOptions(budget).options });
			});
			if (!params.saveResult) return result(working);
			await action.checkpoint({ working });
			const saved = await saveShortProseResult(working,
				(value: { revisionId: string }) => saveNovelProseRevision({ workspaceRoot: context.cwd, projectId: params.projectId, revisionId: value.revisionId }),
				() => readNovelRevisionDraft({ workspaceRoot: context.cwd, projectId: params.projectId, chapter: params.chapter }), signal);
			return result(await finishShortBatchStep(params, saved, signal, context));
			};
			if (!params.saveResult || runtime.story_mode !== "short") return execute({ checkpoint: async () => {} });
			return runShortProseAction({ ...params, workspaceRoot: context.cwd, signal,
				model: context.model && `${context.model.provider}/${context.model.id}`, thinkingLevel: pi.getThinkingLevel() }, "revision", async action =>
				(await execute(action)).details).then(value => deliverShortResult(params.projectId, value, signal, context)).then(result).catch(shortRecoveryResult);
		},
	}));
	pi.registerTool(defineTool({
		name: "read_novel_prose_profile",
		label: "读取作品口吻配置",
		description: "读取当前绑定作品可选口吻配置及版本；未配置返回 null，不阻断写作。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
		async execute(_id, params, _signal, _update, context) {
			return result(await readNovelProseProfile({ ...params, workspaceRoot: context.cwd }));
		},
	}));
	pi.registerTool(defineTool({
		name: "save_novel_prose_profile",
		label: "保存用户口吻偏好",
		description: "仅在用户明确要求设置或恢复作品口吻时调用。先读取版本；口吻不改变事实/视角/时态。参照仅接受用户提供的有权使用片段或其明确认可的本作片段，最多200字；保存非空参照必须通过真人确认。不得从学习原文抽取或自动认可生成稿。",
		parameters: Type.Object({
			projectId: Type.String({ minLength: 1 }),
			expectedRevision: Type.Union([Type.Null(), Type.String({ pattern: "^[a-f0-9-]{36}$" })]),
			useDefault: Type.Optional(Type.Boolean()),
			voicePreference: Type.Optional(Type.String({ maxLength: 200 })),
			referenceExcerpt: Type.Optional(Type.String({ maxLength: 200 })),
		}),
		async execute(_id, params, _signal, _update, context) {
			let referenceApproved = false;
			if (params.referenceExcerpt?.trim()) {
				if (!context.hasUI) throw new Error("User reference approval UI is unavailable");
				referenceApproved = await context.ui.confirm("确认作品口吻参照", `你确认有权使用并认可以下完整片段作为口吻参照吗？仅参考表达，不搬用剧情。\n\n${params.referenceExcerpt}`);
				if (!referenceApproved) throw new Error("User did not approve the prose reference");
			}
			return result(await saveNovelProseProfile({ ...params, referenceApproved, workspaceRoot: context.cwd }));
		},
	}));
	pi.registerTool(defineTool({
		name: "inspect_novel_prose_inputs",
		label: "读取当前正文上游",
		description: "正文输入诊断入口，受控读取人物、章纲和连续性。正常新长篇直接run_long_prose_stage，内部已完成这些读取。long short-craft-v1默认仅返回来源绑定，includeMaterial=true才将完整原文返回外层；短篇默认不查本地学习库；确有需要时传learningQuery查询可选材料。不接受任意路径。",
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), chapter: Type.Integer({ minimum: 1 }), isFinal: Type.Boolean(), includeMaterial: Type.Optional(Type.Boolean()), learningQuery: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })) }),
		async execute(_id, params, _signal, _update, context) {
			const options = { ...params, workspaceRoot: context.cwd };
			const inputs = await inspectNovelProseInputs(options);
			const runtime = resolveNovelRuntime(options);
			if (runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1" && !params.includeMaterial) {
				return { ...result({ ...inputs, inputs: inputs.inputs.map(({ content, ...binding }: { content: string; role: string; path: string; sha256: string }) => binding),
					instruction: "已从磁盘核验完整来源；新章直接run_long_prose_stage(projectId,chapter,本轮明确targetChars可选)。旧preparationId沿generate_novel_prose恢复，不换ID重写。" }), details: inputs };
			}
			const learning = await inspectShortProseLearning(options);
			return result(learning ? { ...inputs, shortLearningSelection: learning } : inputs);
		},
	}));
	pi.registerTool(defineTool({
		name: "prepare_novel_prose_input",
		label: "准备当前章正文输入",
		description: "默认只准备输入。正常long short-craft-v1新章用run_long_prose_stage；旧准备沿原preparationId恢复。短篇新章结合本章章纲、前章采用稿和适用案例编写chapterWritingPrompt，单独交给本章Writer。本地学习可不用；仅主动选材时提交shortLearningSelection。短篇generateAndSave=true在有效整本批次内连续生成、保存回读、独立Editor和采用通过稿；已返回reviewStatus不要再save、commit或重复审稿。成功后继续本批下一章，末章自动核验导出；已返回delivery直接展示原稿链接及剩余建议并结束，不再finish或抄写全文。reviewAndAdopt=false才仅保存，非批次保持原保存行为。准备编号与已完成稿持久化，重复调用复用同一保存和审稿，交付失败只恢复交付。不接受会话历史。" + SHORT_REQUEST_RECOVERY,
		parameters: Type.Object({
			projectId: Type.String({ minLength: 1 }),
			chapter: Type.Integer({ minimum: 1 }),
			version: Type.Optional(Type.Integer({ minimum: 1 })),
			isFinal: Type.Boolean(),
			expectedOutlineSha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
			generationVariantId: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
			targetChars: Type.Integer({ minimum: 1 }),
			generateAndSave: Type.Optional(Type.Boolean()),
			chapterWritingPrompt: Type.Optional(Type.String({ minLength: 1, description: "仅短篇。根据本章已确认章纲、前章实际正文和适用案例写出的本章专用提示，原样发送给 Writer；不能改变确认事实或章节范围。恢复原请求时沿用原提示。" })),
			reviewAndAdopt: Type.Optional(Type.Boolean({ description: "短篇有效整本批次内，generateAndSave=true默认连续保存、独立审稿并采用通过稿；false仅生成保存。" })),
			evidenceReceiptId: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$" })),
			expressionNeeds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { maxItems: 6 })),
			shortLearningSelection: Type.Optional(shortLearningSelectionSchema),
		}),
		async execute(_id, params, signal, _update, context) {
			if (params.generateAndSave && resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: params.projectId }).story_mode !== "short") throw new Error("generateAndSave is short-only");
			const execute = async (action: { preparationId?: string; working?: Awaited<ReturnType<typeof generateNovelProse>>;
				existingSaved?: Awaited<ReturnType<typeof saveShortProseResult>>;
				checkpoint: (progress: { preparationId?: string; working?: Awaited<ReturnType<typeof generateNovelProse>> }) => Promise<void> }) => {
			if (action.existingSaved) return result(await finishShortBatchStep(params, action.existingSaved, signal, context));
			const model = context.model;
			if (!model) throw new Error("No model selected");
			const thinkingLevel = pi.getThinkingLevel();
			const modelOptions = await stageOptions(context.cwd, params.projectId, model, "learning", thinkingLevel);
			const learning = action.preparationId ? null : await bindShortProseLearningSelection({ ...params, workspaceRoot: context.cwd, model: `${model.provider}/${model.id}` }, params.shortLearningSelection);
			let evidenceReceiptId = params.evidenceReceiptId;
			if (learning?.enabled && !evidenceReceiptId) {
				const receipt = await retrieveShortEvidence({ workspaceRoot: context.cwd, projectId: params.projectId, chapter: params.chapter,
					version: params.version ?? 1, isFinal: params.isFinal, command: "retrieve-prose", phase: "pre_draft", policy: "compact-v2", learning: "disabled",
					query: learning.evidenceQuery, expressionNeeds: params.expressionNeeds });
				evidenceReceiptId = receipt.receipt.id;
			}
			const prepared = action.preparationId ? { preparationId: action.preparationId } : await prepareNovelProseInput({ ...params, evidenceReceiptId, workspaceRoot: context.cwd, model: `${model.provider}/${model.id}`, thinkingLevel, resolveModelOptions: modelOptions, capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens } }, async (input: Context, budget: { maxTokens: number }) => {
				const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
				if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
				return completeStage(context, params.projectId, "learning", model, input, { apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...modelOptions(budget).options });
			});
			if (!params.generateAndSave) {
				const runtime = resolveNovelRuntime({ ...params, workspaceRoot: context.cwd });
				return result({ ...prepared, ...(runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1"
					? { nextAction: { preferredTool: "generate_novel_prose", arguments: { projectId: params.projectId, preparationId: prepared.preparationId } },
						instruction: "准备已绑定，沿此preparationId恢复；有效批次内生成入口默认连续保存并独立审稿，不再手填报告。" } : {}) });
			}
			await action.checkpoint({ preparationId: prepared.preparationId });
			const draftOptions = await stageOptions(context.cwd, params.projectId, model, "draft", thinkingLevel);
			const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
			if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
			let working = action.working;
			if (!working) do {
				signal?.throwIfAborted();
				working = await generateNovelProse({ workspaceRoot: context.cwd, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal), projectId: params.projectId, preparationId: prepared.preparationId,
					generationVariantId: params.generationVariantId ?? "default-v1", model: `${model.provider}/${model.id}`, thinkingLevel,
					resolveModelOptions: draftOptions, capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens } },
					(input: Context, budget: { maxTokens: number }) => completeStage(context, params.projectId, "draft", model, input,
						{ apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...draftOptions(budget).options }));
			} while (working.status === "working-segment");
			await action.checkpoint({ working });
			const saved = await saveShortProseResult(working,
				(value: { preparationId: string; attemptId: string; sha256: string; chapter: number; version: number }) => saveArtifact({
					cwd: context.cwd, projectId: params.projectId, artifactType: "short_chapter_draft", chapter: value.chapter, version: value.version,
					proseSource: { preparationId: value.preparationId, attemptId: value.attemptId, sha256: value.sha256 } }),
				() => readNovelRevisionDraft({ workspaceRoot: context.cwd, projectId: params.projectId, chapter: params.chapter }), signal);
			return result(await finishShortBatchStep(params, saved, signal, context));
			};
			if (!params.generateAndSave) return execute({ checkpoint: async () => {} });
			return runShortProseAction({ ...params, workspaceRoot: context.cwd, signal,
				model: context.model && `${context.model.provider}/${context.model.id}`, thinkingLevel: pi.getThinkingLevel() }, "draft", async action =>
				(await execute(action)).details).then(value => deliverShortResult(params.projectId, value, signal, context)).then(result).catch(shortRecoveryResult);
		},
	}));
	pi.registerTool(defineTool({
		name: "generate_novel_prose",
		label: "生成当前章工作稿",
		description: "恢复已有preparationId的独立Writer；正常新长篇用run_long_prose_stage。long short-craft-v1在有效整卷授权内默认连续完成全部技术单元、原文保存、独立Editor与授权内采用；saveAndReview=false才仅生成预览，非批次默认保持旧行为。显式saveAndReview=true可完成保存审查但不扩大采用授权。旧请求/未知结果沿原ID，不重写正文。短篇有效整本批次内沿同一准备连续保存、独立短篇Editor和采用；saveAndReview=false保留明确预览。legacy保持原范围。已返回审稿结果直接处理其问题或Continuity，不再read/save/record重做。" + SHORT_REQUEST_RECOVERY,
		parameters: Type.Object({ projectId: Type.String({ minLength: 1 }), preparationId: Type.String({ pattern: "^[a-f0-9-]{36}$" }), generationVariantId: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })), saveAndReview: Type.Optional(Type.Boolean()) }),
		async execute(_id, params, signal, update, context) {
			signal?.throwIfAborted();
			const shortScope = await readShortProsePreparationScope({ ...params, workspaceRoot: context.cwd });
			if (shortScope && params.saveAndReview !== false && (await assertNovelProseBatchChapter({ ...params, ...shortScope, workspaceRoot: context.cwd, allowDelivered: true }) || shortScope.batchStatus === "delivered")) {
				const options = { ...params, ...shortScope, workspaceRoot: context.cwd, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal),
					model: context.model && `${context.model.provider}/${context.model.id}`, thinkingLevel: pi.getThinkingLevel() };
				return runShortProseAction(options, "prepared", async action => {
					const model = context.model;
					if (!model) throw new Error("No model selected");
					const select = await stageOptions(context.cwd, params.projectId, model, "draft", pi.getThinkingLevel());
					let working = action.working;
					if (!working) do {
						signal?.throwIfAborted();
						working = await generateNovelProse({ ...options, generationVariantId: params.generationVariantId ?? "default-v1",
							resolveModelOptions: select, capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens } }, async (input: Context, budget: { maxTokens: number }) => {
							const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
							if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
							return completeStage(context, params.projectId, "draft", model, input,
								{ apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...select(budget).options });
						});
					} while (working.status === "working-segment");
					await action.checkpoint({ working });
					const saved = await saveShortProseResult(working,
						(value: { preparationId: string; attemptId: string; sha256: string; chapter: number; version: number }) => saveArtifact({
							cwd: context.cwd, projectId: params.projectId, artifactType: "short_chapter_draft", chapter: value.chapter, version: value.version,
							proseSource: { preparationId: value.preparationId, attemptId: value.attemptId, sha256: value.sha256 } }),
						() => readNovelRevisionDraft(options), signal);
					return finishShortBatchStep({ ...params, ...shortScope }, saved, signal, context);
				}).then(value => deliverShortResult(params.projectId, value, signal, context)).then(result).catch(shortRecoveryResult);
			}
			const scope = await readLongProsePreparationScope({ ...params, workspaceRoot: context.cwd });
			const batch = scope && params.saveAndReview !== false ? await assertNovelProseBatchChapter({ ...params, ...scope, workspaceRoot: context.cwd, allowDelivered: true }) : null;
			const combined = scope && params.saveAndReview !== false && (params.saveAndReview === true || batch);
			if (combined) {
				const bridge = await longProseGenerationBridge({ ...params, workspaceRoot: context.cwd });
				let currentDraft = null;
				try { currentDraft = await readNovelRevisionDraft({ ...params, ...scope, workspaceRoot: context.cwd }); }
				catch (error) { if (!(error instanceof Error) || error.message !== "saved draft required for revision") throw error; }
				if (bridge && currentDraft && currentDraft.draftVersion === scope.version && currentDraft.sha256 === bridge.sha256) {
					const replay = await recoverAcceptedLongProseReview({ ...params, ...scope, workspaceRoot: context.cwd, signal,
						runId: stableReviewRunId(params.projectId, scope.chapter, scope.isFinal, currentDraft.sha256, params.generationVariantId ?? "default-v1"),
						generationVariantId: params.generationVariantId ?? "default-v1", reviewInstruction: LONG_PROSE_REVIEW_INSTRUCTION });
					if (replay) return stageResult({ ...replay, preparationId: params.preparationId, chapter: scope.chapter });
				}
			}
			const model = context.model;
			if (!model) throw new Error("No model selected");
			const thinkingLevel = pi.getThinkingLevel();
			const modelOptions = await stageOptions(context.cwd, params.projectId, model, "draft", thinkingLevel);
			const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
			if (!auth.ok || !auth.apiKey) throw new Error(auth.ok ? "No API key for selected model" : auth.error);
			let working;
			do {
				signal?.throwIfAborted();
				working = await generateNovelProse({ ...params, signal, authorizeRetry: novelStageRetryAuthorizer(context, signal), generationVariantId: params.generationVariantId ?? "default-v1", workspaceRoot: context.cwd, model: `${model.provider}/${model.id}`, thinkingLevel, resolveModelOptions: modelOptions, capacity: { contextWindow: model.contextWindow, maxTokens: model.maxTokens } }, (input: Context, budget: { maxTokens: number }) =>
					completeStage(context, params.projectId, "draft", model, input, { apiKey: auth.apiKey, headers: auth.headers, env: auth.env, signal, ...modelOptions(budget).options }));
			} while (combined && working.status === "working-segment");
			if (!combined) return result(working);
			if (working.status !== "working-draft" || working.chapter !== scope.chapter || working.version !== scope.version) throw new Error("complete bound working draft required");
			signal?.throwIfAborted();
			await longProseGenerationBridge({ ...params, workspaceRoot: context.cwd }, working);
			signal?.throwIfAborted();
			const savedDraft = await saveArtifact({ cwd: context.cwd, projectId: params.projectId, artifactType: "chapter_draft",
				chapter: working.chapter, version: working.version,
				proseSource: { preparationId: params.preparationId, attemptId: working.attemptId, sha256: working.sha256 } });
			const saved = await readNovelRevisionDraft({ ...params, ...scope, workspaceRoot: context.cwd });
			if (saved.sha256 !== working.sha256 || saved.draftVersion !== working.version || savedDraft.sha256 !== working.sha256) throw new Error("saved prose changed before review");
			signal?.throwIfAborted();
			const reviewed = await independentReviewTool.execute(_id, { projectId: params.projectId, chapter: scope.chapter, isFinal: scope.isFinal,
				reviewInstruction: LONG_PROSE_REVIEW_INSTRUCTION, generationVariantId: params.generationVariantId }, signal, update, context);
			return stageResult({ ...reviewed.details, savedDraft, preparationId: params.preparationId, generationAttemptId: working.attemptId });
		},
	}));
	pi.registerTool(defineTool({
		name: "retrieve_short_evidence",
		label: "检索本域短篇证据",
		description: "受控执行短篇证据检索，不开放 Shell。query 描述当前内容，expressionNeeds 独立保留正文或修订的表达需要；模糊 AI 感不等于冲突不足。只允许已绑定项目与明确的检索参数。",
		parameters: Type.Object({
			projectId: Type.String({ minLength: 1 }),
			command: Type.Union(["search", "read", "read-groups", "retrieve-prose", "retrieve-chapter-outline", "retrieve-full-outline"].map((value) => Type.Literal(value))),
			chapter: Type.Optional(Type.Integer({ minimum: 1 })), version: Type.Optional(Type.Integer({ minimum: 1 })),
			phase: Type.Optional(Type.Union([Type.Literal("pre_draft"), Type.Literal("post_draft")])),
			isFinal: Type.Optional(Type.Boolean()), stage: Type.Optional(Type.String()),
			query: Type.Optional(Type.String({ maxLength: 2000 })),
			expressionNeeds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { maxItems: 6 })),
			ids: Type.Optional(Type.Array(Type.String(), { maxItems: 8 })),
			problems: Type.Optional(Type.Array(Type.String(), { maxItems: 12 })),
			signals: Type.Optional(Type.Array(Type.String(), { maxItems: 12 })),
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 12 })),
			perWork: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })),
			maxTotal: Type.Optional(Type.Integer({ minimum: 1, maximum: 8 })),
			draftPath: Type.Optional(Type.String()),
			learning: Type.Optional(Type.Union([Type.Literal("enabled"), Type.Literal("disabled")])),
		}),
		async execute(_id, params, _signal, _update, context) {
			return result(await retrieveShortEvidence({ ...params,
				version: params.command === "retrieve-prose" && params.phase === "pre_draft" ? params.version ?? 1 : params.version,
				policy: ["retrieve-chapter-outline", "retrieve-full-outline"].includes(params.command) ? "short-planning-v2" : "compact-v2", workspaceRoot: context.cwd }));
		},
	}));
}
