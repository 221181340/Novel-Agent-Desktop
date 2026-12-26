import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const hash = value => createHash("sha256").update(value).digest("hex");

async function readBound(root, path) {
  const base = await realpath(root), target = await realpath(resolve(root, path));
  const rel = relative(base, target);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("retrieval recovery path escapes root");
  return readFile(target, "utf8");
}

/** Recover only a fully persisted result of this failed local invocation. Never retries a model. */
export async function runShortRetrievalProcess(options, runtime, args, execute = exec) {
  const startedAt = Date.now();
  try {
    const { stdout } = await execute(process.execPath, args, { cwd: options.workspaceRoot, windowsHide: true,
      maxBuffer: 4 * 1024 * 1024, signal: options.signal, timeout: 60_000 });
    return JSON.parse(stdout);
  } catch (error) {
    if (options.signal?.aborted || error?.killed || !/PostQueuedCompletionStatus:\s*\(6\)/u.test(error?.stderr ?? "")) throw error;
    const directory = `state/evidence-receipts/chapter-${String(options.command === "retrieve-full-outline" ? 0 : options.chapter).padStart(4, "0")}`;
    let output;
    try { output = JSON.parse(error.stdout); } catch { /* The process can die after persisting but before printing. */ }
    const stage = options.command.replace(/^retrieve-/u, "");
    if (!["full-outline", "chapter-outline", "prose"].includes(stage)) throw error;
    let recovered;
    try {
      const names = await readdir(resolve(runtime.project_directory, directory));
      for (const name of names.filter(name => /^[a-f0-9-]{36}\.json$/u.test(name))) {
        if (output && output.receipt?.id !== name.slice(0, -5)) continue;
        const receipt = JSON.parse(await readBound(runtime.project_directory, `${directory}/${name}`));
        if (receipt.receipt_id !== name.slice(0, -5) || receipt.project_id !== runtime.project_id || receipt.stage !== stage
          || receipt.chapter !== (stage === "full-outline" ? 0 : options.chapter) || receipt.version !== (options.version ?? 1)
          || receipt.phase !== (options.phase ?? "pre_draft") || receipt.status !== "ready" || receipt.query !== options.query
          || receipt.is_final !== (stage === "full-outline" ? true : options.isFinal)
          || !Number.isFinite(Date.parse(receipt.created_at)) || Date.parse(receipt.created_at) < startedAt
          || Date.parse(receipt.created_at) > Date.now()
          || !["short-evidence-receipt-v2", "short-evidence-receipt-v3"].includes(receipt.schema_version)
          || !Array.isArray(receipt.inputs) || !receipt.inputs.length || !Array.isArray(receipt.evidence)) continue;
        if (!output && (receipt.evidence.length || !["continue-without-learning", "noRelevantEvidence"].includes(receipt.learning_status))) continue;
        if ((options.learning ?? "disabled") === "disabled" && receipt.learning_status !== "continue-without-learning") continue;
        if (options.expressionNeeds !== undefined && JSON.stringify(receipt.retrieval_intent?.expression_needs) !== JSON.stringify(options.expressionNeeds)) continue;
        for (const input of receipt.inputs) {
          if (hash(await readBound(runtime.project_directory, input.path)) !== input.sha256) throw new Error("retrieval recovery upstream changed");
        }
        if (hash(await readBound(options.workspaceRoot, receipt.evidence_index.path)) !== receipt.evidence_index.sha256) throw new Error("retrieval recovery index changed");
        if (recovered) throw new Error("retrieval recovery is ambiguous");
        recovered = output ?? { ok: true, command: options.command, status: receipt.learning_status,
          policy_version: receipt.policy_version, project_id: receipt.project_id, chapter: receipt.chapter, version: receipt.version,
          phase: receipt.phase, is_final: receipt.is_final, receipt: { id: receipt.receipt_id, path: `${directory}/${name}`, status: receipt.status },
          evidence_count: 0, work_count: 0, evidence: [], problems: receipt.problems, signals: receipt.signals,
          retrieval_intent: receipt.retrieval_intent, retrieval_intent_sha256: receipt.retrieval_intent_sha256, learning_reason: receipt.learning_reason };
        if (recovered.ok !== true || recovered.command !== options.command || recovered.project_id !== runtime.project_id) throw new Error("retrieval recovery response binding mismatch");
      }
    } catch (recoveryError) { throw new Error("Local retrieval failed and its saved result could not be verified", { cause: new AggregateError([error, recoveryError]) }); }
    if (!recovered) throw error;
    const log = resolve(runtime.project_directory, "state/runtime-diagnostics");
    await mkdir(log, { recursive: true });
    await appendFile(resolve(log, "retrieval-recovery.jsonl"), JSON.stringify({ at: new Date().toISOString(), command: options.command,
      receiptId: recovered.receipt.id, recovered: true, code: error.code ?? null, signal: error.signal ?? null,
      stderr: error.stderr, elapsedMs: Date.now() - startedAt }) + "\n");
    return { ...recovered, recovery: { kind: "verified-saved-receipt", processExitFailed: true } };
  }
}
