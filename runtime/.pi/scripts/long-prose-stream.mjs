/** Capture timing only. Never emit partial text or change the provider response.
 * The caller persists these observations after StageJob has saved the raw response. */
export async function completeLongProseWithObservation(registry, model, input, options, observation, onFirstText) {
	observation.firstTextAt = null;
	if (typeof registry.stream !== "function") {
		observation.status = "stream-unavailable";
		return registry.complete(model, input, options);
	}
	observation.status = "stream-interrupted";
	const stream = registry.stream(model, input, options);
	for await (const event of stream) {
		if (!observation.firstTextAt && event.type === "text_delta" && typeof event.delta === "string" && event.delta.trim()) {
			observation.firstTextAt = new Date().toISOString();
			try { await onFirstText?.(observation.firstTextAt); }
			catch { /* timing notification is optional and must not abort the provider stream */ }
		}
	}
	const response = await stream.result();
	observation.status = "stream-ended";
	observation.completedAt = new Date().toISOString();
	return response;
}
