import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { writeAtomic } from "../extensions/novel-project.ts";
import { assertNovelResourceAllowed, resolveNovelRuntime } from "./novel-domain-router.mjs";
import { runNovelWorkflowHelper } from "./novel-workflow-helpers.mjs";
import { inspectStoryBriefProfiles } from "./character-profile-contract.mjs";
import { projectLongFusionSkill } from "./long-fusion-skill-policy.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { withNovelProseProfileLock } from "./novel-prose-profile.mjs";
import { reconcileLongContinuityState } from "./long-continuity-reconciliation.mjs";
import { canonicalStageJson } from "./novel-stage-job.mjs";
import { readApprovedLongChapterOutline } from "./long-chapter-plan-contract.mjs";
import { checkLongForeshadowChanges } from "./long-foreshadow-continuity.mjs";
import { checkLongContinuityStateReview, longContinuityReviewQueue } from "./long-continuity-tracking.mjs";
import { indexLongContinuityEvidence, resolveLongContinuityEvidence } from "./long-continuity-evidence.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const ledgerPath = "state/continuity.md";
const receiptPattern = /^<!-- long-continuity-receipt: (state\/stage-jobs\/continuity\/[a-f0-9]{64}\.json) -->\n/u;
const sections = ["当前人物状态", "关系状态与互动边界", "资源与重要损失", "已发生的重要事件", "信息状态", "当前未解决剧情线", "活跃伏笔", "已推进或已回收伏笔", "下一章必须承接", "待分类事实"];
const scalar = value => value === null || ["string", "number", "boolean"].includes(typeof value);

function historicalContinuityValue(state, factId, status) {
  const prior = ["forgotten", "revoked"].includes(status)
    ? state.history.findLast(entry => entry.factId === factId && ["forget", "revoke"].includes(entry.operation) && entry.after?.status === status)?.before : null;
  return prior?.status === "active" ? { historicalValue: prior.value, historicalValueIsCurrent: false } : {};
}

async function readBound(root, path) {
  const target = await realpath(resolve(root, path));
  const rel = relative(root, target);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("continuity source escapes project");
  return readFile(target, "utf8");
}

async function acceptedSource(root, projectId, chapter, archived) {
  let pointer;
  if (archived) {
    if (archived.chapter !== chapter || !Number.isSafeInteger(archived.version) || archived.version < 1
      || archived.path !== `chapters/final/chapter-${String(chapter).padStart(4, "0")}-v${String(archived.version).padStart(2, "0")}.md`) throw new Error("historical continuity source binding invalid");
    const content = await readBound(root, archived.path);
    if (hash(content) !== archived.sha256) throw new Error("historical continuity source hash changed");
    pointer = { ...archived, text: content, exportStatus: "accepted", reviewStatus: "reviewed", acceptedReviewId: archived.reviewId,
      reviewPath: `state/prose-revisions/review-${archived.reviewId}.json` };
  } else pointer = await readCommittedProsePointer(root, "long", chapter);
  if (!pointer || pointer.exportStatus !== "accepted" || pointer.reviewStatus !== "reviewed"
    || !pointer.path.startsWith("chapters/final/") || !/^[a-f0-9-]{36}$/u.test(pointer.acceptedReviewId ?? "")) throw new Error("continuity requires accepted prose");
  const reviewPath = `state/prose-revisions/review-${pointer.acceptedReviewId}.json`;
  const text = await readBound(root, reviewPath);
  const review = JSON.parse(text);
  const acceptance = JSON.parse(await readBound(root, `state/prose-revisions/accept-${pointer.acceptedReviewId}.json`));
  if (pointer.reviewPath !== reviewPath || hash(text) !== pointer.reviewSha256
    || review.reviewId !== pointer.acceptedReviewId || review.binding?.projectId !== projectId || review.binding?.mode !== "long"
    || review.binding?.chapter !== chapter || review.binding?.version !== pointer.version || review.binding?.sha256 !== pointer.sha256
    || review.fingerprint !== hash(JSON.stringify(review.binding))
    || !Array.isArray(review.blockingRisks) || review.blockingRisks.length
    || !/^## Review Status\s*\n- status: pass\s*$/mu.test(review.reviewText ?? "")
    || acceptance.reviewId !== review.reviewId || acceptance.reviewSha256 !== pointer.reviewSha256
    || acceptance.finalPath !== pointer.path || canonicalStageJson(acceptance.binding) !== canonicalStageJson(review.binding)) throw new Error("continuity accepted review binding or status invalid");
  return { chapter, version: pointer.version, path: pointer.path, sha256: pointer.sha256,
    reviewId: pointer.acceptedReviewId, reviewSha256: pointer.reviewSha256, content: pointer.text };
}

