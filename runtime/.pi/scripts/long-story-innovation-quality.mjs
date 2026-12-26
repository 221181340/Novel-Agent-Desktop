export const LONG_INNOVATION_CONTRACT = Object.freeze({ candidateCount: 5 });

// Persistence shape only: no literary scoring, similarity, elimination, or review gate.
export function validateLongInnovationCandidates(candidates, { label = "candidates" } = {}) {
	const errors = [];
	if (!Array.isArray(candidates) || candidates.length !== LONG_INNOVATION_CONTRACT.candidateCount) {
		return { ok: false, errors: [`${label} must contain exactly 5 candidates`] };
	}
	const ids = new Set();
	for (const [index, candidate] of candidates.entries()) {
		for (const field of ["candidate_id", "title", "core_story", "continuation_source"]) {
			if (typeof candidate?.[field] !== "string" || !candidate[field].trim()) errors.push(`${label}[${index}].${field} is required`);
		}
		const id = typeof candidate?.candidate_id === "string" ? candidate.candidate_id.trim() : "";
		if (ids.has(id)) errors.push(`${label} candidate IDs must be unique`);
		ids.add(id);
	}
	return { ok: errors.length === 0, errors };
}

export function assertLongInnovationCandidates(candidates, options = {}) {
	const result = validateLongInnovationCandidates(candidates, options);
	if (!result.ok) throw new Error(`invalid story direction data: ${result.errors.join("; ")}`);
	return result;
}
