import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { resolveLongContinuityEvidence } from "./long-continuity-evidence.mjs";
import { validateLongTrackingMetadata } from "./long-continuity-tracking.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const operations = new Set(["set", "forget", "revoke", "recover", "noop"]);
const scalar = value => value === null || ["string", "number", "boolean"].includes(typeof value);

function invalid(message) {
	return Object.assign(new Error(message), { code: "CONTINUITY_CHANGE_INVALID" });
}

function validateSource(source) {
	source = resolveLongContinuityEvidence(source);
	if (!source || source.kind !== "confirmed-prose" || !Number.isSafeInteger(source.chapter) || source.chapter < 1
		|| typeof source.path !== "string" || !source.path.trim() || !/^[a-f0-9]{64}$/u.test(source.sha256)
		|| typeof source.evidenceText !== "string" || !source.evidenceText.trim() || typeof source.content !== "string"
		|| hash(source.content) !== source.sha256 || !source.content.includes(source.evidenceText)) throw invalid("continuity change needs exact confirmed prose evidence");
	return source;
}

function validateChange(change) {
	if (!change || typeof change !== "object" || typeof change.factId !== "string" || !change.factId.trim()
		|| typeof change.subject !== "string" || !change.subject.trim() || !operations.has(change.operation)
		|| !Number.isSafeInteger(change.effectiveChapter) || change.effectiveChapter < 1 || !scalar(change.previousValue)
		|| !scalar(change.nextValue) || typeof change.evidenceId !== "string" || !change.evidenceId.trim()) throw invalid("invalid continuity change");
	return { ...change, source: validateSource(change.source) };
}

function clone(value) {
	return JSON.parse(JSON.stringify(value));
}

/**
 * Merge model-proposed changes into a structured current snapshot. The markdown
 * continuity artifact remains the user-facing snapshot; this function is the
 * deterministic state transition used before that artifact is rendered.
 */
