import { createHash } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { canonicalStageJson, normalizedStageUsage, stageJobKey } from "./novel-stage-job.mjs";
import { assertNovelRequestRetryBinding } from "./novel-stage-request-recovery.mjs";
import { readShortReviewPolicies, shortReviewResourcesMatch } from "./short-editor-context.mjs";
import { parseNovelReviewJson } from "./novel-review-json.mjs";

export const SHORT_EDITOR_CONTRACT = "short-editor-full-review-v2";
const hash = value => createHash("sha256").update(value).digest("hex");
const same = (left, right) => canonicalStageJson(left) === canonicalStageJson(right);

// Retain the exact paid-request contract for provenance recovery, never as the
// instruction for a new review. Verdict validation and anti-AI evidence stay intact.
const PREVIOUS_SHORT_REVIEW_OUTPUT_CONTRACT = [
	"只输出JSON {reviewText,reviewStatus,antiAi:{status,findings,evidence},revisionRequests:[{description,evidence,revisionDirection}],blockingRisks:[{kind,description,evidence}],advisory:[]}。",
	"reviewStatus=pass|changes_required|blocked；antiAi.status=pass|issues_found|blocked。每章必须完成完整反AI与文学审查，antiAi.findings写具体依据，pass也必须引用当前正文一个连续片段作为evidence。不要逐场复述大纲。",
	"明确影响阅读的情绪、冲突、节奏、接话、人物表达、重复解释或章末失效，集中列入revisionRequests：说明原文症状、读者效果及保留既定剧情的局部修订方向，reviewStatus=changes_required。需要上游新选择或缺少必要来源则blocked，说明具体阻碍。",
	"普通措辞偏好、轻微重复、少量标点与未违反硬要求的篇幅偏差只放advisory字符串数组，不强制修改。无真实问题允许pass；不设分数、爽点次数、文风配额或问题数量配额。",
	"blockingRisks仅source|continuity|user-constraint|copying。事实冲突说明原文与哪条已确认事实或明确禁令不能共存，未知不等于禁止。",
	"判定需要上游选择前，实际核对planningOriginals完整全文大纲、本章及下一章纲。已确认的权限、时间、因果条件若已提供，只是当前稿漏写或前轮修订误删，应列revisionRequests恢复原有因果，不要求用户重新决定、不把草稿错误当作新事实。未来事件仍不是既成事实；确实缺少来源或必须改变确认剧情才blocked。",
	"所有evidence必须逐字复制当前正文的一个连续片段，不加引号、不拼接或改写；多处关系在description说明。每个文字字段最多4000字符，reviewText最多40000，数组最多50项，advisory每项最多2000。",
	"pass不得含未解决revisionRequests或blockingRisks。一次读完完整稿并合并同根因问题；不重写正文、不代替用户确认，不为追求零建议反复润色。",
].join("");

export const SHORT_REVIEW_OUTPUT_CONTRACT = PREVIOUS_SHORT_REVIEW_OUTPUT_CONTRACT.replace(
	"明确影响阅读的情绪、冲突、节奏、接话、人物表达、重复解释或章末失效，集中列入revisionRequests：说明原文症状、读者效果及保留既定剧情的局部修订方向，reviewStatus=changes_required。需要上游新选择或缺少必要来源则blocked，说明具体阻碍。",
	"revisionRequests只列需要修复的具体阅读问题及事实、用户硬要求问题：说明原文使读者误解、难以相信或失去兴趣的原因，以及保留既定剧情的局部修订方向，reviewStatus=changes_required。需要上游新选择或缺少必要来源则blocked，说明具体阻碍。",
).replace(
	"普通措辞偏好、轻微重复、少量标点与未违反硬要求的篇幅偏差只放advisory字符串数组，不强制修改。无真实问题允许pass；不设分数、爽点次数、文风配额或问题数量配额。",
	"不影响理解、人物可信度或情绪体验的措辞偏好、轻微重复、少量标点及非硬要求篇幅偏差，简记advisory即可，不触发修订。没有必要问题就pass；建议可为空，不凑数或评分。",
);

