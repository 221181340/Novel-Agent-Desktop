import path from "node:path";

import {
  isShortTaskType,
  type ShortTaskManifest,
  type ShortTaskType,
} from "./short-task-types.ts";

export class ShortTaskValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ShortTaskValidationError";
    this.code = code;
  }
}

export function assertShortTaskType(value: unknown): asserts value is ShortTaskType {
  if (!isShortTaskType(value)) {
    throw new ShortTaskValidationError("INVALID_TASK_TYPE", "短篇任务类型无效");
  }
}

export function assertShortTaskId(value: string): void {
  if (!value || value.length > 160 || !/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(value) || value === "." || value === "..") {
    throw new ShortTaskValidationError("INVALID_TASK_ID", "短篇任务 ID 无效");
  }
}

export function normalizeShortTaskTitle(value: unknown): string {
  if (typeof value !== "string") {
    throw new ShortTaskValidationError("INVALID_TITLE", "任务名称不能为空");
  }
  const title = value.trim();
  if (!title || [...title].length > 200 || /[\u0000-\u001f]/u.test(title)) {
    throw new ShortTaskValidationError("INVALID_TITLE", "任务名称须为 1 到 200 个字符");
  }
  return title;
}

export function assertSafeRelativePath(value: string): void {
  if (!value || path.isAbsolute(value) || /\u0000/u.test(value)) {
    throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
  }
  const segments = value.replaceAll("\\", "/").split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new ShortTaskValidationError("UNSAFE_PATH", "任务路径无效");
  }
}

export function assertTxtFileName(value: unknown): asserts value is string {
  if (typeof value !== "string") {
    throw new ShortTaskValidationError("INVALID_TXT_NAME", "请选择一个 TXT 文件");
  }
  const fileName = value.trim();
  if (
    !fileName
    || fileName !== path.basename(fileName)
    || !fileName.toLocaleLowerCase("en-US").endsWith(".txt")
    || [...fileName].length > 240
    || /[<>:"/\\|?*\u0000-\u001f]/u.test(fileName)
  ) {
    throw new ShortTaskValidationError("INVALID_TXT_NAME", "请选择一个有效的 TXT 文件");
  }
}

export function assertShortTaskManifest(value: unknown): asserts value is ShortTaskManifest {
  if (!value || typeof value !== "object") {
    throw new ShortTaskValidationError("INVALID_MANIFEST", "短篇任务状态无效");
  }
  const manifest = value as Partial<ShortTaskManifest>;
  const validStatuses = new Set([
    "created",
    "source_imported",
    "source_state_ready",
    "user_plot_ready",
    "reference_analyzed",
    "innovation_ready",
    "plan_ready",
    "plan_confirmed",
    "drafting",
    "draft_ready",
    "reviewed",
    "exported",
  ]);
  const artifactValues = manifest.currentArtifacts ? Object.values(manifest.currentArtifacts) : [];
  if (
    manifest.schemaVersion !== "short-task-manifest-v1"
    || !isShortTaskType(manifest.taskType)
    || typeof manifest.taskId !== "string"
    || manifest.domain !== "short"
    || manifest.scope !== "short_only"
    || typeof manifest.title !== "string"
    || (manifest.projectId !== undefined && manifest.projectId !== null && typeof manifest.projectId !== "string")
    || typeof manifest.taskRelativeRoot !== "string"
    || typeof manifest.createdAt !== "string"
    || typeof manifest.updatedAt !== "string"
    || typeof manifest.status !== "string"
    || !validStatuses.has(manifest.status)
    || !Number.isSafeInteger(manifest.sourceVersion)
    || (manifest.sourceVersion ?? -1) < 0
    || (manifest.currentSourceSnapshotId !== null && typeof manifest.currentSourceSnapshotId !== "string")
    || !manifest.currentArtifacts
    || artifactValues.length !== 5
    || artifactValues.some((entry) => entry !== null && typeof entry !== "string")
    || !Array.isArray(manifest.invalidations)
  ) {
    throw new ShortTaskValidationError("INVALID_MANIFEST", "短篇任务状态无效");
  }
  assertShortTaskId(manifest.taskId);
  if (manifest.projectId !== undefined && manifest.projectId !== null) {
    if (!manifest.projectId.trim() || manifest.projectId.length > 160 || /[\\/\u0000-\u001f]/u.test(manifest.projectId)) {
      throw new ShortTaskValidationError("INVALID_MANIFEST", "短篇任务项目绑定无效");
    }
  }
  assertSafeRelativePath(manifest.taskRelativeRoot);
}
