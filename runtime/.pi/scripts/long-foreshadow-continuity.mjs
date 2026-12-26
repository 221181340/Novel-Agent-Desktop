const openStates = new Set(["planted", "active", "advanced"]);

/** Planning authorizes an action; only source-confirmed continuity establishes its result. */
export function checkLongForeshadowPrerequisites({ approved, facts }) {
	const issues = [];
	for (const action of approved?.sidecar.foreshadowActions ?? []) {
		if (!action || typeof action !== "object") continue;
		const factId = `foreshadow:${action.id}:status`, actual = facts[factId];
		if (action.action === "plant" ? actual !== undefined && actual !== "not_established" : !openStates.has(actual)) {
			issues.push({ factId, action: action.action, actual: actual ?? "unknown", reason: "foreshadow action lacks the required actual preceding state" });
		}
	}
	return issues;
}

/** Validate explicit outcomes in the original Continuity commit, never infer them from a schedule. */
export function checkLongForeshadowChanges({ approved, state, changes, chapter }) {
	const issues = [];
	const actions = new Map((approved?.sidecar.foreshadowActions ?? []).filter(item => item && typeof item === "object").map(item => [item.id, item]));
	const definitions = new Map((approved?.sidecar.foreshadowDefinitions ?? []).map(item => [item.id, item]));
	const outcomes = new Map(changes.map(item => [item.factId, item]));
	for (const [id, action] of actions) {
		const factId = `foreshadow:${id}:status`, change = outcomes.get(factId);
		const expected = action.action === "plant" ? ["planted", "active"] : action.action === "advance" ? ["advanced", "active"] : ["resolved"];
		if (!change || change.operation !== "set" || !expected.includes(change.nextValue)) {
			issues.push({ factId, reason: "planned foreshadow outcome is missing or differs from confirmed prose; reconcile the chapter, do not assume completion" });
		}
	}
	for (const change of changes) {
		const id = /^foreshadow:(.+):status$/u.exec(change.factId)?.[1];
		if (!id) continue;
		const action = actions.get(id), definition = definitions.get(id), before = state.facts[change.factId];
		// A prose-origin thread does not need a fabricated chapter-plan action.
		// An approved definition can never be relabeled to evade its reveal window.
		if (!action && !definition && id.startsWith("prose-")) {
			const metadata = change.foreshadow ?? before?.foreshadow;
			const validBefore = !before ? change.nextValue === "planted" : before.status === "active" && openStates.has(before.value);
			if (change.operation !== "set" || metadata?.origin !== "prose" || !validBefore
				|| !["planted", "advanced", "resolved"].includes(change.nextValue)
				|| (before && change.nextValue === "planted")
				|| (change.nextValue === "resolved" && !change.foreshadow?.resolution?.trim())) {
				issues.push({ factId: change.factId, reason: "prose foreshadow needs a justified actual plant before advancement or evidenced resolution; closed threads cannot reopen" });
			}
			continue;
		}
		if (change.foreshadow !== undefined) {
			issues.push({ factId: change.factId, reason: "approved foreshadow cannot be relabeled as prose-origin" });
			continue;
		}
		if (!action || !definition || change.operation !== "set") {
			issues.push({ factId: change.factId, reason: "foreshadow status change requires the current approved action and definition" });
			continue;
		}
		const actual = before?.status === "active" ? before.value : undefined;
		const validBefore = action.action === "plant" ? !before || actual === "not_established" : openStates.has(actual);
		const window = definition.payoffWindow;
		const validTime = action.action === "plant" ? chapter === definition.plannedPlant : action.action === "advance" ? definition.plannedAdvances.includes(chapter)
			: chapter === definition.plannedPayoff && chapter >= definition.notBeforeReveal && approved.volume === window?.volume
				&& chapter >= window.chapters[0] && chapter <= window.chapters[1];
		if (!validBefore || !validTime) issues.push({ factId: change.factId, reason: "foreshadow transition is unplanted, already closed, premature or outside its approved payoff window" });
	}
	return issues;
}