// This exact earlier instruction used the same full Editor JSON schema. A
// source-handling clarification must not discard its already paid verdict.
// New requests always use the current contract; arbitrary old prompts do not qualify.
const HISTORICAL_SHORT_REVIEW_OUTPUT_CONTRACT = PREVIOUS_SHORT_REVIEW_OUTPUT_CONTRACT.replace(
	"判定需要上游选择前，实际核对planningOriginals完整全文大纲、本章及下一章纲。已确认的权限、时间、因果条件若已提供，只是当前稿漏写或前轮修订误删，应列revisionRequests恢复原有因果，不要求用户重新决定、不把草稿错误当作新事实。未来事件仍不是既成事实；确实缺少来源或必须改变确认剧情才blocked。", "");

/** Representation changes only: keep every diagnostic word and verdict. */
export function normalizeShortReviewFormat(value, draft, evidenceRepairs) {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid short review contract");
	const evidence = quote => {
		if (Array.isArray(quote) && quote.length === 1 && typeof quote[0] === "string") quote = quote[0];
		if (Array.isArray(quote) && quote.length > 1 && quote.length <= 50) {
			const parts = quote.map(item => typeof item === "string" ? evidence(item) : item);
			// Several exact quotations may describe one finding. Preserve all of
			// them as one real continuous span, including the intervening prose;
			// never concatenate, invent a quotation, or discard a diagnosis.
			if (new Set(parts).size === parts.length && parts.every(part => typeof part === "string" && part.trim()
				&& draft.includes(part) && draft.indexOf(part) === draft.lastIndexOf(part))) {
				const start = Math.min(...parts.map(part => draft.indexOf(part)));
				const end = Math.max(...parts.map(part => draft.indexOf(part) + part.length));
				if (end - start <= 4000) return draft.slice(start, end);
			}
			return quote;
		}
		if (typeof quote !== "string" || draft.includes(quote)) return quote;
		const decoded = quote.replace(/\\r\\n|\\n|\\r/gu, "\n");
		for (const candidate of [decoded, decoded.replace(/^[“”"'‘’]/u, ""), decoded.replace(/[“”"'‘’]$/u, ""), decoded.replace(/^[“”"'‘’]|[“”"'‘’]$/gu, "")]) {
			if (candidate.trim() && draft.includes(candidate)) return candidate;
		}
		return quote;
	};
	let findings = value.antiAi?.findings;
	// A recovered array may already be serialized by the tool's string schema.
	// Canonicalize that representation without changing its diagnostic fields.
	if (typeof findings === "string") {
		try {
			const parsed = JSON.parse(findings);
			if (Array.isArray(parsed)) findings = parsed;
		} catch (error) { if (!(error instanceof SyntaxError)) throw error; }
	}
	let antiAiEvidence = evidence(value.antiAi?.evidence);
	if (Array.isArray(findings)) {
		if (!findings.length && value.antiAi.status !== "pass" || findings.length > 50 || findings.some(item => typeof item === "string" ? !item.trim()
			: !item || typeof item !== "object" || Array.isArray(item)
				|| ![item.description, item.finding].some(text => typeof text === "string" && text.trim()))) {
			throw new Error("invalid short review ANTI-AI findings");
		}
		// Some complete responses attach the required quotation to a finding.
		// Reuse only an existing exact quote; retain every diagnostic field below.
		if (antiAiEvidence === undefined) {
			const quoted = findings.find(item => typeof item?.evidence === "string" && item.evidence.trim()
				&& draft.includes(evidence(item.evidence)));
			if (quoted) antiAiEvidence = evidence(quoted.evidence);
		}
		findings = canonicalStageJson(findings);
	}
	const normalized = { ...value, ...(value.antiAi ? { antiAi: { ...value.antiAi, findings, evidence: antiAiEvidence } } : {}),
		...Object.fromEntries(["revisionRequests", "blockingRisks", "advisory"].filter(key => Array.isArray(value[key]))
			.map(key => [key, value[key].map(item => item && typeof item === "object" ? { ...item,
				...(key === "revisionRequests" && item.revisionDirection === undefined ? { revisionDirection: item.description } : {}),
				...(item.evidence !== undefined ? { evidence: evidence(item.evidence) } : {}) } : item)])) };
	if (evidenceRepairs !== undefined) {
		if (!Array.isArray(evidenceRepairs) || evidenceRepairs.length < 1 || evidenceRepairs.length > 101) throw new Error("invalid short review evidence repairs");
		const seen = new Set();
		for (const repair of evidenceRepairs) {
			if (!repair || typeof repair.quote !== "string" || !repair.quote.trim() || repair.quote.length > 4000 || !draft.includes(repair.quote)
				|| typeof repair.field !== "string" || seen.has(repair.field)) throw new Error("short review repair must quote the current draft exactly");
			seen.add(repair.field);
			if (repair.field === "antiAi.evidence" && normalized.antiAi) normalized.antiAi.evidence = repair.quote;
			else {
				const match = /^(revisionRequests|blockingRisks)\.(\d+)\.evidence$/u.exec(repair.field);
				const target = match && normalized[match[1]]?.[Number(match[2])];
				if (!target) throw new Error("short review repair may only replace an existing evidence field");
				target.evidence = repair.quote;
			}
		}
	}
	return normalized;
}

export function validateShortReviewResult(value, draft) {
	const text = (value, label, max = 4000) => {
		if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`invalid short review ${label}`);
		return value;
	};
	const evidence = value => {
		text(value, "evidence");
		if (!draft.includes(value)) throw new Error("short review evidence is outside current draft");
		return value;
	};
	if (!value || !["pass", "changes_required", "blocked"].includes(value.reviewStatus)
		|| !["pass", "issues_found", "blocked"].includes(value.antiAi?.status)) throw new Error("invalid short review status or ANTI-AI result");
	text(value.reviewText, "text", 40000);
	text(value.antiAi.findings, "ANTI-AI findings");
	evidence(value.antiAi.evidence);
	for (const key of ["revisionRequests", "blockingRisks", "advisory"]) {
		if (!Array.isArray(value[key]) || value[key].length > 50) throw new Error(`invalid short review ${key}`);
	}
	for (const issue of value.revisionRequests) {
		text(issue?.description, "revision description");
		text(issue.revisionDirection, "revision direction");
		evidence(issue.evidence);
	}
	for (const risk of value.blockingRisks) {
		if (!["source", "continuity", "user-constraint", "copying"].includes(risk?.kind)) throw new Error("invalid short review integrity risk; literary findings need revisionRequests");
		text(risk.description, "risk description");
		evidence(risk.evidence);
	}
	for (const note of value.advisory) text(note, "advisory", 2000);
	if (value.reviewStatus === "pass" && (value.revisionRequests.length || value.blockingRisks.length || value.antiAi.status === "blocked")
		|| value.reviewStatus === "changes_required" && !value.revisionRequests.length && !value.blockingRisks.length
		|| value.reviewStatus !== "blocked" && value.antiAi.status === "blocked") throw new Error("contradictory short review verdict");
	return { reviewStatus: value.reviewStatus, antiAi: value.antiAi, revisionRequests: value.revisionRequests };
}

async function safeRead(root, path) {
	const target = await realpath(resolve(root, path));
	const local = relative(await realpath(root), target);
	if (!local || local.startsWith("..") || isAbsolute(local)) throw new Error("short review provenance escapes project");
	return JSON.parse(await readFile(target, "utf8"));
}

export async function bindShortReviewJob(root, preparationId, job) {
	if (!/^[a-f0-9-]{36}$/u.test(preparationId) || !/^[a-f0-9]{64}$/u.test(job.jobKey)) throw new Error("invalid independent short review job");
	const parent = await realpath(resolve(root, "state/prose-revisions"));
	const local = relative(await realpath(root), parent);
	if (!local || local.startsWith("..") || isAbsolute(local)) throw new Error("short review provenance escapes project");
	const path = resolve(parent, `editor-job-${preparationId}.json`);
	const value = JSON.stringify({ contract: SHORT_EDITOR_CONTRACT, jobKey: job.jobKey });
	try { await writeFile(path, value, { flag: "wx", mode: 0o600 }); }
	catch (error) {
		if (error.code !== "EEXIST") throw error;
		const previous = await safeRead(root, `state/prose-revisions/editor-job-${preparationId}.json`);
		if (same(previous, JSON.parse(value))) return;
		if (previous.contract !== SHORT_EDITOR_CONTRACT || !/^[a-f0-9]{64}$/u.test(previous.jobKey)) throw new Error("independent short review binding changed");
		const identity = await safeRead(root, `state/stage-jobs/${previous.jobKey}/identity.json`);
		if (job.identity.requestRetryOf === previous.jobKey) {
			const retry = await assertNovelRequestRetryBinding(root, previous.jobKey, job.identity);
			if (retry.request.preparationId !== preparationId || !same(retry.request, job.request)) throw new Error("independent short review retry request changed");
			await writeFile(await realpath(path), value, { mode: 0o600 });
			return;
		}
		const saved = await safeRead(root, `state/stage-jobs/${previous.jobKey}/response.json`);
		// Only the stage runner's deterministic retry after a definitive empty
		// 429 rejection may advance this link. Unknown outcomes never qualify.
		if (stageJobKey(identity) !== previous.jobKey || saved.responseSha256 !== hash(canonicalStageJson(saved.response))
			|| saved.response?.stopReason !== "error" || !/\b429\b/u.test(saved.response.errorMessage ?? "")
			|| (saved.response.content ?? []).some(block => block.type !== "text" || block.text?.trim())
			|| normalizedStageUsage(saved.response).status !== "unknown"
			|| !same(job.identity, { ...identity, logicalJobId: `${identity.logicalJobId}:retry-429:${saved.attemptId}` })) {
			throw new Error("independent short review binding changed");
		}
		await writeFile(await realpath(path), value, { mode: 0o600 });
	}
}

/** A controller-written pass cannot stand in for a completed independent call. */
export async function assertShortReviewJob(root, prepared, result) {
	if (prepared.shortEditorContract !== SHORT_EDITOR_CONTRACT) throw new Error("short review requires run_short_prose_review with the current complete Editor contract");
	let link;
	try { link = await safeRead(root, `state/prose-revisions/editor-job-${prepared.preparationId}.json`); }
	catch (error) {
		if (error.code !== "ENOENT") throw error;
		throw new Error("independent short Editor response is missing; call run_short_prose_review, do not record an outer self-assessment");
	}
	if (link.contract !== SHORT_EDITOR_CONTRACT || !/^[a-f0-9]{64}$/u.test(link.jobKey)) throw new Error("invalid short Editor provenance");
	const directory = `state/stage-jobs/${link.jobKey}`;
	const identity = await safeRead(root, `${directory}/identity.json`);
	const request = await safeRead(root, `${directory}/request.json`);
	const response = await safeRead(root, `${directory}/response.json`);
	if (stageJobKey(identity) !== link.jobKey || identity.domain !== "short" || identity.stage !== "review"
		|| identity.projectId !== prepared.binding.projectId || identity.chapter !== prepared.binding.chapter
		|| request.request.preparationId !== prepared.preparationId || request.requestSha256 !== hash(canonicalStageJson(request.request))
		|| response.attemptId !== request.attemptId || response.responseSha256 !== hash(canonicalStageJson(response.response))
		|| response.response.stopReason !== "stop") throw new Error("invalid or incomplete independent short Editor response");
	const input = JSON.parse(request.request.messages[0].content[0].text);
	if (hash(input.draft) !== prepared.binding.sha256 || input.sourceFingerprint !== prepared.fingerprint
		|| ![SHORT_REVIEW_OUTPUT_CONTRACT, PREVIOUS_SHORT_REVIEW_OUTPUT_CONTRACT, HISTORICAL_SHORT_REVIEW_OUTPUT_CONTRACT].includes(input.outputContract)) throw new Error("short Editor response does not bind the current full draft and review contract");
	if (result) {
		const raw = response.response.content.filter(item => item.type === "text").map(item => item.text).join("\n");
		const body = raw.replace(/^\s*```(?:json)?\s*/u, "").replace(/\s*```\s*$/u, "");
		let original;
		let repairedResponse;
		try {
			const parsed = parseNovelReviewJson(raw);
			original = parsed.value;
			if (parsed.repair) repairedResponse = parsed.repair.repairedText;
		}
		catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
			const repair = result.responseRepairJson ?? result.independentEditor?.responseRepairJson;
			if (typeof repair !== "string" || repair.length > 80000) throw new Error("short review response requires responseRepairJson: repair JSON syntax only, do not invent a verdict or request the model again");
			const lexicalContent = text => text.replace(/[\s{}\[\],:"\\]/gu, "");
			if (lexicalContent(body) !== lexicalContent(repair)) throw new Error("short review JSON repair cannot change diagnostic words, order or verdict");
			original = JSON.parse(repair);
			repairedResponse = repair;
		}
		// Repairing a quotation is allowed; deleting or downgrading a returned
		// diagnosis is not. Unparseable responses remain attached for recovery.
		if (!original || typeof original !== "object" || Array.isArray(original)) throw new Error("independent short review response has no recoverable diagnostic object");
		if (original) {
			const diagnoses = source => {
				const value = normalizeShortReviewFormat(source, input.draft);
				return { reviewText: value.reviewText, reviewStatus: value.reviewStatus,
				antiAi: { status: value.antiAi?.status, findings: Array.isArray(value.antiAi?.findings) ? canonicalStageJson(value.antiAi.findings) : value.antiAi?.findings },
				revisionRequests: value.revisionRequests?.map(({ description, revisionDirection }) => ({ description, revisionDirection })),
				blockingRisks: value.blockingRisks?.map(({ kind, description }) => ({ kind, description })) };
			};
			if (!same(diagnoses(original), diagnoses(result))
				|| Array.isArray(original.advisory) && original.advisory.every(item => typeof item === "string") && !same(original.advisory, result.advisory)) {
				throw new Error("independent short review changed: cannot remove or downgrade Editor findings during response repair");
			}
		}
		return { jobKey: link.jobKey, requestSha256: request.requestSha256, responseSha256: response.responseSha256,
			...(repairedResponse ? { responseRepairJson: repairedResponse } : {}) };
	}
	return { jobKey: link.jobKey, requestSha256: request.requestSha256, responseSha256: response.responseSha256 };
}

export async function readCompletedShortReview(root, preparationId) {
	if (!/^[a-f0-9-]{36}$/u.test(preparationId)) throw new Error("invalid review preparation ID");
	const prepared = await safeRead(root, `state/prose-revisions/review-input-${preparationId}.json`);
	const provenance = await assertShortReviewJob(root, prepared);
	const directory = `state/stage-jobs/${provenance.jobKey}`;
	return { prepared, provenance, identity: await safeRead(root, `${directory}/identity.json`),
		requestRecord: await safeRead(root, `${directory}/request.json`), responseRecord: await safeRead(root, `${directory}/response.json`) };
}

/** Validate the review before a batch is marked delivered, not after export fails. */
export async function assertShortReviewDeliveryCurrent({ workspaceRoot, projectDirectory, review, draft, previousChapter }) {
	if (review.shortEditorContract !== SHORT_EDITOR_CONTRACT) throw new Error("short delivery requires the current independent Editor review");
	validateShortReviewResult(review, draft);
	if (review.reviewStatus !== "pass" || review.blockingRisks.length) throw new Error("unresolved short review findings block delivery");
	const prepared = await safeRead(projectDirectory, `state/prose-revisions/review-input-${review.preparationId}.json`);
	if (hash(draft) !== review.binding.sha256 || prepared.fingerprint !== review.fingerprint || !same(prepared.binding, review.binding)
		|| !same(await assertShortReviewJob(projectDirectory, prepared, review), review.independentEditor)) throw new Error("short delivery review binding changed");
	const resources = await readShortReviewPolicies({ workspaceRoot, projectId: review.binding.projectId });
	if (!shortReviewResourcesMatch(review.reviewResources, resources)) throw new Error("short review resources changed before delivery");
	if (previousChapter) {
		const previous = review.binding.inputs.find(input => input.role === "previous_chapter");
		if (previous?.path !== previousChapter.path || previous.sha256 !== previousChapter.sha256) throw new Error("preceding prose changed; review the dependent chapter before delivery");
	}
}
