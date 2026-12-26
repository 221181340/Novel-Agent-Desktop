export const MODEL_PREFERENCE_SCOPES = ["long-fiction", "short-fiction", "short-continuation", "short-imitation", "hook-studio"] as const;
export type ModelPreferenceScope = typeof MODEL_PREFERENCE_SCOPES[number];

export function isModelPreferenceScope(value: unknown): value is ModelPreferenceScope {
  return MODEL_PREFERENCE_SCOPES.some(scope => scope === value);
}

export function modelPreferenceUrl(scope?: ModelPreferenceScope): string {
  return scope ? `/api/models?scope=${scope}` : "/api/models";
}
