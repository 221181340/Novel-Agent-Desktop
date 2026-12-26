#!/usr/bin/env node

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { compileCrossBookRules } from "./compiler.mjs";
import { auditEmotionSupplement, supplementEmotionBook } from "./emotion-supplement.mjs";
import { auditOpeningCalibration, runRepresentativeCalibration } from "./calibration.mjs";
import {
	DEFAULT_FOCUS_BATCH_CHARACTERS,
	DEFAULT_FOCUS_BATCH_MAX_CHAPTERS,
	DEFAULT_LEARNING_SOURCE_DIRECTORY,
	DEFAULT_SEMANTIC_BATCH_CHARACTERS,
	DEFAULT_SEMANTIC_BATCH_MAX_CHAPTERS,
} from "./constants.mjs";
import { readJson } from "./io.mjs";
import { knowledgePaths, knowledgeRootForDomain, normalizeLearningDomain } from "./paths.mjs";
import { getLearningStatus, runLearningPipeline } from "./pipeline.mjs";
import { PiAdapter } from "./pi-adapter.mjs";
import { repairCompletedBooks } from "./repair.mjs";
import { buildSkillIndexes, generateKnowledgePack, recordKnowledgeApplication } from "./retrieval.mjs";
import { migrateLegacyRuleData, planLegacyRuleMigration } from "./rule-migration.mjs";

function argumentsObject(values) {
	const positional = [];
	const named = {};
	for (let index = 0; index < values.length; index += 1) {
		const value = values[index];
		if (!value.startsWith("--")) {
			positional.push(value);
			continue;
		}
		const key = value.slice(2).replaceAll("-", "_");
		const next = values[index + 1];
		if (!next || next.startsWith("--")) named[key] = true;
		else {
			named[key] = next;
			index += 1;
		}
	}
	return { positional, named };
}

function jsonArgument(value, fallback) {
	return value ? JSON.parse(value) : fallback;
}

function sourcePath(root, value) {
	if (!value) throw new Error(`source file is required; default directory: ${DEFAULT_LEARNING_SOURCE_DIRECTORY}`);
	const explicit = resolve(value);
	if (existsSync(explicit)) return explicit;
	const fromDefaultDirectory = resolve(root, DEFAULT_LEARNING_SOURCE_DIRECTORY, value);
	if (existsSync(fromDefaultDirectory)) return fromDefaultDirectory;
	throw new Error(`source file not found: ${value}; searched explicit path and ${fromDefaultDirectory}`);
}

