import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { captureNovelProseBatch } from "./novel-prose-batch.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { readNovelRevisionDraft, validateNovelProseRevision } from "./novel-prose-revision.mjs";
import { validateShortPlanningContent } from "./short-planning-contract.mjs";
import { verifyLongPlanningBinding } from "./long-volume-planning-task.mjs";
import { readCompletedShortReview, SHORT_EDITOR_CONTRACT } from "./short-review-contract.mjs";
import { describeLongProseBatchChapter } from "./long-prose-dispatch.mjs";
import { loadNovelDirectionInstructions } from "./novel-creation-input.ts";

type Data = Record<string, unknown>;
interface Source { path: string; sha256: string }
export interface PhaseObligation {
  projectId: string;
  kind: "candidates" | "premise" | "outlines" | "chapter-plans" | "planning-chunks" | "prose" | "prose-batch" | "continuity";
  sources: Source[];
  chapter?: number;
  chapterEnd?: number;
  volume?: number;
  taskId?: string;
  preparationId?: string;
  batchId?: string;
  bindingSha256?: string;
  outputs?: string[];
  revisionId?: string;
  revisionChapter?: number;
}
export interface PhaseRemainder { key: string; instruction: string; blocked?: boolean; recoveryPreparationId?: string }
interface PhaseDraft { path: string; version: number; sha256: string; reviewStatus?: string; exportStatus?: string }
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9-]{36}$/u.test(value);
const number = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 1000;
export function object(value: unknown): Data | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Data : undefined;
}

function read(root: string, path: string): string {
  const file = realpathSync(resolve(root, path));
  const rel = relative(realpathSync(root), file);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || !lstatSync(file).isFile()) throw new Error("phase source escapes project");
  return readFileSync(file, "utf8");
}
function json(root: string, path: string): Data { const value = object(JSON.parse(read(root, path))); if (!value) throw new Error("invalid phase source"); return value; }
function source(root: string, path: string): Source { return { path, sha256: hash(read(root, path)) }; }
function latest(root: string, directory: string, pattern: RegExp): string | undefined {
  let names: string[];
  try { names = readdirSync(resolve(root, directory)); } catch { return; }
  return names.filter(name => pattern.test(name)).sort((a, b) => Number(/-v(\d+)/u.exec(b)?.[1] ?? 0) - Number(/-v(\d+)/u.exec(a)?.[1] ?? 0))
    .map(name => `${directory}/${name}`)[0];
}
function scopedAway(text: string, kind: PhaseObligation["kind"]): boolean {
  if (/(?:仅|只)(?:做|写|要|生成|保存|修改|改|完善|修订)?(?:人设|人物(?:设定|档案)?|角色设定|导语)|只(?:改|修改|取|起)(?:名|章名|标题)|(?:预览|检查|查看|读取).*(?:输入|准备)|只(?:准备|预览)/u.test(text)) return true;
  if (kind === "chapter-plans" && (/(?:只|仅|先)(?:做|写|要|生成|修改)?(?:一章|单章|第\s*[\d一二三四五六七八九十]+\s*章)|修改|修订|改章纲/u.test(text)
    || (!/(?:整本|全书|所有章|全部章)/u.test(text) && /第\s*[\d一二三四五六七八九十]+\s*章(?:的)?(?:章纲|章节大纲)/u.test(text)))) return true;
  return kind === "outlines" && /(?:只|仅)(?:做|写|要|生成)?(?:内部|投稿)大纲|(?:不要|别|先不|暂不)(?:写|做|生成)(?:全书)?大纲/u.test(text);
}

