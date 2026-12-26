import { createHash } from "node:crypto";

const hash = text => createHash("sha256").update(text).digest("hex");

/** Parse a completed review. Normalize trailing commas, literal control characters
 * in strings and one unmatched closing delimiter. Never fill missing content.
 * Callers must still validate the full review and its persisted source binding. */
export function parseNovelReviewJson(raw) {
	if (typeof raw !== "string" || !raw.trim()) throw new SyntaxError("empty review JSON response");
	const fenceStart = /^\s*```(?:json)?\s*/u.exec(raw);
	const fenceEnd = /\s*```\s*$/u.exec(raw);
	const fenced = fenceStart && fenceEnd && fenceEnd.index >= fenceStart[0].length;
	const start = fenced ? fenceStart[0].length : 0;
	const text = fenced ? raw.slice(start, fenceEnd.index) : raw;
	let parseError;
	try { return { value: JSON.parse(text), repair: null }; }
	catch (error) { if (!(error instanceof SyntaxError)) throw error; parseError = error; }

	const stack = [];
	const edits = [];
	let inString = false, escaped = false, extra = -1;
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (inString) {
			if (escaped) escaped = false;
			else if (char === "\\") escaped = true;
			else if (char === '"') inString = false;
			else if (char.charCodeAt(0) < 32) edits.push({ offset: index, original: char, replacement: JSON.stringify(char).slice(1, -1) });
			continue;
		}
		if (char === '"') inString = true;
		else if (char === ",") {
			let next = index + 1, previous = index - 1;
			while (/\s/u.test(text[next] ?? "") && next < text.length) next++;
			while (previous >= 0 && /\s/u.test(text[previous])) previous--;
			if (["}", "]"].includes(text[next]) && previous >= 0 && !["{", "[", ":", ","].includes(text[previous])) {
				edits.push({ offset: index, original: char, replacement: "" });
			}
		}
		else if (char === "{" || char === "[") stack.push(char);
		else if (char === "}" || char === "]") {
			const expected = char === "}" ? "{" : "[";
			if (stack.at(-1) === expected) stack.pop();
			else {
				if (extra !== -1) throw parseError;
				extra = index;
				edits.push({ offset: index, original: char, replacement: "" });
			}
		}
	}
	if (inString || stack.length || !edits.length) throw parseError;
	let repairedText = "", cursor = 0;
	for (const edit of edits) {
		repairedText += text.slice(cursor, edit.offset) + edit.replacement;
		cursor = edit.offset + edit.original.length;
	}
	repairedText += text.slice(cursor);
	let value;
	try { value = JSON.parse(repairedText); }
	catch { throw parseError; }
	return { value, repair: {
		schemaVersion: "novel-review-json-repair-v1", kind: edits.length === 1 && extra !== -1 ? "remove-single-unmatched-closing-delimiter" : "normalize-json-format",
		rawSha256: hash(raw), repairedSha256: hash(repairedText),
		...(extra !== -1 ? { removed: { offset: start + extra, offsetUnit: "utf16", character: text[extra] } } : {}),
		...(edits.length === 1 && extra !== -1 ? {} : { edits: edits.map(edit => ({ ...edit, offset: start + edit.offset, offsetUnit: "utf16" })) }),
		repairedText,
	} };
}
