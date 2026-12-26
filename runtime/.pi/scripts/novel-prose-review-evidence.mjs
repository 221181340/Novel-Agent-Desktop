import { createHash } from "node:crypto";

const hash = (value) => createHash("sha256").update(value).digest("hex");

export function buildReviewEvidenceIndex(draftText) {
	if (typeof draftText !== "string") throw new Error("review draft required");
	const draftSha256 = hash(draftText), lines = [];
	let byteOffset = 0, lineIndex = 0;
	for (const match of draftText.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/gu)) {
		if (!match[0]) continue;
		const text = match[1], byteStart = byteOffset, byteEnd = byteStart + Buffer.byteLength(text);
		if (text.trim()) lines.push({ evidenceId: `evi-${draftSha256.slice(0, 16)}-${byteStart}-${byteEnd}-${hash(text).slice(0, 16)}`,
			draftSha256, textSha256: hash(text), text, line: text, lineIndex, byteStart, byteEnd });
		byteOffset += Buffer.byteLength(match[0]); lineIndex++;
	}
	return { schemaVersion: 2, encoding: "utf8", offsetUnit: "byte", draftSha256, lines };
}

/** Build a request-scoped alias table. Aliases are intentionally disposable and
 * carry the code-owned byte/hash binding needed to expand them safely. */
export function buildReviewEvidenceAliases(index) {
	if (!index || !Array.isArray(index.lines)) throw new Error("review evidence index is required");
	return Object.fromEntries(index.lines.map((row, offset) => [`L${String(offset + 1).padStart(3, "0")}`, {
		evidenceId: row.evidenceId, draftSha256: row.draftSha256, textSha256: row.textSha256,
		byteStart: row.byteStart, byteEnd: row.byteEnd, text: row.text,
	}]));
}

export function expandReviewEvidenceAliases(draftText, result, wire, expectedBinding) {
	const index = buildReviewEvidenceIndex(draftText);
	if (wire?.schemaVersion !== "long-review-wire-v3" || result?.schemaVersion !== 3
		|| ["projectId", "preparationId", "version", "fingerprint", "draftSha256"].some(key => !expectedBinding?.[key] || wire.binding?.[key] !== expectedBinding[key])
		|| wire.binding.draftSha256 !== index.draftSha256) throw new Error("review wire request binding mismatch");
	const aliases = buildReviewEvidenceAliases(index);
	if (JSON.stringify(aliases) !== JSON.stringify(wire.aliases)) throw new Error("stale review evidence alias table");
	const expand = (ids) => {
		if (!Array.isArray(ids) || !ids.length || ids.length > 20 || new Set(ids).size !== ids.length) throw new Error("invalid review evidence aliases");
		return ids.map(id => {
			if (typeof id !== "string" || !Object.hasOwn(aliases, id)) throw new Error("unknown review evidence alias");
			return aliases[id].evidenceId;
		});
	};
	if (!Array.isArray(result.issues) || !Array.isArray(result.blockingRisks)) throw new Error("invalid review response shape");
	return { ...result, schemaVersion: 2, draftSha256: index.draftSha256,
		antiAi: { ...result.antiAi, evidenceIds: expand(result.antiAi?.evidenceIds) },
		issues: result.issues.map(issue => ({ ...issue, evidenceIds: expand(issue.evidenceIds) })),
		blockingRisks: result.blockingRisks.map(risk => ({ ...risk, evidenceIds: expand(risk.evidenceIds) })) };
}

// Legacy text entrypoint remains readable. New workers return IDs only.
export function reviewEvidenceForDraft(draftText, quotes) {
	if (!Array.isArray(quotes)) throw new Error("review evidence input is invalid");
	const index = buildReviewEvidenceIndex(draftText);
	return quotes.map(quote => {
		if (typeof quote !== "string" || !quote.trim()) throw new Error("review evidence quote is empty");
		const row = index.lines.find(item => item.text.includes(quote));
		if (!row) throw new Error("review evidence quote is not in the current draft");
		return { ...row, text: quote };
	});
}

export function assertReviewEvidenceCurrent(draftText, evidence) {
	if (!Array.isArray(evidence)) throw new Error("review evidence IDs are missing");
	const index = new Map(buildReviewEvidenceIndex(draftText).lines.map(item => [item.evidenceId, item]));
	for (const item of evidence) {
		const current = index.get(item?.evidenceId);
		if (!current || ["draftSha256", "textSha256", "byteStart", "byteEnd", "lineIndex", "line"].some(key => item[key] !== current[key])
			|| typeof item.text !== "string" || !item.text.trim() || !current.text.includes(item.text)) throw new Error("stale review evidence ID");
	}
}

const routes = ["reviser", "chapter_planner", "volume_planner", "outline_planner", "story_director", "continuity_manager", "user", "none"];
const statuses = ["pass", "changes_required", "blocked"];
const antiAiStatuses = ["pass", "issues_found", "blocked"];
const levels = ["structure", "performance", "continuity", "title", "hook", "opening"];
const severities = ["blocker", "major", "minor"];
const riskKinds = ["source", "continuity", "user-constraint", "copying"];
const issueIdPattern = /^ISSUE-\d{3,}$/u;
const issueFields = ["issue_id", "issue_type", "level", "route_to", "severity", "reader_effect", "root_cause", "diagnostic_reference", "preserve", "allowed_change", "forbidden_change", "acceptance"];

