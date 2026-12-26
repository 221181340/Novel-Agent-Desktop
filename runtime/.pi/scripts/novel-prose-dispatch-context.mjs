import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

const SCHEMA = "novel-prose-dispatch-context-v2";
const PLANNING_TOOLS = new Set([
	"prepare_long_volume_chapter_batch", "save_long_volume_chapter_batch",
	"save_story_innovation_trace", "save_volume_innovation_trace",
]);
const RESUME_MESSAGES = new Set([
	"继续", "继续吧", "继续写", "继续写吧", "请继续", "请继续写", "继续正文", "继续写正文", "继续原任务",
]);
const hash = value => createHash("sha256").update(value).digest("hex");

function within(root, path) {
	const rel = relative(root, path);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function readBound(root, path) {
	if (typeof path !== "string" || !path || isAbsolute(path)) throw new Error("invalid dispatch source path");
	const file = realpathSync(resolve(root, path));
	if (!within(root, file) || file === root) throw new Error("dispatch source escapes project");
	return readFileSync(file, "utf8");
}

function verifiedBatch({ projectId, projectDirectory, workspaceRoot, profile }) {
	if (profile !== "short-craft-v1") return null;
	try {
		const workspace = realpathSync(workspaceRoot), root = realpathSync(projectDirectory);
		if (!within(workspace, root) || root === workspace) return null;
		const manifest = JSON.parse(readBound(root, "project.json"));
		if (manifest.project_id !== projectId || manifest.story_mode !== "long"
			|| manifest.long_creation_profile !== "short-craft-v1") return null;
		const batch = JSON.parse(readBound(root, "state/prose-batch-confirmation.json"));
		const binding = batch.binding;
		if (batch.schemaVersion !== "novel-prose-batch-v1" || batch.status !== "approved"
			|| batch.authorization !== "interactive-batch-start" || !Number.isFinite(Date.parse(batch.approvedAt))
			|| !/^[a-f0-9-]{36}$/u.test(batch.batchId) || binding?.projectId !== projectId || binding.mode !== "long"
			|| !Number.isSafeInteger(binding.chapterStart) || !Number.isSafeInteger(binding.chapterEnd)
			|| binding.chapterStart < 1 || binding.chapterEnd < binding.chapterStart || binding.chapterEnd - binding.chapterStart >= 1000
			|| !Number.isSafeInteger(binding.volume) || binding.volume < 1
			|| batch.bindingSha256 !== hash(`${JSON.stringify(binding, null, 2)}\n`)
			|| !Array.isArray(binding.outlines) || !Array.isArray(binding.sources)
			|| binding.outlines.length !== binding.chapterEnd - binding.chapterStart + 1) return null;
		const approval = JSON.parse(readBound(root, "state/approved-long-chapter-plans.json"));
		if (approval.schemaVersion !== "approved-long-chapter-plans-v1") return null;
		for (const [index, outline] of binding.outlines.entries()) {
			const chapter = binding.chapterStart + index, entry = approval.chapters?.[String(chapter)];
			if (outline.chapter !== chapter || !entry || approval.invalidated?.[String(chapter)]
				|| entry.volume !== binding.volume || entry.outlinePath !== outline.path || entry.outlineSha256 !== outline.sha256
				|| !binding.sources.some(source => source.path === entry.sidecarPath && source.sha256 === entry.sidecarSha256)) return null;
		}
		for (const source of [...binding.outlines, ...binding.sources]) {
			if (!/^[a-f0-9]{64}$/u.test(source.sha256) || hash(readBound(root, source.path)) !== source.sha256) return null;
		}
		return batch;
	} catch { return null; }
}

/**
 * Archive only completed planning tool exchanges after a real, still-current
 * whole-volume prose confirmation. This changes one request, never the saved
 * session. User/assistant text, source reads, failed/incomplete exchanges and
 * every prose/review/Continuity exchange remain available verbatim.
 *
 * New user requests restore the full history unless the latest user message
 * is an unambiguous, standalone resume phrase. All user messages, including
 * earlier stops and scope limits, stay verbatim. Projection never grants or
 * renews authorization; execution still follows the current user instructions.
 */
export function projectApprovedLongPlanningHistory(options) {
	const { messages, projectId } = options;
	const empty = { messages, archivedToolCalls: 0, archivedInputCharacters: 0, archivedToolCharacters: 0 };
	const batch = verifiedBatch(options);
	if (!batch) return empty;
	const calls = new Map(), results = new Map();
	for (const [index, message] of messages.entries()) {
		if (message.role === "assistant" && Array.isArray(message.content)) {
			for (const call of message.content.filter(block => block.type === "toolCall")) {
				calls.set(call.id, calls.has(call.id) ? null : { call, index });
			}
		} else if (message.role === "toolResult") {
			results.set(message.toolCallId, results.has(message.toolCallId) ? null : { message, index });
		}
	}
	let boundary = -1, boundaryTextIndex = -1;
	for (const [index, message] of messages.entries()) {
		if (message.role !== "toolResult" || message.toolName !== "confirm_novel_prose_review" || message.isError) continue;
		const matched = calls.get(message.toolCallId), args = matched?.call.arguments;
		if (!matched || matched.index >= index || results.get(message.toolCallId)?.index !== index
			|| matched.call.name !== message.toolName || args?.projectId !== projectId || args.batchAction !== "start"
			|| args.chapterStart !== batch.binding.chapterStart || args.chapterEnd !== batch.binding.chapterEnd || args.volume !== batch.binding.volume) continue;
		try {
			const textIndex = message.content.findIndex(block => block.type === "text");
			const receipt = JSON.parse(message.content[textIndex]?.text ?? "");
			if (receipt.status === "approved" && receipt.batchId === batch.batchId && receipt.bindingSha256 === batch.bindingSha256) {
				boundary = index;
				boundaryTextIndex = textIndex;
			}
		} catch { /* A malformed confirmation does not establish a projection boundary. */ }
	}
	if (boundary < 0) return empty;
	const latestUser = messages.slice(boundary + 1).findLast(message => message.role === "user");
	if (latestUser) {
		const content = latestUser.content;
		const text = typeof content === "string" ? content
			: Array.isArray(content) && content.length === 1 && content[0]?.type === "text" ? content[0].text : null;
		if (typeof text !== "string" || !RESUME_MESSAGES.has(text.trim().replace(/[。！!]$/u, ""))) return empty;
	}
	const remove = new Set(), archived = [];
	for (const [index, message] of messages.entries()) {
		if (index >= boundary || message.role !== "assistant" || !Array.isArray(message.content)) continue;
		const group = message.content.filter(block => block.type === "toolCall");
		// Do not split a parallel group or drop assistant explanations, images,
		// custom content, errors, or a request whose completion is still unknown.
		if (!group.length || message.content.some(block => !["toolCall", "thinking"].includes(block.type))
			|| !group.every(call => {
				const result = results.get(call.id);
				return PLANNING_TOOLS.has(call.name) && call.arguments?.projectId === projectId && calls.get(call.id)?.index === index
					&& result && result.index > index && result.index < boundary && result.message.toolName === call.name
					&& result.message.isError === false && Array.isArray(result.message.content)
					&& result.message.content.every(block => block.type === "text");
			})) continue;
		remove.add(index);
		for (const call of group) {
			const result = results.get(call.id);
			remove.add(result.index);
			archived.push({ toolCallId: call.id, toolName: call.name, argumentsSha256: hash(JSON.stringify(call.arguments)),
				resultSha256: hash(JSON.stringify(result.message.content)) });
		}
	}
	if (!archived.length) return empty;
	const projected = messages.filter((_, index) => !remove.has(index));
	const originalBoundary = messages[boundary], projectedBoundary = projected.indexOf(originalBoundary);
	const content = originalBoundary.content.map((block, index) => {
		if (index !== boundaryTextIndex) return block;
		const receipt = JSON.parse(block.text);
		return { ...block, text: JSON.stringify({ ...receipt, contextProjection: {
			schemaVersion: SCHEMA, archivedToolCalls: archived.length, archivedCallsSha256: hash(JSON.stringify(archived)),
			archive: "original-session-history", bindingPath: "state/prose-batch-confirmation.json",
			instruction: "已完成的规划工具交换仅在本次外层请求省略；原会话仍完整保存，所有用户消息及其范围限制仍有效。这只是输入精简，不授予执行权限。当前正文、审稿及连续性仍由原阶段从磁盘读取已确认来源，不能把规划预期当作已发生事实。",
		} }) };
	});
	projected[projectedBoundary] = { ...originalBoundary, content };
	const inputCharacters = list => list.reduce((sum, message) => sum + JSON.stringify(message.content ?? "").length, 0);
	const toolCharacters = list => list.reduce((sum, message) => sum + (message.role === "toolResult"
		? message.content.reduce((total, block) => total + (block.type === "text" ? [...block.text].length : 0), 0) : 0), 0);
	const archivedInputCharacters = inputCharacters(messages) - inputCharacters(projected);
	if (archivedInputCharacters <= 0) return empty;
	return { messages: projected, archivedToolCalls: archived.length, archivedInputCharacters,
		archivedToolCharacters: toolCharacters(messages) - toolCharacters(projected) };
}
