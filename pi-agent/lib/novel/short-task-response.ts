import type { ShortTaskProgress } from "./short-task-progress.ts";

type JsonRecord = Record<string, unknown>;
export async function readShortTaskResponse(response: Response, onProgress: (progress: ShortTaskProgress) => void): Promise<{ status: number; body: JsonRecord }> {
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) {
    return { status: response.status, body: await response.json() as JsonRecord };
  }
  if (!response.body) throw new Error("进度连接为空，请重新打开任务检查结果");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let result: { status: number; body: JsonRecord } | null = null;
  const consume = (line: string) => {
    if (!line.trim()) return;
    const value = JSON.parse(line);
    if (value.type === "progress" && value.progress && (value.progress.percent === null || Number.isFinite(value.progress.percent))) onProgress(value.progress);
    if (value.type === "result") result = { status: value.status, body: value.result };
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let index: number;
      while ((index = pending.indexOf("\n")) !== -1) {
        consume(pending.slice(0, index));
        pending = pending.slice(index + 1);
      }
      if (done) { consume(pending); break; }
    }
  } finally { reader.releaseLock(); }
  if (!result) throw new Error("进度连接中断，尚未收到完成回执；请重新打开任务检查已保存结果");
  return result;
}
