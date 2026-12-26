import { modelSelectionKey, normalizeModelSelection, type ModelSelection } from "./model-selection.ts";
import { modelPreferenceUrl, type ModelPreferenceScope } from "./model-preference-scope.ts";

export interface ModelPreferenceCatalog {
  defaultModel?: ModelSelection | null;
  savedModel?: ModelSelection | null;
  modelThinkingLevels?: Record<string, string>;
  thinkingLevels?: Record<string, string[]>;
  defaultThinkingLevel?: string;
}

/** Manual choices survive remounts immediately; server settings own persistence. */
export function createModelPreferenceClient(request: (url: string, init: RequestInit) => Promise<Response>, scope?: ModelPreferenceScope) {
  let latest: ModelSelection | null = null;
  const levels = new Map<string, string>();
  let pending: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  return {
    url: modelPreferenceUrl(scope),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => latest,
    flush: () => pending,
    preferredModel(catalog: ModelPreferenceCatalog): ModelSelection | null {
      return latest ?? normalizeModelSelection(catalog.savedModel ?? catalog.defaultModel);
    },
    preferredThinkingLevel(catalog: ModelPreferenceCatalog, selection: ModelSelection, fallback: string): string {
      const key = modelSelectionKey(selection);
      const override = levels.get(key) ?? catalog.modelThinkingLevels?.[key];
      if (override === "auto" && fallback === "auto") return "auto";
      const saved = override === "auto" ? catalog.defaultThinkingLevel : override ?? catalog.defaultThinkingLevel;
      return saved && catalog.thinkingLevels?.[key]?.includes(saved) ? saved : fallback;
    },
    save(selection: ModelSelection, thinkingLevel?: string): Promise<void> {
      const value = { ...selection, ...(thinkingLevel ? { thinkingLevel } : {}) };
      latest = { provider: selection.provider, modelId: selection.modelId };
      listeners.forEach(listener => listener());
      if (thinkingLevel) levels.set(modelSelectionKey(selection), thinkingLevel);
      // A slow earlier save must never overwrite the user's newer choice.
      const saved = pending.catch(() => {}).then(async () => {
        const response = await request(modelPreferenceUrl(scope), {
          method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(value),
        });
        if (!response.ok) throw new Error("模型偏好未能保存，请重新选择后重试");
      });
      pending = saved;
      return saved;
    },
  };
}

export const modelPreferences = createModelPreferenceClient((url, init) => fetch(url, init));
const moduleClients = new Map<ModelPreferenceScope, ReturnType<typeof createModelPreferenceClient>>();
export function getModuleModelPreferences(scope?: ModelPreferenceScope) {
  if (!scope) return modelPreferences;
  let client = moduleClients.get(scope);
  if (!client) {
    client = createModelPreferenceClient((url, init) => fetch(url, init), scope);
    moduleClients.set(scope, client);
  }
  return client;
}
