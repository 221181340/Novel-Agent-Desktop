import type { ShortTaskEditorReview } from "@/lib/novel/short-task-editor";

export function ShortTaskEditorReport({ review }: { review?: ShortTaskEditorReview | null }) {
  if (!review) return null;
  return (
    <section className="mt-3 border border-border-subtle bg-bg-elevated p-3" aria-label="独立编辑审稿">
      <h4 className="text-[12px] font-semibold text-text-strong">独立编辑审稿</h4>
      <p className="mt-2 whitespace-pre-wrap text-[12px] leading-6 text-text-muted">{review.reviewText}</p>
      {review.blockingRisks.length > 0 && <ul className="mt-3 space-y-2 text-[12px] leading-5 text-danger">{review.blockingRisks.map((risk, index) => <li key={index}><strong>{risk.description}</strong><p className="mt-1 text-text-muted">原文：{risk.evidence}</p>{risk.repairRoute && <p>{risk.repairRoute === "plan" ? "需要调整并重新确认计划，不能靠局部润色解决。" : "可在已确认计划内局部修订。"}</p>}</li>)}</ul>}
      {review.advisory.length > 0 && <details className="mt-3 text-[12px] leading-5 text-text-muted"><summary>编辑建议 · {review.advisory.length} 项</summary><ul className="mt-2 space-y-2">{review.advisory.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
    </section>
  );
}
