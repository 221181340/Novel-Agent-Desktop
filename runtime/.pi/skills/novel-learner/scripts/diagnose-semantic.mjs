#!/usr/bin/env node

import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { ensureDirectory, readJson, readJsonl, writeJsonAtomic, writeTextAtomic } from "./io.mjs";
import { knowledgePaths } from "./paths.mjs";
import { locatePiCli } from "./pi-adapter.mjs";
import { semanticUnitPrompt } from "./prompts.mjs";
import { chapterBatches, loadNovelSource } from "./source.mjs";

const SYSTEM_PROMPT = "你是小说学习工作进程。严格输出一个 JSON 对象；不调用工具，不写 Markdown，不补写缺失情节，不引用大段原文。";
const BATCH_CHARACTERS = 3_500;

function estimateTokens(text) {
	return Math.ceil(text.length / 4);
}

function median(values) {
	const sorted = [...values].sort((left, right) => left - right);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function sourceAnomalies(chapter) {
	const text = chapter.text;
	const controls = [...text].filter((character) => {
		const code = character.codePointAt(0);
		return (code < 32 && ![9, 10, 13].includes(code)) || code === 127;
	});
	const lines = text.split(/\r?\n/u);
	const ownHeadingInBody = lines[0]?.trim() === chapter.chapter_title.trim();
	const embeddedChapterHeadings = lines.slice(ownHeadingInBody ? 1 : 0).filter((line) => /^\s*第[0-9零〇一二两三四五六七八九十百千万]+[章节回卷集部篇]\s*\S+/u.test(line));
	const advertisementLines = text.split(/\r?\n/u).filter((line) => /(关注公众号|加群|QQ群|微信|下载APP|最新网址|本书来自|手机用户请|广告|推荐票|月票)/iu.test(line));
	const tableOfContentsLines = text.split(/\r?\n/u).filter((line) => /(目录|正文卷|章节列表)/u.test(line));
	const mojibakeMatches = text.match(/(锟斤拷|烫烫烫|屯屯屯|�|\?{4,})/gu) ?? [];
	return {
		chapter_id: chapter.chapter_id,
		chapter_title: chapter.chapter_title,
		own_heading_retained_as_first_body_line: ownHeadingInBody,
		embedded_chapter_headings: embeddedChapterHeadings,
		advertisement_lines: advertisementLines,
		table_of_contents_lines: tableOfContentsLines,
		mojibake_matches: mojibakeMatches,
		abnormal_control_characters: controls.map((character) => `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`),
	};
}

function parseEvidence(raw) {
	const stripped = raw.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
	const start = stripped.indexOf("{");
	const end = stripped.lastIndexOf("}");
	const candidate = start >= 0 && end > start ? stripped.slice(start, end + 1) : stripped;
	try {
		JSON.parse(candidate);
		return { parsed: true, error: null, error_position: null, error_context_before: "", error_context_after: "", candidate_characters: candidate.length };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const match = message.match(/position\s+(\d+)/iu);
		const position = match ? Number(match[1]) : null;
		return {
			parsed: false,
			error: message,
			error_position: position,
			error_context_before: position === null ? "" : candidate.slice(Math.max(0, position - 300), position),
			error_context_after: position === null ? "" : candidate.slice(position, position + 300),
			candidate_characters: candidate.length,
		};
	}
}

async function runPiJson(prompt) {
	const cliPath = locatePiCli();
	const args = [
		cliPath,
		"--print",
		"--mode",
		"json",
		"--no-session",
		"--no-tools",
		"--no-extensions",
		"--no-skills",
		"--no-prompt-templates",
		"--no-themes",
		"--no-context-files",
		"--thinking",
		"high",
		"--system-prompt",
		SYSTEM_PROMPT,
	];
	return new Promise((resolveResult, rejectResult) => {
		const child = spawn(process.execPath, args, { cwd: process.cwd(), env: process.env, stdio: ["pipe", "pipe", "pipe"] });
		let stdoutBuffer = "";
		let stderr = "";
		let eventCount = 0;
		let message;
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (chunk) => {
			stdoutBuffer += chunk;
			const lines = stdoutBuffer.split(/\r?\n/u);
			stdoutBuffer = lines.pop() ?? "";
			for (const line of lines.filter(Boolean)) {
				const event = JSON.parse(line);
				eventCount += 1;
				if (event.type === "message_end" && event.message?.role === "assistant") message = event.message;
			}
		});
		child.stderr.on("data", (chunk) => { stderr += chunk; });
		child.once("error", rejectResult);
		child.once("exit", (code) => {
			if (code !== 0) {
				rejectResult(new Error(`Pi diagnostic call exited ${code}: ${stderr}`));
				return;
			}
			if (stdoutBuffer.trim()) {
				const event = JSON.parse(stdoutBuffer);
				eventCount += 1;
				if (event.type === "message_end" && event.message?.role === "assistant") message = event.message;
			}
			if (!message) {
				rejectResult(new Error("Pi JSON mode returned no assistant message_end event"));
				return;
			}
			const raw = message.content.filter((block) => block.type === "text").map((block) => block.text).join("");
			resolveResult({ stderr, eventCount, message, raw });
		});
		child.stdin.end(prompt, "utf8");
	});
}

