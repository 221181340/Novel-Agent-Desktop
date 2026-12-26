export type NodeProxySource = "environment" | "system" | "direct";

export interface NodeProxyEnvironment {
  env: Record<string, string>;
  source: NodeProxySource;
  proxyEnabled: boolean;
}

const LOCAL_PROXY_BYPASS = ["127.0.0.1", "localhost", "::1"];

function firstValue(...values: Array<string | undefined>): string | undefined {
  return values.map((value) => value?.trim()).find(Boolean);
}

function normalizeProxyUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^https?:\/\//iu.test(value)) return value;
  return `http://${value}`;
}

function proxyFromElectronResolution(resolvedProxy: string): string | undefined {
  for (const rule of resolvedProxy.split(";")) {
    const match = /^\s*(?:PROXY|HTTPS?|HTTP)\s+(.+?)\s*$/iu.exec(rule);
    if (match?.[1]) return normalizeProxyUrl(match[1]);
  }
  return undefined;
}

function withLocalBypass(value: string | undefined): string {
  const entries = (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const seen = new Set(entries.map((entry) => entry.toLocaleLowerCase("en-US")));
  for (const localAddress of LOCAL_PROXY_BYPASS) {
    if (!seen.has(localAddress.toLocaleLowerCase("en-US"))) entries.push(localAddress);
  }
  return entries.join(",");
}

/**
 * Build the environment for the standalone Next.js Node process.
 *
 * Node reads proxy settings when it starts, so this object must be supplied to
 * spawn(). Electron's resolveProxy result bridges Windows/macOS system proxy
 * settings for users who launch the desktop app without shell environment
 * variables.
 */
export function buildNodeProxyEnvironment(
  sourceEnvironment: Record<string, string | undefined>,
  resolvedSystemProxy = "DIRECT",
): NodeProxyEnvironment {
  const desktopProxy = normalizeProxyUrl(firstValue(sourceEnvironment.PI_DESKTOP_PROXY));
  const inheritedHttpProxy = normalizeProxyUrl(firstValue(
    sourceEnvironment.HTTP_PROXY,
    sourceEnvironment.http_proxy,
    sourceEnvironment.ALL_PROXY,
    sourceEnvironment.all_proxy,
  ));
  const inheritedHttpsProxy = normalizeProxyUrl(firstValue(
    sourceEnvironment.HTTPS_PROXY,
    sourceEnvironment.https_proxy,
    sourceEnvironment.ALL_PROXY,
    sourceEnvironment.all_proxy,
  ));
  const systemProxy = proxyFromElectronResolution(resolvedSystemProxy);
  const environmentProxyExists = Boolean(desktopProxy || inheritedHttpProxy || inheritedHttpsProxy);
  const httpProxy = desktopProxy ?? inheritedHttpProxy ?? inheritedHttpsProxy ?? systemProxy;
  const httpsProxy = desktopProxy ?? inheritedHttpsProxy ?? inheritedHttpProxy ?? systemProxy;

  const env: Record<string, string> = {
    NODE_USE_ENV_PROXY: "1",
    NO_PROXY: withLocalBypass(firstValue(sourceEnvironment.NO_PROXY, sourceEnvironment.no_proxy)),
  };
  if (httpProxy) env.HTTP_PROXY = httpProxy;
  if (httpsProxy) env.HTTPS_PROXY = httpsProxy;

  return {
    env,
    source: environmentProxyExists ? "environment" : systemProxy ? "system" : "direct",
    proxyEnabled: Boolean(httpProxy || httpsProxy),
  };
}
