import { createHash } from "node:crypto";
import { readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { canonicalStageJson, stageJobKey } from "./novel-stage-job.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");

// JSON source files contain escaped strings. Quoting the decoded text is not
// an invented fact; restore its exact serialized representation for validation.
function exactQuote(source, quote) {
	if (typeof source !== "string" || typeof quote !== "string" || !quote.trim()) return null;
	if (source.includes(quote)) return quote;
	const candidates = new Set([quote.replace(/^[“”"「」]|[“”"「」]$/gu, "")]);
	let escaped = quote;
	for (let depth = 0; depth < 2; depth++) {
		escaped = JSON.stringify(escaped).slice(1, -1);
		candidates.add(escaped);
	}
	const matches = [...candidates].filter(value => value.trim() && source.includes(value));
	return matches.length === 1 ? matches[0] : null;
}

function quoteFields(value, prepared) {
	const fields = [];
	for (const [index, item] of (Array.isArray(value?.inspected) ? value.inspected : []).entries()) {
		if (item && typeof item === "object") fields.push({ field: `inspected.${index}.storyQuote`, item, key: "storyQuote", target: item.target, kind: "target" });
	}
	for (const [index, item] of (Array.isArray(value?.findings) ? value.findings : []).entries()) {
		if (!item || typeof item !== "object") continue;
		if (item.requirementQuote || ["constraint", "genre"].includes(item.kind)) fields.push({ field: `findings.${index}.requirementQuote`, item,
			key: "requirementQuote", target: item.requirementSource ?? "creation_brief", kind: "requirement" });
		for (const [offset, evidence] of (Array.isArray(item.evidence) ? item.evidence : []).entries()) {
			if (evidence && typeof evidence === "object") fields.push({ field: `findings.${index}.evidence.${offset}.quote`, item: evidence,
				key: "quote", target: evidence.target, kind: "evidence" });
		}
	}
	return fields.map(field => ({ ...field, source: (field.kind === "requirement"
		? prepared.sources : [...prepared.targets, ...prepared.sources]).find(item => item.id === field.target)?.text }));
}

/** Recover representation and source attribution only. Never infer a verdict,
 * remove a finding, rewrite a diagnosis, or fuzzy-match substantive words. */
export function normalizeShortPlanningReview(value, prepared, repairs = []) {
	const normalized = structuredClone(value), changes = [];
	if (!Array.isArray(repairs)) throw new Error("planning evidence repairs must be an array");
	const fields = quoteFields(normalized, prepared), seen = new Set();
	for (const repair of repairs) {
		const field = fields.find(item => item.field === repair?.field);
		if (!field || seen.has(repair.field) || Object.keys(repair).some(key => !["field", "quote", "target"].includes(key))
			|| typeof repair.quote !== "string" || !repair.quote.trim()) throw new Error("invalid planning evidence repair field");
		seen.add(repair.field);
		const target = repair.target ?? field.target;
		const available = field.kind === "requirement" ? prepared.sources : [...prepared.targets, ...prepared.sources];
		const source = available.find(item => item.id === target)?.text;
		if (!source?.includes(repair.quote) || field.kind === "requirement" && field.item.kind === "genre" && target !== "creation_brief") {
			throw new Error("planning evidence repair must quote the exact authorized source");
		}
		changes.push({ field: field.field, before: field.item[field.key], after: repair.quote, sourceBefore: field.target, sourceAfter: target, method: "explicit-source-location" });
		field.item[field.key] = repair.quote;
		if (field.kind === "requirement") field.item.requirementSource = target;
		else field.item.target = target;
	}
	for (const field of quoteFields(normalized, prepared)) {
		const before = field.item[field.key];
		let target = field.target, quote = exactQuote(field.source, before);
		// Confirmed direction constraints remain binding, but must not be
		// mislabelled as the user's original brief. Genre claims still need it.
		if (!quote && field.kind === "requirement" && field.item.kind !== "genre" && field.item.requirementSource === undefined) {
			const matches = prepared.sources.map(source => ({ target: source.id, quote: exactQuote(source.text, before) })).filter(item => item.quote);
			if (matches.length === 1) ({ target, quote } = matches[0]);
		}
		if (!quote) continue;
		if (before !== quote || target !== field.target) {
			changes.push({ field: field.field, before, after: quote, sourceBefore: field.target, sourceAfter: target, method: "exact-source-representation" });
			field.item[field.key] = quote;
			if (field.kind === "requirement") field.item.requirementSource = target;
		}
	}
	const unresolved = quoteFields(normalized, prepared).filter(field => typeof field.item[field.key] !== "string"
		|| !field.item[field.key].trim() || !field.source?.includes(field.item[field.key]))
		.map(field => ({ field: field.field, target: field.target, quote: field.item[field.key] }));
	return { value: normalized, changes, unresolved };
}

export class ShortPlanningReviewRecoveryError extends Error {
	code = "SHORT_PLANNING_RESPONSE_REQUIRES_REPAIR";
	jobKey;
	issues;
	constructor(reason, jobKey, issues = []) {
		super(reason);
		this.jobKey = jobKey;
		this.issues = issues;
	}
}

export class ShortPlanningRequestFailure extends Error {
	code = "SHORT_PLANNING_REQUEST_FAILED";
	details;
	constructor(message, details) { super(message); this.details = details; }
}

