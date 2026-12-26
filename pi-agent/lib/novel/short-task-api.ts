import { parseFormDataWithinLimit, readRequestBytesWithinLimit, RequestBodyTooLargeError } from "../bounded-form-data.ts";
import { importShortTaskSource, readShortSourcePreview, readShortSourceSnapshot, SHORT_SOURCE_MAX_BYTES } from "./short-task-source.ts";
import { createShortTask, deleteShortTask, listShortTasks, resolveShortTask } from "./short-task-store.ts";
import type { ShortTaskBinding, ShortTaskManifest, ShortTaskProjectContextStatus, ShortTaskType } from "./short-task-types.ts";
import { assertShortTaskProject, normalizeShortTaskProjectId, shortTaskProjectContextStatus } from "./short-task-project.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";
import { resolveNovelWorkspaceRoot } from "./workspace-root.ts";

const SMALL_JSON_LIMIT = 16 * 1024;
const SOURCE_REQUEST_OVERHEAD = 64 * 1024;

type ApiErrorCode =
  | "INVALID_JSON"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "WORKSPACE_NOT_CONFIGURED"
  | "INTERNAL_ERROR"
  | string;

export function errorResponse(code: ApiErrorCode, message: string, status: number): Response {
  return Response.json({ error: { code, message } }, { status });
}

function validationStatus(error: ShortTaskValidationError): number {
  if (error.code === "TASK_NOT_FOUND") return 404;
  if (error.code === "SOURCE_TOO_LARGE") return 413;
  if (error.code === "INVALID_TASK_ID" || error.code === "INVALID_TASK_TYPE" || error.code === "UNSAFE_PATH") return 400;
  if (error.code === "INVALID_PROJECT_ID") return 400;
  if (error.code === "PROJECT_NOT_FOUND") return 404;
  if (error.code === "TASK_BINDING_MISMATCH" || error.code === "SOURCE_BINDING_MISMATCH") return 403;
  return 422;
}

export function caughtErrorResponse(error: unknown): Response {
  if (error instanceof RequestBodyTooLargeError) {
    return errorResponse("REQUEST_TOO_LARGE", "请求内容过大", 413);
  }
  if (error instanceof ShortTaskValidationError) {
    return errorResponse(error.code, error.message, validationStatus(error));
  }
  return errorResponse("INTERNAL_ERROR", "无法完成短篇任务请求", 500);
}

export async function requireWorkspaceRoot(): Promise<string | Response> {
  const workspaceRoot = await resolveNovelWorkspaceRoot();
  return workspaceRoot ?? errorResponse("WORKSPACE_NOT_CONFIGURED", "小说工作区尚未配置", 404);
}

export async function readJsonObject(request: Request, maxBytes: number): Promise<Record<string, unknown> | Response> {
  const contentType = request.headers.get("content-type")?.toLocaleLowerCase("en-US") ?? "";
  if (!contentType.startsWith("application/json")) {
    return errorResponse("UNSUPPORTED_MEDIA_TYPE", "Content-Type 必须为 application/json", 415);
  }
  const bytes = await readRequestBytesWithinLimit(request, maxBytes);
  try {
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("object required");
    return parsed as Record<string, unknown>;
  } catch {
    return errorResponse("INVALID_JSON", "请求 JSON 无效", 400);
  }
}

export interface PublicShortTask extends ShortTaskManifest {
  projectId: string | null;
  projectContextStatus: ShortTaskProjectContextStatus;
}

export async function publicTask(
  task: ShortTaskBinding | ShortTaskManifest,
  workspaceRoot: string,
): Promise<PublicShortTask> {
  const value = task as ShortTaskBinding;
  const result: PublicShortTask = {
    schemaVersion: value.schemaVersion,
    taskId: value.taskId,
    taskType: value.taskType,
    domain: value.domain,
    scope: value.scope,
    title: value.title,
    projectId: value.projectId ?? null,
    projectContextStatus: await shortTaskProjectContextStatus(workspaceRoot, value.projectId),
    taskRelativeRoot: value.taskRelativeRoot,
    status: value.status,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    sourceVersion: value.sourceVersion,
    currentSourceSnapshotId: value.currentSourceSnapshotId,
    currentArtifacts: value.currentArtifacts,
    invalidations: value.invalidations,
  };
  return result;
}

function pagination(request: Request, totalItems: number): { page: number; pageSize: number; totalItems: number; totalPages: number } | Response {
  const query = new URL(request.url).searchParams;
  const rawPage = query.get("page") ?? "1";
  const rawPageSize = query.get("pageSize") ?? "20";
  if (!/^\d+$/u.test(rawPage) || !/^\d+$/u.test(rawPageSize)) {
    return errorResponse("INVALID_PAGINATION", "分页参数无效", 400);
  }
  const page = Number(rawPage);
  const pageSize = Number(rawPageSize);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return errorResponse("INVALID_PAGINATION", "分页参数无效", 400);
  }
  return { page, pageSize, totalItems, totalPages: Math.ceil(totalItems / pageSize) };
}

