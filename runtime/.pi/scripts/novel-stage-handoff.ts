import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { inspectPhaseRemainder, phaseObligationFromReceipt, savedPhaseArtifact, type PhaseObligation } from "./novel-phase-obligations.ts";
import { shortWorkflowWriteBlock } from "./short-workflow-write-guard.mjs";
import { LONG_PROSE_DISPATCH_POLICY } from "./long-prose-dispatch.mjs";
import { SHORT_PROSE_DISPATCH_POLICY } from "./short-prose-dispatch.mjs";
import { activeNovelSessionDomain } from "./novel-session-domain.mjs";
import { readNovelRevisionDraft } from "./novel-prose-revision.mjs";

const SHORT_PHASE_COMPLETION_POLICY = "短篇阶段完成规则：需求真实确认后完成故事候选并展示等待选择；选定候选后同轮完成全文大纲，先讲通主线与结局再写其中的读者导语，一起保存展示并等待确认；随后连续完成整本所有完整章纲，展示后等待本次真实正文启动确认。章纲修改、沉默或过去的无人值守偏好不能替代启动确认。批准后每章完成完整首稿、受控保存、既定完整独立短篇Editor及必要集中局部修订、统一复审和采用，再继续本批下一章，不逐章询问，不新增连续性保存阶段。普通建议不触发循环润色，真实审稿不能伪造通过。全部完成后直接核验、导出并交付整本原文，不再要求验收确认，不自动追加章节。单章、预览、只做人设或大纲、状态咨询保留原范围。用户暂停、取消、结果未知、必要来源确实缺失或必须改变已确认核心剧情时按原合同处理；已有事实可支持的局部纠错继续完成，不重新要求用户选择已有答案。";

export const SHORT_SELECTION_HANDOFF_POLICY = "短篇方向选择与大纲交接：用户选定候选后，保存 confirmed 方向只是本轮中间步骤；同一轮读取本域全文大纲规则、已确认需求和所选方向，先完成主线与结局，再按导语规则写出读者导语，一起保存为 short_full_outline 并展示等待确认。程序自动同步独立导语文件，不先写导语锁定剧情，不另设导语确认点，不得只说采用方向或下次再写就结束。待选细节可保持开放，不重复询问已明确事实。用户明确只保存选择、只要导语、暂不写大纲或要求暂停时遵从其范围；真实必要来源缺失或必须改变已确认核心剧情时说明具体阻碍。大纲和导语一起展示后等待实际确认，不自动进入章纲或正文。";
export const NOVEL_PHASE_COMPLETION_POLICY = "长篇创作阶段完成规则：工具调用结束、保存单个产物和模型技术分段都不是新增用户确认点。真实确认 Creation Brief 后继续候选并展示待选；记录候选选择后完成 Premise draft 并展示待确认，确认 Premise 后完成人物及两份全书大纲再等待。章纲批次先完成当前已授权整卷的所有完整章纲再展示等待实际正文启动确认。正文工作稿必须完成受控保存、完整 Editor 审稿和必要局部修订；只有本次有效整卷启动确认才允许成功章采用及本域连续性处理后接下一章，不逐章询问。单章和不分卷旧路径保留原范围；整批审后直接核验交付并导出原文，不再弹验收确认；完成后结束本批，不自动继续思考或润色。不把学习读取、准备预览、导入、只做人设/大纲/改名、状态咨询扩大成整书生成。不因正常审稿建议无限润色，不重试失败或结果未知的付费请求。遇到用户暂停、取消、缺少必要来源、无法保留开放信息且必须改变已确认事实/核心剧情的冲突或真实阻断，说明具体原因并停下，不能伪造成功、授权或确认。";
export const NOVEL_CLARIFICATION_POLICY = "创作澄清规则：先承接现有设定，能从上下文确定的内容不再问。未指定不等于缺少必填项；姓名、职业、叙事视角等普通创作选择在当前候选或草案中一致提出，随该阶段成果一起供用户选择确认，不另设逐项问答。用户说给几个选择或不要锁死，表示可以展示备选，不能把每个空白都变成开始创作的前置问题；用户明确保留待定时沿用身份称谓和开放信息，不强行补定。只把用户原话写成用户硬性约束，不把未填写扩写成一概不许构思。用户新增设定先吸收明确部分并按当前阶段完成修订；未指定人物对应关系时保留其称谓，不擅自绑定婚姻身份，也不为此先问。只有互相矛盾的已确认核心事实、用户指定但缺失的必要来源、必须超出授权或用户明确要求亲自决定且当前无法绕开的选择，才一次集中问清；能完成的本阶段工作先完成。回答视角、职业或补充设定不等于选定故事候选，必须展示完整候选并等待实际方向选择。正常的需求、方向、大纲（短篇含导语）和正文启动确认继续保留；已授权批次的审后交付不再确认，不代替用户确认。";

