import { createHash } from "node:crypto";

/** Stable paragraph coordinates for this exact source, including its heading. */
export function indexLongContinuityEvidence(content) {
	const paragraphs = [];
	for (const match of content.matchAll(/\S[^]*?(?=\r?\n[\t ]*\r?\n|$)/gu)) {
		paragraphs.push({ paragraph: paragraphs.length + 1, start: match.index, end: match.index + match[0].length,
			preview: match[0].slice(0, 80) });
	}
	return paragraphs;
}

/** The model selects context; the program only copies those exact paragraphs. */
export function resolveLongContinuityEvidence(source) {
	if (source?.evidenceParagraphs === undefined) return source;
	const range = source.evidenceParagraphs;
	if (typeof source.content !== "string" || createHash("sha256").update(source.content).digest("hex") !== source.sha256
		|| !Number.isSafeInteger(range?.start) || !Number.isSafeInteger(range?.end) || range.start < 1 || range.end < range.start) {
		throw new Error("continuity evidence paragraph range or source hash invalid");
	}
	const paragraphs = indexLongContinuityEvidence(source.content);
	if (range.end > paragraphs.length) throw new Error("continuity evidence paragraph range is outside the source");
	const evidenceText = source.content.slice(paragraphs[range.start - 1].start, paragraphs[range.end - 1].end);
	if (evidenceText.length > 4000) throw new Error("continuity evidence paragraph range exceeds 4000 characters; select the relevant context");
	if (source.evidenceText !== undefined && source.evidenceText !== evidenceText) throw new Error("continuity evidence text differs from the selected paragraphs");
	return { ...source, evidenceText };
}
