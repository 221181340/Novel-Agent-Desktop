import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";

/** Built-in editing cannot bypass native save/review/learning contracts. User
 * editor actions and project-scoped artifact tools retain their own paths. */
export function shortWorkflowWriteBlock(workspaceRoot, toolName, input) {
	if (!["write", "edit"].includes(toolName) || typeof input.path !== "string") return;
	let path = input.path.trim().replace(/^@/u, "");
	if (path.startsWith("file://")) path = fileURLToPath(path);
	if (path === "~") path = homedir();
	else if (/^~[\\/]/u.test(path)) path = resolve(homedir(), path.slice(2));
	let target = resolve(workspaceRoot, path);
	const missing = [];
	for (;;) {
		try { target = resolve(realpathSync.native(target), ...missing.reverse()); break; }
		catch (error) {
			if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
			if (dirname(target) === target) return;
			missing.push(basename(target)); target = dirname(target);
		}
	}
	const local = relative(resolve(workspaceRoot, "novel-projects"), target);
	if (!local || local.startsWith("..") || isAbsolute(local)) return;
	const [projectId, ...parts] = local.split(/[\\/]/u);
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
	if (runtime.story_mode !== "short") return;
	const artifact = parts.join("/").toLowerCase();
	if (/^planning\/(?:story-lead(?:-v\d+)?\.md|full-outline(?:-v\d+)?\.md|chapter-outline(?:\/|$))/u.test(artifact)
		|| /^state\/(?:stage-jobs|short-stage-learning-receipts)(?:\/|$)/u.test(artifact)
		|| artifact === "state/short-stage-learning-binding.json") {
		return "该短篇路径由阶段、来源或审稿合同管理；请使用对应的受控小说工具，不能用write/edit跳过确认、回执、版本和真实模型响应校验。";
	}
}