function approvedBatch(root: string, projectId: string, mode: string): PhaseObligation | undefined {
  let batch: Data;
  try { batch = json(root, "state/prose-batch-confirmation.json"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  const binding = object(batch.binding);
  if (batch.schemaVersion !== "novel-prose-batch-v1" || batch.status !== "approved" || batch.authorization !== "interactive-batch-start"
    || !uuid(batch.batchId) || typeof batch.bindingSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(batch.bindingSha256)
    || !binding || binding.projectId !== projectId || !number(binding.chapterStart) || !number(binding.chapterEnd)
    || binding.mode !== mode || binding.chapterEnd < binding.chapterStart) return;
  return { projectId, sources: [], kind: "prose-batch", chapter: binding.chapterStart, chapterEnd: binding.chapterEnd,
    ...(number(binding.volume) ? { volume: binding.volume } : {}), batchId: batch.batchId, bindingSha256: batch.bindingSha256 };
}

/** Only successful actions inside this user run establish an obligation. Disk
 * artifacts alone never authorize starting a later phase. */
export function phaseObligationFromReceipt(input: { workspaceRoot: string; toolName: string; args: Data; receipt: Data; userText: string; current?: PhaseObligation }): PhaseObligation | undefined {
  const { workspaceRoot, toolName, args, receipt, userText, current } = input;
  const projectId = args.projectId ?? receipt.project_id ?? receipt.projectId;
  if (typeof projectId !== "string") return;
  const runtime = resolveNovelRuntime({ workspaceRoot, projectId });
  if (!runtime.runtime_ready) return;
  const root = runtime.project_directory;
  const base = { projectId, sources: [] as Source[] };
  const artifact = receipt.artifact_type ?? args.artifactType;
  const working = object(receipt.workingResult) ?? receipt;
  const pendingRevision = toolName === "revise_novel_prose" && working.status === "working-revision" && uuid(working.revisionId) && number(args.chapter)
    ? { revisionId: working.revisionId, revisionChapter: args.chapter } : undefined;
  // A verified whole-batch authorization stays active through each dependent
  // save/review/continuity step; a per-chapter receipt must not narrow it.
  if (current?.kind === "prose-batch" && current.projectId === projectId) return pendingRevision ? { ...current, ...pendingRevision } : current;
  // Only resuming creation may restore the batch obligation. Resuming a local
  // revision/review/continuity does not grant permission to force later chapters;
  // the model must retain the earlier stop boundary from the full conversation.
  if (!current && /^(?:请)?(?:继续|接着|恢复)(?:吧|创作|写作|正文|整本|整卷|完成|[，。！\s]|$)/u.test(userText.trim())
    && !/(?:只|仅|先).{0,12}(?:第.{0,8}章|一章|单章|修|改|审)|暂停|停止|停下/u.test(userText)
    && ["run_long_prose_stage", "prepare_novel_prose_input", "generate_novel_prose"].includes(toolName)
    && args.batchAction === undefined) {
    const batch = approvedBatch(root, projectId, runtime.story_mode);
    const chapter = args.chapter ?? working.chapter ?? receipt.chapter ?? object(receipt.binding)?.chapter
      ?? (toolName === "confirm_novel_prose_review" && uuid(args.reviewId) ? object(json(root, `state/prose-revisions/review-${args.reviewId}.json`).binding)?.chapter : undefined);
    if (batch && number(chapter) && chapter >= batch.chapter! && chapter <= batch.chapterEnd!) return { ...batch, ...pendingRevision };
  }
  let goal: PhaseObligation | undefined;
  if (toolName === "confirm_novel_creation_brief" && receipt.confirmed === true && receipt.saved === true) {
    goal = { ...base, kind: "candidates", sources: [source(root, "planning/creation-brief.json")] };
  } else if (toolName === "save_story_candidate_selection" || artifact === "story_candidate_selection") {
    goal = { ...base, kind: "premise", sources: [source(root, "planning/story-selection.json")] };
  } else if ((toolName === "save_premise_contract" || artifact === "premise_contract") && json(root, "planning/premise-contract.json").status === "confirmed") {
    goal = { ...base, kind: "outlines", sources: [source(root, "planning/premise-contract.json")], outputs: /(?:只|仅)(?:做|写|要|生成)?大纲/u.test(userText) ? ["internal_outline", "submission_outline"] : ["story_brief", "internal_outline", "submission_outline"] };
  } else if (runtime.story_mode === "long" && ["story_brief", "internal_outline", "submission_outline"].includes(String(artifact))) {
    goal = current?.kind === "outlines" ? current : { ...base, kind: "outlines", sources: [], outputs: ["internal_outline", "submission_outline"] };
  } else if (toolName === "prepare_long_volume_chapter_batch" && uuid(receipt.taskId)) {
    const task = json(root, `state/long-volume-planning/${receipt.taskId}.json`);
    if (task.projectId !== projectId || task.schemaVersion !== "long-volume-planning-task-v1") return;
    goal = { ...base, kind: "planning-chunks", taskId: receipt.taskId, bindingSha256: hash(JSON.stringify(task.binding)) };
  } else if (toolName === "save_long_volume_chapter_batch" && uuid(args.taskId)) {
    goal = current?.kind === "planning-chunks" ? current : { ...base, kind: "planning-chunks", taskId: args.taskId,
      bindingSha256: hash(JSON.stringify(json(root, `state/long-volume-planning/${args.taskId}.json`).binding)) };
  } else if (artifact === "short_chapter_outline" && runtime.story_mode === "short") {
    const outline = latest(root, "planning", /^full-outline(?:-v\d+)?\.md$/u);
    if (outline) goal = current?.kind === "chapter-plans" ? current : { ...base, kind: "chapter-plans", sources: [source(root, outline)] };
  } else if (toolName === "confirm_novel_prose_review" && args.batchAction === "start" && receipt.status === "approved") {
    // The model has already interpreted the reply and the start tool bound its
    // range. Do not reinterpret that same user message with planning keywords.
    return approvedBatch(root, projectId, runtime.story_mode);
    if (goal?.batchId !== receipt.batchId) return;
  } else if ((["generate_novel_prose", "prepare_novel_prose_input", "run_long_prose_stage", "revise_novel_prose"].includes(toolName) && receipt.automaticallyConfirmed !== true)
    || ["chapter_draft", "short_chapter_draft"].includes(String(artifact)) || ["saved-draft", "saved-revision"].includes(String(receipt.status))
    || toolName === "commit_novel_prose_revision") {
    const chapter = args.chapter ?? working.chapter;
    if (!number(chapter)) return;
    if (["save-required", "saved-readback-required"].includes(String(receipt.status))) return;
    const preparationId = working.preparationId ?? args.preparationId;
    goal = { ...base, kind: "prose", chapter, ...pendingRevision,
      ...(["generate_novel_prose", "prepare_novel_prose_input"].includes(toolName) && uuid(preparationId) ? { preparationId } : {}) };
    if (goal.preparationId) goal.sources.push(source(root, `state/prose-inputs/${goal.preparationId}.json`));
    else if (typeof receipt.path === "string" && typeof receipt.sha256 === "string") goal.sources.push({ path: receipt.path, sha256: receipt.sha256 });
  } else if ((toolName === "confirm_novel_prose_review" && receipt.accepted === true) || receipt.automaticallyConfirmed === true) {
    if (runtime.story_mode !== "long") return;
    const chapter = args.chapter ?? object(receipt.binding)?.chapter;
    const manifest = json(root, "project.json"), chapters = object(manifest.prose_chapters);
    const selected = number(chapter) ? chapter : Number(Object.keys(chapters ?? {}).find(key => object(chapters?.[key])?.acceptedReviewId === args.reviewId));
    if (number(selected)) goal = { ...base, kind: "continuity", chapter: selected };
  }
  return goal && !scopedAway(userText, goal.kind) ? goal : undefined;
}

async function phaseDraft(workspaceRoot: string, projectId: string, root: string, mode: string, chapter: number): Promise<PhaseDraft | null> {
  const committed = await readCommittedProsePointer(root, mode, chapter);
  if (committed) return committed;
  // Native draft saves do not acquire an accepted-manuscript pointer until
  // publication. Use the same source reader as Editor/revision in that state.
  try {
    const draft = await readNovelRevisionDraft({ workspaceRoot, projectId, chapter });
    return { path: draft.path, version: draft.draftVersion, sha256: draft.sha256 };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as Error).message === "saved draft required for revision") return null;
    throw error;
  }
}

