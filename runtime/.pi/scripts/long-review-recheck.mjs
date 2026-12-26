import { createHash } from "node:crypto";
import { readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { applyNovelRevisionPatches } from "./novel-prose-revision.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { assertReviewEvidenceCurrent, expandReviewEvidenceAliases, renderNovelReview } from "./novel-prose-review-evidence.mjs";
import { parseNovelReviewJson } from "./novel-review-json.mjs";
import { canonicalStageJson, stageJobKey } from "./novel-stage-job.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const validId = value => /^[a-f0-9-]{36}$/u.test(value ?? "");
const full = reason => ({ mode: "full", reason });

async function readBoundFile(root, path) {
	const base = await realpath(root), target = await realpath(resolve(base, path));
	const rel = relative(base, target);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("review recheck path escapes project");
	return readFile(target, "utf8");
}

async function independentPriorReview(root, previous, previousText, previousDraft) {
	let jobs;
	try { jobs = await readdir(resolve(root, "state/stage-jobs")); }
	catch (error) { if (error.code === "ENOENT") return null; throw error; }
	for (const job of jobs) {
		if (!/^[a-f0-9]{64}$/u.test(job)) continue;
		const prefix = `state/stage-jobs/${job}`;
		let request;
		try { request = JSON.parse(await readBoundFile(root, `${prefix}/request.json`)); }
		catch (error) { if (error.code === "ENOENT") continue; throw error; }
		if (request.artifactId !== previous.reviewId) continue;
		const identity = JSON.parse(await readBoundFile(root, `${prefix}/identity.json`));
		if (stageJobKey(identity) !== job || identity.stage !== "review" || identity.domain !== "long"
			|| identity.projectId !== previous.binding.projectId || identity.chapter !== previous.binding.chapter
			|| identity.inputFingerprint !== previous.fingerprint
			|| request.requestSha256 !== hash(canonicalStageJson(request.request))
			|| request.request.reviewPreparationId !== previous.preparationId) throw new Error("previous independent review request binding changed");
		let savedResult;
		try { savedResult = JSON.parse(await readBoundFile(root, `${prefix}/result.json`)); }
		catch (error) { if (error.code === "ENOENT") return null; throw error; }
		const savedResponse = JSON.parse(await readBoundFile(root, `${prefix}/response.json`));
		const result = savedResult.result;
		if (savedResult.resultSha256 !== hash(canonicalStageJson(result))
			|| result?.reviewId !== previous.reviewId || result.attemptId !== request.attemptId
			|| result.reviewPath !== `state/prose-revisions/review-${previous.reviewId}.json`
			|| result.artifactSha256 !== hash(previousText)
			|| savedResponse.attemptId !== request.attemptId
			|| savedResponse.responseSha256 !== hash(canonicalStageJson(savedResponse.response))
			|| savedResponse.response?.stopReason !== "stop") throw new Error("previous independent review result binding changed");
		const input = JSON.parse(request.request.messages[0].content[0].text);
		const preparation = JSON.parse(await readBoundFile(root, `state/prose-revisions/review-input-${previous.preparationId}.json`));
		if (preparation.fingerprint !== previous.fingerprint || canonicalStageJson(preparation.binding) !== canonicalStageJson(previous.binding)) {
			throw new Error("previous review preparation binding changed");
		}
		const raw = (savedResponse.response.content ?? []).filter(item => item.type === "text").map(item => item.text).join("\n");
		const { value } = parseNovelReviewJson(raw);
		const expanded = preparation.evidenceWire ? expandReviewEvidenceAliases(previousDraft, value, preparation.evidenceWire, {
			projectId: previous.binding.projectId, preparationId: previous.preparationId, version: previous.binding.version,
			fingerprint: previous.fingerprint, draftSha256: previous.binding.sha256,
		}) : value;
		const rendered = renderNovelReview(previousDraft, expanded, { ...input.sourceIdentity, reviewed_at: request.createdAt });
		if (rendered.reviewText !== previous.reviewText || canonicalStageJson(rendered.blockingRisks) !== canonicalStageJson(previous.blockingRisks)
			|| canonicalStageJson(rendered.advisory) !== canonicalStageJson(previous.advisory)) throw new Error("previous review no longer matches its independent model response");
		return { jobKey: job, artifactSha256: result.artifactSha256, value: expanded, mode: input.reviewScope?.mode ?? "full" };
	}
	return null;
}

/** A focused recheck is only admitted for one committed, exactly replayable
 * local patch after a completed independent full review. Full source text still
 * reaches the reviewer; missing coverage falls back, corrupt bindings throw. */
export async function prepareLongReviewScope(options, runtime, prepared, preparation) {
	if (!options.previousReviewId && !options.revisionId) return full("initial-or-unbound-review");
	if (!options.previousReviewId || !options.revisionId) return full("complete-predecessor-binding-required");
	if (!validId(options.previousReviewId) || !validId(options.revisionId)) throw new Error("invalid previous review or revision ID");
	const root = runtime.project_directory;
	const previousText = await readBoundFile(root, `state/prose-revisions/review-${options.previousReviewId}.json`);
	const previous = JSON.parse(previousText);
	if (previous.schemaVersion !== "novel-prose-review-v2" || previous.reviewId !== options.previousReviewId
		|| previous.binding?.projectId !== runtime.project_id || previous.binding.mode !== "long"
		|| previous.binding.chapter !== options.chapter || previous.fingerprint !== hash(JSON.stringify(previous.binding))) {
		throw new Error("previous review binding mismatch");
	}
	const previousDraft = await readBoundFile(root, previous.draftPath);
	if (hash(previousDraft) !== previous.binding.sha256) throw new Error("previous review draft changed");
	assertReviewEvidenceCurrent(previousDraft, previous.evidence);
	const revision = JSON.parse(await readBoundFile(root, `state/prose-revisions/${options.revisionId}.json`));
	if (revision.schemaVersion !== "novel-prose-revision-v1" || revision.revisionId !== options.revisionId
		|| revision.projectId !== runtime.project_id || revision.mode !== "long" || revision.chapter !== options.chapter
		|| typeof revision.content !== "string" || hash(revision.content) !== revision.sha256) throw new Error("recheck revision binding mismatch");
	if (revision.revisionMode !== "local") return full("scene-revision-needs-full-review");
	if (prepared.draft.version !== previous.binding.version + 1 || revision.parentDraftVersion !== previous.binding.version) {
		return full("multiple-or-unrelated-revisions-need-full-review");
	}
	// Adoption copies the reviewed draft to final without changing its bytes.
	// Accept only that exact canonical copy, and verify it before trusting the diff.
	if (revision.parentPath !== previous.draftPath) {
		const finalPath = previous.draftPath.replace(/^chapters\/drafts\//u, "chapters/final/");
		if (finalPath === previous.draftPath || revision.parentPath !== finalPath
			|| await readBoundFile(root, revision.parentPath) !== previousDraft) throw new Error("recheck parent draft copy mismatch");
	}
	if (revision.parentDraftSha256 !== previous.binding.sha256
		|| revision.version !== prepared.draft.version || revision.sha256 !== prepared.draft.sha256
		|| revision.content !== prepared.draft.text) throw new Error("recheck parent or current draft binding mismatch");
	const pointer = await readCommittedProsePointer(root, "long", options.chapter);
	if (pointer?.revisionId !== revision.revisionId || pointer.path !== prepared.draft.path
		|| pointer.version !== prepared.draft.version || pointer.sha256 !== prepared.draft.sha256) return full("revision-must-be-committed");
	if (!Array.isArray(revision.scope) || !Array.isArray(revision.patches)
		|| applyNovelRevisionPatches(previousDraft, revision.scope, revision.patches) !== prepared.draft.text) {
		throw new Error("recheck revision diff does not reproduce current draft");
	}
	if (!validId(revision.attemptId) || revision.requestPath !== `state/prose-revisions/${revision.attemptId}-request.json`) {
		throw new Error("recheck revision request binding mismatch");
	}
	const revisionRequestText = await readBoundFile(root, revision.requestPath);
	if (hash(revisionRequestText) !== revision.requestSha256) throw new Error("recheck revision request hash mismatch");
	const revisionInput = JSON.parse(JSON.parse(revisionRequestText).request.messages[0].content[0].text);
	if (canonicalStageJson(revisionInput.scope) !== canonicalStageJson(revision.scope) || revisionInput.instruction !== revision.userInstruction) {
		throw new Error("recheck revision scope changed");
	}
	const same = (left, right) => canonicalStageJson(left) === canonicalStageJson(right);
	if (!same(previous.binding.inputs, preparation.binding.inputs) || !same(previous.binding.profile, preparation.binding.profile)
		|| previous.binding.isFinal !== preparation.binding.isFinal
		|| !same(previous.reviewResources, preparation.reviewResources) || !same(previous.endingBindings, preparation.endingBindings)) {
		return full("upstream-policy-or-ending-context-changed");
	}
	const independent = await independentPriorReview(root, previous, previousText, previousDraft);
	if (!independent) return full("previous-review-has-no-completed-independent-job");
	if (independent.mode !== "full") return full("previous-review-was-already-targeted");
	const value = independent.value;
	if (value.status !== "changes_required" || value.blockingRisks.length || !value.issues.length
		|| value.issues.some(issue => issue.route_to !== "reviser")) return full("previous-findings-need-full-review");
	return { mode: "targeted-recheck", previousReviewId: previous.reviewId, revisionId: revision.revisionId,
		previousReviewJobKey: independent.jobKey, previousReviewSha256: independent.artifactSha256,
		previousDraftSha256: previous.binding.sha256, currentDraftSha256: prepared.draft.sha256,
		previousIssueIds: value.issues.map(issue => issue.issue_id),
		previousIssues: value.issues.map(({ evidenceIds, ...issue }) => ({ ...issue,
			evidence: evidenceIds.map(id => previous.evidence.find(row => row.evidenceId === id)?.text) })),
		previousAdvisory: value.advisory,
		changes: revision.patches.map(patch => {
			const span = revision.scope.find(item => item.spanId === patch.spanId);
			return { spanId: patch.spanId, before: patch.expectedText, after: patch.replacement,
				contextBefore: span.contextBefore, contextAfter: span.contextAfter };
		}),
		coverage: "同一已审父稿的一次已提交local补丁；程序已逐字回放全部补丁，证明范围外正文不变；完整当前正文和全部事实继续提供。" };
}

/** Explicitly account for every original issue. This checks coverage and
 * evidence bindings, never supplies a semantic verdict on the model's behalf. */
export function validateLongReviewRecheck(value, scope, prepared) {
	if (scope.mode !== "targeted-recheck") return null;
	const recheck = value.recheck;
	if (!recheck || recheck.previousReviewId !== scope.previousReviewId || recheck.revisionId !== scope.revisionId
		|| !Array.isArray(recheck.items) || recheck.items.length !== scope.previousIssueIds.length) throw new Error("recheck must account for every previous issue");
	const seen = new Set(), currentIssues = new Set((value.issues ?? []).map(issue => issue.issue_id));
	const allowed = prepared.evidenceWire?.aliases ?? Object.fromEntries(prepared.evidenceIndex.lines.map(row => [row.evidenceId, row]));
	for (const item of recheck.items) {
		if (!scope.previousIssueIds.includes(item?.issueId) || seen.has(item.issueId) || !["resolved", "unresolved"].includes(item.status)
			|| !Array.isArray(item.evidenceIds) || !item.evidenceIds.length || item.evidenceIds.length > 20
			|| new Set(item.evidenceIds).size !== item.evidenceIds.length || item.evidenceIds.some(id => !Object.hasOwn(allowed, id))) {
			throw new Error("invalid recheck issue or current evidence");
		}
		seen.add(item.issueId);
		if (item.status === "unresolved" && (!currentIssues.has(item.issueId) || value.status === "pass")
			|| item.status === "resolved" && currentIssues.has(item.issueId)) throw new Error("contradictory recheck issue resolution");
	}
	return { schemaVersion: "long-review-recheck-v1", previousReviewId: scope.previousReviewId, revisionId: scope.revisionId,
		previousReviewJobKey: scope.previousReviewJobKey, previousReviewSha256: scope.previousReviewSha256,
		previousDraftSha256: scope.previousDraftSha256, currentDraftSha256: scope.currentDraftSha256,
		items: recheck.items.map(item => ({ ...item, evidenceIds: item.evidenceIds.map(id => allowed[id].evidenceId) })) };
}
