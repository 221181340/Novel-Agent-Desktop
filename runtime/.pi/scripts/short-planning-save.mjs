import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { isShortPlanningV2, validateShortPlanningContent, validateShortPlanningReceipt } from "./short-planning-contract.mjs";
import { retrieveShortEvidence } from "./novel-prose-runtime.mjs";
import { shortPlanningSaveTarget } from "./short-planning-version.mjs";

/** Called under the artifact project lock. Only tool-facing planning saves allocate versions. */
export async function prepareManagedShortPlanningSave(input, retrieve = retrieveShortEvidence) {
  if (!input.manageShortPlanning || !["short_full_outline", "short_chapter_outline"].includes(input.artifactType)
    || typeof input.content !== "string" || !isShortPlanningV2(input.content)) return input;
  const runtime = resolveNovelRuntime({ workspaceRoot: input.cwd, projectId: input.projectId });
  if (runtime.story_mode !== "short" || !runtime.runtime_ready) throw new Error("managed short planning requires the bound short runtime");
  const stage = input.artifactType === "short_full_outline" ? "full-outline" : "chapter-outline";
  const contract = validateShortPlanningContent(input.content, stage);
  if (stage === "chapter-outline" && contract.chapter !== input.chapter) throw new Error("chapter number conflicts with saved outline");
  const chapter = stage === "full-outline" ? 0 : input.chapter;
  const { directory, base, latest, normalizedContent, same, version } = await shortPlanningSaveTarget({
    projectDirectory: runtime.project_directory, chapter, content: input.content });
  const receiptIds = input.evidenceReceiptIds ?? [];
  let source;
  if (receiptIds.length) {
    if (receiptIds.length !== 1 || !/^[a-f0-9-]{36}$/u.test(receiptIds[0])) throw new Error("planning requires exactly one valid evidence receipt");
    source = JSON.parse(await readFile(resolve(runtime.project_directory, `state/evidence-receipts/chapter-${String(chapter).padStart(4, "0")}/${receiptIds[0]}.json`), "utf8"));
    // A wrong project/stage or stale source remains a real error, never grounds for a fresh receipt.
    const target = source.status === "consumed" ? source.consumed_by?.target_relative_path : `${directory}/${base}-v${String(version).padStart(2, "0")}.md`;
    let original = normalizedContent;
    if (source.status === "consumed") {
      if (typeof target !== "string" || !new RegExp(`^${directory}/${base}(?:-v\\d+)?\\.md$`, "u").test(target)) throw new Error("consumed planning receipt target mismatch");
      original = await readFile(resolve(runtime.project_directory, target), "utf8");
    }
    await validateShortPlanningReceipt({ workspaceRoot: input.cwd, projectDirectory: runtime.project_directory, projectId: runtime.project_id,
      stage, chapter, version: source.version, targetRelativePath: target, normalizedContent: original, receiptIds,
      shortLearningDecisions: input.shortLearningDecisions });
    if (source.version === version && (source.status === "ready" || same)) return { ...input, version };
    if (source.learning_status !== "continue-without-learning") throw new Error("enabled learning requires a current-version receipt and matching evidence decisions");
  }
  // Same-content retries must retain the existing consumed receipt, not mint a new source binding.
  if (same && !source) {
    const receiptDirectory = resolve(runtime.project_directory, `state/evidence-receipts/chapter-${String(chapter).padStart(4, "0")}`);
    for (const name of await readdir(receiptDirectory)) {
      if (!/^[a-f0-9-]{36}\.json$/u.test(name)) continue;
      const receipt = JSON.parse(await readFile(resolve(receiptDirectory, name), "utf8"));
      if (receipt.status === "consumed" && receipt.version === version && receipt.consumed_by?.target_relative_path === `${directory}/${latest.name}`) {
        return { ...input, version, evidenceReceiptIds: [receipt.receipt_id] };
      }
    }
    throw new Error("existing planning content has no verifiable saved receipt");
  }
  const premise = source ? undefined : JSON.parse(await readFile(resolve(runtime.project_directory, "planning/premise-contract.json"), "utf8"));
  const selected = premise?.candidate_directions?.find(item => item.candidate_id === premise.selected_candidate_id);
  const query = source?.query ?? [selected?.title, selected?.story_direction, premise?.selection_result].filter(Boolean).join("；");
  if (!query) throw new Error("planning save requires a query grounded in the confirmed premise");
  const result = await retrieve({ workspaceRoot: input.cwd, projectId: runtime.project_id, command: `retrieve-${stage}`,
    chapter: chapter || undefined, version, isFinal: stage === "full-outline" || contract.isFinal,
    query, policy: "short-planning-v2", learning: "disabled", signal: input.signal });
  return { ...input, version, evidenceReceiptIds: [result.receipt.id], shortLearningDecisions: input.shortLearningDecisions ?? [] };
}