export async function handleListShortTasks(request: Request, taskType: ShortTaskType): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const projectId = normalizeShortTaskProjectId(new URL(request.url).searchParams.get("projectId"));
    if (projectId) await assertShortTaskProject(workspaceRoot, projectId);
    const allTasks = (await listShortTasks(workspaceRoot, taskType)).filter((task) => (
      projectId ? task.projectId === projectId : true
    ));
    const page = pagination(request, allTasks.length);
    if (page instanceof Response) return page;
    const start = (page.page - 1) * page.pageSize;
    return Response.json({
      tasks: await Promise.all(allTasks.slice(start, start + page.pageSize).map((task) => publicTask(task, workspaceRoot))),
      pagination: page,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleCreateShortTask(request: Request, taskType: ShortTaskType): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const body = await readJsonObject(request, SMALL_JSON_LIMIT);
    if (body instanceof Response) return body;
    const projectId = normalizeShortTaskProjectId(body.projectId);
    const task = await createShortTask({ workspaceRoot, taskType, title: body.title as string, projectId });
    return Response.json({ task: await publicTask(task, workspaceRoot) }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGetShortTask(taskId: string, taskType: ShortTaskType): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const task = await resolveShortTask({ workspaceRoot, taskType, taskId, validateProjectBinding: false });
    const projectContextStatus = await shortTaskProjectContextStatus(workspaceRoot, task.projectId);
    const source = projectContextStatus !== "stale" && task.currentSourceSnapshotId
      ? await readShortSourceSnapshot({ workspaceRoot, taskType, taskId })
      : null;
    return Response.json({ task: await publicTask(task, workspaceRoot), source }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleDeleteShortTask(taskId: string, taskType: ShortTaskType): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    await deleteShortTask({ workspaceRoot, taskType, taskId });
    return Response.json({ deleted: true, taskId });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleImportShortTaskSource(
  request: Request,
  taskId: string,
  taskType: ShortTaskType,
): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    // Resolve before parsing a potentially large body so an invalid or
    // cross-task ID cannot consume upload work.
    await resolveShortTask({ workspaceRoot, taskType, taskId });
    const contentType = request.headers.get("content-type")?.toLocaleLowerCase("en-US") ?? "";
    if (contentType.startsWith("multipart/form-data")) {
      const form = await parseFormDataWithinLimit(request, SHORT_SOURCE_MAX_BYTES + SOURCE_REQUEST_OVERHEAD);
      const file = form.get("file");
      if (!(file instanceof File)) return errorResponse("TXT_REQUIRED", "请选择一个 TXT 文件", 422);
      const snapshot = await importShortTaskSource({
        workspaceRoot,
        taskType,
        taskId,
        sourceKind: "txt",
        originalFileName: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
        rightsAcknowledged: form.get("rightsAcknowledged") === "true",
        allowLocalStorage: form.get("saveMode") === "direct" || form.get("allowLocalStorage") === "true",
        ...(form.get("saveMode") === "direct" ? { intakeMode: "direct-save" as const } : {}),
      });
      return Response.json({ snapshot }, { status: 201 });
    }
    if (!contentType.startsWith("application/json")) {
      return errorResponse("UNSUPPORTED_MEDIA_TYPE", "来源须使用 JSON 粘贴文本或 multipart/form-data TXT 文件", 415);
    }
    const body = await readJsonObject(request, SHORT_SOURCE_MAX_BYTES + SOURCE_REQUEST_OVERHEAD);
    if (body instanceof Response) return body;
    if (body.sourceKind !== "paste" || typeof body.text !== "string") {
      return errorResponse("INVALID_SOURCE_INPUT", "粘贴来源格式无效", 422);
    }
    const snapshot = await importShortTaskSource({
      workspaceRoot,
      taskType,
      taskId,
      sourceKind: "paste",
      bytes: new TextEncoder().encode(body.text),
      rightsAcknowledged: body.rightsAcknowledged === true,
      allowLocalStorage: body.saveMode === "direct" || body.allowLocalStorage === true,
      ...(body.saveMode === "direct" ? { intakeMode: "direct-save" as const } : {}),
    });
    return Response.json({ snapshot }, { status: 201 });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}

export async function handleGetShortTaskSource(taskId: string, taskType: ShortTaskType): Promise<Response> {
  try {
    const workspaceRoot = await requireWorkspaceRoot();
    if (workspaceRoot instanceof Response) return workspaceRoot;
    const preview = await readShortSourcePreview({ workspaceRoot, taskType, taskId });
    const originalText = new TextDecoder(preview.snapshot.encoding === "utf8" ? "utf-8" : "gb18030", {
      fatal: true,
      // Preserve a leading BOM in the original preview. Normalization owns
      // removing it; the source view should reflect the persisted bytes.
      ignoreBOM: true,
    })
      .decode(preview.originalBytes);
    return Response.json({
      snapshot: preview.snapshot,
      originalText,
      normalizedText: preview.normalizedText,
      segments: preview.segments.map((segment) => ({
        segmentId: segment.segmentId,
        ordinal: segment.ordinal,
        title: segment.title,
        relativePath: segment.relativePath,
        characterCount: segment.characterCount,
        hasReliableHeading: segment.hasReliableHeading,
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return caughtErrorResponse(error);
  }
}
