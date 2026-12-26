/** Mechanical rendering only. Full, hash-bound source bytes remain in the preparation.
 * User prose, settings, outlines and preceding prose are never summarized or clipped. */
export function longWriterSourceView(source) {
	if (source.role !== "confirmed_facts") return source.content;
	let document;
	try { document = JSON.parse(source.content); } catch { return source.content; }
	if (document?.schemaVersion !== "confirmed-long-facts-v1" || document.status !== "confirmed" || !Array.isArray(document.facts)) return source.content;
	const auditSource = value => value && typeof value.path === "string" && /^[a-f0-9]{64}$/u.test(value.sha256)
		&& Object.keys(value).every(key => ["path", "sha256"].includes(key));
	if (!auditSource(document.source) || document.facts.some(fact => !fact || !auditSource(fact.source))) return source.content;
	// Strip only the validated file-location/hash envelope. Every factual field,
	// exact evidence quote, chapter, revoked status and historical value survives.
	const { source: _source, continuityReceiptPath: _receipt, schemaVersion: _schema, ...facts } = document;
	return JSON.stringify({ ...facts, facts: document.facts.map(({ source: _binding, ...fact }) => fact) });
}

export function longWriterSourceViewStats(sources) {
	const entries = sources.map(source => ({ role: source.role, path: source.path, sha256: source.sha256,
		sourceCharacters: source.content.length, renderedCharacters: longWriterSourceView(source).length }));
	return { version: "long-writer-source-view-v1", entries,
		sourceCharacters: entries.reduce((total, entry) => total + entry.sourceCharacters, 0),
		renderedCharacters: entries.reduce((total, entry) => total + entry.renderedCharacters, 0),
		omittedStoryFacts: 0, summariesUsed: false };
}
