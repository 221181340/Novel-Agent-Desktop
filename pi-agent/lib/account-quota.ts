import { createHash } from "node:crypto";
import type { ProviderHeaders } from "@earendil-works/pi-ai";
import type { AccountQuota, QuotaBalance, QuotaWindow } from "./account-quota-types.ts";

export interface QuotaAccount {
  provider: string;
  providerName: string;
  kind: AccountQuota["kind"];
  baseUrl: string;
  apiKey?: string;
  headers?: ProviderHeaders;
}

type QuotaAdapter = "codex" | "deepseek" | "openrouter";
type QuotaRequest = (url: string, init: RequestInit) => Promise<Response>;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function decimal(value: unknown): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  return typeof value === "string" && /^-?\d+(?:\.\d+)?$/u.test(value) && Number.isFinite(Number(value)) ? value : null;
}

/** Match the effective endpoint, not a provider label that a custom proxy can reuse. */
export function quotaAdapter(account: QuotaAccount): QuotaAdapter | null {
  let url: URL;
  try { url = new URL(account.baseUrl); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/u, "");
  if (account.kind === "subscription" && account.provider === "openai-codex"
    && url.hostname === "chatgpt.com" && path === "/backend-api") return "codex";
  if (account.kind !== "api") return null;
  if (url.hostname === "api.deepseek.com" && ["", "/v1", "/beta"].includes(path)) return "deepseek";
  if (url.hostname === "openrouter.ai" && path === "/api/v1") return "openrouter";
  return null;
}

export function emptyAccountQuota(account: Pick<QuotaAccount, "provider" | "providerName" | "kind">,
  status: AccountQuota["status"], message: string, now = Date.now()): AccountQuota {
  return { provider: account.provider, providerName: account.providerName, kind: account.kind,
    status, message, checkedAt: new Date(now).toISOString(), plan: null, windows: [], balances: [], credits: null };
}

function codexWindow(value: unknown, id: string, now: number): QuotaWindow | null {
  const data = record(value);
  if (!data || typeof data.used_percent !== "number" || !Number.isFinite(data.used_percent)
    || data.used_percent < 0 || data.used_percent > 100) return null;
  const seconds = typeof data.limit_window_seconds === "number" ? data.limit_window_seconds : 0;
  const label = seconds === 604800 ? "每周额度" : seconds > 0 && seconds % 3600 === 0 ? `${seconds / 3600} 小时额度`
    : seconds > 0 && seconds % 60 === 0 ? `${seconds / 60} 分钟额度` : id === "primary" ? "主要周期" : "次要周期";
  const reset = typeof data.reset_at === "number" && Number.isFinite(data.reset_at) && data.reset_at > 0
    ? data.reset_at * 1000
    : typeof data.reset_after_seconds === "number" && Number.isFinite(data.reset_after_seconds) && data.reset_after_seconds >= 0
      ? now + data.reset_after_seconds * 1000 : null;
  return { id, label, remainingPercent: Math.round((100 - data.used_percent) * 10) / 10,
    resetsAt: reset !== null && Number.isFinite(new Date(reset).getTime()) ? new Date(reset).toISOString() : null };
}

export function parseAccountQuota(account: QuotaAccount, adapter: QuotaAdapter, body: unknown, now = Date.now()): AccountQuota {
  const data = record(body);
  if (!data) throw new Error("Invalid quota response");
  const quota = emptyAccountQuota(account, "available", "", now);
  if (adapter === "codex") {
    const limits = record(data.rate_limit);
    quota.windows = [codexWindow(limits?.primary_window, "primary", now), codexWindow(limits?.secondary_window, "secondary", now)]
      .filter((window): window is QuotaWindow => window !== null);
    const credits = record(data.credits);
    if (credits && (typeof credits.unlimited === "boolean" || decimal(credits.balance) !== null)) {
      quota.credits = { unlimited: credits.unlimited === true, balance: decimal(credits.balance) };
    }
    if (!quota.windows.length && !quota.credits) throw new Error("Missing subscription quota");
    const plans: Record<string, string> = { free: "Free", go: "Go", plus: "Plus", pro: "Pro", team: "Team", business: "Business", enterprise: "Enterprise", edu: "Edu" };
    quota.plan = typeof data.plan_type === "string" ? plans[data.plan_type] ?? "订阅账号" : null;
    quota.message = limits?.limit_reached === true || limits?.allowed === false ? "订阅周期额度已受限；额外点数是否可用以服务商为准。" : "订阅账号共享额度，不是 API 余额。";
    return quota;
  }
  if (adapter === "deepseek") {
    if (!Array.isArray(data.balance_infos)) throw new Error("Missing balance");
    quota.balances = data.balance_infos.flatMap((value): QuotaBalance[] => {
      const balance = record(value);
      const amount = decimal(balance?.total_balance);
      return amount !== null && (balance?.currency === "CNY" || balance?.currency === "USD")
        ? [{ label: "账户余额", amount, currency: balance.currency }] : [];
    });
    if (!quota.balances.length) throw new Error("Missing balance");
    quota.message = data.is_available === false ? "服务商报告当前余额不足以调用。" : "服务商余额，包含尚未过期的赠送金额。";
    return quota;
  }
  const key = record(data.data);
  const remaining = decimal(key?.limit_remaining);
  if (!key || (key.limit !== null && remaining === null)) throw new Error("Missing key allowance");
  if (remaining !== null) quota.balances = [{ label: "此 Key 剩余额度", amount: remaining, currency: "USD" }];
  quota.message = remaining === null ? "此 Key 未设置消费上限；账户余额需在服务商后台查看。" : "此 Key 的消费上限剩余金额，不代表账户总余额。";
  return quota;
}

