import { useCallback, useEffect, useState } from "react";
import {
  AGENT_DEFINITIONS,
  AgentId,
  AgentModelConfig,
  agentModelSettingKey,
  agentProviderSettingKey,
  defaultModelForAgentProvider,
  normalizeAgentModel,
} from "../config/agentModels";
import { getSetting, saveSetting } from "./store";

export const AGENT_MODELS_CHANGED_EVENT = "motionku:agent-models-changed";

export function emitAgentModelsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AGENT_MODELS_CHANGED_EVENT));
  }
}

export type AgentModelMap = Record<AgentId, AgentModelConfig>;

export function createDefaultAgentModelMap(): AgentModelMap {
  const out = {} as AgentModelMap;
  for (const agent of AGENT_DEFINITIONS) {
    out[agent.id] = {
      provider: "deepinfra",
      model: defaultModelForAgentProvider("deepinfra", agent.id),
    };
  }
  return out;
}

export async function loadAgentModelConfig(
  agentId: AgentId
): Promise<AgentModelConfig> {
  const rawModel = await getSetting(agentModelSettingKey(agentId)).catch(() => "");
  const cleanModel = (rawModel ?? "").trim();
  const model = cleanModel.includes("/")
    ? cleanModel
    : defaultModelForAgentProvider("deepinfra", agentId);
  return { provider: "deepinfra", model };
}

export async function loadAllAgentModelConfigs(): Promise<AgentModelMap> {
  const entries = await Promise.all(
    AGENT_DEFINITIONS.map(
      async (agent) => [agent.id, await loadAgentModelConfig(agent.id)] as const
    )
  );
  const out = createDefaultAgentModelMap();
  for (const [id, cfg] of entries) {
    out[id] = cfg;
  }
  return out;
}

export async function saveAgentModelConfig(
  agentId: AgentId,
  next: Pick<AgentModelConfig, "model"> & { provider?: "deepinfra" }
): Promise<void> {
  const model = normalizeAgentModel(next.model, "deepinfra", agentId);
  await Promise.all([
    saveSetting(agentProviderSettingKey(agentId), "deepinfra"),
    saveSetting(agentModelSettingKey(agentId), model),
  ]);
  emitAgentModelsChanged();
}

export async function saveAllAgentModelConfigs(
  models: Partial<Record<AgentId, string>>
): Promise<void> {
  const writes: Promise<void>[] = [];
  for (const agent of AGENT_DEFINITIONS) {
    const model = normalizeAgentModel(models[agent.id], "deepinfra", agent.id);
    writes.push(
      saveSetting(agentProviderSettingKey(agent.id), "deepinfra"),
      saveSetting(agentModelSettingKey(agent.id), model)
    );
  }
  await Promise.all(writes);
  emitAgentModelsChanged();
}

export function useAgentModelConfigs() {
  const [configs, setConfigs] = useState<AgentModelMap>(() =>
    createDefaultAgentModelMap()
  );
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    const next = await loadAllAgentModelConfigs();
    setConfigs(next);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void refresh();
    const handler = () => {
      void refresh();
    };
    window.addEventListener(AGENT_MODELS_CHANGED_EVENT, handler);
    return () => {
      window.removeEventListener(AGENT_MODELS_CHANGED_EVENT, handler);
    };
  }, [refresh]);

  const updateAgent = useCallback(
    async (agentId: AgentId, next: Pick<AgentModelConfig, "model">) => {
      setConfigs((prev) => ({
        ...prev,
        [agentId]: {
          provider: "deepinfra",
          model: next.model,
        },
      }));
      const cleanModel = next.model.trim();
      if (!cleanModel) return;
      await Promise.all([
        saveSetting(agentProviderSettingKey(agentId), "deepinfra"),
        saveSetting(agentModelSettingKey(agentId), cleanModel),
      ]);
    },
    []
  );

  const resetAgentToDefault = useCallback(async (agentId: AgentId) => {
    const defaultModel = defaultModelForAgentProvider("deepinfra", agentId);
    setConfigs((prev) => ({
      ...prev,
      [agentId]: {
        provider: "deepinfra",
        model: defaultModel,
      },
    }));
    await saveAgentModelConfig(agentId, { model: defaultModel });
  }, []);

  return { configs, loaded, refresh, updateAgent, resetAgentToDefault };
}
