import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { compileCrossBookRules } from "./compiler.mjs";
import { readJson, readJsonl, writeJsonAtomic, writeJsonlAtomic } from "./io.mjs";
import { knowledgePaths } from "./paths.mjs";
import { repairDeterministicRootClosers } from "./pi-adapter.mjs";
import { classifyStoredBook } from "./pipeline.mjs";
import { buildSkillIndexes } from "./retrieval.mjs";
import { validateArtifact, validatePromptResponse } from "./schemas.mjs";

function jsonCandidate(text) {
	const stripped = text.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
	const start = stripped.indexOf("{");
	if (start < 0) throw new Error("stored response contains no JSON object");
	return stripped.slice(start);
}

async function completedBookIds(root) {
	const paths = knowledgePaths(root);
	const ids = [];
	for (const bookId of await readdir(paths.books)) {
		const bookPaths = knowledgePaths(root, bookId);
		const [metadata, state] = await Promise.all([
			readJson(bookPaths.metadata, {}),
			readJson(bookPaths.state, {}),
		]);
		if (
			state.status === "completed"
			&& metadata.learning_mode === "continuous_semantic_focus"
			&& metadata.source_sha256 === state.source_sha256
		) ids.push(bookId);
	}
	return ids;
}

function parseOpeningEvidence(raw) {
	try {
		const payload = JSON.parse(jsonCandidate(raw));
		return validatePromptResponse("opening_evidence", payload);
	} catch (error) {
		const repair = repairDeterministicRootClosers(
			raw,
			error,
			(value) => validatePromptResponse("opening_evidence", value),
		);
		if (repair.applied) return repair.value;
		throw error;
	}
}

async function restoreOpeningNonPublicationDecisions(root, bookId) {
	const paths = knowledgePaths(root, bookId);
	const expectedOpeningCaseIds = new Set(
		(await readJsonl(paths.openingMechanismEvidence)).map((row) => row.case_id),
	);
	const responseDirectory = resolve(root, "novel-knowledge", "model-responses");
	const records = [];
	for (const name of (await readdir(responseDirectory)).filter((value) => value.endsWith(".json"))) {
		try {
			const record = JSON.parse(await readFile(resolve(responseDirectory, name), "utf8"));
			if (
				record.task === "opening_evidence"
				&& record.batch_id === `${bookId}:opening_evidence`
				&& record.finish_reason === "stop"
				&& !record.provider_error
			) records.push(record);
		} catch {
			// Ignore unrelated or partial response metadata.
		}
	}
	records.sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
	for (const record of records) {
		try {
			const payload = parseOpeningEvidence(await readFile(record.raw_response_path, "utf8"));
			const actualOpeningCaseIds = new Set(payload.opening_mechanism_evidence.map((row) => row.case_id));
			if (
				actualOpeningCaseIds.size !== expectedOpeningCaseIds.size
				|| [...expectedOpeningCaseIds].some((caseId) => !actualOpeningCaseIds.has(caseId))
			) continue;
			const decisions = payload.non_publication_decisions.map((row) =>
				validateArtifact("non_publication_decision", row));
			await writeJsonlAtomic(paths.openingNonPublicationDecisions, decisions);
			return { count: decisions.length, response_id: record.response_id };
		} catch {
			// Only the exact validated response that produced the stored opening cases is reusable.
		}
	}
	throw new Error(`cannot recover opening non-publication decisions for ${bookId} from validated raw responses`);
}

export async function repairCompletedBooks({ root, adapter, aggregate = false }) {
	const reports = [];
	for (const bookId of await completedBookIds(root)) {
		const classification = await classifyStoredBook({ root, bookId, adapter, force: true });
		const nonPublication = await restoreOpeningNonPublicationDecisions(root, bookId);
		const paths = knowledgePaths(root, bookId);
		const state = await readJson(paths.state);
		state.audit = {
			...(state.audit ?? {}),
			primary_category: classification.primary_category,
			auxiliary_categories: classification.auxiliary_categories,
			tags: classification.tags,
			compatible_categories: classification.auxiliary_categories,
			opening_non_publication_decision_count: nonPublication.count,
		};
		await writeJsonAtomic(paths.state, state);
		reports.push({ book_id: bookId, classification, opening_non_publication: nonPublication });
	}
	const indexCounts = await buildSkillIndexes(root);
	const aggregation = aggregate
		? await compileCrossBookRules({ root, adapter })
		: { status: "skipped", reason: "repair-completed preserves the existing cross-book aggregation state unless --aggregate is explicit" };
	return { repaired_books: reports, skill_index_counts: indexCounts, aggregation };
}
