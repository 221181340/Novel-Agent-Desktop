import {
  confirmAndReadImitationPlan,
  generateImitationContract,
  generateImitationDraft,
  generateImitationReviewWithRepair,
  generateInnovationCandidates,
  readImitationWorkspace,
  reviseImitationDraft,
  runImitationAnalysis,
} from "./short-imitation-service.ts";
import { exportImitationStory } from "./short-imitation-workflow.ts";
import { caughtErrorResponse, publicTask, readJsonObject, requireWorkspaceRoot } from "./short-task-api.ts";
import type { ShortTaskModelSelection } from "./short-task-model.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";
import { resolveImitationMode } from "./short-imitation-policy.ts";
import { completeShortDraftGeneration } from "./short-draft-completion.ts";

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

export async function handleGetImitationWorkspace(taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const result = await readImitationWorkspace({ workspaceRoot, taskId, allowStaleProjectBinding: true });
    return Response.json({ ...result, task: await publicTask(result.task, workspaceRoot) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleRunImitationAnalysis(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const sourceExtent = body.sourceExtent === "fragment" || body.sourceExtent === "complete-work" || body.sourceExtent === "unknown" ? body.sourceExtent : "unknown";
    const analysis = await runImitationAnalysis({ workspaceRoot, taskId, sourceExtent, selection: selectionFromBody(body) });
    return Response.json({ analysis }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGenerateInnovationCandidates(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const analysisVersion = typeof body.analysisVersion === "string" ? body.analysisVersion.trim() : "";
    if (!analysisVersion) throw new ShortTaskValidationError("INVALID_IMITATION_ANALYSIS", "仿写参考分析版本无效");
    const imitationMode = resolveImitationMode(body.imitationMode);
    const candidates = await generateInnovationCandidates({ workspaceRoot, taskId, analysisVersion, imitationMode, selection: selectionFromBody(body) });
    return Response.json({ candidates }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGenerateImitationContract(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const candidatesVersion = typeof body.candidatesVersion === "string" ? body.candidatesVersion.trim() : "";
    const selectedCandidateId = typeof body.selectedCandidateId === "string" ? body.selectedCandidateId.trim() : "";
    if (!candidatesVersion || !selectedCandidateId) {
      throw new ShortTaskValidationError("INVALID_INNOVATION_DATA", "请选择当前创新方向");
    }
    const contract = await generateImitationContract({
      workspaceRoot,
      taskId,
      candidatesVersion,
      selectedCandidateId,
      targetChars: body.targetChars as number,
      selection: selectionFromBody(body),
    });
    return Response.json({ contract }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleConfirmImitationPlan(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const contractVersion = typeof body.contractVersion === "string" ? body.contractVersion.trim() : "";
    if (!contractVersion) throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "新故事合同版本无效");
    const confirmation = await confirmAndReadImitationPlan({ workspaceRoot, taskId, contractVersion });
    return Response.json({ confirmation });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGenerateImitationDraft(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const contractVersion = typeof body.contractVersion === "string" ? body.contractVersion.trim() : "";
    if (!contractVersion) throw new ShortTaskValidationError("INVALID_IMITATION_CONTRACT", "新故事合同版本无效");
    const options = {
      workspaceRoot,
      taskId,
      contractVersion,
      expressionNeeds: expressionNeedsFromBody(body),
      selection: selectionFromBody(body),
      ...(typeof body.planConfirmedAt === "string" ? { planConfirmedAt: body.planConfirmedAt } : {}),
    };
    const result = await completeShortDraftGeneration(() => generateImitationDraft(options));
    return Response.json(result, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGenerateImitationReview(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const draftVersion = typeof body.draftVersion === "string" ? body.draftVersion.trim() : "";
    if (!draftVersion) throw new ShortTaskValidationError("INVALID_IMITATION_DRAFT", "仿写正文版本无效");
    const result = await generateImitationReviewWithRepair({ workspaceRoot, taskId, draftVersion, selection: selectionFromBody(body) });
    return Response.json(result, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleReviseImitationDraft(request: Request, taskId: string): Promise<Response> {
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
    if (body.revisionMode !== undefined && body.revisionMode !== "local" && body.revisionMode !== "scene") {
      throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", "修订模式无效");
    }
    const scene = body.scene as { sceneId?: unknown; expectedText?: unknown; occurrence?: unknown } | undefined;
    if (body.revisionMode === "scene" && (!scene || typeof scene.sceneId !== "string" || typeof scene.expectedText !== "string"
      || (scene.occurrence !== undefined && (typeof scene.occurrence !== "number" || !Number.isSafeInteger(scene.occurrence))))) {
      throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", "请提供明确的场景范围");
    }
    const draft = await reviseImitationDraft({
      workspaceRoot,
      taskId,
      draftVersion,
      ...(reviewVersion ? { reviewVersion } : {}),
      ...(typeof body.draftSha256 === "string" ? { draftSha256: body.draftSha256.trim() } : {}),
      issueIds: issueIds as string[],
      selectedSpans: selectedSpans as Array<{ spanId: string; expectedText: string }>,
      ...(body.revisionMode === "scene" ? { revisionMode: "scene" as const, scene: scene as { sceneId: string; expectedText: string; occurrence?: number }, sceneConfirmed: body.sceneConfirmed === true } : {}),
      ...(typeof body.idempotencyKey === "string" && body.idempotencyKey.trim() ? { idempotencyKey: body.idempotencyKey.trim() } : {}),
      selection: selectionFromBody(body),
      ...(userInstruction ? { userInstruction } : {}),
    });
    return Response.json({ draft }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleExportImitationStory(request: Request, taskId: string): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, WORKFLOW_JSON_LIMIT);
    if (body instanceof Response) return body;
    const draftVersion = typeof body.draftVersion === "string" ? body.draftVersion.trim() : "";
    if (!draftVersion) throw new ShortTaskValidationError("INVALID_IMITATION_DRAFT", "仿写正文版本无效");
    const exported = await exportImitationStory({ workspaceRoot, taskId, draftVersion });
    const { absolutePath: _absolutePath, ...publicExport } = exported;
    void _absolutePath;
    return Response.json({ export: publicExport }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}