async function main() {
	const [command, ...values] = process.argv.slice(2);
	const { positional, named } = argumentsObject(values);
	const root = resolve(named.root || process.cwd());
	const learningDomain = normalizeLearningDomain(named.learning_domain);
	if (learningDomain === "short") {
		throw new Error(
			`short learning pipeline is not registered; no learning output was written. Reserved output root: ${knowledgeRootForDomain(root, learningDomain)}`,
		);
	}
	if (named.provider || named.model || named.thinking || named.ordinary_thinking || named.critical_thinking) {
		throw new Error("global model flags are disabled; the novel learner uses explicit task-level Luna/Sol model profiles");
	}
	const adapter = () => new PiAdapter({
		root,
	});
	if (command === "learn") {
		const result = await runLearningPipeline({
			root,
			sourceFile: sourcePath(root, positional[0]),
			bookId: named.book_id,
			title: named.title,
			synopsis: named.synopsis,
			primaryCategory: named.primary_category,
			auxiliaryCategories: (named.auxiliary_categories ?? named.compatible_categories) === undefined
				? undefined
				: String(named.auxiliary_categories ?? named.compatible_categories).split(",").filter(Boolean),
			tags: named.tags === undefined ? undefined : String(named.tags).split(",").filter(Boolean),
			adapter: adapter(),
			semanticBatchCharacters: Number(named.semantic_batch_characters || named.batch_characters || DEFAULT_SEMANTIC_BATCH_CHARACTERS),
			semanticBatchMaxChapters: Number(named.semantic_batch_max_chapters || DEFAULT_SEMANTIC_BATCH_MAX_CHAPTERS),
			focusBatchCharacters: Number(named.focus_batch_characters || DEFAULT_FOCUS_BATCH_CHARACTERS),
			focusBatchMaxChapters: Number(named.focus_batch_max_chapters || DEFAULT_FOCUS_BATCH_MAX_CHAPTERS),
			stopAfterStage: named.stop_after,
		});
		console.log(JSON.stringify({ status: result.state.status, audit: result.audit ?? null }, null, 2));
		return;
	}
	if (command === "resume") {
		const bookId = positional[0];
		const paths = knowledgePaths(root, bookId);
		const metadata = await readJson(paths.metadata);
		const configuration = metadata.batch_configuration;
		const result = await runLearningPipeline({
			root,
			sourceFile: metadata.source_path,
			bookId,
			title: metadata.title,
			synopsis: metadata.synopsis,
			primaryCategory: metadata.primary_category,
			auxiliaryCategories: metadata.auxiliary_categories ?? metadata.compatible_categories,
			tags: metadata.tags,
			semanticBatchCharacters: configuration?.semantic.maximum_characters ?? metadata.batch_characters ?? DEFAULT_SEMANTIC_BATCH_CHARACTERS,
			semanticBatchMaxChapters: configuration?.semantic.maximum_chapters ?? DEFAULT_SEMANTIC_BATCH_MAX_CHAPTERS,
			focusBatchCharacters: Number(named.focus_batch_characters || configuration?.focus.maximum_characters || DEFAULT_FOCUS_BATCH_CHARACTERS),
			focusBatchMaxChapters: Number(named.focus_batch_max_chapters || configuration?.focus.maximum_chapters || DEFAULT_FOCUS_BATCH_MAX_CHAPTERS),
			stopAfterStage: named.stop_after,
			adapter: adapter(),
		});
		console.log(JSON.stringify({ status: result.state.status, audit: result.audit ?? null }, null, 2));
		return;
	}
	if (command === "calibrate-opening") {
		const calibrationRoot = resolve(root, "calibration", "opening");
		const result = await runLearningPipeline({ root: calibrationRoot, sourceFile: sourcePath(root, positional[0]), bookId: named.book_id || "CAL-OPENING", title: named.title, synopsis: named.synopsis, adapter: adapter(), semanticBatchCharacters: Number(named.semantic_batch_characters || named.batch_characters || 3_500), chapterLimit: 3, stopAfterStage: "opening_super_learning" });
		const audit = await auditOpeningCalibration(calibrationRoot, named.book_id || "CAL-OPENING");
		console.log(JSON.stringify({ status: "opening_calibration_complete", output_root: result.paths.root, audit }, null, 2));
		return;
	}
	if (command === "calibrate-representative") {
		console.log(JSON.stringify(await runRepresentativeCalibration({ root, sourceFile: sourcePath(root, positional[0]), bookId: named.book_id || "CAL-REPRESENTATIVE", adapter: adapter() }), null, 2));
		return;
	}
	if (command === "status") {
		console.log(JSON.stringify(await getLearningStatus(root, positional[0]), null, 2));
		return;
	}
	if (command === "aggregate") {
		console.log(JSON.stringify(await compileCrossBookRules({ root, adapter: adapter() }), null, 2));
		return;
	}
	if (command === "repair-completed") {
		console.log(JSON.stringify(await repairCompletedBooks({ root, adapter: adapter(), aggregate: named.aggregate === true }), null, 2));
		return;
	}
	if (command === "rule-migration-status") {
		console.log(JSON.stringify(await planLegacyRuleMigration(root), null, 2));
		return;
	}
	if (command === "migrate-rules") {
		console.log(JSON.stringify(await migrateLegacyRuleData({
			root,
			confirmed: named.confirm_rule_migration === true,
		}), null, 2));
		return;
	}
	if (command === "reindex") {
		console.log(JSON.stringify(await buildSkillIndexes(root), null, 2));
		return;
	}
	if (command === "supplement-emotion-audit") {
		if (positional.length === 0) throw new Error("supplement-emotion-audit requires one or more book IDs");
		console.log(JSON.stringify(await Promise.all(positional.map((bookId) => auditEmotionSupplement(root, bookId))), null, 2));
		return;
	}
	if (command === "supplement-emotion") {
		if (positional.length === 0) throw new Error("supplement-emotion requires one or more book IDs");
		const results = [];
		for (const bookId of positional) results.push(await supplementEmotionBook({ root, bookId, adapter: adapter() }));
		const indexCounts = await buildSkillIndexes(root);
		console.log(JSON.stringify({ status: "completed", results, index_counts: indexCounts, rule_compilation: "not_run" }, null, 2));
		return;
	}
	if (command === "pack") {
		const request = jsonArgument(named.request, {
			requesting_skill: named.target_skill,
			task: named.task,
			writing_problem: named.writing_problem,
			story_stage: named.story_stage,
			relationship_stage: named.relationship_stage,
			scene_type: named.scene_type,
			strong_emotion: named.strong_emotion === true || named.strong_emotion === "true",
			emotional_dimensions: String(named.emotional_dimensions || "").split(",").filter(Boolean),
			primary_category: named.primary_category,
			auxiliary_categories: String(named.auxiliary_categories || named.compatible_categories || "").split(",").filter(Boolean),
			tags: String(named.tags || "").split(",").filter(Boolean),
			category_tags: String(named.categories || "").split(",").filter(Boolean),
			cross_skill_requests: jsonArgument(named.cross_skill_requests, []),
		});
		console.log(JSON.stringify(await generateKnowledgePack({ root, request, adapter: named.no_semantic_rerank ? undefined : adapter() }), null, 2));
		return;
	}
	if (command === "feedback") {
		console.log(JSON.stringify(await recordKnowledgeApplication({ root, event: jsonArgument(named.event, {}) }), null, 2));
		return;
	}
	throw new Error("commands: learn, resume, calibrate-opening, calibrate-representative, status, aggregate, repair-completed, rule-migration-status, migrate-rules, reindex, supplement-emotion-audit, supplement-emotion, pack, feedback");
}

main().catch((error) => {
	console.error(error instanceof Error ? error.stack : String(error));
	process.exitCode = 1;
});