export async function fetchAccountQuota(account: QuotaAccount, request: QuotaRequest = fetch, now = Date.now()): Promise<AccountQuota> {
  const adapter = quotaAdapter(account);
  if (!adapter) return emptyAccountQuota(account, "unsupported", account.kind === "subscription"
    ? "此订阅暂不支持读取额度，请查看服务商后台。"
    : "此 API 暂不支持读取余额，请查看服务商账单。", now);
  if (!account.apiKey) return emptyAccountQuota(account, "unconfigured", "尚未连接账号或 API Key。", now);
  const headers = new Headers({ Accept: "application/json", Authorization: `Bearer ${account.apiKey}` });
  let url: string;
  if (adapter === "codex") {
    // This account endpoint is not a public, versioned API. Schema changes fail
    // closed instead of inventing an allowance or switching to API billing.
    url = "https://chatgpt.com/backend-api/wham/usage";
    let accountId: unknown = account.headers?.["ChatGPT-Account-Id"] ?? account.headers?.["chatgpt-account-id"];
    if (!accountId) {
      try {
        const claims = record(JSON.parse(Buffer.from(account.apiKey.split(".")[1], "base64url").toString("utf8")));
        accountId = record(claims?.["https://api.openai.com/auth"])?.chatgpt_account_id;
      } catch { /* Opaque tokens may still be accepted without an account header. */ }
    }
    if (typeof accountId === "string" && accountId.length <= 256 && !/[\r\n]/u.test(accountId)) headers.set("ChatGPT-Account-Id", accountId);
  } else url = adapter === "deepseek" ? "https://api.deepseek.com/user/balance" : "https://openrouter.ai/api/v1/key";
  try {
    const response = await request(url, { method: "GET", headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000) });
    if (!response.ok) return emptyAccountQuota(account, response.status === 401 ? "unconfigured" : "error",
      response.status === 401 ? "登录已失效或 API Key 无效，请在设置中重新连接。"
        : response.status === 403 ? "当前凭据没有查询额度的权限。"
          : response.status === 429 ? "查询过于频繁，稍后自动更新。" : "额度服务暂不可用，稍后自动更新。", now);
    return parseAccountQuota(account, adapter, await response.json(), now);
  } catch {
    // Never expose upstream payloads, URLs, credentials or auth error messages.
    return emptyAccountQuota(account, "error", "额度暂时无法读取，请检查网络或稍后重试。", now);
  }
}

/** Account-bound cache; never shares a previous account's balance after login changes. */
export function createAccountQuotaReader(request: QuotaRequest = fetch, clock: () => number = Date.now) {
  const cache = new Map<string, { started: number; expires: number; pending: boolean; value: Promise<AccountQuota> }>();
  return (account: QuotaAccount, refresh = false): Promise<AccountQuota> => {
    const key = createHash("sha256").update(JSON.stringify(account)).digest("hex");
    const existing = cache.get(key);
    if (existing && (existing.pending || existing.expires > clock() && (!refresh || clock() - existing.started < 3000))) return existing.value;
    const value = fetchAccountQuota(account, request, clock());
    const entry = { started: clock(), expires: clock() + 15_000, pending: true, value };
    cache.set(key, entry);
    void value.then(() => { entry.pending = false; }, () => { entry.pending = false; });
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
    return value;
  };
}