async function inspectSourceRevision(root, projectId, receipt, stageInputs, ledgerSha256) {
  const changedSources = [], currentSources = [];
  for (const expected of receipt.sources) {
    const actual = await acceptedSource(root, projectId, expected.chapter);
    const { content: _content, ...binding } = actual;
    currentSources.push(actual);
    if (canonicalStageJson(expected) === canonicalStageJson(binding)) continue;
    if (actual.version <= expected.version) throw new Error("historical continuity source changed without a new accepted version");
    changedSources.push({ previous: await acceptedSource(root, projectId, expected.chapter, expected), current: actual });
  }
  if (!changedSources.length) return null;
  const first = Math.min(...changedSources.map(source => source.current.chapter));
  const dependentChapters = currentSources.filter(source => source.chapter >= first);
  const binding = { projectId, ledgerSha256, confirmedChapter: receipt.state.confirmedChapter,
    sources: currentSources.map(({ content: _content, ...source }) => source),
    stageSources: stageInputs.sources.map(({ content: _content, ...source }) => source) };
  return { bindingSha256: hash(canonicalStageJson(binding)), changedSources, dependentChapters,
    requiredFactIds: Object.values(receipt.state.facts).filter(fact => changedSources.some(source => source.current.chapter === fact.source?.chapter)).map(fact => fact.factId),
    reviewedFactIds: Object.keys(receipt.state.facts), requiresSemanticSourceAudit: true, establishesStoryFacts: false };
}

function render(state) {
  const lines = ["# Continuity", "", "## 状态元信息", "", `- 确认截至：第${state.confirmedChapter}章`, ""];
  for (const section of sections) {
    lines.push(`## ${section}`, "");
    for (const fact of Object.values(state.facts).filter(fact => (fact.category ?? "待分类事实") === section)) {
      lines.push(`- ${JSON.stringify(fact.factId)} | 主体：${JSON.stringify(fact.subject)} | 状态：${fact.status} | 值：${JSON.stringify(fact.value)} | 生效章：${fact.effectiveChapter}${fact.foreshadow ? ` | 正文伏笔：${JSON.stringify(fact.foreshadow)}` : ""}${fact.followUp ? ` | 复查条件：${JSON.stringify(fact.followUp)}` : ""}`);
    }
    lines.push("");
  }
  lines.push("", "历史原值及逐字正文证据保存在本文绑定的不可变回执中；计划不作为已发生事实。", "");
  return lines.join("\n");
}

function validateMigrationSnapshot(state, legacy, legacySha256) {
  if (!state || state.schemaVersion !== "long-continuity-snapshot-v1" || !Number.isSafeInteger(state.confirmedChapter)
    || state.confirmedChapter < 0 || !state.facts || typeof state.facts !== "object" || Array.isArray(state.facts)
    || !Array.isArray(state.history) || state.history.length > 10000) throw new Error("invalid migration continuity snapshot");
  for (const [factId, fact] of Object.entries(state.facts)) {
    if (["__proto__", "constructor", "prototype"].includes(factId) || !fact || fact.factId !== factId
      || typeof fact.subject !== "string" || !fact.subject.trim() || !["active", "forgotten", "revoked", "pending_review"].includes(fact.status)
      || !scalar(fact.value) || !Number.isSafeInteger(fact.effectiveChapter) || fact.effectiveChapter < 0 || fact.effectiveChapter > state.confirmedChapter
      || !fact.source || typeof fact.source.kind !== "string"
      || typeof fact.source.path !== "string" || !/^[a-f0-9]{64}$/u.test(fact.source.sha256)
      || typeof fact.source.evidenceId !== "string" || !fact.source.evidenceId.trim()
      || typeof fact.source.evidenceText !== "string" || !fact.source.evidenceText.trim()) throw new Error("migration fact source audit is incomplete");
    if (fact.status === "pending_review") {
      if (fact.source.kind !== "legacy-ledger" || fact.source.path !== ledgerPath || fact.source.sha256 !== legacySha256 || !legacy.includes(fact.source.evidenceText)) throw new Error("migration pending fact must bind legacy ledger evidence");
    } else if (fact.source.kind !== "confirmed-prose" || !Number.isSafeInteger(fact.source.chapter)
      || fact.source.chapter < 1 || fact.source.chapter > state.confirmedChapter || !fact.source.path.startsWith("chapters/final/")) throw new Error("migration fact source audit is incomplete");
  }
  for (const entry of state.history) {
    if (!entry || typeof entry.factId !== "string" || !Object.hasOwn(state.facts, entry.factId)
      || !["set", "forget", "revoke", "recover", "noop"].includes(entry.operation)
      || !entry.source || entry.source.kind !== "confirmed-prose" || !Number.isSafeInteger(entry.source.chapter)
      || entry.source.chapter < 1 || entry.source.chapter > state.confirmedChapter || typeof entry.source.path !== "string"
      || !entry.source.path.startsWith("chapters/final/") || !/^[a-f0-9]{64}$/u.test(entry.source.sha256)
      || typeof entry.source.evidenceId !== "string" || !entry.source.evidenceId.trim()
      || typeof entry.source.evidenceText !== "string" || !entry.source.evidenceText.trim()) throw new Error("migration history source audit is incomplete");
    if (entry.before !== null && (!entry.before || typeof entry.before !== "object" || !scalar(entry.before.value))) throw new Error("migration history before value is invalid");
    if (!entry.after || typeof entry.after !== "object" || !scalar(entry.after.value)) throw new Error("migration history after value is invalid");
  }
  return state;
}

function migrationSourceBinding(source) {
  return { kind: source.kind, chapter: source.chapter, path: source.path, sha256: source.sha256, evidenceId: source.evidenceId, evidenceText: source.evidenceText };
}

