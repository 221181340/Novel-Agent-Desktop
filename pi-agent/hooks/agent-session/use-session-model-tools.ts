"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sendAgentCommand } from "@/lib/agent-client";
import { getPresetFromTools, PRESET_NONE, PRESET_DEFAULT, PRESET_FULL, type ToolEntry } from "@/components/ToolPanel";
import type { ThinkingLevelOption } from "./session-lifecycle-reset";
import { getModuleModelPreferences, type ModelPreferenceCatalog } from "@/lib/model-preference-client";
import type { ModelPreferenceScope } from "@/lib/model-preference-scope";
import type { ModelSelection } from "@/lib/model-selection";

type ModelListItem = { id: string; name: string; provider: string };

export type UseSessionModelToolsOptions = {
  isNew: boolean;
  modelsRefreshKey?: number;
  sessionIdRef: React.MutableRefObject<string | null>;
  activeModel: ModelSelection | null;
  modelPreferenceScope?: ModelPreferenceScope;
  setNewSessionModelExternal?: (model: { provider: string; modelId: string } | null) => void;
  setToolPresetExternal?: (preset: "none" | "default" | "full") => void;
};

export function useSessionModelTools(opts: UseSessionModelToolsOptions) {
  const {
    isNew,
    modelsRefreshKey,
    sessionIdRef,
    activeModel,
    modelPreferenceScope,
    setNewSessionModelExternal,
    setToolPresetExternal,
  } = opts;
  const modelPreferences = getModuleModelPreferences(modelPreferenceScope);

  const [modelNames, setModelNames] = useState<Record<string, string>>({});
  const [modelList, setModelList] = useState<ModelListItem[]>([]);
  const [modelThinkingLevels, setModelThinkingLevels] = useState<Record<string, string[]>>({});
  const [modelThinkingLevelMaps, setModelThinkingLevelMaps] = useState<
    Record<string, Record<string, string | null>>
  >({});
  const [newSessionModel, setNewSessionModelState] = useState<{
    provider: string;
    modelId: string;
  } | null>(null);
  const [toolPreset, setToolPreset] = useState<"none" | "default" | "full">("default");
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>("auto");
  const [currentModelOverride, setCurrentModelOverride] = useState<{
    provider: string;
    modelId: string;
  } | null>(null);
  const [pendingModel, setPendingModel] = useState<{
    provider: string;
    modelId: string;
  } | null>(null);

  const preferenceCatalog = useRef<ModelPreferenceCatalog>({});
  const manualModel = useRef<ModelSelection | null>(null);
  const modelChange = useRef<Promise<void>>(Promise.resolve());
  const waitForModelChanges = useCallback(() => modelChange.current, []);
  const setNewSessionModel = useCallback((model: ModelSelection | null) => {
    setNewSessionModelState(model);
    setNewSessionModelExternal?.(model);
  }, [setNewSessionModelExternal]);
  const setToolPresetState = setToolPresetExternal ?? setToolPreset;

  const loadTools = useCallback(async (sid: string) => {
    try {
      const tools = await sendAgentCommand<ToolEntry[]>(sid, { type: "get_tools" });
      if (tools && sessionIdRef.current === sid) {
        setToolPresetState(getPresetFromTools(tools));
      }
    } catch (e) {
      console.error("Failed to load tools:", e);
    }
  }, [sessionIdRef, setToolPresetState]);

  const handleModelChange = useCallback(
    async (provider: string, modelId: string) => {
      const selection = { provider, modelId };
      const level = modelPreferences.preferredThinkingLevel(preferenceCatalog.current, selection, "auto") as ThinkingLevelOption;
      const sid = sessionIdRef.current;
      manualModel.current = selection;
      setNewSessionModel(selection);
      setThinkingLevel(level);
      if (sid) setCurrentModelOverride(selection);
      // Queue the preference immediately, before awaiting SDK work, so a
      // later strength change remains the last save for the intended model.
      const saving = modelPreferences.save(selection, level);
      void saving.catch(() => {});
      const applying = modelChange.current.catch(() => {}).then(async () => {
        await saving;
        if (!sid) return;
        await sendAgentCommand(sid, { type: "set_model", provider, modelId });
        if (level !== "auto") await sendAgentCommand(sid, { type: "set_thinking_level", level });
        else if (modelPreferenceScope) await sendAgentCommand(sid, { type: "set_thinking_level", level: preferenceCatalog.current.defaultThinkingLevel ?? "medium" });
      });
      modelChange.current = applying;
      try {
        await applying;
      } catch (e) {
        console.error("Failed to set model:", e);
      }
    },
    [setNewSessionModel, sessionIdRef, modelPreferences, modelPreferenceScope]
  );

  const handleThinkingLevelChange = useCallback(async (level: ThinkingLevelOption) => {
    setThinkingLevel(level);
    const selection = manualModel.current ?? currentModelOverride ?? (modelPreferenceScope ? newSessionModel : activeModel ?? newSessionModel);
    const saving = selection ? modelPreferences.save(selection, level).catch(error => console.error("Failed to save reasoning preference:", error)) : Promise.resolve();
    const sid = sessionIdRef.current;
    const applying = modelChange.current.catch(() => {}).then(async () => {
      if (sid && (level !== "auto" || modelPreferenceScope)) await sendAgentCommand(sid, { type: "set_thinking_level",
        level: level === "auto" ? preferenceCatalog.current.defaultThinkingLevel ?? "medium" : level });
    });
    modelChange.current = applying;
    try {
      await applying;
    } catch (e) {
      console.error("Failed to set thinking level:", e);
    } finally {
      await saving;
    }
  }, [sessionIdRef, currentModelOverride, activeModel, newSessionModel, modelPreferences, modelPreferenceScope]);

  useEffect(() => { manualModel.current = null; }, [modelPreferenceScope]);

  const handleToolPresetChange = useCallback(
    async (preset: "none" | "default" | "full") => {
      const toolNames =
        preset === "none" ? PRESET_NONE : preset === "default" ? PRESET_DEFAULT : PRESET_FULL;
      setToolPresetState(preset);
      const sid = sessionIdRef.current;
      if (!sid) return;
      try {
        await sendAgentCommand(sid, { type: "set_tools", toolNames });
      } catch (e) {
        console.error("Failed to set tools:", e);
      }
    },
    [sessionIdRef, setToolPresetState]
  );

  useEffect(() => {
    let cancelled = false;
    // The catalog and persisted default can change from the settings modal;
    // never let a browser cache make a newly-created session appear stuck on
    // the previous model.
    fetch(modelPreferences.url, { cache: "no-store" })
      .then((r) => r.json())
      .then(
        (d: {
          models: Record<string, string>;
          modelList?: ModelListItem[];
          defaultModel?: { provider: string; modelId: string } | null;
          savedModel?: { provider: string; modelId: string } | null;
          thinkingLevels?: Record<string, string[]>;
          thinkingLevelMaps?: Record<string, Record<string, string | null>>;
          modelThinkingLevels?: Record<string, string>;
          defaultThinkingLevel?: string;
        }) => {
          if (cancelled) return;
          preferenceCatalog.current = d;
          setModelNames(d.models);
          if (d.thinkingLevels) setModelThinkingLevels(d.thinkingLevels);
          if (d.thinkingLevelMaps) setModelThinkingLevelMaps(d.thinkingLevelMaps);
          if (d.modelList) {
            setModelList(d.modelList);
            if (d.modelList.length > 0) {
              const def = modelPreferences.preferredModel(d);
              const match =
                def && d.modelList.find((m) => m.id === def.modelId && m.provider === def.provider);
              const selected = match
                ? { provider: match.provider, modelId: match.id }
                : def ?? { provider: d.modelList[0].provider, modelId: d.modelList[0].id };
              setNewSessionModel(selected);
              const savedLevel = modelPreferences.preferredThinkingLevel(d, selected, "auto") as ThinkingLevelOption;
              if (modelPreferenceScope || isNew || !activeModel) setThinkingLevel(savedLevel);
            }
          }
        }
      )
      .catch((err) => {
        console.error("Failed to load model list:", err);
      });
    return () => { cancelled = true; };
  }, [isNew, activeModel, modelsRefreshKey, setNewSessionModel, modelPreferences, modelPreferenceScope]);

  return {
    modelNames,
    modelList,
    modelThinkingLevels,
    modelThinkingLevelMaps,
    newSessionModel,
    toolPreset,
    setToolPreset,
    thinkingLevel,
    setThinkingLevel,
    currentModelOverride,
    setCurrentModelOverride,
    pendingModel,
    setPendingModel,
    setNewSessionModel,
    setToolPresetState,
    loadTools,
    handleModelChange,
    handleThinkingLevelChange,
    waitForModelChanges,
    handleToolPresetChange,
  };
}
