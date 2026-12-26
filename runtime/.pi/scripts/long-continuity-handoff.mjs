import { inspectLongContinuityForUpdate } from "./long-continuity-persistence.mjs";

/** Read-only handoff. The existing source-audited commit remains mandatory. */
export async function prepareAcceptedLongContinuity(options) {
	options.signal?.throwIfAborted();
	try {
		const ledger = await inspectLongContinuityForUpdate({ ...options, chapter: undefined });
		if (ledger.migrationRequired) return { status: "migration-required", inspection: ledger };
		if (ledger.currentState.confirmedChapter >= options.chapter) {
			const inspection = await inspectLongContinuityForUpdate({ ...options, chapter: ledger.currentState.confirmedChapter });
			if (inspection.sourceRevision) return { status: "source-repair-required", inspection,
				instruction: "已采用正文换版；阅读sourceRevision旧稿、新稿及受影响后文，按原repair/sourceAudit合同修复当前截止章的台账。不能因cutoff已到达而跳过来源修复，不重跑Writer。" };
			return { status: "already-at-or-after-chapter", confirmedChapter: ledger.currentState.confirmedChapter,
				instruction: "当前连续性已到本章或之后，已核验全部当前采用稿来源；不重做Writer，也不覆盖后续事实。" };
		}
		const inspection = await inspectLongContinuityForUpdate(options);
		return { status: "ready", inspection, evidenceInstruction: inspection.evidenceInstruction,
			instruction: "本回执已从磁盘重新读取当前人物设定、用户要求、已采用完整正文、当前台账及相邻计划。直接依据实际正文提出本章事实变化并调用reconcile_long_continuity_changes(mode=commit)，不要重复inspect/read或重新调用Writer；逐字证据须包含对应subject，只有代词时扩大至明确指名的连续原段，不补写姓名。逐项处理stateReviewQueue：变化更新原ID，仍有效的填stateReview.retained及理由，防止过期待办遗留。重要的正文自然伏笔可按prose来源登记，普通细节不登记；回看不是强制回收。逐字证据和当前台账哈希由原提交合同核验，提交成功后才写下一章。计划仅标出需要核验的依赖，不建立事实。" };
	} catch (error) {
		options.signal?.throwIfAborted();
		return { status: "blocked", code: error.code ?? null, reason: error.message,
			instruction: "正文采用不代表连续性已完成；保留原稿，只解决此连续性阻碍，不重写Writer、不推进下一章。" };
	}
}