async function runCase(outputDirectory, name, chapters) {
	const prompt = semanticUnitPrompt({ bookId: `DIAG-${name.toUpperCase()}`, chapters, previousState: {} });
	await writeTextAtomic(resolve(outputDirectory, `${name}.input.txt`), `SYSTEM PROMPT\n${SYSTEM_PROMPT}\n\nUSER PROMPT\n${prompt}\n`);
	const result = await runPiJson(prompt);
	await writeJsonAtomic(resolve(outputDirectory, `${name}.final_event.json`), { event_count: result.eventCount, message: result.message });
	await writeTextAtomic(resolve(outputDirectory, `${name}.raw.txt`), result.raw);
	const parse = parseEvidence(result.raw);
	const summary = {
		case: name,
		chapter_ids: chapters.map((chapter) => chapter.chapter_id),
		input_characters: prompt.length,
		estimated_input_tokens: estimateTokens(`${SYSTEM_PROMPT}\n${prompt}`),
		finish_reason: result.message.stopReason,
		usage: result.message.usage,
		output_tokens: result.message.usage?.output ?? null,
		response_characters: result.raw.length,
		last_500_characters: result.raw.slice(-500),
		...parse,
	};
	await writeJsonAtomic(resolve(outputDirectory, `${name}.summary.json`), summary);
	return summary;
}

