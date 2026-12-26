import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/** Only the actual application dialog can authorize an uncertain-cost retry. */
export function novelStageRetryAuthorizer(context: ExtensionContext, signal?: AbortSignal) {
  return async (detail: { stage: string; chapter: number; reason: string; requestDelivery: string; requestCreatedAt: string }) => {
    signal?.throwIfAborted();
    if (!context.hasUI) return null;
    const user = context.sessionManager.getBranch().findLast(entry => entry.type === "message" && entry.message.role === "user");
    const createdAt = Date.parse(detail.requestCreatedAt);
    if (user?.type !== "message" || !Number.isFinite(user.message.timestamp) || !Number.isFinite(createdAt) || user.message.timestamp <= createdAt) return null;
    const action = detail.stage === "review" ? "审稿" : detail.stage === "revision" ? "局部修订" : "正文生成";
    const message = detail.requestDelivery === "unknown"
      ? `${detail.reason === "user-cancelled" ? "上次由你停止" : "上次请求未完成"}，服务端结果或用量未知，重试可能产生额外用量。只恢复第${detail.chapter}章失败的${action}步骤，保留已完成正文和原要求。是否重试？`
      : `连接仍未恢复，自动重试已停止。只再尝试第${detail.chapter}章失败的${action}步骤，保留已完成进度。是否重试？`;
    const approved = await context.ui.confirm(`恢复${action}`, message, { signal });
    signal?.throwIfAborted();
    return approved ? { source: "interactive-retry", sessionId: context.sessionManager.getSessionId() }
      : { source: "interactive-cancelled", retryDeclined: true };
  };
}
