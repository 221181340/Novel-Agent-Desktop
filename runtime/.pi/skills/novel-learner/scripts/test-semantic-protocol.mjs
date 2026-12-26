#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PROMPT_VERSION, SCHEMA_VERSION } from "./constants.mjs";
import { ensureDirectory, readJson, writeJsonAtomic, writeTextAtomic } from "./io.mjs";
import { PiAdapter } from "./pi-adapter.mjs";
import { semanticUnitPrompt } from "./prompts.mjs";
import { validateSemanticContentQuality } from "./schemas.mjs";
import { loadNovelSource } from "./source.mjs";

const sourceFile = resolve(process.argv[2] ?? "learning-sources/废材又怎么样？照样吊打你！.txt");
const outputDirectory = resolve(process.argv[3] ?? `calibration/protocol-tests/semantic-json-v${PROMPT_VERSION}`);
const responseLogDirectory = resolve(outputDirectory, "model-responses");

const syntheticChapter = {
	chapter_id: "SYN0001",
	chapter_index: 1,
	chapter_title: "钥匙与期限",
	text: "会上，林澄要拿到仓库钥匙核对缺货。主管拒绝，除非她签下三天补齐账目的承诺。她签了，拿到钥匙，却失去调岗资格。开门后，她发现封条日期晚于入库单，于是决定先查经手人。",
	source_status: "complete",
};

async function runCase(adapter, name, bookId, chapters) {
	const prompt = semanticUnitPrompt({ bookId, chapters, previousState: {} });
	await writeTextAtomic(resolve(outputDirectory, `${name}.input.txt`), prompt);
	try {
		const response = await adapter.analyze("semantic_unit", prompt, {
			bookId,
			batchIndex: 0,
			batch_id: `${bookId}:semantic:0`,
			chapters,
		});
		validateSemanticContentQuality(response, chapters.map((chapter) => chapter.chapter_id));
		return {
			case: name,
			passed: true,
			json_parse: "passed",
			schema_validation: "passed",
			content_quality: "passed",
			chapter_ids: chapters.map((chapter) => chapter.chapter_id),
			response_record: adapter.lastResponseRecord,
		};
	} catch (error) {
		return {
			case: name,
			passed: false,
			error: error instanceof Error ? error.message : String(error),
			chapter_ids: chapters.map((chapter) => chapter.chapter_id),
			response_record: adapter.lastResponseRecord ?? null,
		};
	}
}

async function main() {
	await ensureDirectory(outputDirectory);
	if (process.argv.includes("--recheck")) {
		const summaryPath = resolve(outputDirectory, "summary.json");
		const existing = await readJson(summaryPath);
		const results = [];
		for (const prior of existing.results) {
			try {
				const raw = await readFile(prior.response_record.raw_response_path, "utf8");
				const response = JSON.parse(raw.trim());
				validateSemanticContentQuality(response, prior.chapter_ids);
				results.push({ ...prior, passed: true, error: undefined, json_parse: "passed", schema_validation: "passed", content_quality: "passed" });
			} catch (error) {
				results.push({ ...prior, passed: false, error: error instanceof Error ? error.message : String(error) });
			}
		}
		const summary = { ...existing, validation_mode: "saved_raw_recheck", recheck_model_call_count: 0, results, passed: results.every((result) => result.passed) };
		await writeJsonAtomic(summaryPath, summary);
		console.log(JSON.stringify(summary, null, 2));
		if (!summary.passed) process.exitCode = 1;
		return;
	}
	const source = await loadNovelSource(sourceFile);
	const firstChapter = source.chapters[0];
	const adapter = new PiAdapter({ root: process.cwd(), responseLogDirectory });
	const results = [];
	results.push(await runCase(adapter, "synthetic_short", "PROTOCOL-SYNTHETIC", [syntheticChapter]));
	results.push(await runCase(adapter, "current_novel_chapter_1", "PROTOCOL-FEICAI-CH1", [firstChapter]));
	const summary = {
		prompt_version: PROMPT_VERSION,
		schema_version: SCHEMA_VERSION,
		source_file: sourceFile,
		model_call_count: 2,
		fifth_calibration_started: false,
		opening_three_chapter_calibration_started: false,
		results,
		passed: results.every((result) => result.passed),
	};
	await writeJsonAtomic(resolve(outputDirectory, "summary.json"), summary);
	console.log(JSON.stringify(summary, null, 2));
	if (!summary.passed) process.exitCode = 1;
}

main().catch((error) => {
	console.error(error instanceof Error ? error.stack : String(error));
	process.exitCode = 1;
});
