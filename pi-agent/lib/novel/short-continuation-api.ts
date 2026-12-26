import {
  confirmAndReadContinuationPlan,
  generateContinuationDraft,
  generateContinuationDirections,
  generateContinuationPlan,
  generateContinuationReview,
  readContinuationWorkspace,
  reviseContinuationDraft,
  runContinuationAnalysis,
} from "./short-continuation-service.ts";
import { exportContinuationStory, type ShortContinuationUserPlotBrief } from "./short-continuation-workflow.ts";
import {
  caughtErrorResponse,
  publicTask,
  readJsonObject,
  requireWorkspaceRoot,
} from "./short-task-api.ts";
import type { ShortTaskModelSelection } from "./short-task-model.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";
import { startContinuationRound } from "./short-continuation-rounds.ts";
import { completeShortDraftGeneration } from "./short-draft-completion.ts";

export async function handleStartContinuationRound(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, 4096);
    if (body instanceof Response) return body;
    const source = await startContinuationRound({ workspaceRoot, taskId,
      draftVersion: typeof body.draftVersion === "string" ? body.draftVersion : "",
      sourceSnapshotId: typeof body.sourceSnapshotId === "string" ? body.sourceSnapshotId : "",
    });
    return Response.json({ source }, { status: 201 });
  } catch (error) { return caughtErrorResponse(error); }
}

const WORKFLOW_JSON_LIMIT = 64 * 1024;

function selectionFromBody(body: Record<string, unknown>): ShortTaskModelSelection {
  const provider = typeof body.provider === "string" ? body.provider.trim() : "";
  const modelId = typeof body.modelId === "string" ? body.modelId.trim() : "";
  const thinkingLevel = typeof body.thinkingLevel === "string" ? body.thinkingLevel.trim() : undefined;
  if (!provider || !modelId) throw new ShortTaskValidationError("INVALID_MODEL_SELECTION", "请选择可用模型");
  return { provider, modelId, ...(thinkingLevel ? { thinkingLevel } : {}) };
}

function expressionNeedsFromBody(body: Record<string, unknown>): string[] {
  if (body.expressionNeeds === undefined) return [];
  if (!Array.isArray(body.expressionNeeds) || body.expressionNeeds.length > 6) {
    throw new ShortTaskValidationError("INVALID_EXPRESSION_NEEDS", "表达需要最多填写 6 项");
  }
  return body.expressionNeeds.map((item, index) => {
    if (typeof item !== "string" || !item.trim() || [...item.trim()].length > 300) {
      throw new ShortTaskValidationError("INVALID_EXPRESSION_NEEDS", `第 ${index + 1} 项表达需要不能为空或超过 300 字`);
    }
    return item.trim();
  });
}

