import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import { persistNovelAcceptedCosts, readNovelProjectCosts, type NovelCostTarget } from "./project-cost.ts";

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Application-owned binding, never the model's requested sibling project id. */
export function novelProjectCostExtension(project: { workspaceRoot: string; projectId: string; agentDirectory?: string }): InlineExtension {
  return { name: "novel-project-costs", hidden: true, factory(pi) {
    const pending = new Map<string, NovelCostTarget>();
    pi.on("tool_result", async (event) => {
      if (event.isError) return;
      const details = record(event.details) ? event.details : {};
      if (event.toolName === "read_novel_prose_cost") {
        try {
          const report = await readNovelProjectCosts(project);
          const acceptedVersions = report.acceptedVersions;
          const latest = acceptedVersions.at(-1);
          const lastAcceptedCost = latest ? { ...latest, attemptIds: undefined, versions: latest.versions?.map(({ chapter, version }) => ({ chapter, version })) } : null;
          const combined = { ...details, projectCost: { ...report, traces: undefined, acceptedVersions: undefined, acceptedVersionCount: acceptedVersions.length, lastAcceptedCost } };
          return { content: [{ type: "text" as const, text: JSON.stringify(combined) }], details: combined };
        } catch {
          const combined = { ...details, projectCost: { coverageComplete: false, errorCode: "PROJECT_COST_READ_FAILED" } };
          return { content: [{ type: "text" as const, text: JSON.stringify(combined) }], details: combined };
        }
      }
      const target: NovelCostTarget | null = event.toolName === "export_reviewed_novel_prose" && typeof details.exportId === "string"
        ? { kind: "export", id: details.exportId }
        : event.toolName === "confirm_novel_prose_review" && details.accepted === true && typeof event.input.reviewId === "string"
          ? { kind: "review", id: event.input.reviewId } : null;
      if (!target) return;
      pending.set(`${target.kind}:${target.id}`, target);
      try {
        const costSnapshot = await persistNovelAcceptedCosts(project, target);
        const combined = { ...details, costSnapshot: { ...costSnapshot, attemptIds: undefined } };
        return { content: [{ type: "text" as const, text: JSON.stringify(combined) }], details: combined };
      } catch {
        const combined = { ...details, costSnapshot: { coverageComplete: false, errorCode: "COST_SNAPSHOT_PENDING" } };
        return { content: [{ type: "text" as const, text: JSON.stringify(combined) }], details: combined };
      }
    });
    pi.on("agent_end", async () => {
      for (const [key, target] of pending) {
        try { await persistNovelAcceptedCosts(project, target, true); pending.delete(key); }
        catch { /* The retained incomplete snapshot remains visibly turnComplete=false; a later cost read reports the gap. */ }
      }
    });
  } };
}
