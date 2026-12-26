import { createHash } from "node:crypto";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { captureNovelProseBatch, confirmNovelProseBatch } from "./novel-prose-batch.mjs";

interface PresentedBatch {
	binding: { projectId: string };
	bindingSha256: string;
	outlines: Array<{ chapter: number; path: string; sha256: string; content: string }>;
}

interface ChatConfirmation {
	source: "conversation";
	sessionId: string;
	projectId: string;
	bindingSha256: string;
	userEntryId: string;
	userText: string;
	presentations: Array<{ entryId: string; textSha256: string }>;
}

function outlineText(text: string): string {
	return text.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/gmu, "")
		.replace(/^\s*#{1,6}\s+.*$/gmu, "")
		.replace(/^\s*(?:[-*+]\s+|\d+[.)、]\s*)/gmu, "")
		.replace(/[`*_>#\s]/gu, "");
}

function chapterNumber(value: string): number {
	if (/^\d+$/u.test(value)) return Number(value);
	const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
	const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
	let total = 0, digit = 0;
	for (const char of value) {
		if (units[char]) { total += (digit || 1) * units[char]; digit = 0; }
		else digit = digits[char];
	}
	return total + digit;
}

/** The controller interprets intent; this function binds its action to real chat and saved outlines. */
export function readNovelProseBatchChatConfirmation(context: ExtensionContext, batch: PresentedBatch): ChatConfirmation {
	context.signal?.throwIfAborted();
	if (context.hasPendingMessages()) throw new Error("已有新的用户消息，先处理最新要求，不启动正文。");
	const branch = context.sessionManager.getBranch();
	const userIndex = branch.findLastIndex(entry => entry.type === "message" && entry.message.role === "user");
	const user = branch[userIndex];
	if (user?.type !== "message" || user.message.role !== "user") throw new Error("请先在对话中确认章纲并明确开始正文，不再弹出重复确认窗口。");
	const userText = typeof user.message.content === "string" ? user.message.content
		: user.message.content.filter(block => block.type === "text").map(block => block.text).join("\n");
	if (!userText.trim()) throw new Error("尚无实际用户回复，不启动正文。");
	const presentations: ChatConfirmation["presentations"] = [];
	const texts: string[] = [];
	const calls = new Map<string, { name: string; arguments: Record<string, unknown> }>();
	const saved = new Map<number, { path: string; sha256: string }>();
	const displayedChapters = new Set<number>();
	const displayedBindings = new Map<number, { path: string; sha256: string }>();
	for (const entry of branch.slice(0, userIndex)) {
		if (entry.type !== "message") continue;
		if (entry.message.role === "assistant") for (const block of entry.message.content) {
			if (block.type === "toolCall") calls.set(block.id, block);
		}
		if (entry.message.role === "toolResult" && !entry.message.isError) {
			const call = calls.get(entry.message.toolCallId);
			if (call?.arguments.projectId === batch.binding.projectId && call.name === entry.message.toolName) {
				try {
					const value: unknown = entry.message.details ?? JSON.parse(entry.message.content.filter(block => block.type === "text").map(block => block.text).join("\n"));
					if (value && typeof value === "object" && !Array.isArray(value)) {
						const receipt = value as Record<string, unknown>;
						if (call.name === "save_novel_artifact" && call.arguments.artifactType === "short_chapter_outline"
							&& typeof call.arguments.chapter === "number" && typeof receipt.path === "string" && typeof receipt.sha256 === "string") {
							saved.set(call.arguments.chapter, { path: receipt.path, sha256: receipt.sha256 });
						}
						if (call.name === "save_long_volume_chapter_batch" && Array.isArray(receipt.chapters)) for (const item of receipt.chapters) {
							if (item && typeof item === "object" && typeof item.chapter === "number" && typeof item.outlinePath === "string" && typeof item.outlineSha256 === "string") {
								saved.set(item.chapter, { path: item.outlinePath, sha256: item.outlineSha256 });
							}
						}
					}
				} catch { /* A malformed or incomplete save never establishes the displayed versions. */ }
			}
		}
		if (entry.type !== "message" || entry.message.role !== "assistant" || entry.message.stopReason !== "stop") continue;
		const text = entry.message.content.filter(block => block.type === "text").map(block => block.text).join("\n");
		if (!text.trim()) continue;
		for (const match of text.matchAll(/^\s*(?:#{1,6}\s*)?(?:\*\*)?第\s*(\d+|[零〇一二两三四五六七八九十百千]+)\s*章/gmu)) {
			const chapter = chapterNumber(match[1]), receipt = saved.get(chapter);
			displayedChapters.add(chapter);
			if (receipt) displayedBindings.set(chapter, receipt);
		}
		for (const [, number, cells] of text.matchAll(/^[ \t]*\|[ \t]*(\d+)[ \t]*\|([^\r\n]*)/gmu)) {
			const chapter = Number(number), receipt = saved.get(chapter);
			const outline = batch.outlines.find(item => item.chapter === chapter);
			if (!receipt || !outline) continue;
			const path = receipt.path.replaceAll("\\", "/");
			const workspacePath = `novel-projects/${batch.binding.projectId}/${outline.path}`;
			const hasOutlineLink = cells.split("|").some(cell => {
				const match = cell.trim().match(/^\[[^\]\r\n]+\]\((?:<([^>\r\n]+)>|([^\s)]+))\)$/u);
				if (!match) return false;
				const link = (match[1] ?? match[2]).replaceAll("\\", "/");
				return link === path || (link === workspacePath && path.endsWith(`/${workspacePath}`));
			});
			if (!hasOutlineLink) continue;
			displayedChapters.add(chapter);
			displayedBindings.set(chapter, receipt);
		}
		texts.push(text);
		presentations.push({ entryId: entry.id, textSha256: createHash("sha256").update(text).digest("hex") });
	}
	const shown = texts.join("\n\n");
	const shownText = outlineText(shown);
	// Authorization comes from the author, not a required phrase in the assistant's display.
	if (!batch.outlines.every(outline => {
			const content = outlineText(outline.content);
			const receipt = displayedBindings.get(outline.chapter), path = receipt?.path.replaceAll("\\", "/");
			// The conversation can present readable chapter content while the complete
			// versioned contracts remain openable in the sidebar. Do not repeat their metadata.
			return content.length > 0 && displayedChapters.has(outline.chapter) && (shownText.includes(content)
				|| receipt?.sha256 === outline.sha256 && (path === outline.path || path?.endsWith(`/${outline.path}`)));
		})) throw new Error("请先在对话中完整展示当前版本的整批章纲并等待用户回复开始正文；不弹出重复确认窗口。");
	return { source: "conversation", sessionId: context.sessionManager.getSessionId(), projectId: batch.binding.projectId,
		bindingSha256: batch.bindingSha256, userEntryId: user.id, userText, presentations };
}

export async function confirmNovelProseBatchFromChat(options: {
	workspaceRoot: string; projectId: string; chapterStart?: number; chapterEnd?: number; volume?: number; signal?: AbortSignal;
}, context: ExtensionContext) {
	options.signal?.throwIfAborted();
	if (!Number.isSafeInteger(options.chapterStart) || !Number.isSafeInteger(options.chapterEnd)) {
		throw new Error("启动参数缺少章节范围：由当前模型结合完整对话和已保存进度填写chapterStart、chapterEnd，不要求用户改说口令或重复确认。");
	}
	const captured = await captureNovelProseBatch(options);
	const confirmation = readNovelProseBatchChatConfirmation(context, captured);
	const assertCurrent = () => {
		options.signal?.throwIfAborted();
		if (JSON.stringify(readNovelProseBatchChatConfirmation(context, captured)) !== JSON.stringify(confirmation)) {
			throw new Error("用户回复或已展示章纲发生变化，尚未启动正文。");
		}
	};
	// Validate before writing pending state, including retries of an existing approval.
	return confirmNovelProseBatch({ ...options, conversationConfirmation: confirmation,
		assertConversationConfirmationCurrent: assertCurrent }, () => {
		assertCurrent();
		return true;
	});
}