export function reconcileLongContinuityState({ state, changes, historicalRepair = false }) {
	if (!state || state.schemaVersion !== "long-continuity-snapshot-v1" || !Number.isSafeInteger(state.confirmedChapter) || state.confirmedChapter < 0
		|| !state.facts || typeof state.facts !== "object" || !Array.isArray(state.history)) throw invalid("invalid continuity snapshot");
	if (!Array.isArray(changes) || changes.length > 100) throw invalid("continuity changes must be an array");
	const next = clone(state);
	const applied = [];
	const pending = [];
	for (const raw of changes) {
		const change = validateChange(raw);
		if ((!historicalRepair && change.effectiveChapter < next.confirmedChapter)
			|| (historicalRepair && (change.effectiveChapter > state.confirmedChapter || change.effectiveChapter < (next.facts[change.factId]?.effectiveChapter ?? 0)))) {
			pending.push({ factId: change.factId, reason: "change is older than the confirmed cutoff" });
			continue;
		}
		const current = next.facts[change.factId] ?? null;
		validateLongTrackingMetadata(change, current);
		if (current && current.subject !== change.subject && !(historicalRepair && change.previousSubject === current.subject)) {
			pending.push({ factId: change.factId, reason: "subject does not match the current fact" });
			continue;
		}
		if (!change.source.evidenceText.includes(change.subject)) {
			const { content, evidenceText } = change.source;
			const quoteStart = content.indexOf(evidenceText);
			let suggestedEvidenceText;
			// Offer a bounded adjacent excerpt only for a unique quote. This is a
			// recovery hint, never proof of identity or permission to auto-apply.
			if (content.indexOf(evidenceText, quoteStart + 1) === -1) {
				const windowStart = Math.max(0, quoteStart - 300);
				const windowEnd = Math.min(content.length, quoteStart + evidenceText.length + 300);
				const nearby = content.slice(windowStart, windowEnd);
				const subjectAt = nearby.indexOf(change.subject);
				if (subjectAt !== -1 && nearby.indexOf(change.subject, subjectAt + 1) === -1) {
					const start = Math.min(quoteStart, windowStart + subjectAt);
					const end = Math.max(quoteStart + evidenceText.length, windowStart + subjectAt + change.subject.length);
					suggestedEvidenceText = content.slice(start, end);
				}
			}
			pending.push({ factId: change.factId, reason: "evidence does not explicitly identify the change subject",
				recovery: { subject: change.subject, modelDraftRequired: false,
					...(suggestedEvidenceText ? { suggestedEvidenceText, requiresSemanticVerification: true, sourceSha256: change.source.sha256 } : {}),
					instruction: "先核对当前已确认正文中该主体与事件的相邻语境。若只是引文过窄，提交包含主体实际称呼和事件依据的连续原文，再提交完整变化批次；不要删掉必需伏笔变化，不要为了让引文包含关键词而改写正文。若全文确无足够依据，保留待核验，不猜测事实或伪造引文。" } });
			continue;
		}
		if (change.operation === "noop") {
			if (current && current.value === change.previousValue && current.value === change.nextValue
				&& ["active", "forgotten", "revoked"].includes(current.status)) applied.push({ ...change, result: "no-op" });
			else pending.push({ factId: change.factId, reason: "no-op does not match current fact" });
			continue;
		}
		if (change.operation === "set" && current && (current.value !== change.previousValue || current.status !== "active")) {
			pending.push({ factId: change.factId, reason: "previous value or status does not match current fact" });
			continue;
		}
		if (["forget", "revoke"].includes(change.operation) && (!current || current.value !== change.previousValue || current.status !== "active")) {
			pending.push({ factId: change.factId, reason: "forget/revoke requires the currently active previous value" });
			continue;
		}
		if (change.operation === "recover" && (!current || !["forgotten", "revoked"].includes(current.status) || current.value !== null || change.previousValue !== null)) {
			pending.push({ factId: change.factId, reason: "recover requires an explicitly forgotten or revoked fact" });
			continue;
		}
		const before = current ? clone(current) : null;
		const value = change.operation === "set" || change.operation === "recover" ? change.nextValue : null;
		const status = change.operation === "forget" ? "forgotten" : change.operation === "revoke" ? "revoked" : "active";
		next.facts[change.factId] = { factId: change.factId, subject: change.subject, value, status, effectiveChapter: change.effectiveChapter, source: { kind: change.source.kind, chapter: change.source.chapter, path: change.source.path, sha256: change.source.sha256, evidenceId: change.evidenceId, evidenceText: change.source.evidenceText } };
		const foreshadow = change.foreshadow ?? current?.foreshadow;
		const followUp = change.followUp === undefined ? current?.followUp : change.followUp;
		if (foreshadow) next.facts[change.factId].foreshadow = clone(foreshadow);
		if (followUp) next.facts[change.factId].followUp = clone(followUp);
		next.history.push({ factId: change.factId, operation: change.operation, before, after: clone(next.facts[change.factId]), source: next.facts[change.factId].source });
		applied.push({ ...change, result: "applied" });
	}
	if (applied.some(item => item.result === "applied")) next.confirmedChapter = Math.max(next.confirmedChapter, ...applied.filter(item => item.result === "applied").map(item => item.effectiveChapter));
	return { state: next, applied, pending, status: pending.length ? (applied.length ? "partially_applied" : "pending_review") : "applied" };
}

export async function reconcileLongContinuityStateFromProject({ projectDirectory, state, changes }) {
	const root = await realpath(projectDirectory);
	const bound = [];
	for (const change of changes) {
		const target = resolve(root, change.source?.path ?? "");
		const rel = relative(root, target);
		if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw invalid("continuity source escapes project");
		const content = await readFile(target, "utf8");
		bound.push({ ...change, source: { ...change.source, content } });
	}
	return reconcileLongContinuityState({ state, changes: bound });
}
