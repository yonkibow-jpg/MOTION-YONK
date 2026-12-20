import { useCallback, useEffect, useState } from "react";
import {
  DEEPINFRA_DEFAULT_ENDPOINT,
  DEEPINFRA_DEFAULT_MEGAPIXELS,
  DEEPINFRA_DEFAULT_MODE,
  DEEPINFRA_DEFAULT_MODEL,
  DEEPINFRA_DEFAULT_STT_MODEL,
  DEEPINFRA_DEFAULT_TTS_MODEL,
  DeepInfraMegapixels,
  DeepInfraMode,
  DeepInfraSettings,
  formatDeepInfraButtonSuffix,
  normalizeDeepInfraEndpoint,
  normalizeDeepInfraMegapixels,
  normalizeDeepInfraMode,
  normalizeDeepInfraModel,
  normalizeDeepInfraSttModel,
  normalizeDeepInfraTtsModel,
} from "../config/deepinfra";
import { getSetting, saveSetting } from "./store";

export const IMAGE_PROVIDER_CHANGED_EVENT = "motionku:image-provider-changed";

export function emitImageProviderChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(IMAGE_PROVIDER_CHANGED_EVENT));
  }
}

export async function loadDeepInfraSettings(): Promise<DeepInfraSettings> {
  const [apiKey, endpoint, model, ttsModel, sttModel, mode, megapixels] = await Promise.all([
    getSetting("deepinfraApiKey").catch(() => ""),
    getSetting("deepinfraEndpoint").catch(() => ""),
    getSetting("deepinfraModel").catch(() => ""),
    getSetting("deepinfraTtsModel").catch(() => ""),
    getSetting("deepinfraSttModel").catch(() => ""),
    getSetting("deepinfraMode").catch(() => ""),
    getSetting("deepinfraMegapixels").catch(() => ""),
  ]);
  return {
    provider: "deepinfra",
    apiKey: apiKey.trim(),
    endpoint: normalizeDeepInfraEndpoint(endpoint),
    model: normalizeDeepInfraModel(model),
    ttsModel: normalizeDeepInfraTtsModel(ttsModel),
    sttModel: normalizeDeepInfraSttModel(sttModel),
    mode: normalizeDeepInfraMode(mode),
    megapixels: normalizeDeepInfraMegapixels(megapixels),
  };
}

export async function saveDeepInfraSettings(
  next: Omit<DeepInfraSettings, "provider">
): Promise<void> {
  await Promise.all([
    saveSetting("deepinfraApiKey", next.apiKey.trim()),
    saveSetting("deepinfraEndpoint", normalizeDeepInfraEndpoint(next.endpoint)),
    saveSetting("deepinfraModel", normalizeDeepInfraModel(next.model)),
    saveSetting("deepinfraTtsModel", normalizeDeepInfraTtsModel(next.ttsModel)),
    saveSetting("deepinfraSttModel", normalizeDeepInfraSttModel(next.sttModel)),
    saveSetting("deepinfraMode", normalizeDeepInfraMode(next.mode)),
    saveSetting("deepinfraMegapixels", normalizeDeepInfraMegapixels(next.megapixels)),
  ]);
  emitImageProviderChanged();
}

export function useImageProviderStatus() {
  const [settings, setSettings] = useState<DeepInfraSettings>({
    provider: "deepinfra",
    apiKey: "",
    endpoint: DEEPINFRA_DEFAULT_ENDPOINT,
    model: DEEPINFRA_DEFAULT_MODEL,
    ttsModel: DEEPINFRA_DEFAULT_TTS_MODEL,
    sttModel: DEEPINFRA_DEFAULT_STT_MODEL,
    mode: DEEPINFRA_DEFAULT_MODE,
    megapixels: DEEPINFRA_DEFAULT_MEGAPIXELS,
  });
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    const next = await loadDeepInfraSettings();
    setSettings(next);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void refresh();
    const handler = () => {
      void refresh();
    };
    window.addEventListener(IMAGE_PROVIDER_CHANGED_EVENT, handler);
    return () => {
      window.removeEventListener(IMAGE_PROVIDER_CHANGED_EVENT, handler);
    };
  }, [refresh]);

  const missingDeepInfraKey = !settings.apiKey.trim();

  const costSuffix = useCallback(
    (imageCount: number): string =>
      formatDeepInfraButtonSuffix(
        imageCount,
        settings.mode as DeepInfraMode,
        settings.megapixels as DeepInfraMegapixels
      ),
    [settings.mode, settings.megapixels]
  );

  return {
    ...settings,
    loaded,
    isDeepInfra: true,
    missingDeepInfraKey,
    costSuffix,
    refresh,
  };
}
