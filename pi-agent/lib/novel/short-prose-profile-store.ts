import { createHash, randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import type { ShortProseProfileV1 } from "./short-prose-context.ts";
import { readShortTaskText, resolveShortTaskRelativePath, withShortTaskWriteLock, writeShortTaskFileAtomic } from "./short-task-store.ts";
import type { ShortTaskBinding, ShortTaskType } from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export interface ShortProseProfileDocument {
  schemaVersion: "short-prose-profile-document-v1";
  taskId: string;
  taskType: ShortTaskType;
  revision: string;
  profile: ShortProseProfileV1 | null;
  referenceApproved: boolean;
}

const PROFILE_PATH = "prose-profile.json";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function invalid(message: string): never {
  throw new ShortTaskValidationError("INVALID_PROSE_PROFILE", message);
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("作品口吻配置格式无效");
  return value as Record<string, unknown>;
}
function bounded(value: unknown, label: string, required = false): string {
  if (value === undefined && !required) return "";
  if (typeof value !== "string") invalid(`${label}必须是文本`);
  const normalized = value.trim();
  if ((required && !normalized) || [...normalized].length > 200) invalid(`${label}必须为${required ? "1" : "0"} 至 200 个字符，不会自动截断`);
  return normalized;
}
function userProfile(voicePreference: string, referenceExcerpt: string, revision: string): ShortProseProfileV1 {
  return {
    schemaVersion: "short-prose-profile-v1",
    profileVersion: revision,
    source: "user",
    sourceSha256: hash(JSON.stringify({ voicePreference, referenceExcerpt })),
    voicePreference,
    ...(referenceExcerpt ? { referenceExcerpt, referenceSha256: hash(referenceExcerpt) } : {}),
  };
}

/** Missing on legacy tasks is normal; corrupt, linked or cross-task files must not become defaults. */
export async function readShortProseProfile(task: ShortTaskBinding): Promise<ShortProseProfileDocument | null> {
  const file = await resolveShortTaskRelativePath(task, PROFILE_PATH);
  try { await lstat(file); } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
  const value = record(JSON.parse(await readShortTaskText(task, PROFILE_PATH)));
  if (value.schemaVersion !== "short-prose-profile-document-v1" || value.taskId !== task.taskId || value.taskType !== task.taskType) invalid("作品口吻配置任务绑定无效");
  if (typeof value.revision !== "string" || !/^[a-f0-9-]{36}$/u.test(value.revision)) invalid("作品口吻配置版本无效");
  let profile: ShortProseProfileV1 | null = null;
  if (value.profile !== null) {
    const raw = record(value.profile);
    const voice = bounded(raw.voicePreference, "口吻偏好", true);
    const reference = bounded(raw.referenceExcerpt, "口吻参照片段");
    if (reference && value.referenceApproved !== true) invalid("口吻参照片段缺少用户明确确认");
    profile = userProfile(voice, reference, value.revision);
    if (Object.keys(raw).length !== Object.keys(profile).length || Object.entries(profile).some(([key, expected]) => raw[key] !== expected)) invalid("作品口吻配置内容、版本或哈希无效");
  }
  if (value.referenceApproved !== Boolean(profile?.referenceExcerpt)) invalid("口吻参照片段确认状态无效");
  return { schemaVersion: "short-prose-profile-document-v1", taskId: task.taskId, taskType: task.taskType, revision: value.revision, profile, referenceApproved: value.referenceApproved };
}

export async function assertShortProseProfileCurrent(task: ShortTaskBinding, revision: string | null): Promise<void> {
  if ((await readShortProseProfile(task))?.revision !== (revision ?? undefined)) {
    throw new ShortTaskValidationError("PROSE_PROFILE_CHANGED", "口吻配置已改变，请重新读取后再继续；本次结果未保存");
  }
}

/** Explicit user input only. No source paths, corpus reads, generated samples or model calls. */
export async function saveShortProseProfile(task: ShortTaskBinding, input: unknown): Promise<ShortProseProfileDocument> {
  const body = record(input);
  const allowed = new Set(["expectedRevision", "useDefault", "voicePreference", "referenceExcerpt", "referenceApproved"]);
  if (Object.keys(body).some((key) => !allowed.has(key))) invalid("口吻配置包含不支持的字段");
  if (body.expectedRevision !== null && typeof body.expectedRevision !== "string") invalid("必须提供已读取的口吻配置版本");
  if (body.useDefault !== undefined && typeof body.useDefault !== "boolean") invalid("默认口吻开关无效");
  if (body.referenceApproved !== undefined && typeof body.referenceApproved !== "boolean") invalid("参照确认必须是布尔值");
  const voice = bounded(body.voicePreference, "口吻偏好", body.useDefault !== true);
  const reference = bounded(body.referenceExcerpt, "口吻参照片段");
  if (reference && body.referenceApproved !== true) invalid("使用参照前必须明确确认：有权使用，并认可此段作为口吻参照");
  if (body.useDefault === true && (voice || reference || body.referenceApproved === true)) invalid("恢复默认口吻时不能同时保存自定义参照");
  return withShortTaskWriteLock(task, async () => {
    await assertShortProseProfileCurrent(task, body.expectedRevision as string | null);
    const revision = randomUUID();
    const document: ShortProseProfileDocument = {
      schemaVersion: "short-prose-profile-document-v1", taskId: task.taskId, taskType: task.taskType, revision,
      profile: body.useDefault === true ? null : userProfile(voice, reference, revision),
      referenceApproved: Boolean(reference),
    };
    await writeShortTaskFileAtomic(task, PROFILE_PATH, `${JSON.stringify(document, null, 2)}\n`);
    return document;
  });
}
