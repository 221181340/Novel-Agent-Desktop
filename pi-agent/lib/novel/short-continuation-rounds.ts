import { readContinuationDraftArtifact } from "./short-continuation-workflow.ts";
import { importShortTaskSource, readShortSourcePreview, readShortSourceSnapshot } from "./short-task-source.ts";
import { resolveShortTask } from "./short-task-store.ts";
import type { ShortSourceSnapshot, ShortTaskBinding } from "./short-task-types.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export const SHORT_CONTINUATION_SOURCE_MAX_CHARACTERS = 200_000;

/** Carry forward a completed draft without reusing its plan confirmation. */
export async function startContinuationRound(options: {
  workspaceRoot: string;
  taskId: string;
  draftVersion: string;
  sourceSnapshotId: string;
}): Promise<ShortSourceSnapshot> {
  const binding = { workspaceRoot: options.workspaceRoot, taskType: "short-continuation" as const, taskId: options.taskId };
  const task = await resolveShortTask(binding);
  if (!options.draftVersion || task.currentArtifacts.draft !== options.draftVersion
    || task.currentSourceSnapshotId !== options.sourceSnapshotId || task.status === "drafting") {
    throw new ShortTaskValidationError("STALE_CONTINUATION", "请等待正文完成，并从当前正文开始下一轮续写");
  }
  const [draft, source] = await Promise.all([
    readContinuationDraftArtifact(task, options.draftVersion),
    readShortSourcePreview({ ...binding, snapshotId: options.sourceSnapshotId }),
  ]);
  if (draft.sourceSnapshotId !== source.snapshot.snapshotId || !draft.text.trim()) {
    throw new ShortTaskValidationError("INVALID_CONTINUATION_DRAFT", "正文与当前来源不匹配，无法开始下一轮续写");
  }
  const text = `${source.normalizedText}\n\n${draft.text.trim()}`;
  if ([...text].length > SHORT_CONTINUATION_SOURCE_MAX_CHARACTERS) {
    throw new ShortTaskValidationError("SOURCE_TOO_LARGE", "累计正文超过 20 万字，暂不能继续追加；已有正文仍保留");
  }
  return importShortTaskSource({
    ...binding, sourceKind: "paste", bytes: Buffer.from(text, "utf8"),
    rightsAcknowledged: source.snapshot.rightsAcknowledged,
    allowLocalStorage: source.snapshot.allowLocalStorage,
    ...(source.snapshot.intakeMode ? { intakeMode: source.snapshot.intakeMode } : {}),
    continuedFrom: { sourceSnapshotId: source.snapshot.snapshotId, draftVersion: draft.draftVersion },
  });
}

/** Follow only the active lineage; manually replacing the source starts a new chain. */
export async function readContinuationHistory(workspaceRoot: string, task: ShortTaskBinding, source: ShortSourceSnapshot | null) {
  const history = [];
  let snapshot = source;
  const visited = new Set<string>();
  while (snapshot?.continuedFrom) {
    const link = snapshot.continuedFrom;
    if (visited.has(link.sourceSnapshotId)) throw new ShortTaskValidationError("INVALID_SOURCE_SNAPSHOT", "续写历史链无效");
    visited.add(link.sourceSnapshotId);
    const draft = await readContinuationDraftArtifact(task, link.draftVersion);
    if (draft.sourceSnapshotId !== link.sourceSnapshotId) throw new ShortTaskValidationError("INVALID_CONTINUATION_DRAFT", "历史正文与来源不匹配");
    history.unshift(draft);
    snapshot = await readShortSourceSnapshot({ workspaceRoot, taskType: "short-continuation", taskId: task.taskId, snapshotId: link.sourceSnapshotId });
  }
  return history;
}