async function reviewStep(workspaceRoot: string, projectId: string, root: string, mode: string, chapter: number): Promise<PhaseRemainder | null> {
  const pointer = await phaseDraft(workspaceRoot, projectId, root, mode, chapter);
  if (!pointer) return { key: `draft:${chapter}`, instruction: `第 ${chapter} 章尚未受控保存完整稿。已有工作稿只能恢复保存；有 preparationId 时沿用同一准备和变体，不换 runId 重写，不把技术片段当成整章。` };
  if (pointer.reviewStatus === "reviewed" && pointer.exportStatus === "accepted") return null;
  const reviews: Data[] = [];
  let names: string[];
  try { names = readdirSync(resolve(root, "state/prose-revisions")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; names = []; }
  for (const name of names.filter(item => /^review-[a-f0-9-]{36}\.json$/u.test(item))) {
    const review = json(root, `state/prose-revisions/${name}`), binding = object(review.binding);
    if (["novel-prose-review-v1", "novel-prose-review-v2"].includes(String(review.schemaVersion))
      && binding?.mode === mode && binding.projectId === json(root, "project.json").project_id
      && binding.chapter === chapter && binding.version === pointer.version && binding.sha256 === pointer.sha256
      && review.fingerprint === hash(JSON.stringify(binding))) reviews.push(review);
  }
  const review = reviews.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (review) {
    const textStatus = /^## Review Status[ \t]*\r?\n- status:[ \t]*(pass|changes_required|blocked)[ \t]*$/mu.exec(String(review.reviewText ?? ""))?.[1];
    if ([review.reviewStatus, textStatus].includes("blocked") || !Array.isArray(review.blockingRisks) || review.blockingRisks.length) {
      return { key: `blocked:${review.reviewId}`, instruction: "审稿存在真实阻断，保留原处理边界。", blocked: true };
    }
    if ([review.reviewStatus, textStatus].includes("changes_required")) return { key: `revise:${review.reviewId}`, instruction: `第 ${chapter} 章审稿明确需要修改，依当前审稿证据完成已授权的集中局部修订及复审；${mode === "short" ? `用revise_novel_prose(saveResult=true,previousReviewId=${review.reviewId})合并保存和独立复审。同一审稿的必要选区超过工具数量限制时分批修完该轮，再统一复审；中间批次reviewAndAdopt=false，最后一批才复审，不逐项审改。` : json(root, "project.json").long_creation_profile === "short-craft-v1" ? `新长篇用revise_novel_prose(saveResult=true,previousReviewId=${review.reviewId})集中完成原修订、受控保存和独立复核，不拆成多个外层调度。` : ""}不重写整章，不修改已确认剧情；必要来源缺失或需新选择时说明阻碍并停止。` };
    if (mode !== "short" || review.shortEditorContract === SHORT_EDITOR_CONTRACT) return null;
    // An old outer-session pass is not an independent review for a new adoption.
  }
  if (mode === "short") {
    const completed = [];
    for (const name of names.filter(name => /^review-input-[a-f0-9-]{36}\.json$/u.test(name))) {
      const prepared = json(root, `state/prose-revisions/${name}`), binding = object(prepared.binding);
      if (prepared.shortEditorContract !== SHORT_EDITOR_CONTRACT || binding?.mode !== mode || binding.chapter !== chapter
        || binding.version !== pointer.version || binding.sha256 !== pointer.sha256 || !uuid(prepared.preparationId)) continue;
      try { completed.push(await readCompletedShortReview(root, prepared.preparationId)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !/invalid or incomplete independent short Editor response/u.test(String((error as Error).message))) throw error;
      }
    }
    const response = completed.sort((a, b) => String(b.requestRecord.createdAt).localeCompare(String(a.requestRecord.createdAt)))[0];
    if (response) return { key: `review-recovery:${response.prepared.preparationId}:${response.provenance.responseSha256}`,
      recoveryPreparationId: response.prepared.preparationId,
      instruction: `第 ${chapter} 章独立Editor已完成且完整响应已保存。调用run_short_prose_review，使用原projectId、chapter=${chapter}、isFinal=${response.prepared.binding.isFinal}、recoverPreparationId=${response.prepared.preparationId}及恢复说明；此模式只恢复原响应，不调用模型、不重抄诊断、不换Writer准备或runId。若原JSON语法损坏，沿回执以responseRepairJson只修语法，不能改诊断。恢复后按实际结论继续必要局部修订和复审，真实阻断保留。` };
  }
  return { key: `review:${chapter}:${pointer.sha256}`, instruction: `第 ${chapter} 章完整稿已保存，但缺少绑定当前版本的完整 Editor 审稿。${mode === "short" ? "调用run_short_prose_review读取独立Editor、完整Writer规则、反AI终检与当前稿；学习关闭也不跳过，不用外层自行填写pass代替。" : "继续原审稿入口。"}按实际问题完成必要局部修订；不得再次调用 Writer，不把普通文学建议作为无限润色理由。已有有效批次授权时按批次采用，不新增确认；其他任务按原范围处理。` };
}

function continuityComplete(root: string, chapter: number, sha256: string): boolean {
  const ledger = read(root, "state/continuity.md");
  const match = /^<!-- long-continuity-receipt: (state\/stage-jobs\/continuity\/([a-f0-9]{64})\.json) -->/u.exec(ledger);
  if (!match) return new RegExp(`确认截至[：:]\\s*第?\\s*${chapter}\\s*章`, "u").test(ledger);
  const text = read(root, match[1]);
  if (hash(text) !== match[2]) return false;
  const receipt = object(JSON.parse(text)), state = object(receipt?.state);
  return receipt?.status === "applied" && Number(state?.confirmedChapter) >= chapter && Array.isArray(receipt.sources)
    && receipt.sources.some(item => object(item)?.chapter === chapter && object(item)?.sha256 === sha256);
}

/** null means no safe automatic continuation: completed phase, changed source,
 * missing authorization, or a blocker. It never means literary acceptance. */
export async function inspectPhaseRemainder(workspaceRoot: string, goal: PhaseObligation, saved: ReadonlyMap<string, Source>): Promise<PhaseRemainder | null> {
  const runtime = resolveNovelRuntime({ workspaceRoot, projectId: goal.projectId });
  if (!runtime.runtime_ready) return null;
  const root = runtime.project_directory;
  if (goal.sources.some(item => hash(read(root, item.path)) !== item.sha256)) return null;
  if (goal.revisionId) {
    const revision = await validateNovelProseRevision({ workspaceRoot, projectId: goal.projectId, revisionId: goal.revisionId });
    if (revision.chapter !== goal.revisionChapter) throw new Error("phase revision chapter changed");
    if (!revision.committed) return { key: `commit-revision:${revision.revisionId}`,
      instruction: `第 ${revision.chapter} 章局部修订工作稿已完成。调用commit_novel_prose_revision，使用原projectId及revisionId=${revision.revisionId}受控提交同一稿；不要再次调用修订模型或Writer。${runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1" ? `提交并回读后用run_novel_prose_review传原previousReviewId和revisionId=${revision.revisionId}，验证局部差异后定向复核；无法证明范围则完整审查。` : "提交并回读后，按原模式的独立审稿入口完成完整复审。"}按原授权范围继续。` };
  }
  if (goal.kind === "candidates") {
    const brief = json(root, "planning/creation-brief.json");
    if (brief.status !== "confirmed") return null;
    const target = runtime.story_mode === "short" ? "planning/premise-contract.json" : "planning/innovation-trace.json";
    try { const value = json(root, target); if (runtime.story_mode === "short" ? Array.isArray(value.candidate_directions) && value.candidate_directions.length >= 3 : Array.isArray(value.final_five_candidates)) return null; } catch { /* not produced yet */ }
    const instruction = runtime.story_mode === "short"
      ? "用户已提交短篇需求并保存。完整读取 planning/creation-brief.json 的 source_submission.messages 原文及补充，结合本次回执 direction_instructions；恢复时重新解析并读取短篇方向规则，不能只看摘要。同轮构思方向：未填项自动补充，未填平台随机选择，明确要求待定的内容才保持开放；可按需联网但不照抄，不再弹需求确认或等补齐表格。完整保存并展示候选后等待用户选择，不自动代选或写大纲。"
      : "需求已通过真实界面确认并保存。完整读取下附 direction_instructions、brief.source_submission.messages 原文及补充和已确认 requirements，继续本域故事候选阶段；完整保存并展示候选后等待用户选择，不自动代选或写后续方案。";
    return { key: "candidates", instruction: `${instruction}\n程序重读的当前方向输入（不以摘要替代，不重复请求模型生成已完成的内容）：\n${JSON.stringify({
      direction_instructions: await loadNovelDirectionInstructions(workspaceRoot, goal.projectId), brief,
    })}` };
  }
  if (goal.kind === "premise") {
    try { const premise = json(root, "planning/premise-contract.json"); if (premise.status === "draft" || premise.status === "confirmed") return null; } catch { /* missing premise */ }
    return { key: "premise-draft", instruction: "长篇候选选择已记录，继续按所选候选生成并保存 Premise draft，展示方案后等待用户确认；不把选择候选等同于确认完整方案，不进入人物和大纲。" };
  }
  if (goal.kind === "outlines") {
    const roles = goal.outputs ?? [];
    const missing = roles.filter(role => {
      const artifact = saved.get(`${goal.projectId}:${role}`);
      return !artifact || hash(read(root, artifact.path)) !== artifact.sha256;
    });
    if (!missing.length) return null;
    return { key: `outlines:${missing.join(",")}`, instruction: `人物设定与全书大纲阶段尚缺：${missing.join("、")}。Story Director 保存人物档案后，同轮交接 Outline，重新解析并实际读取当前 Profiles，完成内部及投稿两份大纲；不重写本轮已完成项。全部保存并展示后等待人物与大纲确认，不进入卷纲或章纲。` };
  }
  if (goal.kind === "planning-chunks") {
    const task = json(root, `state/long-volume-planning/${goal.taskId}.json`);
    if (task.projectId !== goal.projectId || hash(JSON.stringify(task.binding)) !== goal.bindingSha256 || !Array.isArray(task.chunks)) return null;
    await verifyLongPlanningBinding({ projectDirectory: root, binding: task.binding });
    const remaining = task.chunks.filter(item => !object(item)?.sha256).map(item => object(item)?.index);
    for (const chunk of task.chunks.map(object)) if (chunk && typeof chunk.path === "string" && chunk.sha256 && hash(read(root, chunk.path)) !== chunk.sha256) return null;
    if (!remaining.length) {
      try { if (json(root, `planning/chapters/batches/${goal.taskId}.json`).status === "published") return null; } catch { /* publish remains in this phase */ }
      return { key: "publish", instruction: `章纲任务 ${goal.taskId} 的分段已完成，但整批完整章纲尚未发布。调用prepare_long_volume_chapter_batch，使用原projectId、taskId=${goal.taskId}及任务中的卷号、章节范围和planPath，恢复同一任务并自动完成原发布；只有publication.status=published且返回正式清单才可声称正式章纲已保存。展示整批后等待用户确认；不重新生成分段，不自动批准章纲或启动正文。` };
    }
    return { key: `chunks:${remaining.join(",")}`, instruction: `当前章纲任务 ${goal.taskId} 尚有未完成分段 ${remaining.join("、")}。恢复同一 taskId，继续保存其余完整章纲，不重复生成已保存分段，不扩大范围；全部发布并展示后等待章纲及正文启动确认。` };
  }
  if (goal.kind === "chapter-plans") {
    const paths = object(runtime.persisted_checkpoint?.artifact_paths)?.chapter_outlines;
    const chapters = object(paths);
    if (!chapters) return null;
    const records = Object.entries(chapters).map(([chapter, path]) => ({ chapter: Number(chapter), contract: validateShortPlanningContent(read(root, String(path)), "chapter-outline") }));
    const final = records.find(item => item.contract.isFinal);
    if (final && Array.from({ length: final.chapter }, (_, index) => index + 1).every(chapter => records.some(item => item.chapter === chapter))) return null;
    return { key: `chapter-plans:${records.map(item => item.chapter).sort((a, b) => a - b).join(",")}`, instruction: "整本短篇章纲尚未全部完成：按已确认全文大纲继续保存缺少的完整章纲直至真实终章，不新增故事范围，不用章节摘要替代完整章纲。全部保存并展示后等待本次整本正文启动确认，不边做章纲边写正文。" };
  }
  if (goal.kind === "prose") {
    if (goal.preparationId) {
      const prepared = json(root, `state/prose-inputs/${goal.preparationId}.json`);
      const pointer = await phaseDraft(workspaceRoot, goal.projectId, root, runtime.story_mode, goal.chapter!);
      if (!pointer || pointer.version < prepared.version) {
        const units = readdirSync(resolve(root, "state/prose-inputs")).filter(name => name.startsWith(`${goal.preparationId}-unit-`) && name.endsWith(".json"));
        return { key: `working:${goal.preparationId}:${units.length}`, instruction: `第 ${goal.chapter} 章尚无当前准备的完整保存稿。沿用 preparationId=${goal.preparationId} 和原 generationVariantId：working-segment 继续余下技术单元，working-draft 只执行原受控保存与回读，不重新生成已有稿件。完成后执行原完整 Editor 审稿；保留正文确认点。` };
      }
    }
    try { const step = await reviewStep(workspaceRoot, goal.projectId, root, runtime.story_mode, goal.chapter!); return step?.blocked ? null : step; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { key: `review:${goal.chapter}`, instruction: `第 ${goal.chapter} 章已保存后还须完成原 Editor 审稿。只审查当前稿，不重新调用 Writer，正常审后确认保留。` }; throw error; }
  }
  if (goal.kind === "continuity") {
    const pointer = await readCommittedProsePointer(root, "long", goal.chapter);
    if (!pointer || pointer.exportStatus !== "accepted" || pointer.reviewStatus !== "reviewed") return null;
    try { if (continuityComplete(root, goal.chapter!, pointer.sha256)) return null; } catch { /* continuity still needs its controlled step */ }
    return { key: `continuity:${goal.chapter}:${pointer.sha256}`, instruction: `第 ${goal.chapter} 章已实际采用，继续原 Continuity inspect/commit，读取当前确认稿并核对事实；不能把章纲当事实或伪造处理成功。单章完成后不擅自规划或写下一章。` };
  }
  if (goal.kind === "prose-batch") {
    const batch = json(root, "state/prose-batch-confirmation.json");
    if (batch.status !== "approved" || batch.batchId !== goal.batchId || batch.authorization !== "interactive-batch-start" || batch.bindingSha256 !== goal.bindingSha256) return null;
    const live = await captureNovelProseBatch({ workspaceRoot, projectId: goal.projectId, chapterStart: goal.chapter, chapterEnd: goal.chapterEnd, ...(goal.volume ? { volume: goal.volume } : {}) });
    if (live.bindingSha256 !== goal.bindingSha256) return null;
    for (let chapter = goal.chapter!; chapter <= goal.chapterEnd!; chapter++) {
      const pointer = await phaseDraft(workspaceRoot, goal.projectId, root, runtime.story_mode, chapter);
      if (pointer?.exportStatus !== "accepted" || pointer.reviewStatus !== "reviewed") {
		if (!pointer && runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1") {
			const dispatch = await describeLongProseBatchChapter({ workspaceRoot, projectId: goal.projectId, chapter });
			if (dispatch) return { key: `batch:${chapter}:new`, instruction: `已授权整批当前需完成第 ${chapter} 章。${dispatch.instruction}\n当前章参数：${JSON.stringify(dispatch.arguments)}\n已有原动作或准备则只恢复原ID。成功采用后先完成原Continuity，再按本批范围继续；第 ${goal.chapterEnd} 章后直接核验交付并结束。` };
		}
        const step = await reviewStep(workspaceRoot, goal.projectId, root, runtime.story_mode, chapter);
        if (step?.blocked) return null;
        return { key: `batch:${chapter}:${pointer?.sha256 ?? "new"}:${step?.key ?? "adopt"}`,
          ...(step?.recoveryPreparationId ? { recoveryPreparationId: step.recoveryPreparationId } : {}),
          instruction: `整批 ${goal.chapter}—${goal.chapterEnd} 章已通过本次真实启动确认，当前需完成第 ${chapter} 章。${step?.instruction ?? "读取当前审稿结论，只有通过原审稿及风险门才能沿批次依据采用；未解决阻断则说明具体原因并停止，不能伪造通过。"} 成功后按原顺序承接下一章，不逐章再问是否继续；只处理当前批次，整批完成后调用batchAction=finish核验并直接交付原文，不再弹验收确认，然后结束本批。` };
      }
      if (runtime.story_mode === "long") {
        try { if (continuityComplete(root, chapter, pointer.sha256)) continue; } catch { /* inspect/commit required */ }
        return { key: `batch-continuity:${chapter}:${pointer.sha256}`, instruction: `已批准整卷正文中，第 ${chapter} 章已采用但 Continuity 未绑定当前稿，先完成原连续性核验保存再推进下一章。成功章不再询问；不得超出第 ${goal.chapterEnd} 章，全部完成后核验并直接交付原文，不再弹验收确认。` };
      }
    }
    return { key: `batch-delivery:${goal.batchId}`, instruction: `第 ${goal.chapter}—${goal.chapterEnd} 章已完成保存、审稿和采用。调用confirm_novel_prose_review(batchAction=finish, projectId, batchId)核验并直接交付导出原文，不再要求用户验收；展示可打开的整本文稿与必要建议后结束，不再生成、润色或写下一卷。` };
  }
  return null;
}

export function savedPhaseArtifact(root: string, receipt: Data): Source | undefined {
  if (typeof receipt.path !== "string" || typeof receipt.sha256 !== "string") return;
  const actual = source(root, receipt.path);
  return actual.sha256 === receipt.sha256 ? actual : undefined;
}