async function main() {
	const sourceFile = resolve(process.argv[2]);
	const root = resolve(process.argv[3] || process.cwd());
	const bookId = process.argv[4] || "CAL-FEICAI-OPENING-V2";
	const onlyCase = process.argv[5];
	const outputDirectory = resolve(root, "calibration", "diagnostics", `${bookId}-semantic-json`);
	await ensureDirectory(outputDirectory);
	const source = await loadNovelSource(sourceFile);
	const firstThree = source.chapters.slice(0, 3);
	const firstBatch = chapterBatches(firstThree, BATCH_CHARACTERS)[0];
	const actualPrompt = semanticUnitPrompt({ bookId, chapters: firstBatch, previousState: {} });
	await writeTextAtomic(resolve(outputDirectory, "actual_first_batch_complete_input.txt"), `SYSTEM PROMPT\n${SYSTEM_PROMPT}\n\nUSER PROMPT\n${actualPrompt}\n`);
	const batchManifest = firstBatch.map((chapter) => ({
		chapter_id: chapter.chapter_id,
		chapter_title: chapter.chapter_title,
		characters: chapter.text.length,
		estimated_tokens: estimateTokens(chapter.text),
	}));
	await writeJsonAtomic(resolve(outputDirectory, "actual_first_batch_manifest.json"), {
		batch_characters: BATCH_CHARACTERS,
		chapters: batchManifest,
		user_prompt_characters: actualPrompt.length,
		estimated_complete_input_tokens: estimateTokens(`${SYSTEM_PROMPT}\n${actualPrompt}`),
	});
	const firstThreeAnomalies = firstThree.map(sourceAnomalies);
	await writeJsonAtomic(resolve(outputDirectory, "first_three_source_anomalies.json"), firstThreeAnomalies);
	const lengths = source.chapters.map((chapter) => chapter.text.length);
	const titleCounts = new Map();
	for (const chapter of source.chapters) titleCounts.set(chapter.chapter_title, (titleCounts.get(chapter.chapter_title) ?? 0) + 1);
	const duplicateTitles = [...titleCounts].filter(([, count]) => count > 1).map(([title, count]) => ({ title, count }));
	await writeJsonAtomic(resolve(outputDirectory, "whole_book_chapter_statistics.json"), {
		chapter_count: source.chapters.length,
		minimum_characters: Math.min(...lengths),
		median_characters: median(lengths),
		maximum_characters: Math.max(...lengths),
		chapters_under_200_characters: lengths.filter((length) => length < 200).length,
		chapters_over_10000_characters: lengths.filter((length) => length > 10_000).length,
		duplicate_title_group_count: duplicateTitles.length,
		duplicate_title_extra_chapter_count: duplicateTitles.reduce((total, item) => total + item.count - 1, 0),
		duplicate_titles: duplicateTitles,
	});
	const bookPaths = knowledgePaths(resolve(root, "calibration", "opening"), bookId);
	const state = await readJson(bookPaths.state, null);
	const semanticUnits = await readJsonl(bookPaths.semanticUnits);
	await writeJsonAtomic(resolve(outputDirectory, "checkpoint_evidence.json"), {
		state,
		semantic_unit_count: semanticUnits.length,
		semantic_unit_ids: semanticUnits.map((unit) => unit.semantic_unit_id),
		previous_state_used_for_first_batch: {},
		third_attempt_raw_response_available: false,
		third_attempt_unavailability_reason: "PiAdapter used --no-session and retained only the final parse error; no raw-response file or session was written before this diagnostic request.",
	});
	const syntheticChapter = {
		chapter_id: "SYN0001",
		chapter_index: 1,
		chapter_title: "钥匙与期限",
		text: "会上，林澄要拿到仓库钥匙核对缺货。主管拒绝，除非她签下三天补齐账目的承诺。她签了，拿到钥匙，却失去调岗资格。开门后，她发现封条日期晚于入库单，于是决定先查经手人。",
	};
	const caseDefinitions = [["synthetic_short", [syntheticChapter]], ["current_chapter_1", [firstThree[0]]], ["current_first_3", firstThree]];
	for (const [name, chapters] of caseDefinitions) {
		if (!onlyCase || onlyCase === name) await runCase(outputDirectory, name, chapters);
	}
	const cases = [];
	for (const [name] of caseDefinitions) {
		const summary = await readJson(resolve(outputDirectory, `${name}.summary.json`), null);
		if (summary) cases.push(summary);
	}
	if (cases.length !== caseDefinitions.length) {
		console.log(JSON.stringify({ output_directory: outputDirectory, completed_cases: cases.map((item) => item.case), remaining_cases: caseDefinitions.map(([name]) => name).filter((name) => !cases.some((item) => item.case === name)) }, null, 2));
		return;
	}
	const sourceFlags = firstThreeAnomalies.some((item) => item.advertisement_lines.length || item.table_of_contents_lines.length || item.mojibake_matches.length || item.abnormal_control_characters.length);
	const segmentationFlags = firstThreeAnomalies.some((item) => item.embedded_chapter_headings.length) || duplicateTitles.length > 0;
	const completedBatches = state?.completed_semantic_batches ?? [];
	const checkpointContamination = completedBatches.length !== semanticUnits.length || new Set(completedBatches).size !== completedBatches.length || new Set(semanticUnits.map((unit) => unit.semantic_unit_id)).size !== semanticUnits.length;
	const allLengthStops = cases.every((item) => item.finish_reason === "length");
	const allStoppedWithOneMissingOuterBrace = cases.every((item) => item.finish_reason === "stop" && !item.parsed && item.error_position === item.candidate_characters && item.last_500_characters.trimEnd().endsWith("]}}"));
	const failurePattern = cases.map((item) => ({ case: item.case, parsed: item.parsed, finish_reason: item.finish_reason, response_characters: item.response_characters, error_position: item.error_position }));
	let primaryDiagnosis = "prompt_schema";
	if (checkpointContamination) primaryDiagnosis = "checkpoint_contamination";
	else if (segmentationFlags) primaryDiagnosis = "chapter_segmentation";
	else if (sourceFlags && cases[0].parsed && !cases[1].parsed) primaryDiagnosis = "source_content";
	else if (allLengthStops || cases.some((item) => item.finish_reason === "length")) primaryDiagnosis = "output_truncation";
	else if (cases[0].parsed && !cases[1].parsed && !cases[2].parsed) primaryDiagnosis = "source_content";
	await writeJsonAtomic(resolve(outputDirectory, "diagnosis.json"), {
		primary_diagnosis: primaryDiagnosis,
		candidates: {
			source_content: sourceFlags,
			chapter_segmentation: segmentationFlags,
			prompt_schema: allStoppedWithOneMissingOuterBrace || primaryDiagnosis === "prompt_schema",
			output_truncation: allLengthStops || cases.some((item) => item.finish_reason === "length"),
			checkpoint_contamination: checkpointContamination,
		},
		failure_pattern: failurePattern,
		shared_structural_signature: allStoppedWithOneMissingOuterBrace ? "all responses stopped normally and ended at the parse position with one missing outer wrapper brace" : null,
		evidence_directory: outputDirectory,
	});
	console.log(JSON.stringify({ output_directory: outputDirectory, cases: failurePattern, primary_diagnosis: primaryDiagnosis }, null, 2));
}

main().catch((error) => {
	console.error(error instanceof Error ? error.stack : String(error));
	process.exitCode = 1;
});
