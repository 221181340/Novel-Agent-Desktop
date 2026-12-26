import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { ShortProseInputV1, ShortProseInputManifestV1 } from "./short-prose-context.ts";
import { resolveShortTaskRelativePath, withShortTaskWriteLock, writeShortTaskFileAtomic } from "./short-task-store.ts";
import type { ShortTaskBinding } from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export const SHORT_TASK_BACKEND_VERSION = "short-task-shared-backend-v1";

export async function hasSharedShortTaskBackend(workspaceRoot: string): Promise<boolean> {
  const registry = await lstat(path.join(workspaceRoot, "novel-domains/resource-registry.json")).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!registry) {
    const installed = await lstat(path.join(workspaceRoot, ".novel-runtime-install.json")).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (installed) throw new ShortTaskValidationError("SHORT_BACKEND_UNAVAILABLE", "已安装运行时缺少资源清单，不能退回旧短篇链路，请修复运行资源");
    return false;
  }
  if (!registry.isFile() || registry.isSymbolicLink()) throw new ShortTaskValidationError("SHORT_BACKEND_UNAVAILABLE", "短篇运行资源清单无效");
  const value: unknown = JSON.parse(await readFile(path.join(workspaceRoot, "novel-domains/resource-registry.json"), "utf8"));
  if (!value || typeof value !== "object" || !("schema_version" in value) || value.schema_version !== "novel-resource-registry-v1"
    || !("resources" in value) || !Array.isArray(value.resources)) {
    throw new ShortTaskValidationError("SHORT_BACKEND_UNAVAILABLE", "短篇运行资源注册不完整或串域，不能退回旧链路");
  }
  const resources: unknown[] = value.resources;
  if (["prompt:short-prose", "prompt:short-anti-ai-review"].some(id => !resources.some((item: unknown) => item && typeof item === "object"
      && "id" in item && item.id === id && "domain" in item && item.domain === "short" && "paths" in item && Array.isArray(item.paths)
      && item.paths.length > 0 && item.paths.every((file: unknown) => typeof file === "string" && file.startsWith("novel-domains/short-form/prompts/") && !file.includes("..") && !file.includes("\\"))))) {
    throw new ShortTaskValidationError("SHORT_BACKEND_UNAVAILABLE", "短篇运行资源注册不完整或串域，不能退回旧链路");
  }
  return true;
}

export interface ShortTaskBackendPacket {
  backendVersion: string;
  writerRequestVersion: string;
  prompt: string;
  learningText: string;
  receipt: Record<string, unknown>;
  releaseBinding: Record<string, unknown> | null;
}

export async function callShortTaskBackend(
  workspaceRoot: string,
  task: ShortTaskBinding,
  operation: string,
  request: Record<string, unknown> = {},
): Promise<unknown> {
  const root = await realpath(workspaceRoot);
  const script = path.join(root, ".pi", "scripts", "short-task-runtime-cli.mjs");
  const entry = await lstat(script).catch(() => null);
  if (!entry?.isFile() || entry.isSymbolicLink()) throw new ShortTaskValidationError("SHORT_BACKEND_UNAVAILABLE", "最新短篇后端未安装，请修复运行资源后重试");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => { child.kill(); reject(new ShortTaskValidationError("SHORT_BACKEND_TIMEOUT", "短篇后端准备超时，未调用模型")); }, 60_000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (data: string) => {
      stdout += data;
      if (Buffer.byteLength(stdout) > 8 * 1024 * 1024) child.kill();
    });
    child.stderr.on("data", (data: string) => { if (stderr.length < 16_000) stderr += data; });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.stdin.on("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code !== 0) { reject(new ShortTaskValidationError("SHORT_BACKEND_FAILED", `短篇后端未完成：${stderr.trim() || "运行失败"}`)); return; }
      try { resolve(JSON.parse(stdout) as unknown); } catch { reject(new ShortTaskValidationError("SHORT_BACKEND_FAILED", "短篇后端返回格式无效")); }
    });
    child.stdin.end(JSON.stringify({ ...request, operation, workspaceRoot: root, taskRoot: task.taskRoot, taskId: task.taskId, taskType: task.taskType }));
  });
}

