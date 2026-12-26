import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { inspectNovelProseInputs } from "./novel-prose-runtime.mjs";
import { readNovelProseCostReport } from "./novel-prose-cost.mjs";
import { readApprovedLongChapterOutline, validateLongChapterOutline } from "./long-chapter-plan-contract.mjs";
import { createNovelContextCheckpoint, saveNovelContextCheckpoint, restoreNovelContextCheckpoint } from "./novel-context-checkpoint.mjs";

export async function captureNovelCheckpoint(options) {
	const runtime = resolveNovelRuntime(options);
	if (runtime.story_mode !== "long" || !runtime.runtime_ready) throw new Error("checkpoint requires a ready long runtime");
	const approved = await readApprovedLongChapterOutline({ projectDirectory: runtime.project_directory, chapter: options.chapter });
	if (!approved) throw new Error("approved chapter outline required for checkpoint");
	const isFinal = validateLongChapterOutline(approved.content).isStoryFinal;
	const loaded = await inspectNovelProseInputs({ ...options, isFinal });
	const manifest = JSON.parse(await readFile(runtime.manifest_path, "utf8"));
	const pointer = manifest.prose_chapters?.[String(options.chapter)];
	const cost = await readNovelProseCostReport(options);
	const checkpoint = await createNovelContextCheckpoint({ ...options,
		sources: loaded.inputs.map(({ content, ...source }) => source),
		artifacts: pointer?.path && pointer.sha256 ? [{ path: pointer.path, sha256: pointer.sha256 }, ...(pointer.reviewPath && pointer.reviewSha256 ? [{ path: pointer.reviewPath, sha256: pointer.reviewSha256 }] : [])] : [],
		pendingDecisions: [...(options.pendingDecisions ?? []), ...(pointer?.exportStatus === "accepted" ? [] : ["当前章未记录正文用户确认；恢复不得自动确认"] )],
		task: { chapter: options.chapter, stage: options.stage ?? "prose", status: pointer?.exportStatus ?? "unconfirmed", isFinal },
		cost: { ...cost.experimentTotal, coverage: cost.coverage },
	});
	const saved = await saveNovelContextCheckpoint({ workspaceRoot: options.workspaceRoot, checkpoint });
	return { projectId: runtime.project_id, chapter: options.chapter, path: relative(runtime.project_directory, saved.path).replaceAll("\\", "/"), sha256: saved.sha256,
		pendingRemoteAttempts: checkpoint.pendingRemoteAttempts, pendingDecisions: checkpoint.pendingDecisions };
}

export async function restoreNovelCheckpoint(options) {
	const runtime = resolveNovelRuntime(options);
	if (typeof options.path !== "string" || !/^state\/context-checkpoint-chapter-\d+-[a-f0-9-]{36}\.json$/u.test(options.path)) throw new Error("invalid checkpoint path");
	const target = await realpath(resolve(runtime.project_directory, options.path));
	const rel = relative(await realpath(runtime.project_directory), target);
	if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("checkpoint path escapes project");
	const checkpoint = JSON.parse(await readFile(target, "utf8"));
	if (checkpoint.projectId !== runtime.project_id) throw new Error("checkpoint authorization mismatch");
	const restored = await restoreNovelContextCheckpoint({ checkpoint, workspaceRoot: options.workspaceRoot });
	return { projectId: runtime.project_id, chapter: checkpoint.chapter, domain: "long", canResume: restored.canResume, reason: restored.reason,
		sources: checkpoint.sources, artifacts: checkpoint.artifacts, task: checkpoint.task,
		pendingDecisions: checkpoint.pendingDecisions, pendingRemoteAttempts: restored.pendingRemoteAttempts,
		nextStep: "重新运行 resolver，并按当前阶段实际读取这些来源；已完成任务复用原回执，未确认内容等待原用户确认入口。" };
}
