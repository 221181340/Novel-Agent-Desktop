import { createPiRuntime } from "@/lib/pi-runtime";
import { createAccountQuotaReader, emptyAccountQuota, quotaAdapter, type QuotaAccount } from "@/lib/account-quota";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const quotaGlobal = globalThis as typeof globalThis & { __novelAccountQuotaReader?: ReturnType<typeof createAccountQuotaReader> };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const providerId = params.get("provider")?.trim();
  const modelId = params.get("model")?.trim();
  const headers = { "cache-control": "no-store, private" };
  if (!providerId || providerId.length > 128 || !modelId || modelId.length > 512) {
    return Response.json({ error: "请选择有效模型后读取额度。" }, { status: 400, headers });
  }
  try {
    const { runtime: modelRuntime, registry } = await createPiRuntime();
    const model = registry.find(providerId, modelId);
    if (!model) return Response.json({ error: "当前模型不可用，请检查模型设置。" }, { status: 404, headers });
    const account: QuotaAccount = { provider: providerId, providerName: registry.getProviderDisplayName(providerId),
      kind: modelRuntime.isUsingSubscription(providerId) ? "subscription" : "api", baseUrl: model.baseUrl };
    if (!modelRuntime.hasConfiguredAuth(providerId)) return Response.json(
      emptyAccountQuota(account, "unconfigured", "尚未连接账号或 API Key。"), { headers });
    if (!quotaAdapter(account)) return Response.json(await (quotaGlobal.__novelAccountQuotaReader ??= createAccountQuotaReader())(account), { headers });
    const auth = await modelRuntime.getAuth(model, { signal: AbortSignal.timeout(12_000) });
    const authorization = Object.entries(auth?.auth.headers ?? {}).find(([name]) => name.toLowerCase() === "authorization")?.[1];
    account.apiKey = authorization === undefined ? auth?.auth.apiKey
      : typeof authorization === "string" ? /^Bearer\s+(\S+)$/iu.exec(authorization)?.[1] : undefined;
    account.headers = auth?.auth.headers;
    if (auth?.auth.baseUrl) account.baseUrl = auth.auth.baseUrl;
    const quota = await (quotaGlobal.__novelAccountQuotaReader ??= createAccountQuotaReader())(account, params.get("refresh") === "1");
    return Response.json(quota, { headers });
  } catch {
    return Response.json({ error: "额度暂时无法读取，请检查账号配置或稍后重试。" }, { status: 503, headers });
  }
}
