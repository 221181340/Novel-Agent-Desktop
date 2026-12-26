/**
 * Shared model-selection primitives used by the settings UI and model API.
 *
 * Keep provider in every identity: model ids are only unique inside a
 * provider, and dropping the provider is what made cross-provider choices
 * appear to be "stuck" in the client.
 */

export interface ModelSelection {
  provider: string;
  modelId: string;
}

export interface ModelCatalogEntry {
  provider: string;
  id: string;
  name?: string;
}

export function modelSelectionKey(selection: ModelSelection): string {
  return `${selection.provider}:${selection.modelId}`;
}

/**
 * Convert the legacy `provider:modelId` map key used by older model APIs into
 * the same provider-aware identity used by the live catalog. Plain model IDs
 * remain supported when the caller already knows the active provider.
 */
export function parseModelCatalogKey(key: string, fallbackProvider?: string): ModelSelection | null {
  const value = key.trim();
  if (!value) return null;
  const separator = value.indexOf(":");
  if (separator > 0 && separator < value.length - 1) {
    return { provider: value.slice(0, separator), modelId: value.slice(separator + 1) };
  }
  const provider = fallbackProvider?.trim();
  return provider ? { provider, modelId: value } : null;
}

/** Parse untrusted request/config data into a stable model reference. */
export function normalizeModelSelection(value: unknown): ModelSelection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const provider = typeof input.provider === "string" ? input.provider.trim() : "";
  const modelId = typeof input.modelId === "string" ? input.modelId.trim() : "";
  if (!provider || !modelId) return null;
  return { provider, modelId };
}

/**
 * Select the configured model when it is still available, otherwise use the
 * first catalog entry. The fallback is deliberately catalog-driven: no model
 * (including Luna) is privileged or baked into the desktop client.
 */
export function resolveDefaultModel(
  catalog: readonly ModelCatalogEntry[],
  configured: unknown,
): ModelSelection | null {
  const requested = normalizeModelSelection(configured);
  if (requested && catalog.some((model) => model.provider === requested.provider && model.id === requested.modelId)) {
    return requested;
  }
  const first = catalog[0];
  return first ? { provider: first.provider, modelId: first.id } : null;
}

export function isModelAvailable(
  catalog: readonly ModelCatalogEntry[],
  selection: ModelSelection,
): boolean {
  return catalog.some((model) => model.provider === selection.provider && model.id === selection.modelId);
}
