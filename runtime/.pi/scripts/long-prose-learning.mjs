import { randomUUID } from "node:crypto";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { prepareLongStageLearning } from "./long-stage-learning.mjs";

/** Retrieve a small optional methods packet, without another model call. */
export async function prepareOptionalLongProseLearning(options, runtime, inputs, expressionNeeds) {
	const startedAt = Date.now();
	const empty = { resources: [], receiptId: null, expressionNeeds, decisions: [], selection: [], expressionReferences: [],
		retrievalIntent: null, retrievalIntentSha256: null };
	if (options.learning === "disabled") return { ...empty, learningStatus: "disabled-explicitly",
		learningDiagnostics: { attempted: false, reason: "caller-disabled", modelCalls: 0, elapsedMs: 0 } };
	try {
		const learned = await prepareLongStageLearning({ ...options, projectDirectory: runtime.project_directory, stage: "prose",
			currentScope: inputs.find(input => input.role === "current_chapter_outline")?.content ?? "", expressionNeeds,
			limit: 2, includeCases: expressionNeeds.length > 0,
			artifactTarget: `chapters/drafts/chapter-${String(options.chapter).padStart(4, "0")}-v${String(options.version ?? 1).padStart(2, "0")}.md` });
		return { ...empty, resources: learned.receipt.resources, receiptId: learned.receipt.receiptId, selection: learned.decisions,
			stageAttachment: learned.attachment, learningStatus: learned.attachment.retrievalReason,
			learningDiagnostics: { attempted: true, modelCalls: 0, elapsedMs: Date.now() - startedAt,
				...learned.receipt.retrievalDiagnostics, injectedIds: learned.receipt.injectedIds,
				adoptionStatus: "optional-reference-only; retrieval is not adoption" } };
	} catch (error) {
		options.signal?.throwIfAborted();
		// A bad optional library never becomes an unverified source. Preserve its
		// error, attach nothing, and keep independent mandatory story reads intact.
		const root = await realpath(runtime.project_directory), folder = resolve(root, "state/long-learning/prose");
		await mkdir(folder, { recursive: true });
		const rel = relative(root, await realpath(folder));
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("learning diagnostic escapes project");
		const receiptId = randomUUID();
		const diagnostic = { attempted: true, reason: "optional-library-unavailable", code: error.code ?? null,
			message: error.message, modelCalls: 0, elapsedMs: Date.now() - startedAt, injectedIds: [],
			projectId: runtime.project_id, chapter: options.chapter, receiptId };
		await writeFile(resolve(folder, `${receiptId}.json`), JSON.stringify(diagnostic, null, 2), { flag: "wx", mode: 0o600 });
		return { ...empty, receiptId, learningStatus: "unavailable", learningDiagnostics: diagnostic };
	}
}