function phaseCompletionPolicy(domain: string | undefined): string {
  if (domain === "short") return SHORT_PHASE_COMPLETION_POLICY;
  if (domain === "long") return NOVEL_PHASE_COMPLETION_POLICY;
  return "创作阶段完成规则：先解析应用绑定项目的运行域，按本域实际工作流完成已授权阶段并保留用户确认边界；未确定运行域时不预设另一域的阶段、工具或规则。用户暂停、真实阻断和结果未知时保留原处理，不重复付费请求，不伪造成功或确认。";
}

interface PendingHandoff {
  projectId: string;
  premiseSha256: string;
  userEntryId: string;
  corrected: boolean;
}

interface SavedOutlineDelivery {
  projectId: string;
  userEntryId: string;
  outline: { path: string; sha256: string };
  sources: Array<{ path: string; sha256: string }>;
}

function latestUser(context: ExtensionContext): { id: string; text: string } | undefined {
  const entries = context.sessionManager.getBranch();
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry.type !== "message" || entry.message.role !== "user") continue;
    const content = entry.message.content;
    return { id: entry.id, text: typeof content === "string" ? content
      : content.filter(block => block.type === "text").map(block => block.text).join("\n") };
  }
}

function selectionPresentationPauseRequested(text: string): boolean {
  const presentation = /(?:核心设定|故事方案|(?:所选|选定|这条)方向)[^。；！？\n]{0,100}(?:展示|保存)[^。；！？\n]{0,24}(?:等我|待我).{0,8}确认/u.exec(text)?.[0];
  return Boolean(presentation && !/大纲|导语|章纲|正文/u.test(presentation));
}

export function selectionOnlyRequested(text: string): boolean {
  text = text.replace(/(?:不要|不能|不许|别|无需)(?:(?!继续|往下)[^，。；！？\n]){0,24}(?:暂停|停止|停下)/gu, "");
  if (selectionPresentationPauseRequested(text)) return true;
  return /(?:只|仅)(?:保存|记录)(?:选择|方向|候选)?|(?:只|仅)(?:写|要|改|修改)(?:故事)?导语|(?:不要|别|不)(?:写|生成)(?:全文)?大纲|暂停|停止|停下|(?:先|暂时)(?:不要|别|不)(?:继续|往下|(?:写|生成)(?:故事导语|导语|后续|下一步|[，。！？,.!?;；\s]|$))|(?:不要|别)(?:写|生成)(?:故事)?导语|(?:等我|待我).{0,8}(?:通知|下一步|回复|指示)/u.test(text);
}

function stillNeedsOutline(workspaceRoot: string, pending: PendingHandoff): boolean {
  try {
    const runtime = resolveNovelRuntime({ workspaceRoot, projectId: pending.projectId });
    if (runtime.story_mode !== "short" || !runtime.runtime_ready) return false;
    const paths = runtime.persisted_checkpoint?.artifact_paths as Record<string, unknown> | undefined;
    if (!paths || typeof paths.creation_brief !== "string" || typeof paths.premise !== "string" || paths.full_outline) return false;
    const premiseText = readFileSync(paths.premise, "utf8");
    if (createHash("sha256").update(premiseText).digest("hex") !== pending.premiseSha256) return false;
    const premise = JSON.parse(premiseText) as Record<string, unknown>;
    const brief = JSON.parse(readFileSync(paths.creation_brief, "utf8")) as Record<string, unknown>;
    return brief.project_id === pending.projectId && brief.status === "confirmed"
      && premise.status === "confirmed" && typeof premise.selected_candidate_id === "string";
  } catch { return false; }
}

