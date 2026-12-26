export function formatShortDialogueRatio(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) return "未统计";
  if (value === 0) return "0%";
  if (value < 0.001) return "<0.1%";
  return `${(value * 100).toFixed(1).replace(/\.0$/u, "")}%`;
}
