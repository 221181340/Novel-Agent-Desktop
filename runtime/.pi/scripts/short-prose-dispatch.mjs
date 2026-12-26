import { resolveNovelRuntime } from './novel-domain-router.mjs';
import { resolve } from 'node:path';
import { assertNovelProseBatchChapter, finishNovelProseBatch } from './novel-prose-batch.mjs';
import { confirmNovelProseReview, exportReviewedNovelProse } from './novel-prose-publication.mjs';
import { runShortProseReview } from './short-prose-review-worker.mjs';

export const SHORT_PROSE_DISPATCH_POLICY = '短篇正文调度：章纲展示并由用户真实确认后，默认完成整本；用户明确写几章则只按启动回执chapterStart至chapterEnd执行，结束后停止，不能把批次末章当成全书终章。确认、开始写等自然回复直接交给原启动工具，不改成整本授权、不反复贴章纲。启动回执proseInputs含当前完整来源，本地选材可不用，直接prepare_novel_prose_input(generateAndSave=true)完成原Writer、保存回读、独立短篇Editor和通过稿采用；缺材料才inspect。实际问题集中局部修订；超过单次3处限制时中间saveResult=true且reviewAndAdopt=false，最后统一复审。reviewed-needs-correction和accepted=false不是取消，按已确认来源纠错后继续。已返回审稿或采用结果不重复save/commit/review/confirm，成功章不问是否继续。授权范围末章成功后自动核验导出并显示原稿及剩余建议；delivery已有display时简短告知完成并结束。旧动作无delivery时用batchAction=finish恢复交付。已有稿、准备或完整响应恢复原动作，不换ID或指令重新购买；必要来源缺失、需改变已确认剧情、结果未知或用户暂停时按原合同处理。短篇不使用长篇审稿工具、长篇规则或Continuity阶段。';

export const SHORT_BATCH_REVIEW_INSTRUCTION = '完整审查当前已保存稿及已确认来源，一次列全实质问题，普通建议不触发修改。若当前稿未兑现已确认事件或因果，先核对全文大纲、当前章纲和下一章纲的完整原文；已有来源能够支持的局部修复列revisionRequests，不把草稿或前轮误改当作高于确认来源的事实，不要求用户重新选择已有答案。局部修订后检查原问题及修改影响，保留真实重大问题，不重新搜集措辞建议。';

/** Called after the paid action checkpoint, so export failures retry only delivery. */
export async function deliverCompletedShortProseBatch(options, completed) {
  if (completed.status !== 'reviewed-and-adopted' || completed.accepted !== true
    || completed.confirmation?.batchComplete !== true) return completed;
  options.signal?.throwIfAborted();
  const runtime = resolveNovelRuntime(options);
  if (runtime.story_mode !== 'short' || !runtime.runtime_ready) throw new Error('short delivery requires a ready short runtime');
  const delivery = await finishNovelProseBatch({ ...options, batchId: completed.batchId });
  options.signal?.throwIfAborted();
  const exported = await exportReviewedNovelProse({ ...options, chapters: delivery.chapters.map(item => item.chapter) });
  return { ...completed, delivery: { ...delivery, export: exported,
    manuscriptPath: resolve(runtime.project_directory, exported.path) },
    nextStep: `本批第${delivery.chapters[0].chapter}—${delivery.chapters.at(-1).chapter}章原文已核验并导出，可在项目资料中打开。展示各章剩余建议后结束本批，不扩展到未授权章节，无需再调用finish或抄写全文，不重新生成或润色。` };
}

/** Keep the original saver, independent Editor and adoption contracts. */
export async function completeShortProseBatchStep(options, saved, complete, completedReview) {
  options.signal?.throwIfAborted();
  if (!['saved-draft', 'saved-revision'].includes(saved.status) || options.reviewAndAdopt === false) return saved;
  const runtime = resolveNovelRuntime(options);
  if (runtime.story_mode !== 'short' || !runtime.runtime_ready) throw new Error('short batch step requires a ready short runtime');
  const batch = await assertNovelProseBatchChapter({ ...options, allowDelivered: true });
  if (!batch) return saved;
  const review = completedReview ?? await runShortProseReview({ ...options, reviewInstruction: SHORT_BATCH_REVIEW_INSTRUCTION }, complete);
  options.signal?.throwIfAborted();
  const passing = review.reviewStatus === 'pass' && !review.blockingRisks.length && !review.revisionRequests.length;
  const confirmation = passing ? await confirmNovelProseReview({ ...options, reviewId: review.reviewId }, async () => {
    throw new Error('short batch authorization changed; no automatic new confirmation');
  }) : null;
  const accepted = confirmation?.accepted === true;
  return { ...saved, ...review, status: accepted ? 'reviewed-and-adopted' : 'reviewed-needs-correction',
    automaticallyConfirmed: accepted, requiresReview: false, accepted, confirmation,
    batchId: batch.batchId, nextChapter: accepted && options.chapter < batch.chapterEnd ? options.chapter + 1 : null,
    nextStep: accepted ? options.chapter < batch.chapterEnd
      ? '继续当前已批准范围内的下一章，读取本章真实采用稿；不要询问是否继续。'
      : '本批已到用户授权的最后一章，核验并导出本批原文交付后停止；不能继续范围外章节，不把批次末章当作全书终章，不另弹验收确认。'
      : '集中处理本轮实质问题；先核对已确认来源能否支持原范围内纠错，不重新生成首稿、不重复提交已保存版本、不因普通建议停下询问。真正缺少必要来源或需改变确认剧情时才报告具体阻碍。' };
}