export async function handleGetContinuationWorkspace(taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const result = await readContinuationWorkspace({ workspaceRoot, taskId, allowStaleProjectBinding: true });
    return Response.json({ ...result, task: await publicTask(result.task, workspaceRoot) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleRunContinuationAnalysis(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const analysis = await runContinuationAnalysis({ workspaceRoot, taskId, selection: selectionFromBody(body) });
    return Response.json({ analysis }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGenerateContinuationPlan(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    if (!body.userPlotBrief || typeof body.userPlotBrief !== "object" || Array.isArray(body.userPlotBrief)) {
      throw new ShortTaskValidationError("INVALID_USER_PLOT", "请填写用户剧情设想");
    }
    const plan = await generateContinuationPlan({
      workspaceRoot,
      taskId,
      selection: selectionFromBody(body),
      ...(typeof body.directionsVersion === "string" ? { directionsVersion: body.directionsVersion.trim() } : {}),
      ...(typeof body.selectedDirectionId === "string" ? { selectedDirectionId: body.selectedDirectionId.trim() } : {}),
      userPlotBrief: body.userPlotBrief as ShortContinuationUserPlotBrief,
      targetChars: body.targetChars as number,
      targetChapters: body.targetChapters as number | undefined,
    });
    return Response.json({ plan }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGenerateContinuationDirections(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const directions = await generateContinuationDirections({
      workspaceRoot,
      taskId,
      selection: selectionFromBody(body),
      ...(typeof body.userSeed === "string" ? { userSeed: body.userSeed } : {}),
    });
    return Response.json({ directions }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleConfirmContinuationPlan(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const planVersion = typeof body.planVersion === "string" ? body.planVersion.trim() : "";
    if (!planVersion) throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", "续写计划版本无效");
    const confirmation = await confirmAndReadContinuationPlan({ workspaceRoot, taskId, planVersion });
    return Response.json({ confirmation });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGenerateContinuationDraft(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const planVersion = typeof body.planVersion === "string" ? body.planVersion.trim() : "";
    if (!planVersion) throw new ShortTaskValidationError("INVALID_CONTINUATION_PLAN", "续写计划版本无效");
    const options = {
      workspaceRoot,
      taskId,
      selection: selectionFromBody(body),
      planVersion,
      expressionNeeds: expressionNeedsFromBody(body),
      ...(typeof body.planConfirmedAt === "string" ? { planConfirmedAt: body.planConfirmedAt } : {}),
    };
    const result = await completeShortDraftGeneration(() => generateContinuationDraft(options));
    return Response.json(result, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGenerateContinuationReview(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const draftVersion = typeof body.draftVersion === "string" ? body.draftVersion.trim() : "";
    if (!draftVersion) throw new ShortTaskValidationError("INVALID_CONTINUATION_DRAFT", "续写正文版本无效");
    const review = await generateContinuationReview({ workspaceRoot, taskId, draftVersion, selection: selectionFromBody(body) });
    return Response.json({ review }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleReviseContinuationDraft(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const draftVersion = typeof body.draftVersion === "string" ? body.draftVersion.trim() : "";
    const reviewVersion = typeof body.reviewVersion === "string" ? body.reviewVersion.trim() : "";
    const userInstruction = typeof body.userInstruction === "string" ? body.userInstruction.trim() : "";
    if (!draftVersion || (!reviewVersion && !userInstruction)) {
      throw new ShortTaskValidationError("INVALID_REVISION_BINDING", "请选择当前正文，并提供审查版本或明确的局部修改要求");
    }
    const issueIds = body.issueIds === undefined ? [] : body.issueIds;
    if (!Array.isArray(issueIds) || issueIds.length > 3 || issueIds.some((item) => typeof item !== "string" || !/^issue-\d+$/u.test(item))) {
      throw new ShortTaskValidationError("INVALID_REVISION_ISSUE", "一次最多选择三个有效审查问题");
    }
    const selectedSpans = body.selectedSpans === undefined ? [] : body.selectedSpans;
    if (!Array.isArray(selectedSpans) || selectedSpans.length > 3 || selectedSpans.some((item) => !item || typeof item !== "object" || Array.isArray(item)
      || typeof (item as Record<string, unknown>).spanId !== "string" || typeof (item as Record<string, unknown>).expectedText !== "string")) {
      throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", "局部修订范围格式无效或超过三个");
    }
    const draft = await reviseContinuationDraft({
      workspaceRoot,
      taskId,
      draftVersion,
      ...(reviewVersion ? { reviewVersion } : {}),
      ...(typeof body.draftSha256 === "string" ? { draftSha256: body.draftSha256.trim() } : {}),
      issueIds: issueIds as string[],
      selectedSpans: selectedSpans as Array<{ spanId: string; expectedText: string }>,
      ...(typeof body.idempotencyKey === "string" && body.idempotencyKey.trim() ? { idempotencyKey: body.idempotencyKey.trim() } : {}),
      selection: selectionFromBody(body),
      ...(userInstruction ? { userInstruction } : {}),
    });
    return Response.json({ draft }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleExportContinuationStory(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const draftVersion = typeof body.draftVersion === "string" ? body.draftVersion.trim() : "";
    if (!draftVersion) throw new ShortTaskValidationError("INVALID_CONTINUATION_DRAFT", "续写正文版本无效");
    const exported = await exportContinuationStory({ workspaceRoot, taskId, draftVersion });
    const { absolutePath: _absolutePath, ...publicExport } = exported;
    void _absolutePath;
    return Response.json({ export: publicExport }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}
