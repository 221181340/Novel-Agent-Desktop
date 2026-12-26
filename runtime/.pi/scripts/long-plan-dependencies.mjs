const STATES = ["not_established", "planted", "active", "advanced", "resolved", "cancelled"];
const integer = value => Number.isSafeInteger(value) && value > 0;
const text = value => typeof value === "string" && Boolean(value.trim());

// These checks need no later chapters. Run them before freezing any chunk,
// including definitions whose planting/payoff belongs to a future chunk.
export function validateLongForeshadowDefinitions(foreshadowPlan) {
	if (!Array.isArray(foreshadowPlan)) throw new Error("structured foreshadowPlan is required");
	const definitions = new Map();
	for (const item of foreshadowPlan) {
		if (!item || !text(item.id) || definitions.has(item.id) || item.stateBasis !== "planned") throw new Error("foreshadow ids must be unique and planned");
		for (const field of ["visibleSetup", "authorTruth", "credibility", "audienceBoundary"]) if (!text(item[field])) throw new Error(`foreshadow ${item.id} needs ${field}`);
		if (!integer(item.plannedPlant) || !integer(item.notBeforeReveal) || item.notBeforeReveal < item.plannedPlant
			|| !Array.isArray(item.plannedAdvances) || new Set(item.plannedAdvances).size !== item.plannedAdvances.length
			|| item.plannedAdvances.some(number => !integer(number) || number <= item.plannedPlant)
			|| !(item.plannedPayoff === null || (integer(item.plannedPayoff) && item.plannedPayoff >= item.notBeforeReveal))) throw new Error(`invalid foreshadow chronology: ${item.id}`);
		if (!STATES.includes(item.currentActualStatus)) throw new Error(`foreshadow actual status is not source-confirmed: ${item.id}`);
		if (!Array.isArray(item.dependsOn) || item.dependsOn.some(id => !text(id) || id.startsWith("chapter:"))) throw new Error(`invalid foreshadow dependencies: ${item.id}; dependsOn must contain eventIds, not chapter: references`);
		const window = item.payoffWindow;
		if (!window || !integer(window.volume) || !Array.isArray(window.chapters) || window.chapters.length !== 2
			|| !window.chapters.every(integer) || window.chapters[1] < window.chapters[0] || window.chapters[0] < item.notBeforeReveal
			|| (item.plannedPayoff !== null && (item.plannedPayoff < window.chapters[0] || item.plannedPayoff > window.chapters[1]))
			|| item.plannedAdvances.some(number => item.plannedPayoff !== null && number >= item.plannedPayoff)) throw new Error(`invalid foreshadow payoff window: ${item.id}; window must start at or after notBeforeReveal=${item.notBeforeReveal}, contain plannedPayoff, and advances must precede payoff`);
		definitions.set(item.id, item);
	}
	return definitions;
}

export function validateLongPlanDependencies(batch, previous = [], actualStatuses = {}) {
	const definitions = validateLongForeshadowDefinitions(batch.foreshadowPlan);
	const replaced = new Set(batch.chapters.map(entry => entry.chapter));
	const plans = [...previous.filter(entry => !replaced.has(entry.chapter)), ...batch.chapters];
	const events = new Map(), chapters = new Set(plans.map(entry => entry.chapter));
	for (const entry of plans) for (const id of entry.sidecar.eventIds) {
		if (!text(id) || id.startsWith("chapter:") || events.has(id)) throw new Error(`duplicate or reserved event id: ${id}`);
		events.set(id, entry.chapter);
	}
	for (const entry of batch.chapters) for (const id of entry.sidecar.dependsOn) {
		const reference = /^chapter:(\d+)$/u.exec(id), number = reference ? Number(reference[1]) : events.get(id);
		if (!integer(number) || !chapters.has(number)) throw new Error(`unknown plan dependency: ${id}`);
		if (number >= entry.chapter) throw new Error(`plan dependency must precede chapter ${entry.chapter}: ${id}`);
	}
	for (const item of definitions.values()) {
		if (item.currentActualStatus !== (actualStatuses[item.id] ?? "not_established")) throw new Error(`foreshadow actual status is not source-confirmed: ${item.id}`);
		if (item.dependsOn.some(id => !events.has(id) || events.get(id) > item.plannedPlant)) throw new Error(`invalid foreshadow dependencies: ${item.id}; dependsOn must contain existing eventIds at or before plannedPlant=${item.plannedPlant}, not future payoff events or chapter: references`);
	}
	for (const entry of batch.chapters) {
		if (batch.binding?.preservedChapters?.some(item => item.chapter === entry.chapter)) continue;
		const actions = new Set();
		for (const action of entry.sidecar.foreshadowActions) {
			const item = definitions.get(action?.id);
			if (!item || action.stateBasis !== "planned" || !["plant", "advance", "payoff"].includes(action.action) || actions.has(action.id)) throw new Error(`invalid foreshadow action in chapter ${entry.chapter}`);
			actions.add(action.id);
			if (["resolved", "cancelled"].includes(item.currentActualStatus)) throw new Error(`closed foreshadow cannot be revived: ${item.id}`);
			const expected = action.action === "plant" ? entry.chapter === item.plannedPlant : action.action === "advance" ? item.plannedAdvances.includes(entry.chapter) : entry.chapter === item.plannedPayoff;
			if (!expected) throw new Error(`foreshadow action contradicts schedule: ${item.id}`);
			if (action.action === "payoff" && (batch.volume !== item.payoffWindow.volume || entry.chapter < item.notBeforeReveal)) throw new Error(`premature or wrong-volume payoff: ${item.id}`);
			if (action.action !== "plant" && item.plannedPlant < batch.chapterStart && !["planted", "active", "advanced"].includes(item.currentActualStatus)
				&& !plans.some(plan => plan.chapter === item.plannedPlant && plan.sidecar.foreshadowActions.some(old => old.id === item.id && old.action === "plant"))) throw new Error(`missing earlier foreshadow plant: ${item.id}`);
		}
		const permissions = new Set();
		for (const permission of entry.sidecar.revealPermissions) {
			const item = definitions.get(permission?.id), key = `${permission?.id}:${permission?.audience}`;
			if (!item || !text(permission.audience) || !["setup", "truth"].includes(permission.level) || permissions.has(key)) throw new Error("invalid reveal permission");
			permissions.add(key);
			if (entry.chapter < item.plannedPlant || (permission.level === "truth" && entry.chapter < item.notBeforeReveal)) throw new Error(`premature reveal permission: ${item.id}`);
		}
	}
	for (const item of definitions.values()) {
		for (const [number, action] of [[item.plannedPlant, "plant"], ...item.plannedAdvances.map(number => [number, "advance"]), ...(item.plannedPayoff === null ? [] : [[item.plannedPayoff, "payoff"]])]) {
			if (number < batch.chapterStart || number > batch.chapterEnd || ["resolved", "cancelled"].includes(item.currentActualStatus)) continue;
			const plan = batch.chapters.find(entry => entry.chapter === number);
			if (!plan?.sidecar.foreshadowActions.some(itemAction => itemAction.id === item.id && itemAction.action === action)) throw new Error(`scheduled foreshadow action is missing: ${item.id} chapter ${number}`);
		}
	}
	return batch;
}
