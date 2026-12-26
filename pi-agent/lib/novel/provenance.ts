export type ProvenanceKind = "generated" | "author" | "restored" | "mixed" | "unknown";
export interface TextProvenance { schemaVersion: "text-origin-v1"; kind: ProvenanceKind; recordedAt: string; sourceVersion?: string; sha256?: string; paragraphs?: Array<{ start: number; end: number; kind: ProvenanceKind }> }
export function generationProvenance(provider: string | undefined, revision: boolean, recordedAt: string): TextProvenance {
  return { schemaVersion: "text-origin-v1", kind: provider === "local-restore" ? "restored" : revision ? "mixed" : provider ? "generated" : "unknown", recordedAt };
}
export const PROVENANCE_LABELS: Record<ProvenanceKind, string> = { generated: "客户端生成", author: "作者编辑", restored: "从保存版本恢复", mixed: "混合修改", unknown: "来源未知" };
export function provenanceLabel(value: unknown): string {
  if (!value || typeof value !== "object" || !("schemaVersion" in value) || value.schemaVersion !== "text-origin-v1" || !("kind" in value)) return PROVENANCE_LABELS.unknown;
  return PROVENANCE_LABELS[value.kind as ProvenanceKind] ?? PROVENANCE_LABELS.unknown;
}
export function paragraphProvenance(text: string, value: unknown, sha256: string) {
  const v = value as Partial<TextProvenance> | null;
  const valid = v?.schemaVersion === "text-origin-v1" && v.sha256 === sha256 && Array.isArray(v.paragraphs);
  const byRange = new Map<string, Array<{ kind: ProvenanceKind }>>();
  if (valid) for (const p of v!.paragraphs!) {
    if (!p || !Number.isSafeInteger(p.start) || !Number.isSafeInteger(p.end) || !Object.hasOwn(PROVENANCE_LABELS, p.kind)) continue;
    const key = p.start + ":" + p.end;
    byRange.set(key, [...(byRange.get(key) ?? []), p]);
  }
  return [...text.matchAll(/[^\r\n]+/gu)].filter(match => match[0].trim()).map(match => {
    const start = match.index, end = start + match[0].length;
    const entries = byRange.get(start + ":" + end) ?? [];
    return { start, end, text: match[0], kind: entries.length === 1 ? entries[0].kind : "unknown" as ProvenanceKind };
  });
}
