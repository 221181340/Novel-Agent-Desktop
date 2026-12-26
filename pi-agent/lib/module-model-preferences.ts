import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { MODEL_PREFERENCE_SCOPES, type ModelPreferenceScope } from "./model-preference-scope.ts";
import { normalizeModelSelection, type ModelSelection } from "./model-selection.ts";
import { withFileLock } from "./session-lock.ts";

export interface ModuleModelPreference {
  model: ModelSelection | null;
  defaultThinkingLevel: string;
  modelThinkingLevels: Record<string, string>;
}
interface PreferenceStore { version: 1; modules: Record<ModelPreferenceScope, ModuleModelPreference> }
const LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max", "auto"]);

async function writeStore(file: string, store: PreferenceStore): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(store, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
    await rename(temporary, file);
  } finally { await unlink(temporary).catch(() => {}); }
}

async function loadStore(file: string, cwd: string, agentDir: string, fallbackModel?: ModelSelection | null, initialize = true): Promise<PreferenceStore> {
  const content = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  if (content !== null) {
    const value = JSON.parse(content) as PreferenceStore;
    if (value.version !== 1 || !value.modules || MODEL_PREFERENCE_SCOPES.some(scope => {
      const entry = value.modules[scope];
      return !entry || (entry.model !== null && !normalizeModelSelection(entry.model)) || !LEVELS.has(entry.defaultThinkingLevel)
        || !entry.modelThinkingLevels || Object.values(entry.modelThinkingLevels).some(level => !LEVELS.has(level));
    })) throw new Error("模块模型偏好文件无效，请保留文件并检查，未重置设置");
    return value;
  }
  const settings = SettingsManager.create(cwd, agentDir);
  const provider = settings.getDefaultProvider(), modelId = settings.getDefaultModel();
  const model = provider && modelId ? { provider, modelId } : fallbackModel ?? null;
  const defaultThinkingLevel = settings.getDefaultThinkingLevel() ?? "medium";
  const levels = settings.getAllModelThinkingLevels();
  // Freeze every module together, before the first scoped or global mutation.
  // An unvisited module must not inherit another module's later choices.
  const modules = Object.fromEntries(MODEL_PREFERENCE_SCOPES.map(scope => [scope,
    { model, defaultThinkingLevel, modelThinkingLevels: { ...levels } },
  ])) as Record<ModelPreferenceScope, ModuleModelPreference>;
  const store: PreferenceStore = { version: 1, modules };
  if (initialize) await writeStore(file, store);
  return store;
}

export async function readModuleModelPreferences(options: { cwd: string; agentDir: string; fallbackModel?: ModelSelection | null; initialize?: boolean }): Promise<Record<ModelPreferenceScope, ModuleModelPreference>> {
  const file = path.join(options.agentDir, "module-model-preferences.json");
  return withFileLock(file, async () => (await loadStore(file, options.cwd, options.agentDir, options.fallbackModel, options.initialize)).modules);
}

export async function saveModuleModelPreference(options: {
  cwd: string; agentDir: string; scope: ModelPreferenceScope; selection: ModelSelection; thinkingLevel?: string;
}): Promise<void> {
  const file = path.join(options.agentDir, "module-model-preferences.json");
  await withFileLock(file, async () => {
    const store = await loadStore(file, options.cwd, options.agentDir);
    const preference = store.modules[options.scope];
    preference.model = options.selection;
    if (options.thinkingLevel) preference.modelThinkingLevels[`${options.selection.provider}/${options.selection.modelId}`] = options.thinkingLevel;
    await writeStore(file, store);
  });
}
