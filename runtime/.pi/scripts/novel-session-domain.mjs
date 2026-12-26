/** The application scopes this catalog before a bound session can run. */
export function activeNovelSessionDomain(toolNames) {
	const active = new Set(toolNames);
	const short = active.has("run_short_prose_review");
	const long = active.has("run_long_prose_stage");
	if (short === long) return undefined;
	return short ? "short" : "long";
}
