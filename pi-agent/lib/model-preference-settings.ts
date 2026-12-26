import { SettingsManager } from "@earendil-works/pi-coding-agent";
import type { ModelSelection } from "./model-selection.ts";
import type { ModelPreferenceScope } from "./model-preference-scope.ts";
import { readModuleModelPreferences, saveModuleModelPreference } from "./module-model-preferences.ts";

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** Validate before writing either field so invalid reasoning cannot change the model. */
export async function saveModelPreference(options: {
  cwd: string;
  agentDir: string;
  selection: ModelSelection;
  thinkingLevel?: unknown;
  supportedLevels: readonly string[];
  scope?: ModelPreferenceScope;
}): Promise<void> {
  const { thinkingLevel, selection } = options;
  const level = LEVELS.find(item => item === thinkingLevel);
  if (thinkingLevel !== undefined && thinkingLevel !== "auto"
    && (!level || !options.supportedLevels.includes(level))) throw new RangeError("所选模型不支持这个推理强度");
  if (options.scope) {
    await saveModuleModelPreference({ ...options, scope: options.scope, thinkingLevel: level ?? (thinkingLevel === "auto" ? "auto" : undefined) });
    return;
  }
  await readModuleModelPreferences(options);
  const settings = SettingsManager.create(options.cwd, options.agentDir);
  settings.setDefaultModelAndProvider(selection.provider, selection.modelId);
  if (level) settings.setModelThinkingLevel(selection.provider, selection.modelId, level);
  else if (thinkingLevel === "auto") settings.removeModelThinkingLevel(selection.provider, selection.modelId);
  await settings.flush();
  const errors = settings.drainErrors();
  if (errors[0]) throw errors[0].error;
}
