type JsonRecord = Record<string, unknown>;
export interface ContinuationPlanDirection {
  planLabel: string;
  selectedLabel: string;
  changed: boolean;
  adoptedDirectionId: string | null;
}
const text = (value: unknown) => typeof value === "string" ? value : "";

/** Display saved provenance independently of the user's unsaved selection. */
export function continuationPlanDirection(plan: JsonRecord | null, candidates: JsonRecord | null, selectedId: string): ContinuationPlanDirection | null {
  if (!plan) return null;
  const list = (Array.isArray(candidates?.directions) ? candidates.directions : []).filter((item): item is JsonRecord => Boolean(item && typeof item === "object"));
  const savedId = text(plan.selectedDirectionId);
  const sameVersion = Boolean(plan.directionsVersion && plan.directionsVersion === candidates?.directionsVersion);
  const savedIndex = sameVersion && savedId ? list.findIndex(item => item.directionId === savedId) : -1;
  const selectedIndex = list.findIndex(item => item.directionId === selectedId);
  const snapshot = plan.selectedDirection && typeof plan.selectedDirection === "object" ? plan.selectedDirection as JsonRecord : null;
  const title = text(snapshot?.title) || (savedIndex >= 0 ? text(list[savedIndex].title) : "");
  const planLabel = title ? `${savedIndex >= 0 ? `走向 ${savedIndex + 1} · ` : ""}${title}` : "旧计划未记录所选走向";
  return {
    planLabel,
    selectedLabel: selectedIndex >= 0 ? `走向 ${selectedIndex + 1} · ${text(list[selectedIndex].title)}` : "尚未选择走向",
    changed: Boolean(selectedId && (!savedId || savedId !== selectedId || !sameVersion)),
    adoptedDirectionId: savedIndex >= 0 ? savedId : null,
  };
}
