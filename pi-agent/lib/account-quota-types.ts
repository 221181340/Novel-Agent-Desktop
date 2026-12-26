export interface QuotaWindow {
  id: string;
  label: string;
  remainingPercent: number;
  resetsAt: string | null;
}

export interface QuotaBalance {
  label: string;
  amount: string;
  currency: string;
}

/** Provider-reported allowance only. Local token cost is never an account balance. */
export interface AccountQuota {
  provider: string;
  providerName: string;
  kind: "subscription" | "api";
  status: "available" | "unsupported" | "unconfigured" | "error";
  message: string;
  checkedAt: string;
  plan: string | null;
  windows: QuotaWindow[];
  balances: QuotaBalance[];
  credits: { unlimited: boolean; balance: string | null } | null;
}

export const ACCOUNT_QUOTA_REFRESH_EVENT = "novel-account-quota-refresh";
