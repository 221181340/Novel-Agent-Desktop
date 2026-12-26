const NETWORK_FAILURE_PATTERN = /(?:fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT)/iu;

function errorChain(error: unknown): string[] {
  const messages: string[] = [];
  const visited = new Set<unknown>();
  let current: unknown = error;
  while (current && !visited.has(current) && messages.length < 5) {
    visited.add(current);
    if (current instanceof Error) {
      messages.push(current.message);
      const code = (current as Error & { code?: unknown }).code;
      if (typeof code === "string") messages.push(code);
      current = current.cause;
    } else {
      messages.push(String(current));
      break;
    }
  }
  return messages.filter(Boolean);
}

export function authLoginErrorMessage(error: unknown): string {
  const messages = errorChain(error);
  if (messages.some((message) => NETWORK_FAILURE_PATTERN.test(message))) {
    return "暂时无法连接模型登录服务。客户端已尝试使用系统网络与代理设置，请确认代理或 VPN 正在运行后重试。";
  }
  return messages[0] ?? "模型登录暂时失败，请稍后重试。";
}
