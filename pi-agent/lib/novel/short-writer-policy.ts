import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { ShortTaskValidationError } from "./short-task-validators.ts";
import { resolveShortPolicyPath } from "./short-policy-path.ts";

export const SHORT_WRITER_POLICY_PATH = "novel-domains/short-form/prompts/writer-policy-short-v3.md";
export const SHORT_WRITER_POLICY_VERSION = "writer-policy-short-v3";

export interface ShortWriterPolicy {
  text: string;
  version: string;
  sha256: string;
}

export async function readShortWriterPolicy(workspaceRoot: string): Promise<ShortWriterPolicy> {
  try {
    const text = await readFile(await resolveShortPolicyPath("writer-policy-short-v3.md", workspaceRoot), "utf8");
    if (!text.trim() || [...text].length > 12_000) {
      throw new ShortTaskValidationError("SHORT_WRITER_POLICY_INVALID", "当前短篇写作策略为空或超出限制，请修复运行资源后重试");
    }
    return { text, version: SHORT_WRITER_POLICY_VERSION, sha256: createHash("sha256").update(text).digest("hex") };
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    throw new ShortTaskValidationError("SHORT_WRITER_POLICY_UNAVAILABLE", "当前短篇写作策略缺失，请修复运行资源后重试");
  }
}
