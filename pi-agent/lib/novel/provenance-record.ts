import { createHash } from "node:crypto";
import { paragraphProvenance, type ProvenanceKind, type TextProvenance } from "./provenance.ts";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export function recordTextOrigin(text: string, kind: ProvenanceKind, recordedAt: string, sourceVersion?: string): TextProvenance {
  return { schemaVersion: "text-origin-v1", kind, recordedAt, ...(sourceVersion ? { sourceVersion } : {}), sha256: hash(text),
    paragraphs: [...text.matchAll(/[^\r\n]+/gu)].filter(match => match[0].trim()).map(match => ({ start: match.index, end: match.index + match[0].length, kind })) };
}
/** Only unique unchanged paragraphs inherit an earlier verified origin. */
export function recordEditedOrigin(before: string, after: string, previous: TextProvenance | null, input: "author" | "unknown", recordedAt: string): TextProvenance {
  const next = recordTextOrigin(after, before ? "mixed" : input, recordedAt);
  const prior = paragraphProvenance(before, previous, hash(before));
  const byText = new Map<string, typeof prior>();
  for (const span of prior) {
    const paragraph = before.slice(span.start, span.end);
    byText.set(paragraph, [...(byText.get(paragraph) ?? []), span]);
  }
  const counts = new Map<string, number>();
  for (const match of before.matchAll(/[^\r\n]+/gu)) counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
  next.paragraphs = next.paragraphs?.map(span => {
    const text = after.slice(span.start, span.end);
    const matches = byText.get(text) ?? [];
    if (counts.get(text) === 1 && matches.length === 1) return { ...span, kind: matches[0].kind };
    // Without edit ranges, changed old paragraphs cannot be attributed reliably.
    return { ...span, kind: !before ? input : "unknown" };
  });
  if (next.paragraphs?.length && next.paragraphs.every(p => p.kind === next.paragraphs![0].kind)) next.kind = next.paragraphs[0].kind;
  return next;
}
