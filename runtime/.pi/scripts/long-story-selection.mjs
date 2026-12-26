function requiredText(value, field) {
	if (typeof value !== "string" || !value.trim()) throw new Error(`${field} must be a non-empty string`);
	return value.trim();
}

/**
 * Validates the explicit user selection against the persisted innovation trace.
 * This is a confirmation record, not a new workflow state machine.
 */
export function validateStoryCandidateSelection(trace, input) {
	if (!trace || typeof trace !== "object" || Array.isArray(trace)) throw new Error("innovation trace must be an object");
	const finalCandidates = trace.final_five_candidates;
	if (!Array.isArray(finalCandidates) || finalCandidates.length !== 5) {
		throw new Error("innovation trace must contain exactly 5 final candidates");
	}
	const candidateId = requiredText(input?.candidateId, "candidateId");
	const candidateIds = new Set(finalCandidates.map((candidate) => requiredText(candidate?.candidate_id, "final candidate id")));
	if (!candidateIds.has(candidateId)) throw new Error("candidateId must identify a final innovation candidate");
	return {
		schema_version: "story-candidate-selection-v1",
		candidate_id: candidateId,
		user_selection_text: requiredText(input?.userSelectionText, "userSelectionText"),
	};
}