// The new-long wire and renderer share mechanical values; no verdict is inferred.
export const NOVEL_LONG_REVIEW_OUTPUT_CONTRACT = [
	"只输出 JSON {schemaVersion:3,status,nextRoute,summary,antiAi:{status,findings,evidenceIds},issues:[],blockingRisks:[],advisory:[]}。",
	`status=${statuses.join("|")}；nextRoute=${routes.join("|")}；antiAi.status=${antiAiStatuses.join("|")}。`,
	`issues 最多50项，每项完整字段 {${issueFields.join(",")},evidenceIds}。issue_id 必须唯一，匹配 ${issueIdPattern.source}（如 ISSUE-001）；issue_type 为问题类型的文字描述。`,
	`level=${levels.join("|")}；route_to=${routes.filter(route => route !== "none").join("|")}；severity=${severities.join("|")}。`,
	`blockingRisks 每项 {kind,description,evidenceIds}，kind=${riskKinds.join("|")}。`,
	"所有文字字段必须非空、单行、最多4000字符；antiAi.findings 可为文字或非空文字数组，合并后最多4000字符；advisory 为字符串数组，每项最多2000字符。",
	"每个 evidenceIds 为1至20个不重复的短 id，只引用 indexedDraft 中本请求的 id（如 L001），禁止重抄、拼接或改写原文。antiAi pass 也必须有发现依据和至少一个 evidenceId。",
	"模型按本次系统政策与reviewScope进行独立判断；程序负责机械渲染 Chapter Review。不要为凑报告制造问题。",
].join("");

const textValue = (value, field, max = 4000) => {
	if (typeof value !== "string" || !value.trim() || value.length > max || /[\r\n]/u.test(value)) throw new Error(`invalid review ${field}`);
	return value;
};

/** Render the existing contract without changing any model verdict. */
export function renderNovelReview(draftText, result, sourceIdentity) {
	const index = buildReviewEvidenceIndex(draftText);
	if (result?.schemaVersion !== 2 || result.draftSha256 !== index.draftSha256) throw new Error("review draft hash mismatch");
	const evidence = new Map();
	const resolveIds = ids => {
		if (!Array.isArray(ids) || !ids.length || ids.length > 20 || new Set(ids).size !== ids.length) throw new Error("invalid review evidence IDs");
		return ids.map(id => {
			const row = index.lines.find(item => item.evidenceId === id);
			if (!row) throw new Error("unknown review evidence ID");
			evidence.set(id, row); return row.text;
		});
	};
	if (!statuses.includes(result.status) || !routes.includes(result.nextRoute)
		|| !antiAiStatuses.includes(result.antiAi?.status)
		|| !Array.isArray(result.issues) || result.issues.length > 50 || !Array.isArray(result.blockingRisks)
		|| !Array.isArray(result.advisory)) throw new Error("invalid review response shape");
	const findings = Array.isArray(result.antiAi.findings)
		? textValue(result.antiAi.findings.map(value => textValue(value, "findings")).join("；"), "findings")
		: textValue(result.antiAi.findings, "findings");
	const rows = ["# Chapter Review", "", "## Source Identity", ...Object.entries(sourceIdentity).map(([key, value]) => `- ${key}: ${value ?? ""}`),
		"", "## Review Status", `- status: ${result.status}`, `- next_route: ${result.nextRoute}`, `- summary: ${textValue(result.summary, "summary")}`,
		"", "## ANTI-AI / VOICE SPECIFICITY", `- status: ${result.antiAi.status}`, `- profile_source: ${sourceIdentity.profile_source ?? ""}`,
		`- findings: ${findings}`, ...resolveIds(result.antiAi.evidenceIds).map(text => `- evidence: ${text}`), "", "## Confirmed Issues"];
	const seen = new Set();
	for (const issue of result.issues) {
		if (!issueIdPattern.test(issue?.issue_id) || seen.has(issue.issue_id)
			|| !levels.includes(issue.level)
			|| !routes.filter(route => route !== "none").includes(issue.route_to) || !severities.includes(issue.severity)) throw new Error("invalid review issue");
		seen.add(issue.issue_id); rows.push("", `### ${issue.issue_id}`);
		for (const key of issueFields) rows.push(`- ${key}: ${textValue(issue[key], key)}`);
		rows.push(...resolveIds(issue.evidenceIds).map(text => `- evidence: ${text}`));
	}
	const blockingRisks = result.blockingRisks.map(risk => {
		if (!risk || !riskKinds.includes(risk.kind)) throw new Error("invalid blockingRisks contract");
		return { kind: risk.kind, description: textValue(risk.description, "risk description"), evidence: resolveIds(risk.evidenceIds).join("\n") };
	});
	const advisory = result.advisory.map(value => {
		if (typeof value === "string") return textValue(value, "advisory", 2000);
		const note = value?.note ?? value?.description;
		return textValue(`${value?.kind ? `[${value.kind}] ` : ""}${textValue(note, "advisory", 2000)}${value?.evidence ? ` evidence: ${textValue(value.evidence, "advisory evidence")}` : ""}`, "advisory", 2000);
	});
	return { reviewText: rows.join("\n") + "\n", evidence: [...evidence.values()], blockingRisks, advisory };
}
