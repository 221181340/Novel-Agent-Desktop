import { fileURLToPath } from "node:url";
import path from "node:path";
import { hasSharedShortTaskBackend } from "./short-task-backend.ts";

/** Installed tasks use their workspace; source-only tools use the same canonical files. */
export async function resolveShortPolicyPath(
  name: "continuation-agent.md" | "imitation-agent.md" | "writer-policy-short-v3.md",
  workspaceRoot?: string,
): Promise<string> {
  if (workspaceRoot && await hasSharedShortTaskBackend(workspaceRoot)) {
    return path.join(workspaceRoot, "novel-domains/short-form/prompts", name);
  }
  // This branch serves source-only tools. Resolve a filesystem path rather than
  // a URL asset: the canonical resources are shipped separately from Next.js.
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../runtime/novel-domains/short-form/prompts", name);
}