async function assertMigrationSource(root, projectId, source, accepted) {
  if (source.chapter !== accepted.chapter || source.path !== accepted.path || source.sha256 !== accepted.sha256
    || !accepted.content.includes(source.evidenceText)) throw new Error("migration source audit does not match accepted prose");
  const pointer = await acceptedSource(root, projectId, source.chapter);
  if (pointer.path !== accepted.path || pointer.sha256 !== accepted.sha256) throw new Error("migration source changed during audit");
}

function legacyConfirmedChapter(content) {
  const matches = [...content.matchAll(/确认截至\s*[：:]?\s*第?\s*(\d+)\s*章/gu)].map(match => Number(match[1]));
  if (!matches.length) return null;
  if (new Set(matches).size !== 1) return { error: "legacy cutoff is ambiguous" };
  return matches[0];
}

async function inspectMigrationPreflight(root, projectId, content) {
  const parsed = legacyConfirmedChapter(content);
  if (parsed === null) return { ready: false, expectedSourceChapters: [], blockers: [{ reason: "legacy cutoff is missing" }] };
  if (typeof parsed === "object") return { ready: false, expectedSourceChapters: [], blockers: [{ reason: parsed.error }] };
  const expectedSourceChapters = Array.from({ length: parsed }, (_, index) => index + 1);
  const blockers = [];
  for (const chapter of expectedSourceChapters) {
    try { await acceptedSource(root, projectId, chapter); }
    catch (error) { blockers.push({ chapter, reason: error instanceof Error ? error.message : String(error) }); }
  }
  return { ready: blockers.length === 0, expectedSourceChapters, blockers };
}

