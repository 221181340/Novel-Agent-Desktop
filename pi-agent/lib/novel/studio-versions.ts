import { readdir } from "node:fs/promises";
import { resolveShortTask, resolveShortTaskRelativePath } from "./short-task-store.ts";
import { readContinuationDraftArtifact, saveContinuationRevision } from "./short-continuation-workflow.ts";
import { readImitationDraftArtifact, saveImitationRevision } from "./short-imitation-workflow.ts";
import { shortDraftSha256 } from "./short-task-revision.ts";
import { StudioError } from "./studio-store.ts";
import type { StudioScope } from "./studio-types.ts";

async function context(scope: StudioScope, workspaceRoot: string) {
  if (scope.kind !== "short-continuation" && scope.kind !== "short-imitation") throw new StudioError("STUDIO_INVALID", "请使用文档版本入口");
  const task = await resolveShortTask({ workspaceRoot, taskType: scope.kind, taskId: scope.id });
  const read = async (version: string) => {
    const prefix = scope.kind === "short-continuation" ? "continuation-draft" : "imitation-draft";
    if (!new RegExp(`^${prefix}-v[0-9]+$`, "u").test(version)) throw new StudioError("STUDIO_INVALID", "正文版本无效");
    return scope.kind === "short-continuation" ? readContinuationDraftArtifact(task, version) : readImitationDraftArtifact(task, version);
  };
  const current = task.currentArtifacts.draft ? await read(task.currentArtifacts.draft) : null;
  return { task, read, current };
}
function sameBinding(a: Record<string, unknown>, b: Record<string, unknown>) {
  return a.sourceSnapshotId === b.sourceSnapshotId && a.planConfirmedAt === b.planConfirmedAt && a.planVersion === b.planVersion && a.contractVersion === b.contractVersion;
}
export async function listShortStudioVersions(scope: StudioScope, workspaceRoot: string) {
  const { task, current, read } = await context(scope, workspaceRoot);
  const files = await readdir(await resolveShortTaskRelativePath(task, "drafts", { mustExist: true }));
  const prefix = scope.kind === "short-continuation" ? "continuation-draft" : "imitation-draft";
  const versions = [];
  for (const file of files.filter(f => new RegExp(`^${prefix}-v[0-9]+\\.json$`, "u").test(f)).sort((a, b) => Number(/-v([0-9]+)/u.exec(b)?.[1]) - Number(/-v([0-9]+)/u.exec(a)?.[1])).slice(0, 200)) {
    const draft = await read(file.slice(0, -5));
    const compatible = Boolean(current && sameBinding(current as unknown as Record<string, unknown>, draft as unknown as Record<string, unknown>));
    versions.push({ id: draft.draftVersion, createdAt: draft.createdAt, characterCount: draft.characterCount, provenance: draft.provenance ?? null, revisionSummary: draft.revision?.userInstruction ?? null, reviewVersion: draft.revision?.reviewVersion ?? null,
      canRestore: compatible && draft.draftVersion !== current?.draftVersion, reason: !compatible ? "属于其他来源或计划，不能直接恢复" : draft.draftVersion === current?.draftVersion ? "当前版本" : "恢复后需重新审查" });
  }
  return { versions, currentVersion: current?.draftVersion ?? null, currentHash: current ? shortDraftSha256(current.text) : null };
}
export async function readShortStudioVersion(scope: StudioScope, workspaceRoot: string, version: string) {
  const { read } = await context(scope, workspaceRoot);
  const draft = await read(version);
  return { id: draft.draftVersion, text: draft.text, provenance: draft.provenance ?? null };
}
export async function restoreShortStudioVersion(scope: StudioScope, workspaceRoot: string, input: { version: string; expectedCurrentVersion: string; expectedHash: string }) {
  const { current, read } = await context(scope, workspaceRoot);
  if (!current || current.draftVersion !== input.expectedCurrentVersion || shortDraftSha256(current.text) !== input.expectedHash) throw new StudioError("STUDIO_CONFLICT", "当前正文已经变化，请重新比较后再恢复", 409);
  const previous = await read(input.version);
  if (previous.draftVersion === current.draftVersion || !sameBinding(current as unknown as Record<string, unknown>, previous as unknown as Record<string, unknown>)) throw new StudioError("STUDIO_CONFLICT", "该版本不属于当前来源与已确认计划，未恢复", 409);
  const options = { workspaceRoot, taskId: scope.id, draftVersion: current.draftVersion, expectedDraftSha256: input.expectedHash, text: previous.text,
    issues: [`作者恢复保存版本 ${previous.draftVersion}`], patches: [{ spanId: "restore-whole-draft", expectedText: current.text, replacement: previous.text }],
    userInstruction: `恢复 ${previous.draftVersion} 为新版本，保留历史并重新审查`, model: { provider: "local-restore", modelId: "saved-version", usageStatus: "recorded" as const, usage: { input: 0, output: 0, totalTokens: 0, cost: 0 } } };
  const result = scope.kind === "short-continuation" ? await saveContinuationRevision(options) : await saveImitationRevision(options);
  return { id: result.draftVersion, message: "已恢复为新版本，原稿和历史均保留；请重新审查。" };
}
