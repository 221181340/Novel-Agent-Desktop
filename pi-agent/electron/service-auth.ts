import { randomBytes } from "node:crypto";

export function createServiceCredential(): string {
  return randomBytes(32).toString("hex");
}

/** Credentials stay in the main process; neither preload nor page JS sees them. */
export function canAttachServiceCredential(options: {
  requestUrl: string;
  frameUrl?: string;
  resourceType: string;
  requestWebContentsId?: number;
  trustedWebContentsId: number;
  port: number | null;
}): boolean {
  if (!options.port || options.requestWebContentsId !== options.trustedWebContentsId) return false;
  const origin = `http://127.0.0.1:${options.port}`;
  try {
    if (new URL(options.requestUrl).origin !== origin) return false;
    return options.resourceType === "mainFrame"
      || (Boolean(options.frameUrl) && new URL(options.frameUrl!).origin === origin);
  } catch {
    return false;
  }
}

export function serviceRequestHeaders(options: Parameters<typeof canAttachServiceCredential>[0] & {
  requestHeaders: Record<string, string>;
  credential: string;
}): Record<string, string> {
  const headers = { ...options.requestHeaders };
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === "x-pi-desktop-token") delete headers[name];
  }
  if (options.credential && canAttachServiceCredential(options)) headers["x-pi-desktop-token"] = options.credential;
  return headers;
}
