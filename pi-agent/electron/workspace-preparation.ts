import path from "node:path";
import { Worker } from "node:worker_threads";

export interface WorkspacePreparationResult {
  workspaceRoot: string;
  copiedFiles: number;
  updatedFiles: number;
  preservedFiles: number;
  hashedFiles: number;
}

export function prepareWorkspaceInWorker(options: {
  templateRoot: string;
  workspaceRoot: string;
  signal?: AbortSignal;
  workerPath?: string;
}): Promise<WorkspacePreparationResult> {
  return new Promise((resolve, reject) => {
    options.signal?.throwIfAborted();
    const worker = new Worker(options.workerPath ?? path.join(__dirname, "novel-workspace-worker.js"), {
      workerData: { templateRoot: options.templateRoot, workspaceRoot: options.workspaceRoot },
    });
    let settled = false;
    const finish = (error?: Error, result?: WorkspacePreparationResult) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else if (result) resolve(result);
    };
    const abort = () => {
      finish(new Error("Workspace preparation cancelled"));
      void worker.terminate();
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    worker.once("message", (message: { result?: WorkspacePreparationResult; error?: string }) => {
      if (message.error) finish(new Error(message.error));
      else if (message.result) finish(undefined, message.result);
      else finish(new Error("Invalid workspace preparation response"));
    });
    worker.once("error", error => finish(error));
    worker.once("exit", code => { if (!settled) finish(new Error(`Workspace preparation exited before completion (${code})`)); });
  });
}
