import { caughtErrorResponse, readJsonObject, requireWorkspaceRoot } from "./short-task-api.ts";
import { readShortRunPreview, reviseShortRunSegment } from "./short-run-revision.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";
import type { ShortTaskType } from "./short-task-types.ts";

export async function handleShortRun(request: Request, taskId: string, taskType: ShortTaskType): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    if (request.method === "GET") return Response.json({ run: await readShortRunPreview({ workspaceRoot, taskId, taskType }) }, { headers: { "Cache-Control": "no-store" } });
    const body = await readJsonObject(request, 256 * 1024);
    if (body instanceof Response) return body;
    if (typeof body.provider !== "string" || !body.provider.trim() || typeof body.modelId !== "string" || !body.modelId.trim()
      || typeof body.runId !== "string" || typeof body.expectedFingerprint !== "string" || typeof body.segmentIndex !== "number"
      || typeof body.userInstruction !== "string" || typeof body.idempotencyKey !== "string") {
      throw new ShortTaskValidationError("INVALID_RUN_REVISION", "请选择模型、当前暂停稿与局部修改要求");
    }
    let selectedSpans: Array<{ spanId: string; expectedText: string }> | undefined;
    if (body.selectedSpans !== undefined) {
      if (!Array.isArray(body.selectedSpans) || body.selectedSpans.length > 3) throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", "最多选择三个局部范围");
      selectedSpans = body.selectedSpans.map((value: unknown) => {
        if (!value || typeof value !== "object" || !("spanId" in value) || typeof value.spanId !== "string"
          || !("expectedText" in value) || typeof value.expectedText !== "string") throw new ShortTaskValidationError("INVALID_REVISION_SCOPE", "局部范围格式无效");
        return { spanId: value.spanId, expectedText: value.expectedText };
      });
    }
    const result = await reviseShortRunSegment({ workspaceRoot, taskId, taskType,
      runId: body.runId, expectedFingerprint: body.expectedFingerprint, segmentIndex: body.segmentIndex,
      userInstruction: body.userInstruction, idempotencyKey: body.idempotencyKey, selectedSpans,
      invalidateFollowingConfirmed: body.invalidateFollowingConfirmed === true,
      selection: { provider: body.provider.trim(), modelId: body.modelId.trim(), ...(typeof body.thinkingLevel === "string" ? { thinkingLevel: body.thinkingLevel } : {}) } });
    return Response.json(result);
  } catch (error) { return caughtErrorResponse(error); }
}