/** Resume only unfinished work established by successful actions in this user run. */
export function registerNovelStageHandoff(pi: ExtensionAPI): void {
  let pending: PendingHandoff | undefined;
  let userRun = false;
  let correctionUsed = false;
  let generalGoal: PhaseObligation | undefined;
  let generalUserId: string | undefined;
  let generalUserText: string | undefined;
  let reviewRecovery: { projectId: string; preparationId: string } | undefined;
  let savedOutlineDelivery: SavedOutlineDelivery | undefined;
  const saved = new Map<string, { path: string; sha256: string }>();
  const corrections = new Set<string>();
  const responseGates = new Map<string, { userEntryId: string; stage: "candidates" | "selection" | "outline" }>();
  const failedShortReviews = new Map<string, { preparationId: string; chapter: unknown; repairs: Set<string> }>();
  const stopReviewLoop = (context: ExtensionContext, projectId: string, preparationId: string) => {
    const reason = `第 ${String(failedShortReviews.get(projectId)?.chapter ?? "当前")} 章审稿格式自动恢复未完成，原文和审稿已保留。已停止重复调用；不能改标题、换版本或重新付费审稿绕过。原审稿编号：${preparationId}，请查看回执中的具体错误和原审稿全文。`;
    pending = undefined; generalGoal = undefined; reviewRecovery = undefined;
    pi.sendMessage?.({ customType: "novel-review-recovery-stopped-v1", content: reason, display: true,
      details: { projectId, preparationId, modelCallRequired: false } }, { triggerTurn: false });
    context.abort();
    return { block: true, reason };
  };
  pi.on("tool_call", (event, context) => {
    const writeBlock = shortWorkflowWriteBlock(context.cwd, event.toolName, event.input);
    if (writeBlock) return { block: true, reason: writeBlock };
    const user = latestUser(context);
    const projectId = event.input.projectId;
    const failedReview = typeof projectId === "string" ? failedShortReviews.get(projectId) : undefined;
    if (failedReview && typeof projectId === "string") {
      const repair = JSON.stringify({ evidenceRepairs: event.input.evidenceRepairs, responseRepairJson: event.input.responseRepairJson });
      if (["run_short_prose_review", "record_novel_prose_review"].includes(event.toolName)) {
        if ((event.input.recoverPreparationId ?? event.input.preparationId) !== failedReview.preparationId
          || failedReview.repairs.has(repair)) return stopReviewLoop(context, projectId, failedReview.preparationId);
      } else if (["revise_novel_prose", "prepare_novel_prose_input", "generate_novel_prose"].includes(event.toolName)
        || event.toolName === "save_novel_artifact" && event.input.artifactType === "short_chapter_draft") {
        return stopReviewLoop(context, projectId, failedReview.preparationId);
      }
    }
    const gate = typeof projectId === "string" ? responseGates.get(projectId) : undefined;
    if (!user || !gate || user.id !== gate.userEntryId) return;
    const artifact = event.input.artifactType;
    const downstream = gate.stage !== "outline"
      ? ["short_story_lead", "short_full_outline", "short_chapter_outline", "short_chapter_draft"]
      : ["short_chapter_outline", "short_chapter_draft"];
    if (event.toolName === "save_novel_artifact" && downstream.includes(String(artifact))
      || gate.stage === "candidates" && event.toolName === "save_short_premise_contract" && event.input.status === "confirmed"
      || ["prepare_novel_prose_input", "generate_novel_prose"].includes(event.toolName)
      || event.toolName === "confirm_novel_prose_review" && event.input.batchAction === "start") {
      return { block: true, reason: `短篇${gate.stage === "candidates" ? "候选" : gate.stage === "selection" ? "所选核心设定（用户要求展示后等待）" : "全文大纲（含导语）"}刚在本轮保存；先展示完整成果并等待用户的实际回复，不能在同一轮自行确认或进入后续阶段。当前阶段内的修正仍可继续，不新增确认弹窗。` };
    }
  });
  pi.on("before_agent_start", event => {
    pending = undefined;
    correctionUsed = false;
    generalGoal = undefined;
    generalUserId = undefined;
    generalUserText = undefined;
    reviewRecovery = undefined;
    savedOutlineDelivery = undefined;
    saved.clear();
    corrections.clear();
    failedShortReviews.clear();
    userRun = event.messageType === "user";
    const domain = activeNovelSessionDomain(pi.getActiveTools?.() ?? []);
    const dispatch = domain === "short" ? SHORT_PROSE_DISPATCH_POLICY : domain === "long" ? LONG_PROSE_DISPATCH_POLICY : "";
    return { systemPrompt: [event.systemPrompt, domain === "short" ? SHORT_SELECTION_HANDOFF_POLICY : "",
      phaseCompletionPolicy(domain), NOVEL_CLARIFICATION_POLICY, dispatch,
      domain === "short" || domain === "long"
        ? "正文启动由你结合完整对话、最新用户回复、已展示章纲和实际保存进度理解，不按关键词判断。用户同意启动时调用confirm_novel_prose_review(batchAction=start)，将理解出的章节范围填入chapterStart、chapterEnd；继续承接上下文中的范围，用户明确改变才更新。用户要求修改、暂停或只是在提问时先处理其意图，确有歧义才询问。后端只核验真实回复、章纲版本及执行范围，不替你解析自然语言；以本次回执为准，不沿用历史报错，不要求固定口令或先授权整本再承诺中途停下。" : ""].filter(Boolean).join("\n\n") };
  });
  pi.on("agent_settled", () => { pending = undefined; generalGoal = undefined; reviewRecovery = undefined; savedOutlineDelivery = undefined; userRun = false; });
  pi.on("tool_result", async (event, context) => {
    const receipt = event.details && typeof event.details === "object" && !Array.isArray(event.details)
      ? event.details as Record<string, unknown> : undefined;
    const user = latestUser(context);
    if (generalGoal && (user?.id !== generalUserId || user?.text !== generalUserText)) {
      pending = undefined; generalGoal = undefined; reviewRecovery = undefined; return;
    }
    if (typeof event.input?.projectId === "string") {
      const projectId = event.input.projectId;
      const previous = failedShortReviews.get(projectId);
      if (event.isError && receipt?.code === "SHORT_REVIEW_RESPONSE_REQUIRES_REPAIR" && typeof receipt.preparationId === "string") {
        const failure = previous?.preparationId === receipt.preparationId ? previous
          : { preparationId: receipt.preparationId, chapter: event.input.chapter, repairs: new Set<string>() };
        if (receipt.automaticRecovery !== true) failure.repairs.add(JSON.stringify({ evidenceRepairs: event.input.evidenceRepairs, responseRepairJson: event.input.responseRepairJson }));
        failedShortReviews.set(projectId, failure);
        if (previous?.preparationId === receipt.preparationId) {
          stopReviewLoop(context, projectId, receipt.preparationId);
          return;
        }
        if (receipt.automaticRecovery === false) {
          pending = undefined; generalGoal = undefined; reviewRecovery = undefined;
          return;
        }
      } else if (!event.isError && previous && receipt?.preparationId === previous.preparationId && receipt?.reviewId) {
        failedShortReviews.delete(projectId);
      }
    }
    if (event.isError && userRun && generalGoal && user?.id === generalUserId
      && (generalGoal.kind === "prose-batch" || !selectionOnlyRequested(user.text))
      && event.input?.projectId === generalGoal.projectId) {
      if (event.toolName === "revise_novel_prose" && generalGoal.kind === "prose-batch"
        && receipt?.code === "SHORT_REVISION_SELECTION_INVALID" && receipt.modelCallRequired === false
        && receipt.projectId === generalGoal.projectId && receipt.chapter === event.input.chapter
        && receipt.draftVersion === event.input.draftVersion && receipt.draftSha256 === event.input.draftSha256) {
        try {
          const draft = await readNovelRevisionDraft({ workspaceRoot: context.cwd, projectId: generalGoal.projectId, chapter: receipt.chapter });
          const remainder = await inspectPhaseRemainder(context.cwd, generalGoal, saved);
          if (draft.runtime.story_mode === "short" && draft.draftVersion === receipt.draftVersion
            && draft.sha256 === receipt.draftSha256 && remainder) {
            const instruction = "局部修订选区校验未通过，本次没有发起模型请求。保留当前整本授权，调用 inspect_novel_revision_draft 读取当前原文，逐字复制连续选区后纠正本次参数；不能拼接不同段落，不能重新调用 Writer，不能扩大修改范围。若仍无法推进，说明具体阻碍并停止。";
            return { content: [...event.content, { type: "text" as const, text: instruction }],
              details: { ...receipt, recoveryInstruction: instruction } };
          }
        } catch { /* Source changes and real blockers still stop the batch. */ }
      }
      const preparationId = receipt?.code === "SHORT_REVIEW_RESPONSE_REQUIRES_REPAIR"
        ? receipt.preparationId : event.toolName === "record_novel_prose_review" && reviewRecovery?.projectId === generalGoal.projectId && event.input.preparationId === reviewRecovery.preparationId
          ? reviewRecovery.preparationId : undefined;
      if (typeof preparationId === "string") {
        try {
          const remainder = await inspectPhaseRemainder(context.cwd, generalGoal, saved);
          if (remainder?.recoveryPreparationId === preparationId) {
            reviewRecovery = { projectId: generalGoal.projectId, preparationId };
            return { content: [...event.content, { type: "text" as const, text: remainder.instruction }],
              details: { ...receipt, recoveryInstruction: remainder.instruction } };
          }
        } catch { /* Invalid/changed sources keep the ordinary blocking outcome. */ }
      }
    }
    const savedUnreviewed = ["saved-draft", "saved-revision"].includes(String(receipt?.status));
    const correctionPending = receipt?.status === "reviewed-needs-correction" && receipt.reviewStatus === "changes_required"
      && Array.isArray(receipt.revisionRequests) && receipt.revisionRequests.length > 0
      && Array.isArray(receipt.blockingRisks) && receipt.blockingRisks.length === 0;
    if (event.isError || receipt?.confirmed === false || receipt?.accepted === false && !savedUnreviewed && !correctionPending
      || ["blocked", "cancelled", "retry-cancelled", "request-recovery-required", "plan-change-required", "pending_review", "awaiting-confirmation", "awaiting-delivery-confirmation", "save-required", "saved-readback-required"].includes(String(receipt?.status))) {
      pending = undefined; generalGoal = undefined; reviewRecovery = undefined; return;
    }
    if (!event.isError && receipt && user) {
      const projectId = event.input?.projectId ?? receipt.project_id ?? receipt.projectId;
      const artifact = receipt.artifact_type ?? event.input?.artifactType;
      const stage = artifact === "short_premise_contract" && receipt.status === "draft" ? "candidates"
        : artifact === "short_premise_contract" && receipt.status === "confirmed" && selectionPresentationPauseRequested(user.text) ? "selection"
        : artifact === "short_full_outline" ? "outline" : undefined;
      if (typeof projectId === "string" && stage) {
        const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId });
        if (runtime.story_mode === "short" && runtime.runtime_ready) {
          responseGates.set(projectId, { userEntryId: user.id, stage });
          if (userRun && stage === "outline") {
            savedOutlineDelivery = undefined;
            try {
              const outline = savedPhaseArtifact(runtime.project_directory, receipt);
              const paths = runtime.persisted_checkpoint?.artifact_paths as Record<string, unknown> | undefined;
              if (outline && typeof paths?.creation_brief === "string" && typeof paths.premise === "string") {
                const sources = [paths.creation_brief, paths.premise].map(path => {
                  const local = relative(realpathSync(runtime.project_directory), realpathSync(path));
                  if (!local || local.startsWith("..") || isAbsolute(local)) throw new Error("outline source escapes project");
                  return { path, sha256: createHash("sha256").update(readFileSync(path, "utf8")).digest("hex") };
                });
                if (sources.every(source => savedPhaseArtifact(runtime.project_directory, source))) {
                  savedOutlineDelivery = { projectId, userEntryId: user.id, outline, sources };
                }
              }
            } catch { /* Only a verified successful save may supply fallback delivery. */ }
          }
        }
      }
    }
    if (userRun && receipt && user && (generalGoal?.kind === "prose-batch"
      || event.toolName === "confirm_novel_prose_review" && event.input?.batchAction === "start" && receipt.status === "approved"
      || !selectionOnlyRequested(user.text))) {
      try {
        const projectId = event.input?.projectId ?? receipt.project_id ?? receipt.projectId;
        if (typeof projectId === "string" && typeof receipt.artifact_type === "string") {
          const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId });
          const item = savedPhaseArtifact(runtime.project_directory, receipt);
          if (item) saved.set(`${projectId}:${receipt.artifact_type}`, item);
        }
        const goal = phaseObligationFromReceipt({ workspaceRoot: context.cwd, toolName: event.toolName,
          args: event.input ?? {}, receipt, userText: user.text, current: generalGoal });
        if (goal && (!generalUserId || generalUserId === user.id)) { generalGoal = goal; generalUserId = user.id; generalUserText = user.text; }
      } catch { generalGoal = undefined; } // Missing or changed sources never grant continuation.
    }
    if (!userRun || event.toolName !== "save_short_premise_contract" || receipt?.status !== "confirmed"
      || typeof receipt.project_id !== "string" || typeof receipt.sha256 !== "string"
      || !/^[a-f0-9]{64}$/u.test(receipt.sha256)) return;
    if (!user) return;
    if (selectionPresentationPauseRequested(user.text)) {
      const handoff = { state: "awaiting_user_response", requires_user_response: true,
        instruction: "用户明确限定本轮只处理所选方向或核心设定。现在展示已保存的完整核心设定并等待实际回复，不生成全文大纲、导语、章纲或正文；后续收到新授权再继续。" };
      return { content: [...event.content, { type: "text", text: JSON.stringify({ stage_handoff: handoff }) }],
        details: { ...receipt, stage_handoff: handoff }, structuredContent: event.structuredContent };
    }
    if (selectionOnlyRequested(user.text)) return;
    const next: PendingHandoff = { projectId: receipt.project_id, premiseSha256: receipt.sha256, userEntryId: user.id, corrected: correctionUsed };
    if (!stillNeedsOutline(context.cwd, next)) return;
    pending = next;
    const handoff = { state: "continue_current_phase", next_stage: "short_full_outline", requires_user_response: false,
      stop_after: "save_and_present_full_outline_with_lead_then_wait_for_user_confirmation", instruction: SHORT_SELECTION_HANDOFF_POLICY };
    return { content: [...event.content, { type: "text", text: JSON.stringify({ stage_handoff: handoff }) }],
      details: { ...receipt, stage_handoff: handoff }, structuredContent: event.structuredContent };
  });
  pi.on("turn_end", async (event, context) => {
    if (!event.continue && event.message.role === "assistant" && event.message.stopReason === "error"
      && event.outcome === "error" && savedOutlineDelivery && userRun && !context.signal?.aborted && !context.hasPendingMessages()) {
      const delivered = savedOutlineDelivery;
      savedOutlineDelivery = undefined;
      const user = latestUser(context);
      if (user?.id === delivered.userEntryId && !selectionOnlyRequested(user.text)) {
        try {
          const runtime = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: delivered.projectId });
          const current = runtime.persisted_checkpoint?.artifact_paths?.full_outline;
          if (runtime.story_mode === "short" && runtime.runtime_ready && typeof current === "string"
            && realpathSync(current) === realpathSync(delivered.outline.path)
            && [delivered.outline, ...delivered.sources].every(source => savedPhaseArtifact(runtime.project_directory, source))) {
            pending = undefined; generalGoal = undefined;
            return { entries: [...event.entries ?? [], { type: "custom_message" as const,
              customType: "novel-saved-outline-delivery-v1", display: true,
              content: `模型请求失败，最后的交付说明未能生成。本轮全文大纲与导语已保存并核验，以下直接展示保存原文。请确认或提出修改；尚未进入章纲或正文。\n\n${readFileSync(delivered.outline.path, "utf8")}`,
              details: { projectId: delivered.projectId, path: delivered.outline.path, sha256: delivered.outline.sha256,
                sources: delivered.sources, modelCallRequired: false, requiresUserResponse: true } }] };
          }
        } catch { /* Changed sources stay blocked; never retry an unknown request. */ }
      }
    }
    if ((!pending && !generalGoal) || event.continue || event.message.role !== "assistant" || event.message.stopReason !== "stop") return;
    const user = latestUser(context);
    const answer = event.message.content.filter(block => block.type === "text").map(block => block.text).join("\n");
    const optionalPlanningQuestion = (pending || generalGoal?.kind === "candidates")
      && /姓名|职业|叙事视角|视角跟随|人物称谓/u.test(answer)
      && !/原稿|原文|指定来源|必要来源|授权|已确认[^。\n]{0,30}(?:冲突|矛盾)|必须由(?:你|用户)决定/u.test(answer);
    if (!optionalPlanningQuestion && generalGoal?.kind !== "prose-batch"
      && /(?:缺少|缺失|尚未提供|无法确定)[^。\n]{0,80}(?:请提供|请补充|请你选择|需要你决定)/u.test(answer)) {
      pending = undefined; generalGoal = undefined; return;
    }
    if (generalGoal && !pending) {
      if (event.outcome !== "completed" || context.signal?.aborted || context.hasPendingMessages()
        || !user || user.id !== generalUserId || user.text !== generalUserText
        || generalGoal.kind !== "prose-batch" && selectionOnlyRequested(user.text)) { generalGoal = undefined; return; }
      let remainder;
      let domain: string;
      try {
        remainder = await inspectPhaseRemainder(context.cwd, generalGoal, saved);
        domain = resolveNovelRuntime({ workspaceRoot: context.cwd, projectId: generalGoal.projectId }).story_mode;
      } catch { generalGoal = undefined; return; }
      if (!remainder) { generalGoal = undefined; return; }
      // A concrete user question is a valid block; a routine "是否继续下一章"
      // inside an already approved batch is not.
      const key = `${generalGoal.projectId}:${generalGoal.kind}:${remainder.key}`;
      if (corrections.has(key)) {
        const projectId = generalGoal.projectId;
        generalGoal = undefined;
        return { entries: [...event.entries ?? [], { type: "custom_message" as const, customType: "novel-phase-incomplete-v1", display: true,
          content: "当前创作阶段尚未完整完成，已有成果已保留；请查看具体未完成项或阻碍。", details: { projectId, incomplete: remainder.instruction } }] };
      }
      corrections.add(key);
      return { continue: true, entries: [...event.entries ?? [], { type: "custom_message" as const, customType: "novel-phase-handoff-v1", display: false,
        content: `本轮阶段完成检查：${remainder.instruction}\n${phaseCompletionPolicy(domain)}\n${NOVEL_CLARIFICATION_POLICY}`, details: { projectId: generalGoal.projectId, stage: generalGoal.kind } }] };
    }
    if (!pending) return;
    if (event.outcome !== "completed" || context.signal?.aborted || context.hasPendingMessages()
      || user?.id !== pending.userEntryId || selectionOnlyRequested(user.text) || !stillNeedsOutline(context.cwd, pending)) {
      pending = undefined;
      return;
    }
    if (pending.corrected) {
      const projectId = pending.projectId;
      pending = undefined;
      return { entries: [{ type: "custom_message", customType: "novel-stage-handoff-incomplete-v1", display: true,
        content: "故事方向已保存，但本轮全文大纲（含导语）尚未完成。已有成果已保留，未进入章纲或正文。", details: { projectId, stage: "short_full_outline", status: "incomplete" } }] };
    }
    pending.corrected = true;
    correctionUsed = true;
    return { continue: true, entries: [{ type: "custom_message", customType: "novel-stage-handoff-v1", display: false,
      content: `本轮阶段交接检查：项目 ${pending.projectId} 的已确认方向已保存，但磁盘上尚无全文大纲（含导语）。${SHORT_SELECTION_HANDOFF_POLICY} ${NOVEL_CLARIFICATION_POLICY} 不要重复保存方向，不重试结果未知或失败的模型请求，不声称尚未落盘的成果已完成。`,
      details: { projectId: pending.projectId, stage: "short_full_outline", premiseSha256: pending.premiseSha256 } }] };
  });
}
