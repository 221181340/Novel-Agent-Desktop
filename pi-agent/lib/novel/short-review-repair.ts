import type { ShortTaskEditorReview } from "./short-task-editor.ts";

interface RepairReview {
  readyToExport: boolean;
  draftVersion: string;
  editorReview?: ShortTaskEditorReview;
  lengthCheck: { actualChars: number; minimumChars: number; maximumChars: number };
}

export type ShortRepairStopReason = "passed" | "plan-required" | "no-local-issues" | "unchanged" | "no-progress";

/** Every additional round must measurably reduce outstanding work; never clear a failed review. */
export async function repairShortReview<R extends RepairReview>(options: {
  review: R;
  issues: (review: R) => string[];
  revise: (review: R) => Promise<{ draftVersion: string }>;
  reviewDraft: (draftVersion: string) => Promise<R>;
}): Promise<{ review: R; repairAttempts: number; stopReason: ShortRepairStopReason }> {
  let review = options.review;
  let repairAttempts = 0;
  const remaining = (value: R) => ({
    count: options.issues(value).length,
    length: Math.max(0, value.lengthCheck.minimumChars - value.lengthCheck.actualChars, value.lengthCheck.actualChars - value.lengthCheck.maximumChars),
  });
  for (;;) {
    if (review.readyToExport) return { review, repairAttempts, stopReason: "passed" };
    if (review.editorReview?.blockingRisks.some(risk => risk.repairRoute === "plan")) return { review, repairAttempts, stopReason: "plan-required" };
    const before = remaining(review);
    if (!before.count) return { review, repairAttempts, stopReason: "no-local-issues" };
    const draft = await options.revise(review);
    repairAttempts++;
    if (draft.draftVersion === review.draftVersion) return { review, repairAttempts, stopReason: "unchanged" };
    review = await options.reviewDraft(draft.draftVersion);
    if (review.readyToExport) continue;
    const after = remaining(review);
    if (!(after.count < before.count || (after.count === before.count && after.length < before.length))) {
      return { review, repairAttempts, stopReason: "no-progress" };
    }
  }
}
