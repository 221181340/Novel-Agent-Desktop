import { createHash } from "node:crypto";

/** Keep native CAS and receipt checks. Save failures retain paid results. */
export async function saveShortProseResult(working, save, readback, signal) {
	if (!["working-draft", "working-revision"].includes(working.status)) return working;
	let saved;
	try {
		signal?.throwIfAborted();
		saved = await save(working);
	} catch (error) {
		return { status: "save-required", workingResult: working, modelCallRequired: false,
			recoveryTool: working.status === "working-revision" ? "commit_novel_prose_revision" : "save_novel_artifact",
			error: error instanceof Error ? error.message : String(error) };
	}
	try {
		const draft = await readback();
		const sha256 = createHash("sha256").update(draft.text).digest("hex");
		if (sha256 !== working.sha256 || draft.sha256 !== sha256 || saved.sha256 !== sha256 || draft.draftVersion !== working.version) {
			throw new Error("saved short prose readback differs from the generated version");
		}
		return { ...working, status: working.status === "working-revision" ? "saved-revision" : "saved-draft", saved,
			readback: { verified: true, sha256, version: draft.draftVersion, characters: draft.text.length }, requiresReview: true, accepted: false };
	} catch (error) {
		return { status: "saved-readback-required", workingResult: working, saved, modelCallRequired: false,
			recoveryTool: "inspect_novel_revision_draft", error: error instanceof Error ? error.message : String(error) };
	}
}
