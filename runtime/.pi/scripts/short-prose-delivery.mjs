import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** Display the verified manuscript bytes through the existing session renderer. */
export async function publishShortProseDelivery(pi, context, completed, signal) {
  const delivery = completed.delivery;
  if (!delivery) return completed;
  if (typeof pi.sendMessage !== 'function' || !context.sessionManager?.getBranch) return {
    ...completed, nextStep: '本次授权范围的原文已核验导出，可从项目资料中的整本文稿打开。展示各章剩余建议后结束，不继续范围外章节；不要重复生成、审稿或抄写全文。',
  };
  signal?.throwIfAborted();
  const text = await readFile(delivery.manuscriptPath, 'utf8');
  if (createHash('sha256').update(text).digest('hex') !== delivery.export.sha256) throw new Error('delivery manuscript changed before display');
  const alreadyShown = context.sessionManager.getBranch().some(entry => entry.type === 'custom_message'
    && entry.customType === '正文原稿' && entry.display === true
    && entry.details?.exportId === delivery.export.exportId && entry.details?.sha256 === delivery.export.sha256);
  if (!alreadyShown) {
    const advice = delivery.advisory.filter(item => item.advisory.length).map(item =>
      `第 ${item.chapter} 章：\n${item.advisory.map(value => `- ${value}`).join('\n')}`).join('\n\n');
    signal?.throwIfAborted();
    pi.sendMessage({ customType: '正文原稿', display: true,
      content: text + (advice ? `\n\n---\n\n审稿建议\n\n${advice}` : ''),
      details: { batchId: delivery.batchId, exportId: delivery.export.exportId, sha256: delivery.export.sha256 } }, { triggerTurn: false });
  }
  return { ...completed, delivery: { ...delivery, display: alreadyShown ? 'already-shown' : 'queued-in-session' },
    nextStep: '本次授权范围的完整原稿和剩余建议已由程序交付到会话，并可在项目资料的整本文稿打开。仅简短告知完成并结束本批，不继续范围外章节，不再读取、抄写、润色全文或重复finish；不要输出本地磁盘链接。' };
}
