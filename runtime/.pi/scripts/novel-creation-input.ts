import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { assertNovelResourceAllowed, resolveNovelRuntime } from "./novel-domain-router.mjs";
import { projectLongFusionSkill } from "./long-fusion-skill-policy.mjs";

/** Capture actual user text, never a model-supplied transcription or summary. */
export function readNovelCreationSubmission(context: ExtensionContext, authorization: "user-submission" | "interactive-confirmation") {
	if (context.hasPendingMessages?.()) throw new Error("已有新的用户消息，先读取最新要求，再保存创作需求。");
	const branch = context.sessionManager?.getBranch();
	if (!branch) throw new Error("无法读取用户提交的原始需求，请恢复当前会话。");
	const messages: Array<{ entry_id: string; text: string }> = [];
	for (const entry of branch) {
		if (entry.type !== "message" || entry.message.role !== "user") continue;
		const text = typeof entry.message.content === "string" ? entry.message.content
			: entry.message.content.filter(block => block.type === "text").map(block => block.text).join("\n");
		if (text.trim()) messages.push({ entry_id: entry.id, text });
	}
	if (!messages.length) throw new Error("当前会话没有用户提交的文字需求，不能凭项目标题开始构思。");
	return { authorization, session_id: context.sessionManager.getSessionId(), messages };
}

/** Read canonical resources at the handoff; no cached prompt or model transcription. */
export async function loadNovelDirectionInstructions(workspaceRoot: string, projectId: string) {
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
	if (!runtime.runtime_ready) throw new Error("故事方向运行资源未就绪，不能开始构思。");
	const resourceIds = runtime.story_mode === "short" ? ["prompt:short-story-direction"]
		: ["skill:novel-story-innovation", ...(runtime.long_configuration?.profile === "short-craft-v1" ? ["prompt:long-planning-v2"] : [])];
	const paths = resourceIds.flatMap(resourceId => assertNovelResourceAllowed({ workspaceRoot, projectId, resourceId })
		.requested_resource.paths.map((path: string) => path.endsWith("/**") ? path.replace(/\/\*\*$/u, "/SKILL.md") : path));
	return Promise.all(paths.map(async (path: string) => {
		const raw = await readFile(resolve(workspaceRoot, path), "utf8");
		const content = runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1"
			? projectLongFusionSkill(raw) : raw;
		if (!content.trim()) throw new Error("故事方向创作要求为空，不能开始构思。");
		return { path, content };
	}));
}
