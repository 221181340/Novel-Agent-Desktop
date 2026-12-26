import { SettingsManager, getAgentDir } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { createPiRuntime } from "@/lib/pi-runtime";
import { isModelAvailable, normalizeModelSelection, resolveDefaultModel } from "@/lib/model-selection";
import { errorMessage, getRequestId, logApiError } from "@/lib/api-error";
import { saveModelPreference } from "@/lib/model-preference-settings";
import { isModelPreferenceScope } from "@/lib/model-preference-scope";
import { readModuleModelPreferences } from "@/lib/module-model-preferences";

type AvailableModel = { id: string; name: string; provider: string };

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const scope = new URL(request.url).searchParams.get("scope");
  if (scope !== null && !isModelPreferenceScope(scope)) return Response.json({ error: "模块标识无效" }, { status: 400 });
  const nameMap = new Map<string, string>();
  let modelList: { id: string; name: string; provider: string }[] = [];
  let defaultModel: { provider: string; modelId: string } | null = null;
  const thinkingLevels: Record<string, string[]> = {};
  const thinkingLevelMaps: Record<string, Record<string, string | null>> = {};
  const modelThinkingLevels: Record<string, string> = {};
  let defaultThinkingLevel: string | undefined;
  let savedModel: { provider: string; modelId: string } | null = null;

  try {
    const agentDir = getAgentDir();
    const { registry } = await createPiRuntime();
    const available = registry.getAvailable();
    modelList = available.map((m: { id: string; name: string; provider: string }) => ({
      id: m.id,
      name: m.name,
      provider: m.provider,
    }));
    for (const m of available) {
      const key = `${m.provider}:${m.id}`;
      nameMap.set(key, m.name);
      thinkingLevels[key] = getSupportedThinkingLevels(m);
      if (m.thinkingLevelMap) thinkingLevelMaps[key] = m.thinkingLevelMap;
    }

    const settings = SettingsManager.create(process.cwd(), agentDir);
    defaultThinkingLevel = settings.getDefaultThinkingLevel();
    for (const model of modelList) {
      const saved = settings.getModelThinkingLevel(model.provider, model.id);
      if (saved) modelThinkingLevels[`${model.provider}:${model.id}`] = saved;
    }
    const provider = settings.getDefaultProvider();
    const modelId = settings.getDefaultModel();
    savedModel = provider && modelId ? { provider, modelId } : null;
    // Keep the API contract provider-aware and catalog-valid. A stale
    // provider/model pair must not be combined with the first model from a
    // different provider (that pair can never be selected by the UI).
    defaultModel = resolveDefaultModel(
      modelList,
      provider && modelId ? { provider, modelId } : null,
    );
    const preferences = await readModuleModelPreferences({ cwd: process.cwd(), agentDir, fallbackModel: defaultModel });
    if (scope) {
      const preference = preferences[scope];
      savedModel = preference.model;
      defaultModel = resolveDefaultModel(modelList, preference.model);
      defaultThinkingLevel = preference.defaultThinkingLevel;
      for (const key of Object.keys(modelThinkingLevels)) delete modelThinkingLevels[key];
      for (const model of modelList) {
        const level = preference.modelThinkingLevels[`${model.provider}/${model.id}`];
        if (level) modelThinkingLevels[`${model.provider}:${model.id}`] = level;
      }
    }
  } catch {
    if (scope) return Response.json({ error: "无法读取本模块的模型偏好，请检查配置后重试" }, { status: 500 });
  }

  return Response.json({ models: Object.fromEntries(nameMap), modelList, defaultModel, savedModel, thinkingLevels, thinkingLevelMaps, modelThinkingLevels, defaultThinkingLevel });
}

/**
 * Persist the model used for newly-created sessions.
 *
 * The catalog is the authority here: callers cannot write an arbitrary model
 * id into settings.json (and a model must currently have usable auth). This
 * endpoint saves explicit model and reasoning preferences; custom provider
 * definitions remain owned by /api/models-config.
 */
export async function PUT(req: Request) {
  const requestId = getRequestId(req);
  try {
    const scope = new URL(req.url).searchParams.get("scope");
    if (scope !== null && !isModelPreferenceScope(scope)) return Response.json({ error: "模块标识无效" }, { status: 400 });
    const body: unknown = await req.json();
    const selection = normalizeModelSelection(body);
    if (!selection) {
      return Response.json(
        { error: "provider and modelId are required" },
        { status: 400, headers: { "x-request-id": requestId } },
      );
    }

    const agentDir = getAgentDir();
    const { registry } = await createPiRuntime();
    const available: AvailableModel[] = registry.getAvailable().map((model) => ({
      id: model.id,
      name: model.name,
      provider: model.provider,
    }));
    if (!isModelAvailable(available, selection)) {
      return Response.json(
        { error: `Model is not available: ${selection.provider}/${selection.modelId}` },
        { status: 409, headers: { "x-request-id": requestId } },
      );
    }

    const selectedModel = registry.find(selection.provider, selection.modelId);
    if (!selectedModel) return Response.json({ error: "Model not available" }, { status: 409 });
    await saveModelPreference({ cwd: process.cwd(), agentDir, selection,
      ...(scope ? { scope } : {}),
      thinkingLevel: (body as Record<string, unknown>).thinkingLevel,
      supportedLevels: getSupportedThinkingLevels(selectedModel) });
    return Response.json(
      { success: true, defaultModel: selection },
      { headers: { "x-request-id": requestId, "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof RangeError) return Response.json({ error: error.message }, { status: 400, headers: { "x-request-id": requestId } });
    logApiError({ route: "/api/models", method: "PUT", requestId, error });
    return Response.json(
      { error: errorMessage(error) },
      { status: 500, headers: { "x-request-id": requestId } },
    );
  }
}