/** Convert a legacy hand-written ledger only from an explicit, source-audited snapshot. */
export async function migrateLongContinuityLedger(options) {
  options.signal?.throwIfAborted();
  const runtime = resolveNovelRuntime(options);
  if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("continuity migration requires ready long fusion runtime");
  if (!/^[a-f0-9]{64}$/u.test(options.expectedContinuitySha256 ?? "") || typeof options.migrationStateJson !== "string"
    || !Array.isArray(options.sourceChapters) || !options.sourceChapters.length) throw new Error("migration requires legacy hash, audited snapshot and source chapters");
  const root = await realpath(runtime.project_directory);
  return withNovelProseProfileLock(root, async () => {
    options.signal?.throwIfAborted();
    let legacy;
    try { legacy = await readBound(root, ledgerPath); } catch (error) { if (error.code === "ENOENT") throw new Error("legacy continuity ledger is missing"); throw error; }
    if (hash(legacy) !== options.expectedContinuitySha256) throw new Error("legacy continuity changed; reread before migration");
    if (legacy.match(receiptPattern)) throw new Error("continuity migration only accepts a legacy ledger");
    let state;
    try { state = validateMigrationSnapshot(JSON.parse(options.migrationStateJson), legacy, options.expectedContinuitySha256); } catch (error) {
      if (error instanceof SyntaxError) throw new Error("migrationStateJson must be valid JSON");
      throw error;
    }
    const expectedChapters = Array.from({ length: state.confirmedChapter }, (_, index) => index + 1);
    const chapters = [...options.sourceChapters];
    if (chapters.some(chapter => !Number.isSafeInteger(chapter) || chapter < 1) || JSON.stringify(chapters) !== JSON.stringify(expectedChapters)) throw new Error("migration source audit must cover every confirmed chapter in order");
    const sources = [];
    for (const chapter of chapters) {
      options.signal?.throwIfAborted();
      sources.push(await acceptedSource(root, runtime.project_id, chapter));
    }
    const sourceByChapter = new Map(sources.map(source => [source.chapter, source]));
    const auditedSources = [...Object.values(state.facts).map(fact => fact.source), ...state.history.map(entry => entry.source)];
    for (const source of auditedSources) {
      if (source.kind === "legacy-ledger") {
        if (source.path !== ledgerPath || source.sha256 !== options.expectedContinuitySha256 || !legacy.includes(source.evidenceText)) throw new Error("migration legacy source audit does not match legacy ledger");
        continue;
      }
      const accepted = sourceByChapter.get(source.chapter);
      if (!accepted) throw new Error("migration source audit is incomplete");
      await assertMigrationSource(root, runtime.project_id, source, accepted);
    }
    const sourceBindings = sources.map(({ content, ...source }) => source);
    const request = { projectId: runtime.project_id, legacyLedgerSha256: options.expectedContinuitySha256, sourceChapters: chapters, state };
    const receipt = { schemaVersion: "long-continuity-commit-v1", projectId: runtime.project_id,
      requestSha256: hash(canonicalStageJson(request)), request, previousReceiptPath: null, status: "applied", pending: [], state,
      sources: sourceBindings, migration: { schemaVersion: "long-continuity-migration-v1", legacyLedgerSha256: options.expectedContinuitySha256, sourceChapters: chapters } };
    const receiptText = `${JSON.stringify(receipt, null, 2)}\n`;
    const receiptPath = `state/stage-jobs/continuity/${hash(receiptText)}.json`;
    await mkdir(resolve(root, "state/stage-jobs/continuity"), { recursive: true });
    try { await writeFile(resolve(root, receiptPath), receiptText, { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST" || await readBound(root, receiptPath) !== receiptText) throw error; }
    options.signal?.throwIfAborted();
    await mkdir(resolve(root, ".history/state"), { recursive: true });
    const backup = `.history/state/continuity.md.${options.expectedContinuitySha256}.bak`;
    try { await writeFile(resolve(root, backup), legacy, { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST" || await readBound(root, backup) !== legacy) throw error; }
    options.signal?.throwIfAborted();
    const ledger = `<!-- long-continuity-receipt: ${receiptPath} -->\n${render(state)}`;
    let latest = null;
    try { latest = await readBound(root, ledgerPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (latest !== legacy) throw new Error("legacy continuity changed before migration");
    await writeAtomic(resolve(root, ledgerPath), ledger);
    return { saved: true, idempotent: false, status: "applied", migratedFromSha256: options.expectedContinuitySha256,
      path: ledgerPath, sha256: hash(ledger), receiptPath, confirmedChapter: state.confirmedChapter, historicalFactCount: state.history.length };
  });
}

async function continuityPlanningBindings(root, chapter) {
  const plans = [];
  for (const number of [chapter, chapter + 1]) {
    const approved = await readApprovedLongChapterOutline({ projectDirectory: root, chapter: number });
    plans.push(approved ? { chapter: number, outlinePath: approved.outlinePath, outlineSha256: approved.outlineSha256,
      sidecarPath: approved.sidecarPath, sidecarSha256: approved.sidecarSha256,
      invalidation: approved.invalidation, sidecar: approved.sidecar } : null);
  }
  const [currentChapterPlan, nextChapterPlan] = plans;
  const establishedHere = new Set(currentChapterPlan?.invalidation ? [] : currentChapterPlan?.sidecar.eventIds ?? []);
  const requiredNextChapterFacts = nextChapterPlan?.invalidation ? [] : (nextChapterPlan?.sidecar.entryConditions ?? [])
    .filter(condition => establishedHere.has(condition.factId));
  return { currentChapterPlan, nextChapterPlan, requiredNextChapterFacts, status: "planned", establishesStoryFacts: false };
}

async function continuityStageInputs(options, root) {
  const resourceId = "skill:novel-continuity-manager";
  const workspace = await realpath(options.workspaceRoot ?? resolve(root, "../.."));
  const runtime = assertNovelResourceAllowed({ workspaceRoot: workspace, projectDirectory: root, projectId: options.projectId, resourceId });
  const skillPaths = runtime.requested_resource.paths.filter(path => path.endsWith("/**"));
  if (skillPaths.length !== 1) throw new Error("continuity policy resource must have one registered entrypoint");
  const policyPath = `${skillPaths[0].slice(0, -3)}/SKILL.md`;
  const policy = await readBound(workspace, policyPath);
  const effectivePolicy = projectLongFusionSkill(policy);
  const selection = await runNovelWorkflowHelper({ workspaceRoot: workspace, projectId: runtime.project_id,
    helper: "resolve_story_brief", parameters: { consumer: "default", ...(options.storyBriefPath ? { specified: options.storyBriefPath } : {}) } }, { signal: options.signal });
  const briefPath = relative(root, selection.selected.path).replaceAll("\\", "/");
  const brief = await readBound(root, briefPath);
  if (!inspectStoryBriefProfiles(brief, { allowLegacy: true }).ok) throw new Error("selected Story Brief Profiles changed; reread the stage inputs");
  const creationPath = "planning/creation-brief.json", creation = await readBound(root, creationPath);
  const confirmed = JSON.parse(creation);
  if (confirmed.project_id !== runtime.project_id || confirmed.status !== "confirmed") throw new Error("continuity requires this project's confirmed Creation Brief");
  const { profiles: _profiles, ...selected } = selection.selected;
  return { stage: "continuity", resourceId, runtime, selection: { selected, execution: selection.execution }, sources: [
    { role: "creation_brief", path: creationPath, sha256: hash(creation), content: creation },
    { role: "story_brief", path: briefPath, sha256: hash(brief), content: brief },
    { role: "continuity_policy", path: policyPath, sourceSha256: hash(policy), sha256: hash(effectivePolicy),
      projection: "projectLongFusionSkill; only marked legacy branches removed", content: effectivePolicy },
  ] };
}

export async function inspectLongContinuityForUpdate(options) {
  options.signal?.throwIfAborted();
  const runtime = resolveNovelRuntime(options);
  if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("continuity inspection requires ready long fusion runtime");
  const root = await realpath(runtime.project_directory);
  let content = null;
  try { content = await readBound(root, ledgerPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const receiptPath = content?.match(receiptPattern)?.[1] ?? null;
  let currentState = content === null ? { confirmedChapter: 0, facts: {} } : null, receipt;
  if (receiptPath) {
    const text = await readBound(root, receiptPath);
    receipt = JSON.parse(text);
    if (!receiptPath.endsWith(`/${hash(text)}.json`) || receipt.schemaVersion !== "long-continuity-commit-v1" || receipt.projectId !== runtime.project_id || receipt.status !== "applied"
      || content !== `<!-- long-continuity-receipt: ${receiptPath} -->\n${render(receipt.state)}`) throw new Error("continuity ledger or receipt changed");
    currentState = { confirmedChapter: receipt.state.confirmedChapter, facts: Object.fromEntries(Object.entries(receipt.state.facts)
      .map(([factId, fact]) => [factId, { ...fact, ...historicalContinuityValue(receipt.state, factId, fact.status) }])) };
  }
  let acceptedChapter, planningBindings, stageInputs, sourceRevision;
  if (options.chapter !== undefined) {
    if (!Number.isSafeInteger(options.chapter) || options.chapter < 1 || currentState === null
      || ![currentState.confirmedChapter, currentState.confirmedChapter + 1].includes(options.chapter)) throw new Error("continuity inspection chapter must match current cutoff or its next chapter; migrate legacy first");
    acceptedChapter = await acceptedSource(root, runtime.project_id, options.chapter);
    planningBindings = await continuityPlanningBindings(root, options.chapter);
    stageInputs = await continuityStageInputs(options, root);
    if (receipt) sourceRevision = await inspectSourceRevision(root, runtime.project_id, receipt, stageInputs, hash(content));
  }
  let latest = null;
  try { latest = await readBound(root, ledgerPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (latest !== content) throw new Error("continuity changed during inspection; reread before proposing changes");
  return { path: ledgerPath, expectedContinuitySha256: content === null ? null : hash(content), content, receiptPath,
    currentState, ...(acceptedChapter ? { acceptedChapter, evidenceParagraphs: indexLongContinuityEvidence(acceptedChapter.content),
      evidenceInstruction: "依据完整正文选择包含主体称呼和事件依据的连续段落，在source.evidenceParagraphs填写start/end段号（均包含）；程序逐字提取，不必重抄长引文。段号仅属于本次acceptedChapter.sha256。仍须核对主体身份与事实含义；代词不明或正文无依据时不得提交。也可沿用包含主体的逐字evidenceText。",
      planningBindings, stageInputs, sourceRevision: sourceRevision ?? null,
      stateReviewQueue: longContinuityReviewQueue(currentState, options.chapter) } : {}),
    migrationRequired: content !== null && receiptPath === null, saved: false,
    ...(content !== null && receiptPath === null ? { migrationPreflight: await inspectMigrationPreflight(root, runtime.project_id, content) } : {}) };
}

/** A reproducible input cache, never a second ledger. Only the receipt selected
 * by continuity.md can supply facts; pending legacy claims remain in the ledger. */
export async function readLongContinuityFactProjection({ projectDirectory, chapter, ledgerSourcePath = ledgerPath }) {
  const root = await realpath(projectDirectory);
  if (ledgerSourcePath !== ledgerPath && !/^\.history\/state\/continuity\.md\.[a-f0-9]{64}\.bak$/u.test(ledgerSourcePath)) throw new Error("invalid historical continuity source path");
  let ledger;
  try { ledger = await readBound(root, ledgerSourcePath); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  if (ledgerSourcePath !== ledgerPath && !ledgerSourcePath.endsWith(`.${hash(ledger)}.bak`)) throw new Error("historical continuity source hash changed");
  const receiptPath = ledger.match(receiptPattern)?.[1];
  if (!receiptPath) return null;
  const runtime = resolveNovelRuntime({ workspaceRoot: resolve(root, "../.."), projectDirectory: root });
  if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("continuity projection requires ready long fusion runtime");
  const receiptText = await readBound(root, receiptPath);
  const receipt = JSON.parse(receiptText);
  if (!receiptPath.endsWith(`/${hash(receiptText)}.json`) || receipt.schemaVersion !== "long-continuity-commit-v1"
    || receipt.projectId !== runtime.project_id || receipt.status !== "applied"
    || ledger !== `<!-- long-continuity-receipt: ${receiptPath} -->\n${render(receipt.state)}`) throw new Error("continuity ledger or receipt changed");
  if (receipt.state.confirmedChapter !== chapter) throw new Error("continuity projection cutoff differs from requested chapter");
  const sources = new Map();
  for (const expected of receipt.sources) {
    const { content, ...actual } = await acceptedSource(root, runtime.project_id, expected.chapter, ledgerSourcePath === ledgerPath ? undefined : expected);
    if (canonicalStageJson(expected) !== canonicalStageJson(actual)) throw new Error("historical continuity source changed");
    sources.set(expected.chapter, { ...actual, content });
  }
  const source = sources.get(chapter);
  if (!source) throw new Error("continuity projection accepted source missing");
  const facts = [];
  for (const [factId, fact] of Object.entries(receipt.state.facts)) {
    if (fact.status === "pending_review") continue;
    const evidence = sources.get(fact.source?.chapter);
    if (fact.factId !== factId || !["active", "forgotten", "revoked"].includes(fact.status) || !scalar(fact.value)
      || fact.source?.kind !== "confirmed-prose" || !evidence || evidence.chapter > chapter
      || fact.source.path !== evidence.path || fact.source.sha256 !== evidence.sha256
      || typeof fact.source.evidenceText !== "string" || !fact.source.evidenceText.trim()
      || !evidence.content.includes(fact.source.evidenceText)) throw new Error("continuity projection fact source changed");
    facts.push({ factId, value: fact.value, status: fact.status, subject: fact.subject,
      ...(fact.foreshadow ? { foreshadow: fact.foreshadow } : {}), ...(fact.followUp ? { followUp: fact.followUp } : {}),
      ...historicalContinuityValue(receipt.state, factId, fact.status),
      evidenceText: fact.source.evidenceText, evidenceChapter: evidence.chapter,
      source: { path: evidence.path, sha256: evidence.sha256 } });
  }
  const value = { schemaVersion: "confirmed-long-facts-v1", status: "confirmed", chapter,
    source: { path: source.path, sha256: source.sha256 }, continuityReceiptPath: receiptPath, facts };
  const text = `${JSON.stringify(value, null, 2)}\n`;
  const directory = "state/confirmed-long-facts";
  await mkdir(resolve(root, directory), { recursive: true });
  const rel = relative(root, await realpath(resolve(root, directory)));
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("confirmed facts escape project");
  const path = `${directory}/continuity-${hash(receiptText)}-v2.json`;
  try { await writeFile(resolve(root, path), text, { flag: "wx", mode: 0o600 }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (await readBound(root, path) !== text) throw new Error("continuity projection cache changed");
  }
  if (await readBound(root, ledgerSourcePath) !== ledger) throw new Error("continuity changed while projecting facts");
  return { ...value, path, sha256: hash(text) };
}

/** continuity.md is the commit point. A receipt is only active when this ledger
 * references its content hash; interrupted staging cannot advance the cutoff. */
export async function persistLongContinuityChanges(options) {
  options.signal?.throwIfAborted();
  const repairing = options.mode === "repair";
  if (options.sourceAudit !== undefined && !repairing) throw new Error("continuity source audit requires the existing repair mode");
  const runtime = resolveNovelRuntime(options);
  if (!runtime.runtime_ready || runtime.story_mode !== "long" || runtime.long_configuration?.profile !== "short-craft-v1") throw new Error("continuity persistence requires ready long fusion runtime");
  if (!Number.isSafeInteger(options.chapter) || options.chapter < 1 || !Array.isArray(options.changes) || options.changes.length > 100) throw new Error("continuity chapter and changes required");
  if (options.expectedContinuitySha256 !== null && !/^[a-f0-9]{64}$/u.test(options.expectedContinuitySha256 ?? "")) throw new Error("expected continuity hash required; null only for an absent ledger");
  const root = await realpath(runtime.project_directory);
  return withNovelProseProfileLock(root, async () => {
    options.signal?.throwIfAborted();
    for (const path of ["state", "state/stage-jobs", "state/stage-jobs/continuity", ".history", ".history/state", ledgerPath]) {
      try {
        const info = await lstat(resolve(root, path));
        if (info.isSymbolicLink() || (path === ledgerPath ? !info.isFile() : !info.isDirectory())) throw new Error("unsafe continuity path");
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    let current = null;
    try { current = await readBound(root, ledgerPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
    const currentSha256 = current === null ? null : hash(current);
    const receiptPath = current?.match(receiptPattern)?.[1] ?? null;
    let previous = null, historicalSourceChanged = false;
    if (current !== null) {
      if (!receiptPath) throw new Error("existing continuity needs explicit source-audited migration; original ledger preserved");
      const text = await readBound(root, receiptPath);
      if (!receiptPath.endsWith(`/${hash(text)}.json`)) throw new Error("continuity receipt hash changed");
      previous = JSON.parse(text);
      if (previous.schemaVersion !== "long-continuity-commit-v1" || previous.projectId !== runtime.project_id
        || previous.status !== "applied" || current !== `<!-- long-continuity-receipt: ${receiptPath} -->\n${render(previous.state)}`) throw new Error("continuity ledger or receipt changed");
      for (const source of previous.sources) {
        const { content, ...actual } = await acceptedSource(root, runtime.project_id, source.chapter);
        if (canonicalStageJson(source) !== canonicalStageJson(actual)) {
          if (!options.sourceAudit) throw new Error("historical continuity source changed");
          historicalSourceChanged = true;
        }
      }
    }
    const source = await acceptedSource(root, runtime.project_id, options.chapter);
    const ids = new Set();
    const changes = [];
    const repairSources = new Map();
    for (const change of options.changes) {
      if (!change || ids.has(change.factId) || ["__proto__", "constructor", "prototype"].includes(change.factId)) throw new Error("invalid or duplicate continuity fact id");
      if (change.category !== undefined && !sections.includes(change.category)) throw new Error("invalid continuity category");
      ids.add(change.factId);
      if (change.effectiveChapter !== change.source?.chapter || (!repairing && change.effectiveChapter !== options.chapter)
        || !Number.isSafeInteger(change.effectiveChapter) || change.effectiveChapter < 1 || change.effectiveChapter > options.chapter) throw new Error("continuity effective chapter must match current accepted source chapter");
      const bound = repairing ? await acceptedSource(root, runtime.project_id, change.effectiveChapter) : source;
      repairSources.set(bound.chapter, bound);
      if (change.source.path !== bound.path || change.source.sha256 !== bound.sha256) throw new Error("continuity source is not current accepted prose");
      const evidence = resolveLongContinuityEvidence({ ...change.source, content: bound.content });
      changes.push({ ...change, source: { kind: change.source.kind, chapter: bound.chapter, path: bound.path, sha256: bound.sha256, evidenceText: evidence.evidenceText,
        ...(change.source.evidenceParagraphs ? { evidenceParagraphs: change.source.evidenceParagraphs } : {}) } });
    }
    const { content, ...sourceBinding } = source;
    const request = { projectId: runtime.project_id, chapter: options.chapter, ...(repairing ? { mode: "repair" } : {}), expectedContinuitySha256: options.expectedContinuitySha256, source: sourceBinding, changes,
      ...(options.stateReview ? { stateReview: options.stateReview } : {}),
      ...(options.sourceAudit ? { sourceAudit: options.sourceAudit, ...(options.storyBriefPath ? { storyBriefPath: options.storyBriefPath } : {}) } : {}) };
    const requestSha256 = hash(canonicalStageJson(request));
    if (previous?.requestSha256 === requestSha256 && !historicalSourceChanged) return { saved: true, idempotent: true, status: "applied", path: ledgerPath, sha256: currentSha256, receiptPath, confirmedChapter: previous.state.confirmedChapter };
    if (currentSha256 !== options.expectedContinuitySha256) throw new Error("continuity changed; reread ledger before proposing changes");
    const state = previous?.state ?? { schemaVersion: "long-continuity-snapshot-v1", confirmedChapter: 0, facts: {}, history: [] };
    if (repairing ? !previous || state.confirmedChapter !== options.chapter || (!changes.length && !options.sourceAudit) : state.confirmedChapter + 1 !== options.chapter) throw new Error("continuity cutoff must advance exactly one accepted chapter; repair must retain the existing cutoff");
    for (const change of changes) {
      if ((!Object.hasOwn(state.facts, change.factId) && change.previousValue !== null)
        || (["forget", "revoke"].includes(change.operation) && change.nextValue !== null)
        || (change.operation === "noop" && change.nextValue !== change.previousValue)) throw new Error("continuity previous or next value contradicts operation");
    }
    const result = reconcileLongContinuityState({ state, historicalRepair: repairing, changes: changes.map(change => ({ ...change, source: { ...change.source, content: repairSources.get(change.effectiveChapter).content } })) });
    let sourceRevision;
    if (options.sourceAudit) {
      const stageInputs = await continuityStageInputs(options, root);
      sourceRevision = await inspectSourceRevision(root, runtime.project_id, previous, stageInputs, currentSha256);
      const audit = options.sourceAudit;
      if (!sourceRevision || audit.bindingSha256 !== sourceRevision.bindingSha256 || !Array.isArray(audit.reviewedFactIds)
        || new Set(audit.reviewedFactIds).size !== audit.reviewedFactIds.length
        || canonicalStageJson([...audit.reviewedFactIds].sort()) !== canonicalStageJson(Object.keys(state.facts).sort())
        || !Array.isArray(audit.retainedFacts) || audit.retainedFacts.length > 100) throw new Error("continuity source audit binding or reviewed facts invalid; reread full revised and dependent prose");
      const covered = new Set(changes.map(change => change.factId));
      for (const retained of audit.retainedFacts) {
        const fact = state.facts[retained.factId];
        const revised = sourceRevision.changedSources.find(item => item.current.chapter === fact?.source?.chapter)?.current;
        if (!fact || !revised || covered.has(retained.factId) || !["active", "forgotten", "revoked"].includes(fact.status)
          || typeof retained.evidenceText !== "string" || !retained.evidenceText.trim()
          || !revised.content.includes(retained.evidenceText) || !retained.evidenceText.includes(fact.subject)) throw new Error("retained fact source audit requires unique current revised prose evidence and subject");
        covered.add(retained.factId);
        const after = { ...fact, source: { ...fact.source, path: revised.path, sha256: revised.sha256, evidenceText: retained.evidenceText } };
        result.state.facts[retained.factId] = after;
        result.state.history.push({ factId: retained.factId, operation: "noop", before: fact, after, source: after.source, sourceAuditBindingSha256: audit.bindingSha256 });
      }
      if (sourceRevision.requiredFactIds.some(id => !covered.has(id))) throw new Error("continuity source audit omitted affected facts");
      if (!result.pending.length) for (const id of sourceRevision.requiredFactIds) {
        const fact = result.state.facts[id], actual = await acceptedSource(root, runtime.project_id, fact.source.chapter);
        if (fact.source.path !== actual.path || fact.source.sha256 !== actual.sha256 || !actual.content.includes(fact.source.evidenceText)) throw new Error("continuity source audit left an affected fact bound to stale prose");
      }
    }
    const planningBindings = repairing && !sourceRevision ? null : await continuityPlanningBindings(root, options.chapter);
    for (const condition of planningBindings?.requiredNextChapterFacts ?? []) {
      const fact = result.state.facts[condition.factId];
      if (!fact || fact.status === "pending_review") result.pending.push({ factId: condition.factId,
        reason: "next chapter entry fact is missing; preserve the approved dependency identity or reconcile the plan, never infer it from planned content" });
      else if (fact.value !== condition.value) result.pending.push({ factId: condition.factId,
        reason: "next chapter entry value differs from the confirmed proposal; reconcile the plan or source-audited fact, do not copy an unfulfilled expectation" });
    }
    for (const chapter of repairing ? new Set(changes.map(change => change.effectiveChapter)) : [options.chapter]) {
      let approved = await readApprovedLongChapterOutline({ projectDirectory: root, chapter });
      const scoped = changes.filter(change => change.effectiveChapter === chapter);
      if (repairing && approved) approved = { ...approved, sidecar: { ...approved.sidecar, foreshadowActions: approved.sidecar.foreshadowActions.filter(action => scoped.some(change => change.factId === `foreshadow:${action.id}:status`)) } };
      result.pending.push(...checkLongForeshadowChanges({ approved, state, changes: scoped, chapter }));
    }
    for (const applied of result.applied) {
      if (applied.result === "no-op") continue;
      result.state.facts[applied.factId].category = applied.category ?? state.facts[applied.factId]?.category ?? "待分类事实";
      if (applied.result === "applied") result.state.history.findLast(entry => entry.factId === applied.factId).after.category = result.state.facts[applied.factId].category;
    }
    result.pending.push(...checkLongContinuityStateReview({ state, chapter: options.chapter, changes, stateReview: options.stateReview }));
    // Ambiguity does not partially publish a chapter or discard the proposal.
    const saved = result.pending.length === 0;
    if (saved) result.state.confirmedChapter = options.chapter;
    const receipt = { schemaVersion: "long-continuity-commit-v1", projectId: runtime.project_id, requestSha256, request,
      previousReceiptPath: receiptPath, status: saved ? "applied" : "pending_review", pending: result.pending,
      state: saved ? result.state : state, sources: sourceRevision && saved ? previous.sources.map(expected => {
        const revised = sourceRevision.changedSources.find(item => item.current.chapter === expected.chapter)?.current;
        if (!revised) return expected;
        const { content: _content, ...binding } = revised;
        return binding;
      }) : repairing ? previous.sources : [...(previous?.sources ?? []), sourceBinding],
      ...(sourceRevision ? { sourceAudit: { bindingSha256: sourceRevision.bindingSha256, changedSources: sourceRevision.changedSources.map(item => ({
        previous: { path: item.previous.path, sha256: item.previous.sha256, reviewId: item.previous.reviewId },
        current: { path: item.current.path, sha256: item.current.sha256, reviewId: item.current.reviewId },
      })), reviewedFactIds: options.sourceAudit.reviewedFactIds, semanticJudgment: "caller source audit; exact evidence is location verification only" } } : {}),
      ...(planningBindings ? { planningBindings } : {}) };
    const receiptText = `${JSON.stringify(receipt, null, 2)}\n`;
    const nextReceiptPath = `state/stage-jobs/continuity/${hash(receiptText)}.json`;
    options.signal?.throwIfAborted();
    await mkdir(resolve(root, "state/stage-jobs/continuity"), { recursive: true });
    try { await writeFile(resolve(root, nextReceiptPath), receiptText, { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST" || await readBound(root, nextReceiptPath) !== receiptText) throw error; }
    if (!saved) return { saved: false, status: "pending_review", receiptPath: nextReceiptPath, pending: result.pending, confirmedChapter: state.confirmedChapter };
    const ledger = `<!-- long-continuity-receipt: ${nextReceiptPath} -->\n${render(result.state)}`;
    const { content: recheckedContent, ...rechecked } = await acceptedSource(root, runtime.project_id, options.chapter);
    if (canonicalStageJson(sourceBinding) !== canonicalStageJson(rechecked) || recheckedContent !== content) throw new Error("continuity source changed before commit");
    if (planningBindings && canonicalStageJson(planningBindings) !== canonicalStageJson(await continuityPlanningBindings(root, options.chapter))) throw new Error("continuity planning dependency changed before commit");
    for (const [chapter, expected] of repairSources) {
      if (canonicalStageJson(await acceptedSource(root, runtime.project_id, chapter)) !== canonicalStageJson(expected)) throw new Error("continuity repair source changed before commit");
    }
    if (sourceRevision && canonicalStageJson(sourceRevision) !== canonicalStageJson(await inspectSourceRevision(root, runtime.project_id, previous,
      await continuityStageInputs(options, root), currentSha256))) throw new Error("continuity source audit changed before commit");
    let latest = null;
    try { latest = await readBound(root, ledgerPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (latest !== current) throw new Error("continuity changed before commit");
    options.signal?.throwIfAborted();
    if (current !== null) {
      await mkdir(resolve(root, ".history/state"), { recursive: true });
      const backup = `.history/state/continuity.md.${currentSha256}.bak`;
      try { await writeFile(resolve(root, backup), current, { flag: "wx", mode: 0o600 }); }
      catch (error) { if (error.code !== "EEXIST" || await readBound(root, backup) !== current) throw error; }
    }
    options.signal?.throwIfAborted();
    await writeAtomic(resolve(root, ledgerPath), ledger);
    return { saved: true, idempotent: false, status: "applied", path: ledgerPath, sha256: hash(ledger), receiptPath: nextReceiptPath,
      confirmedChapter: result.state.confirmedChapter, ...(repairing ? { repaired: true } : {}), appliedFactIds: result.applied.map(change => change.factId), historicalFactCount: result.state.history.length };
  });
}
