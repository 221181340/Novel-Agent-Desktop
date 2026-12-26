import type { AccountQuota, QuotaBalance } from "./account-quota-types.ts";

export function quotaAmount(balance: QuotaBalance): string {
  const symbol = balance.currency === "CNY" ? "¥" : balance.currency === "USD" ? "$" : `${balance.currency} `;
  return `${symbol}${balance.amount}`;
}

/** Keep the tightest shared window visible; every window remains in the details. */
export function quotaSummary(quota: AccountQuota): string {
  if (quota.status !== "available") return quota.status === "unsupported" ? "暂不支持" : quota.status === "unconfigured" ? "未连接" : "暂不可用";
  if (quota.windows.length) {
    const tightest = quota.windows.reduce((lowest, window) => window.remainingPercent < lowest.remainingPercent ? window : lowest);
    return `${tightest.label.replace(/额度|\s/gu, "")} ${tightest.remainingPercent}%`;
  }
  if (quota.balances.length) return `${quotaAmount(quota.balances[0])}${quota.balances.length > 1 ? ` +${quota.balances.length - 1}` : ""}`;
  if (quota.credits) return quota.credits.unlimited ? "点数不限额" : quota.credits.balance === null ? "查看详情" : `${quota.credits.balance} 点`;
  return "查看详情";
}
