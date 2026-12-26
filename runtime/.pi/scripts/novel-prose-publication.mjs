import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { writeAtomic } from "../extensions/novel-project.ts";
import { snapshotNovelProseRevision } from "./novel-prose-revision.mjs";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { assertReviewEvidenceCurrent, reviewEvidenceForDraft, buildReviewEvidenceAliases, buildReviewEvidenceIndex } from "./novel-prose-review-evidence.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { withNovelProseProfileLock } from "./novel-prose-profile.mjs";
import { proseFacts, readConfirmedLongChapter } from "./novel-prose-runtime.mjs";
import { projectLongProseInputs } from "./long-prose-context.mjs";
import { projectLongFusionEditorPolicy } from "./long-fusion-skill-policy.mjs";
import { projectShortProseInputs } from "./short-prose-context.mjs";
import { assertNovelProseBatchChapter, assertNovelProseBatchDelivery } from "./novel-prose-batch.mjs";
import { readShortReviewPolicies, shortReviewResourcesMatch } from "./short-editor-context.mjs";
import { assertShortReviewJob, SHORT_EDITOR_CONTRACT, validateShortReviewResult } from "./short-review-contract.mjs";
import { SHORT_READER_REVIEW_POLICY } from "./short-correction-policy.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const id = (value) => /^[a-f0-9-]{36}$/u.test(value ?? "");
async function safe(root, file) {
  const target = await realpath(resolve(root, file));
  const rel = relative(await realpath(root), target);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("publication path escapes project");
  return target;
}
async function immutable(root, file, text) {
  await mkdir(dirname(resolve(root, file)), { recursive: true });
  await safe(root, dirname(resolve(root, file)));
  try { await writeFile(resolve(root, file), text, { flag: "wx", mode: 0o600 }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (await readFile(await safe(root, file), "utf8") !== text) throw new Error("publication artifact already exists with different content");
  }
}
async function current(options) {
  const value = await snapshotNovelProseRevision(options);
  const inputs = value.upstream.inputs.map(({ content, ...item }) => item);
  const binding = { projectId: value.draft.runtime.project_id, mode: value.draft.runtime.story_mode,
    chapter: options.chapter, isFinal: options.isFinal, version: value.draft.draftVersion, sha256: value.draft.sha256,
    inputs, profile: value.profile,
    ...(value.shortLearning ? { shortLearningReceipt: value.shortLearning.receipt } : {}) };
  return { ...value, binding, fingerprint: hash(JSON.stringify(binding)) };
}

async function longReviewContext(options, snapshot) {
  const reviewResources = [];
  const policies = [];
  const longFusion = snapshot.draft.runtime.long_configuration?.profile === "short-craft-v1";
  for (const path of [".pi/skills/novel-editor/SKILL.md", "prose-writing-core.md", ...(longFusion ? ["novel-domains/long-form/prompts/planning-policy-long-v2.md"] : [])]) {
    const content = await readFile(await safe(options.workspaceRoot, path), "utf8");
    reviewResources.push({ path, sha256: hash(content) });
    const selected = path === "prose-writing-core.md"
      ? /^## 十六、ANTI-AI与高频俗套边界\r?\n[\s\S]*?(?=^## |$(?![\s\S]))/mu.exec(content)?.[0]
      : path.endsWith("planning-policy-long-v2.md") ? /^## 正文、审稿与修订\r?\n[\s\S]*/mu.exec(content)?.[0]
      : longFusion ? projectLongFusionEditorPolicy(content) : content;
    if (!selected?.trim()) throw new Error(`required long review policy is missing: ${path}`);
    policies.push(selected);
  }
  const recentEndings = [];
  for (let chapter = Math.max(1, options.chapter - 4); chapter < options.chapter; chapter++) {
    const draft = await readConfirmedLongChapter(snapshot.draft.runtime.project_directory, chapter);
    recentEndings.push({ chapter, path: draft.path, sha256: draft.sha256, excerpt: [...draft.content].slice(-1200).join("") });
  }
  return { reviewResources, recentEndings, policy: policies.join("\n\n"),
    profileSource: snapshot.upstream.inputs.find(item => item.role === "story_brief")?.path };
}

async function assertReviewContextCurrent(options, snapshot, prepared) {
  if (snapshot.binding.mode === "short") {
    const policies = await readShortReviewPolicies(options);
    if (!shortReviewResourcesMatch(prepared.reviewResources, policies)) throw new Error("short review resources changed; prepare review again");
    return;
  }
  if (snapshot.binding.mode !== "long") return;
  const context = await longReviewContext(options, snapshot);
  if (JSON.stringify(context.reviewResources) !== JSON.stringify(prepared.reviewResources)
    || JSON.stringify(context.recentEndings.map(({ excerpt, ...item }) => item)) !== JSON.stringify(prepared.endingBindings)) throw new Error("long review resources or preceding endings changed; prepare review again");
}

function assertFusionReviewVerdict(review) {
  const text = review.reviewText ?? "";
  const statusSection = /^## Review Status[ \t]*\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/mu.exec(text)?.[1] ?? "";
  const textStatus = /^- status:[ \t]*(pass|changes_required|blocked)[ \t]*\r?$/mu.exec(statusSection)?.[1];
  const declared = [review.reviewStatus, textStatus].filter(value => value !== null && value !== undefined);
  if (new Set(declared).size > 1) throw new Error("contradictory long review statuses");
  const status = declared[0] ?? null;
  if (status === "pass") {
    const axis = /^## ANTI-AI \/ VOICE SPECIFICITY[ \t]*\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/mu.exec(text)?.[1] ?? "";
    const issues = /^## Confirmed Issues[ \t]*\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/mu.exec(text)?.[1] ?? "";
    const nextRoute = /^- next_route:[ \t]*([^\r\n]+?)[ \t]*\r?$/mu.exec(statusSection)?.[1];
    if ((nextRoute && nextRoute !== "none") || /^- status:[ \t]*blocked[ \t]*\r?$/mu.test(axis)
      || /^### ISSUE-\d+[ \t]*\r?$/mu.test(issues) || review.blockingRisks?.length) {
      throw new Error("contradictory long review: pass with unresolved findings");
    }
  }
  return status;
}

/** The existing editor receives the complete new draft and current facts, not just a patch. */
export async function prepareNovelProseReview(options) {
  const snapshot = await current(options);
  const longFusion = snapshot.draft.runtime.long_configuration?.profile === "short-craft-v1";
  const longReview = snapshot.binding.mode === "long" ? await longReviewContext(options, snapshot) : null;
  const shortPolicies = snapshot.binding.mode === "short" ? await readShortReviewPolicies(options) : null;
  const preparationId = options.preparationId ?? randomUUID();
  if (!id(preparationId)) throw new Error("invalid review preparation ID");
	const evidenceIndex = longReview ? buildReviewEvidenceIndex(snapshot.draft.text) : null;
	let existing;
	try { existing = JSON.parse(await readFile(await safe(snapshot.draft.runtime.project_directory, `state/prose-revisions/review-input-${preparationId}.json`), "utf8")); }
	catch (error) { if (error.code !== "ENOENT") throw error; }
	const aliasEnabled = snapshot.draft.runtime.long_configuration?.profile === "short-craft-v1" && (!existing || existing.evidenceWire?.schemaVersion === "long-review-wire-v3");
	const compatibleShortResources = shortPolicies && existing?.fingerprint === snapshot.fingerprint && shortReviewResourcesMatch(existing.reviewResources, shortPolicies)
		? existing.reviewResources : shortPolicies?.map(({ content, ...binding }) => binding);
	const evidenceWire = aliasEnabled ? { schemaVersion: "long-review-wire-v3", binding: { projectId: snapshot.binding.projectId, preparationId,
		version: snapshot.binding.version, fingerprint: snapshot.fingerprint, draftSha256: snapshot.draft.sha256 }, aliases: buildReviewEvidenceAliases(evidenceIndex) } : null;
	await immutable(snapshot.draft.runtime.project_directory, `state/prose-revisions/review-input-${preparationId}.json`, JSON.stringify({
    schemaVersion: "novel-prose-review-input-v1", preparationId, binding: snapshot.binding, fingerprint: snapshot.fingerprint,
		...(shortPolicies ? { shortEditorContract: SHORT_EDITOR_CONTRACT, reviewResources: compatibleShortResources } : {}),
		...(evidenceWire ? { evidenceWire } : {}),
    ...(longReview ? { reviewResources: longReview.reviewResources, endingBindings: longReview.recentEndings.map(({ excerpt, ...item }) => item) } : {}),
  }));
  return { preparationId, draft: { path: snapshot.draft.path, text: snapshot.draft.text, version: snapshot.draft.draftVersion, sha256: snapshot.draft.sha256 },
    ...(snapshot.shortLearning ? { expressionLearning: { text: snapshot.shortLearning.modelText,
      receipt: snapshot.shortLearning.receipt,
      usage: "按当前人物和章纲检查正文怎样使用了这些表达参照；未采用的写法不是缺陷。指出具体语言、接话或兑现哪里不成立，不要求照搬示范结构。" } } : {}),
    facts: snapshot.binding.mode === "short" ? projectShortProseInputs(snapshot.upstream.inputs, options.chapter, { includePlanningOriginals: true })
      : snapshot.draft.runtime.long_configuration?.profile === "short-craft-v1"
      ? projectLongProseInputs(snapshot.upstream.inputs, options.chapter) : proseFacts(snapshot.upstream.inputs, []),
		...(longReview ? { evidenceIndex, ...(evidenceWire ? { evidenceWire } : {}) } : {}),
    ...(longReview ? { reviewResources: longReview.reviewResources, recentEndings: longReview.recentEndings, profileSource: longReview.profileSource } : {}),
    policy: (shortPolicies ? SHORT_READER_REVIEW_POLICY : "复用当前域编辑职责，复核完整新稿的事实、连续性、用户硬约束与来源风险。审美意见只作 advisory，不设分数、动作或节拍门槛。")
      + (longReview ? `${longFusion ? "\n每章完成 ANTI-AI / VOICE SPECIFICITY；pass也有具体读者效果与证据依据。证据表示遵守本请求outputContract，代码从绑定原文展开，不让模型重抄原句或哈希。文学建议不能因无完整性风险而隐去。" : "\n每章必须完成 ANTI-AI / VOICE SPECIFICITY 检查。报告该标题下的 status、findings 和 evidence；findings 可在同一行给出，也可在下一行起用一个或多个“ - ...”项目列出具体发现，但不能留空。每个 evidence 只能写当前正文中的一条连续单行原文，不得拼接多句、跨行、改写、省略或压缩换行，不套引号。pass 也说明具体依据。结合相邻结尾判断重复，人物立场不同不能直接证明声音不同。"}\n${longReview.policy}` : "") };
}

export async function recordNovelProseReview(options) {
  if (!id(options.preparationId)) throw new Error("invalid review preparation ID");
  const runtime = resolveNovelRuntime(options), root = runtime.project_directory;
  const prepared = JSON.parse(await readFile(await safe(root, `state/prose-revisions/review-input-${options.preparationId}.json`), "utf8"));
  if (prepared.schemaVersion !== "novel-prose-review-input-v1" || prepared.binding.projectId !== runtime.project_id) throw new Error("review project binding mismatch");
  const snapshot = await current({ ...options, chapter: prepared.binding.chapter, isFinal: prepared.binding.isFinal });
  if (snapshot.fingerprint !== prepared.fingerprint) throw new Error("review source or upstream changed");
  let shortEditor = null;
  if (runtime.story_mode === "short") {
    await assertReviewContextCurrent(options, snapshot, prepared);
    const verdict = validateShortReviewResult(options, snapshot.draft.text);
    const provenance = await assertShortReviewJob(root, prepared, options);
    shortEditor = { ...verdict, independentEditor: provenance, shortEditorContract: SHORT_EDITOR_CONTRACT, reviewResources: prepared.reviewResources };
  }
  let reviewEvidence = [];
  if (runtime.story_mode === "long") {
    await assertReviewContextCurrent({ ...options, chapter: prepared.binding.chapter }, snapshot, prepared);
    const axis = /^## ANTI-AI \/ VOICE SPECIFICITY\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/mu.exec(options.reviewText ?? "")?.[1];
    const findings = /^- findings:[ \t]*([^\r\n]*)(?:\r?\n((?:[ \t]+-[ \t]+[^\r\n]*(?:\r?\n|$))*))?/mu.exec(axis ?? "");
    const hasFindings = Boolean(findings?.[1]?.trim())
      || (findings?.[2]?.split(/\r?\n/u) ?? []).some(line => /^[ \t]+-[ \t]+\S/u.test(line));
    if (!axis || !/^- status:[ \t]*(?:pass|issues_found|blocked)[ \t]*\r?$/mu.test(axis)
      || !hasFindings) throw new Error("long review requires the ANTI-AI axis with status and concrete findings");
    const axisLines = axis.split(/\r?\n/u);
    const evidenceRows = axisLines.flatMap((line, index) => {
      const match = /^- evidence:[ \t]*(.*)$/u.exec(line);
      return match ? [{ text: match[1].trim(), nextLine: axisLines[index + 1]?.trim() ?? "" }] : [];
    });
    const draftLines = snapshot.draft.text.split(/\r?\n/u);
    if (!evidenceRows.length || evidenceRows.some(({ text, nextLine }) => !text
      || (nextLine && !/^- [a-z_][a-z_-]*:/u.test(nextLine))
      || !draftLines.some(line => line.includes(text)))) {
      throw new Error("long review evidence must quote one contiguous line from the current draft exactly");
    }
    reviewEvidence = options.evidence ?? reviewEvidenceForDraft(snapshot.draft.text, evidenceRows.map(({ text }) => text));
    assertReviewEvidenceCurrent(snapshot.draft.text, reviewEvidence);
  }
  if (typeof options.reviewText !== "string" || !options.reviewText.trim() || options.reviewText.length > 40000
    || !Array.isArray(options.blockingRisks) || options.blockingRisks.length > 50
    || !Array.isArray(options.advisory) || options.advisory.length > 50 || options.advisory.some(item => typeof item !== "string" || !item.trim() || item.length > 2000)) throw new Error("invalid full review result");
  const explicitReviewStatus = runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1"
    ? options.reviewStatus ?? null : null;
  if (runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1"
    && explicitReviewStatus !== null && !["pass", "changes_required", "blocked"].includes(explicitReviewStatus)) throw new Error("invalid long review status");
  const risks = options.blockingRisks.map(item => {
    if (!item || !["source", "continuity", "user-constraint", "copying"].includes(item.kind)
      || typeof item.description !== "string" || !item.description.trim() || item.description.length > 4000
      || typeof item.evidence !== "string" || !item.evidence.trim() || item.evidence.length > 4000) throw new Error("invalid integrity risk; literary findings belong in advisory");
    return { kind: item.kind, description: item.description, evidence: item.evidence };
  });
  const fusion = runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1";
  const effectiveStatus = fusion ? assertFusionReviewVerdict({ ...options, reviewStatus: explicitReviewStatus, blockingRisks: risks }) : null;
  const reviewId = options.reviewId ?? randomUUID();
  if (!id(reviewId)) throw new Error("invalid review ID");
  const review = { schemaVersion: runtime.story_mode === "long" ? "novel-prose-review-v2" : "novel-prose-review-v1", reviewId, preparationId: options.preparationId,
    binding: snapshot.binding, fingerprint: snapshot.fingerprint, draftPath: snapshot.draft.path, reviewText: options.reviewText,
    ...(shortEditor ?? {}),
    ...(explicitReviewStatus !== null ? { reviewStatus: explicitReviewStatus } : {}),
    ...(runtime.story_mode === "long" ? { reviewResources: prepared.reviewResources, endingBindings: prepared.endingBindings } : {}),
    ...(runtime.story_mode === "long" ? { evidence: reviewEvidence } : {}),
    blockingRisks: risks, advisory: options.advisory, createdAt: options.createdAt ?? new Date().toISOString() };
  await immutable(root, `state/prose-revisions/review-${reviewId}.json`, JSON.stringify(review));
  return { reviewId, reviewPath: `state/prose-revisions/review-${reviewId}.json`, artifactSha256: hash(JSON.stringify(review)), version: review.binding.version, sha256: review.binding.sha256,
    ...(shortEditor ? { reviewStatus: shortEditor.reviewStatus, revisionRequests: shortEditor.revisionRequests, antiAi: shortEditor.antiAi } : {}),
    readyForUserConfirmation: risks.length === 0 && (!fusion || effectiveStatus === "pass") && (!shortEditor || shortEditor.reviewStatus === "pass") };
}
async function readReview(options) {
  if (!id(options.reviewId)) throw new Error("invalid review ID");
  const runtime = resolveNovelRuntime(options);
  if (!runtime.runtime_ready) throw new Error("novel publication runtime is not ready");
  const path = `state/prose-revisions/review-${options.reviewId}.json`;
  const text = await readFile(await safe(runtime.project_directory, path), "utf8");
  const review = JSON.parse(text);
  if (![
    "novel-prose-review-v1", "novel-prose-review-v2",
  ].includes(review.schemaVersion) || review.reviewId !== options.reviewId
    || review.binding.projectId !== runtime.project_id || review.binding.mode !== runtime.story_mode
    || review.fingerprint !== hash(JSON.stringify(review.binding))) throw new Error("invalid review binding");
  if (review.schemaVersion === "novel-prose-review-v2") {
    // Validate against the bound artifact, independent of later continuity or drafts.
    const boundText = review.draftPath
      ? await readFile(await safe(runtime.project_directory, review.draftPath), "utf8")
      : (await readCommittedProsePointer(runtime.project_directory, runtime.story_mode, review.binding.chapter))?.text;
    if (typeof boundText !== "string" || hash(boundText) !== review.binding.sha256) throw new Error("review evidence draft hash changed");
    assertReviewEvidenceCurrent(boundText, review.evidence);
  }
  if (runtime.story_mode === "short" && review.shortEditorContract === SHORT_EDITOR_CONTRACT) {
    const prepared = await safe(runtime.project_directory, `state/prose-revisions/review-input-${review.preparationId}.json`);
    const boundText = await readFile(await safe(runtime.project_directory, review.draftPath), "utf8");
    if (hash(boundText) !== review.binding.sha256) throw new Error("short review evidence draft hash changed");
    validateShortReviewResult(review, boundText);
    const input = JSON.parse(await readFile(prepared, "utf8"));
    if (input.fingerprint !== review.fingerprint) throw new Error("short review preparation binding changed");
    const provenance = await assertShortReviewJob(runtime.project_directory, input, review);
    if (JSON.stringify(provenance) !== JSON.stringify(review.independentEditor)) throw new Error("short Editor response binding changed");
  }
  return { runtime, review, path, sha256: hash(text) };
}
export async function confirmNovelProseReview(options, confirm, beforeCommit) {
  options.signal?.throwIfAborted();
  const loaded = await readReview(options), { review, runtime } = loaded;
  const root = runtime.project_directory;
  const pointer = await readCommittedProsePointer(root, runtime.story_mode, review.binding.chapter);
  if (pointer?.acceptedReviewId === review.reviewId && pointer.version === review.binding.version && pointer.sha256 === review.binding.sha256
    && pointer.reviewSha256 === loaded.sha256) {
    if (runtime.story_mode === "short") {
      const input = { ...options, chapter: review.binding.chapter, isFinal: review.binding.isFinal };
      const snapshot = await current(input);
      if (snapshot.fingerprint !== review.fingerprint) throw new Error("accepted short review sources changed");
      await assertReviewContextCurrent(input, snapshot, review);
    }
    return { accepted: true, version: pointer.version, path: pointer.path, idempotent: true };
  }
  if (runtime.story_mode === "short" && review.shortEditorContract !== SHORT_EDITOR_CONTRACT) throw new Error("current short draft needs independent run_short_prose_review before adoption");
  const input = { ...options, chapter: review.binding.chapter, isFinal: review.binding.isFinal };
  const approvalInput = await current(input);
  if (approvalInput.fingerprint !== review.fingerprint) throw new Error("review draft or upstream changed");
  await assertReviewContextCurrent(input, approvalInput, review);
  const textStatus = /^## Review Status[ \t]*\r?\n- status:[ \t]*(pass|changes_required|blocked)[ \t]*$/mu.exec(review.reviewText ?? "")?.[1] ?? null;
  const declaredStatuses = [review.reviewStatus, textStatus].filter(status => status !== undefined && status !== null);
  const blockingStatus = declaredStatuses.find(status => status !== "pass") ?? null;
  if (runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1") assertFusionReviewVerdict(review);
  if (runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1"
    && blockingStatus !== null) throw new Error(`long review status ${blockingStatus} blocks publication`);
  if (!Array.isArray(review.blockingRisks) || review.blockingRisks.length) throw new Error("unresolved integrity risks block publication, not literary advice");
  if (runtime.story_mode === "short" && review.reviewStatus !== "pass") throw new Error(`short review status ${review.reviewStatus} requires revision or resolution before publication`);
  const manifest = JSON.parse(await readFile(await safe(root, "project.json"), "utf8"));
  const batchApproval = await assertNovelProseBatchChapter({ ...input, allowDelivered: true });
  const autoConfirmation = runtime.story_mode === "long"
    && runtime.long_configuration?.profile === "short-craft-v1"
    && manifest.prose_confirmation_mode === "auto";
  if (autoConfirmation && !declaredStatuses.includes("pass")) throw new Error("automatic confirmation requires explicit overall pass");
  if (!autoConfirmation && !batchApproval
    && await confirm({ chapter: review.binding.chapter, version: review.binding.version, text: approvalInput.draft.text, reviewText: review.reviewText, advisory: review.advisory }) !== true) return { accepted: false };
  return withNovelProseProfileLock(root, async () => {
    options.signal?.throwIfAborted();
    if ((await readReview(options)).sha256 !== loaded.sha256) throw new Error("review changed during user confirmation");
    const snapshot = await current(input);
    if (snapshot.fingerprint !== review.fingerprint) throw new Error("review draft or upstream changed during confirmation");
    await assertReviewContextCurrent(input, snapshot, review);
    if (beforeCommit) await beforeCommit();
    options.signal?.throwIfAborted();
    if ((await current(input)).fingerprint !== review.fingerprint) throw new Error("review source changed before publication");
    await assertReviewContextCurrent(input, snapshot, review);
    const commitManifest = JSON.parse(await readFile(await safe(root, "project.json"), "utf8"));
    const commitAutoConfirmation = runtime.story_mode === "long"
      && runtime.long_configuration?.profile === "short-craft-v1"
      && commitManifest.prose_confirmation_mode === "auto";
    if (autoConfirmation !== commitAutoConfirmation) throw new Error("prose confirmation mode changed; confirm again");
    if (JSON.stringify(await assertNovelProseBatchChapter({ ...input, allowDelivered: true })) !== JSON.stringify(batchApproval)) throw new Error("batch authorization changed during chapter adoption");
    let manifest = commitManifest;
    // Seed the old complete pointer before staging a first managed final, so legacy readers cannot see an orphan.
    manifest.prose_chapters ??= {};
    if (!manifest.prose_chapters[String(review.binding.chapter)]) {
      manifest.prose_chapters[String(review.binding.chapter)] = { version: snapshot.draft.draftVersion,
        path: snapshot.draft.path, sha256: snapshot.draft.sha256, reviewStatus: "invalidated", exportStatus: "requires-full-review" };
      await writeAtomic(resolve(root, "project.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const finalPath = runtime.story_mode === "long" ? `chapters/final/chapter-${String(review.binding.chapter).padStart(4, "0")}-v${String(review.binding.version).padStart(2, "0")}.md` : snapshot.draft.path;
    await immutable(root, finalPath, snapshot.draft.text);
    const acceptedAt = new Date().toISOString();
    await immutable(root, `state/prose-revisions/accept-${review.reviewId}.json`, JSON.stringify({ reviewId: review.reviewId, reviewSha256: loaded.sha256, binding: review.binding, finalPath,
      ...(batchApproval ? { batchApproval, confirmationBasis: "batch-start-authorization", humanReviewedGeneratedProse: false } : {}) }));
    options.signal?.throwIfAborted();
    if ((await current(input)).fingerprint !== review.fingerprint) throw new Error("review source changed before publication");
    await assertReviewContextCurrent(input, snapshot, review);
    manifest = JSON.parse(await readFile(await safe(root, "project.json"), "utf8"));
    if (runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1"
      && autoConfirmation !== (manifest.prose_confirmation_mode === "auto")) throw new Error("prose confirmation mode changed before publication");
    options.signal?.throwIfAborted();
    manifest.prose_chapters ??= {};
    manifest.prose_chapters[String(review.binding.chapter)] = { ...manifest.prose_chapters[String(review.binding.chapter)],
      version: review.binding.version, path: finalPath, sha256: review.binding.sha256, isFinal: review.binding.isFinal,
      reviewStatus: "reviewed", exportStatus: "accepted", acceptedReviewId: review.reviewId,
      reviewPath: loaded.path, reviewSha256: loaded.sha256, acceptedAt,
      ...(batchApproval ? { proseBatchId: batchApproval.batchId, batchBindingSha256: batchApproval.bindingSha256,
        confirmationBasis: "batch-start-authorization", humanReviewedGeneratedProse: false }
        : { proseBatchId: undefined, batchBindingSha256: undefined, confirmationBasis: undefined, humanReviewedGeneratedProse: undefined }) };
    manifest.updated_at = acceptedAt;
    await writeAtomic(resolve(root, "project.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    return { accepted: true, version: review.binding.version, path: finalPath, sha256: review.binding.sha256,
      ...(batchApproval ? { batchId: batchApproval.batchId, confirmationBasis: "batch-start-authorization", humanReviewedGeneratedProse: false,
        continueWithinBatch: review.binding.chapter < batchApproval.chapterEnd, batchComplete: review.binding.chapter === batchApproval.chapterEnd } : {}) };
  });
}

async function collectReviewedNovelProse(options, runtime, manifest, requireDelivery) {
    const root = runtime.project_directory;
    const numbers = options.chapters ?? Object.keys(manifest.prose_chapters ?? {}).map(Number);
    if (!Array.isArray(numbers) || !numbers.length || numbers.length > 1000 || numbers.some(value => !Number.isSafeInteger(value) || value < 1)
      || new Set(numbers).size !== numbers.length) throw new Error("invalid export chapter selection");
    const chapters = [], texts = [];
    for (const chapter of [...numbers].sort((a, b) => a - b)) {
      const pointer = await readCommittedProsePointer(root, runtime.story_mode, chapter);
      if (!pointer || pointer.exportStatus !== "accepted" || pointer.reviewStatus !== "reviewed") throw new Error("current chapter requires full review and user confirmation");
      if (requireDelivery) await assertNovelProseBatchDelivery(root, pointer, chapter);
      const loaded = await readReview({ ...options, reviewId: pointer.acceptedReviewId });
      if (loaded.sha256 !== pointer.reviewSha256 || loaded.review.binding.version !== pointer.version || loaded.review.binding.sha256 !== pointer.sha256) throw new Error("accepted review binding changed");
      const live = await current({ ...options, chapter, isFinal: loaded.review.binding.isFinal });
      // Continuity/state legitimately advances in later chapters; fixed story/outline edits do not.
      const advancingRoles = ["story_state", "continuity", "confirmed_facts", ...(runtime.story_mode === "long" ? ["previous_chapter"] : []),
        ...(runtime.long_configuration?.profile === "short-craft-v1" ? ["next_chapter_outline", "next_chapter_plan"] : [])];
      const fixed = inputs => inputs.filter(item => !advancingRoles.includes(item.role));
      if (JSON.stringify(fixed(live.binding.inputs)) !== JSON.stringify(fixed(loaded.review.binding.inputs))) throw new Error("accepted review upstream changed");
      if (!requireDelivery && runtime.story_mode === "long") {
        if (JSON.stringify(live.binding.profile) !== JSON.stringify(loaded.review.binding.profile)) throw new Error("accepted prose profile changed");
        await assertReviewContextCurrent({ ...options, chapter }, live, loaded.review);
        if (runtime.long_configuration?.profile === "short-craft-v1" && assertFusionReviewVerdict(loaded.review) !== "pass") throw new Error("long delivery requires an explicit unresolved-issue-free review pass");
      }
      chapters.push({ chapter, version: pointer.version, sha256: pointer.sha256, reviewId: pointer.acceptedReviewId });
      texts.push(pointer.text);
    }
    return { chapters, texts };
}

/** Run the same fixed-source checks as export before committing batch delivery. */
export async function assertLongProseBatchDeliveryCurrent(options) {
  const runtime = resolveNovelRuntime(options);
  if (runtime.story_mode !== "long") throw new Error("long batch delivery validation requires a long project");
  const manifest = JSON.parse(await readFile(await safe(runtime.project_directory, "project.json"), "utf8"));
  await collectReviewedNovelProse(options, runtime, manifest, false);
}

export async function exportReviewedNovelProse(options) {
  const runtime = resolveNovelRuntime(options), root = runtime.project_directory;
  return withNovelProseProfileLock(root, async () => {
    const manifest = JSON.parse(await readFile(await safe(root, "project.json"), "utf8"));
    const { chapters, texts } = await collectReviewedNovelProse(options, runtime, manifest, true);
    const text = texts.join("\n\n");
    const previous = manifest.prose_export;
    if (previous && JSON.stringify(previous.chapters) === JSON.stringify(chapters)) {
      if (previous.schemaVersion !== "novel-prose-export-v1" || !/^exports\/full-text-[a-f0-9-]{36}\.md$/u.test(previous.path)
        || previous.sha256 !== hash(text) || await readFile(await safe(root, previous.path), "utf8") !== text) throw new Error("existing prose export binding changed");
      return { ...previous, idempotent: true };
    }
    const exportId = randomUUID();
    const path = `exports/full-text-${exportId}.md`;
    const complete = chapters.every((item, index) => item.chapter === index + 1)
      && manifest.prose_chapters[String(chapters.at(-1).chapter)].isFinal === true
      && chapters.length === Object.keys(manifest.prose_chapters).length;
    const record = { schemaVersion: "novel-prose-export-v1", projectId: runtime.project_id, mode: runtime.story_mode, exportId, path, sha256: hash(text), chapters,
      scope: complete ? "all-chapters" : "selected-chapters", createdAt: new Date().toISOString() };
    await immutable(root, path, text);
    await immutable(root, `exports/full-text-${exportId}.json`, JSON.stringify(record));
    manifest.prose_export = record;
    await writeAtomic(resolve(root, "project.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    return record;
  });
}
