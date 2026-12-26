/** Recover only an explicit per-chapter target, never divide the full-book length. */
export function confirmedLongChapterTarget(brief, projectId) {
	if (!brief || brief.project_id !== projectId || brief.status !== "confirmed") return null;
	const text = brief.requirements?.chapter_and_volume_preference;
	if (typeof text !== "string") return null;
	const clauses = text.split(/[；;。\n]/u);
	const targets = [];
	for (const clause of clauses) {
		if (!/(?:单章|每章)/u.test(clause)) continue;
		// Ranges, alternatives and negated targets require an explicit choice.
		if (/(?:不要|不得|不超过|至少|最多|不低于|不是|不要求|取消|改为|至|到|或|[-—~～])/u.test(clause)) return null;
		for (const match of clause.matchAll(/(?:单章|每章)\s*(?:目标|字数)?\s*(?:为|约|大约)?\s*(\d+)\s*字/gu)) {
			const value = Number(match[1]);
			if (!Number.isSafeInteger(value) || value < 1) return null;
			targets.push(value);
		}
	}
	return targets.length && new Set(targets).size === 1 ? { targetChars: targets[0], sourceField: "requirements.chapter_and_volume_preference", sourceText: text } : null;
}