export async function prepareSharedShortTaskInput(options: {
  workspaceRoot: string;
  task: ShortTaskBinding;
  input: ShortProseInputV1;
  manifest: ShortProseInputManifestV1;
  sourceRelativePath: string;
  sourcePrefixCharacters: number;
}): Promise<ShortTaskBackendPacket> {
  const value = await callShortTaskBackend(options.workspaceRoot, options.task, "prepare", {
    input: options.input, sourceRelativePath: options.sourceRelativePath, sourcePrefixCharacters: options.sourcePrefixCharacters,
    learning: options.manifest.sharedBackend?.receipt.enabled === true ? "enabled" : "disabled",
  });
  if (!value || typeof value !== "object" || !("backendVersion" in value) || value.backendVersion !== SHORT_TASK_BACKEND_VERSION
    || !("prompt" in value) || typeof value.prompt !== "string" || !("learningText" in value) || typeof value.learningText !== "string"
    || !("writerRequestVersion" in value) || typeof value.writerRequestVersion !== "string"
    || !("releaseBinding" in value) || !("receipt" in value) || !value.receipt || typeof value.receipt !== "object") {
    throw new ShortTaskValidationError("SHORT_BACKEND_FAILED", "短篇后端输入绑定无效");
  }
  const packet = value as ShortTaskBackendPacket;
  if (packet.releaseBinding) await withShortTaskWriteLock(options.task, async () => {
    const state = await resolveShortTaskRelativePath(options.task, "state");
    await mkdir(state, { recursive: true });
    const existing = await readFile(path.join(state, "short-stage-learning-binding.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (existing !== null && JSON.stringify(JSON.parse(existing)) !== JSON.stringify(packet.releaseBinding)) throw new ShortTaskValidationError("SHORT_LEARNING_CHANGED", "短篇学习版本已变化，请重新准备输入");
    if (existing === null) await writeShortTaskFileAtomic(options.task, "state/short-stage-learning-binding.json", JSON.stringify(packet.releaseBinding));
  });
  const key = createHash("sha256").update(JSON.stringify({ input: options.manifest.inputSha256, receipt: packet.receipt })).digest("hex");
  const relativePath = `prose-inputs/shared-${key}.json`;
  await mkdir(await resolveShortTaskRelativePath(options.task, "prose-inputs"), { recursive: true });
  await writeShortTaskFileAtomic(options.task, relativePath, `${JSON.stringify({ ...packet, inputFingerprint: options.manifest.inputSha256 }, null, 2)}\n`);
  return packet;
}

export async function assertSharedShortTaskInputCurrent(options: {
  workspaceRoot: string;
  task: ShortTaskBinding;
  input: ShortProseInputV1;
  manifest: ShortProseInputManifestV1;
  sourceRelativePath: string;
  sourcePrefixCharacters: number;
}): Promise<void> {
  if (!options.manifest.sharedBackend) return;
  const fresh = await callShortTaskBackend(options.workspaceRoot, options.task, "prepare", {
    input: options.input, sourceRelativePath: options.sourceRelativePath, sourcePrefixCharacters: options.sourcePrefixCharacters,
    learning: options.manifest.sharedBackend.receipt.enabled === true ? "enabled" : "disabled",
  });
  if (!fresh || typeof fresh !== "object" || !("prompt" in fresh) || typeof fresh.prompt !== "string"
    || createHash("sha256").update(fresh.prompt).digest("hex") !== options.manifest.sharedBackend.promptSha256
    || !("receipt" in fresh) || JSON.stringify(fresh.receipt) !== JSON.stringify(options.manifest.sharedBackend.receipt)) {
    throw new ShortTaskValidationError("SHORT_LEARNING_CHANGED", "短篇学习材料已变化，已返回响应保留在调用记录中，请重新准备输入");
  }
}

export async function sharedShortStageLearning(options: {
  workspaceRoot: string;
  task: ShortTaskBinding;
  stage: "direction" | "outline" | "revision";
  currentScope: unknown;
  stableFacts: unknown;
  sourceRelativePath?: string;
  sourcePrefixCharacters?: number;
}): Promise<string> {
  if (!await hasSharedShortTaskBackend(options.workspaceRoot)) return "";
  const value = await callShortTaskBackend(options.workspaceRoot, options.task, "prepare", {
    stage: options.stage, sourceRelativePath: options.sourceRelativePath, sourcePrefixCharacters: options.sourcePrefixCharacters,
    input: { currentScope: options.currentScope, stableFacts: options.stableFacts, originalityBoundary: "学习参照不建立本篇事实，不复制来源人物、剧情或独特表达。" },
  });
  if (!value || typeof value !== "object" || !("learningText" in value) || typeof value.learningText !== "string") throw new ShortTaskValidationError("SHORT_BACKEND_FAILED", "短篇阶段学习材料无效");
  const key = createHash("sha256").update(JSON.stringify(value)).digest("hex");
  await mkdir(await resolveShortTaskRelativePath(options.task, "prose-inputs"), { recursive: true });
  await writeShortTaskFileAtomic(options.task, `prose-inputs/${options.stage}-${key}.json`, `${JSON.stringify(value, null, 2)}\n`);
  if (options.stage === "direction" || options.stage === "outline") {
    if (!("planningPolicy" in value) || typeof value.planningPolicy !== "string" || !value.planningPolicy.trim()) {
      throw new ShortTaskValidationError("SHORT_BACKEND_FAILED", "共用短篇规划规则缺失，尚未调用模型");
    }
    return [value.planningPolicy, value.learningText ? `<optional_short_learning>\n${value.learningText}\n</optional_short_learning>` : ""].filter(Boolean).join("\n\n");
  }
  return value.learningText;
}

export async function readAcceptedShortLearning(task: ShortTaskBinding, relativePath?: string): Promise<string> {
  if (!relativePath) return "";
  const target = await resolveShortTaskRelativePath(task, relativePath, { mustExist: true });
  const value = JSON.parse(await readFile(target, "utf8")) as ShortProseInputManifestV1;
  if (value.taskId !== task.taskId || value.taskType !== task.taskType) throw new ShortTaskValidationError("PROSE_INPUT_BINDING_MISMATCH", "审稿学习材料不属于当前任务");
  if (value.sharedBackend && (value.sharedBackend.promptSha256 !== value.inputSha256
    || value.sharedBackend.receipt.model_text_sha256 && createHash("sha256").update(value.sharedBackend.learningText).digest("hex") !== value.sharedBackend.receipt.model_text_sha256)) {
    throw new ShortTaskValidationError("PROSE_INPUT_BINDING_MISMATCH", "审稿学习材料内容或绑定已变化");
  }
  return value.sharedBackend?.learningText ?? "";
}

export async function readSharedShortReviewPolicy(workspaceRoot: string, task: ShortTaskBinding, learningText = ""): Promise<string> {
  const value = await callShortTaskBackend(workspaceRoot, task, "review-policy", { learningText });
  if (!value || typeof value !== "object" || !("policy" in value) || typeof value.policy !== "string") throw new ShortTaskValidationError("SHORT_BACKEND_FAILED", "短篇审稿策略无效");
  return value.policy;
}

export async function verifySharedShortTaskSave(options: {
  workspaceRoot: string;
  task: ShortTaskBinding;
  text: string;
  version: string;
}): Promise<void> {
  if (!await hasSharedShortTaskBackend(options.workspaceRoot)) return;
  const sha256 = createHash("sha256").update(options.text).digest("hex");
  const value = await callShortTaskBackend(options.workspaceRoot, options.task, "verify-save", {
    sha256, saved: { sha256 }, version: options.version, relativePath: `drafts/${options.version}.json`,
  });
  if (!value || typeof value !== "object" || !("status" in value) || value.status !== "saved-draft") {
    throw new ShortTaskValidationError("SHORT_SAVE_READBACK_REQUIRED", `正文已返回，保存回读待核验；请恢复 ${options.version}，无需重新生成正文`);
  }
}