export function shortPlanningRecoveryReceipt(error, projectId) {
	if (error instanceof ShortPlanningRequestFailure) return { code: error.code, status: error.details.retryDeclined ? "retry-cancelled" : "check-request-failed", saved: false, projectId,
		...error.details, modelCallRequired: false, recoveryTool: "recover_short_planning_review",
		recoveryArguments: error.details.retryDeclined ? undefined : { projectId, jobKey: error.details.rootJobKey, retryFailedRequest: true },
		next: error.details.retryDeclined ? "用户已取消本次重试。保留原大纲和检查记录并停止，不再次弹窗或调用恢复工具；等待用户新的请求。"
			: "原大纲和检查请求均已保留。调用恢复工具沿原任务恢复检查，不重写大纲、不改ID或伪造通过。未发送或明确拒绝可有限重试；结果未知时程序会明确询问是否重试，取消则保留现状。已有完整响应只恢复原结果。", message: error.message };
	if (!(error instanceof ShortPlanningReviewRecoveryError)) return null;
	return { code: error.code, status: "response-requires-repair", saved: false, projectId, jobKey: error.jobKey,
		responsePath: `state/stage-jobs/${error.jobKey}/response.json`, modelCallRequired: false, issues: error.issues,
		recoveryTool: "recover_short_planning_review", recoveryArguments: { projectId, jobKey: error.jobKey },
		next: "先调用恢复工具读取原审稿、完整来源及具体错误；只修引证定位，不改诊断或删除问题。恢复后按原裁决处理，沿原保存参数继续；不要重复审查、重写大纲、换模型或换ID。", message: error.message };
}

async function readRecord(root, path) {
	try {
		const target = await realpath(resolve(root, path)), local = relative(await realpath(root), target);
		if (!local || local.startsWith("..") || isAbsolute(local)) throw new Error("planning recovery path escapes project");
		return JSON.parse(await readFile(target, "utf8"));
	} catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

export async function readShortPlanningJob(root, projectId, jobKey, { allowUnknown = false, optional = false } = {}) {
	if (!/^[a-f0-9]{64}$/u.test(jobKey ?? "")) throw new Error("invalid planning recovery job key");
	const prefix = `state/stage-jobs/${jobKey}`;
	const identity = await readRecord(root, `${prefix}/identity.json`);
	if (!identity && optional) return null;
	if (!identity || identity.projectId !== projectId || identity.domain !== "short" || identity.stage !== "planner"
		|| identity.logicalJobId !== "short-planning-check-outline" || stageJobKey(identity) !== jobKey) throw new Error("planning recovery identity mismatch");
	const [request, response, result, status] = await Promise.all(["request", "response", "result", "status"].map(name => readRecord(root, `${prefix}/${name}.json`)));
	if (!request && !response && !result && !status) return { jobKey, identity, request, response, result };
	if (!request || request.requestSha256 !== hash(canonicalStageJson(request.request))) throw new Error("planning recovery request hash mismatch");
	if (response && (response.attemptId !== request.attemptId || response.responseSha256 !== hash(canonicalStageJson(response.response)))) throw new Error("planning recovery response hash mismatch");
	if (result && result.resultSha256 !== hash(canonicalStageJson(result.result))) throw new Error("planning recovery result hash mismatch");
	if (result && !response) throw new Error("saved planning result is missing its independent response");
	if (status && !response && !result && !allowUnknown) throw Object.assign(new Error(`planning check has an unknown outcome; recover original request ${jobKey}, do not repeat it`), { code: "UNKNOWN_OUTCOME", jobKey });
	return { jobKey, identity, request, response, result, status };
}

/** A model/configuration change is not a reason to buy the same completed check. */
export async function findShortPlanningJob(prepared, { includeRevisions = false } = {}) {
	let names;
	try { names = await readdir(resolve(prepared.root, "state/stage-jobs")); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
	const candidates = [];
	for (const name of names.filter(name => /^[a-f0-9]{64}$/u.test(name))) {
		const identity = await readRecord(prepared.root, `state/stage-jobs/${name}/identity.json`);
		if (identity?.projectId !== prepared.projectId || identity.domain !== "short" || identity.stage !== "planner"
			|| identity.logicalJobId !== "short-planning-check-outline") continue;
		const exact = identity.inputFingerprint === prepared.fingerprint;
		const sameScope = identity.planningReviewScope === prepared.reviewScope;
		if (identity.planningReviewScope && !sameScope) continue;
		if (!exact && !(includeRevisions && sameScope)) {
			// Legacy unknown requests cannot be evaded by editing the draft during an upgrade.
			if (includeRevisions && !identity.planningReviewScope) {
				const request = await readRecord(prepared.root, `state/stage-jobs/${name}/request.json`);
				if (request && canonicalStageJson(JSON.parse(request.request.messages[0].content[0].text).sources) === canonicalStageJson(prepared.data.sources)) {
					await readShortPlanningJob(prepared.root, prepared.projectId, name);
				}
			}
			continue;
		}
		const job = await readShortPlanningJob(prepared.root, prepared.projectId, name, { allowUnknown: true });
		if (job.request) candidates.push(job);
	}
	candidates.sort((a, b) => Number(b.identity.inputFingerprint === prepared.fingerprint) - Number(a.identity.inputFingerprint === prepared.fingerprint)
		|| Number(Boolean(b.result)) - Number(Boolean(a.result)) || b.request.createdAt.localeCompare(a.request.createdAt));
	return candidates[0] ?? null;
}
