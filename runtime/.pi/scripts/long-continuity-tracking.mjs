const openStates = new Set(["planted", "active", "advanced"]);
const meaningful = value => typeof value === "string" && value.trim().length > 0 && value.length <= 1200;

/** These are model judgments tied to prose, not keyword-based foreshadow detection. */
export function validateLongTrackingMetadata(change, current) {
	if (change.foreshadow !== undefined) {
		const item = change.foreshadow;
		if (change.operation !== "set" || !/^foreshadow:prose-[a-z0-9-]+:status$/u.test(change.factId)
			|| !item || item.origin !== "prose" || !["causal", "character", "relationship", "secret"].includes(item.significance)
			|| ![item.expectation, item.whyTrack, item.payoffCondition].every(meaningful)
			|| !Number.isSafeInteger(item.reviewAfterChapter) || item.reviewAfterChapter <= change.effectiveChapter
			|| (item.resolution !== undefined && !meaningful(item.resolution))) throw new Error("invalid prose foreshadow judgment or review checkpoint");
		if (current?.foreshadow && (item.expectation !== current.foreshadow.expectation || item.payoffCondition !== current.foreshadow.payoffCondition)) {
			throw new Error("foreshadow identity cannot silently change; preserve its expectation and payoff condition");
		}
	}
	if (change.followUp !== undefined && change.followUp !== null) {
		const item = change.followUp;
		if (change.operation !== "set" || !item || !meaningful(item.storyTime) || !meaningful(item.condition)
			|| !Number.isSafeInteger(item.reviewAfterChapter) || item.reviewAfterChapter <= change.effectiveChapter) throw new Error("invalid continuity deadline follow-up");
	}
	if (change.operation === "noop" && (change.foreshadow !== undefined || change.followUp !== undefined)) throw new Error("noop cannot change tracking metadata");
}

export function longContinuityReviewQueue(state, chapter) {
	return Object.values(state?.facts ?? {}).filter(fact => fact.status === "active" && (
		fact.category === "下一章必须承接" || fact.followUp?.reviewAfterChapter <= chapter
		|| (openStates.has(fact.value) && fact.foreshadow?.reviewAfterChapter <= chapter)
	)).map(fact => ({ factId: fact.factId, subject: fact.subject, value: fact.value, source: fact.source,
		reason: fact.category === "下一章必须承接" ? "previous chapter carry-forward requires current semantic review" : "tracking checkpoint reached; review is not a forced payoff",
		...(fact.foreshadow ? { foreshadow: fact.foreshadow } : {}), ...(fact.followUp ? { followUp: fact.followUp } : {}) }));
}

/** A stale current task cannot silently survive a commit; unchanged tasks need a reason. */
export function checkLongContinuityStateReview({ state, chapter, changes, stateReview }) {
	const queue = longContinuityReviewQueue(state, chapter);
	const retained = stateReview?.retained ?? [];
	if (!Array.isArray(retained) || retained.length > 100 || new Set(retained.map(item => item.factId)).size !== retained.length
		|| retained.some(item => !queue.some(fact => fact.factId === item.factId) || !meaningful(item.reason)
			|| changes.some(change => change.factId === item.factId && change.operation !== "noop"))) throw new Error("invalid continuity state review; retain only unchanged queued facts with a semantic reason");
	return queue.filter(fact => !changes.some(change => change.factId === fact.factId && change.operation !== "noop")
		&& !retained.some(item => item.factId === fact.factId)).map(fact => ({ factId: fact.factId,
		reason: "current carry-forward or due tracking item was not reviewed; update from prose or give stateReview.retained reason, never rerun Writer for a ledger omission" }));
}
