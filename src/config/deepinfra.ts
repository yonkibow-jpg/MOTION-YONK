export type ImageProviderId = "deepinfra";
export type DeepInfraMode = "quality" | "speed" | "cost" | "max";
export type DeepInfraMegapixels = "0.25" | "0.5" | "1" | "2" | "4" | "8";

export const DEEPINFRA_DEFAULT_ENDPOINT = "https://api.deepinfra.com/v1/inference";
export const DEEPINFRA_DEFAULT_MODEL = "PrunaAI/p-image-2";
export const DEEPINFRA_DEFAULT_TTS_MODEL = "XiaomiMiMo/MiMo-V2.5-tts";
export const DEEPINFRA_DEFAULT_STT_MODEL = "openai/whisper-large-v3-turbo";
export const DEEPINFRA_TTS_MODEL_SUGGESTIONS = [
  "XiaomiMiMo/MiMo-V2.5-tts",
  "Qwen/Qwen3-TTS",
] as const;
export const DEEPINFRA_DEFAULT_MODE: DeepInfraMode = "quality";
export const DEEPINFRA_DEFAULT_MEGAPIXELS: DeepInfraMegapixels = "1";

export const DEEPINFRA_MODES: ReadonlyArray<{
  id: DeepInfraMode;
  label: string;
  pricePer1MpUsd: number;
  note: string;
}> = [
  { id: "quality", label: "quality", pricePer1MpUsd: 0.008, note: "Default · perkiraan $0,008 / gambar (1 MP)" },
  { id: "speed", label: "speed", pricePer1MpUsd: 0.006, note: "Cepat · perkiraan $0,006 / gambar (1 MP)" },
  { id: "cost", label: "cost", pricePer1MpUsd: 0.003, note: "Hemat · perkiraan $0,003 / gambar (1 MP)" },
  { id: "max", label: "max", pricePer1MpUsd: 0.03, note: "Maksimal · perkiraan $0,03 / gambar (1 MP)" },
];

export const DEEPINFRA_MEGAPIXELS_OPTIONS: readonly DeepInfraMegapixels[] = [
  "0.25",
  "0.5",
  "1",
  "2",
  "4",
  "8",
];

export const DEEPINFRA_MISSING_KEY_MESSAGE =
  "Isi API Key DeepInfra di Pengaturan dulu.";

export interface DeepInfraSettings {
  provider: ImageProviderId;
  apiKey: string;
  endpoint: string;
  model: string;
  ttsModel: string;
  sttModel: string;
  mode: DeepInfraMode;
  megapixels: DeepInfraMegapixels;
}

export function normalizeImageProvider(_raw?: string): ImageProviderId {
  return "deepinfra";
}

export function normalizeDeepInfraMode(raw?: string): DeepInfraMode {
  const clean = (raw ?? "").trim().toLowerCase();
  if (clean === "speed" || clean === "cost" || clean === "max" || clean === "quality") {
    return clean;
  }
  return DEEPINFRA_DEFAULT_MODE;
}

export function normalizeDeepInfraMegapixels(raw?: string): DeepInfraMegapixels {
  const clean = (raw ?? "").trim();
  return (DEEPINFRA_MEGAPIXELS_OPTIONS as readonly string[]).includes(clean)
    ? (clean as DeepInfraMegapixels)
    : DEEPINFRA_DEFAULT_MEGAPIXELS;
}

export function normalizeDeepInfraEndpoint(raw?: string): string {
  const clean = (raw ?? "").trim().replace(/\/+$/, "");
  return clean || DEEPINFRA_DEFAULT_ENDPOINT;
}

export function normalizeDeepInfraModel(raw?: string): string {
  const clean = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  return clean || DEEPINFRA_DEFAULT_MODEL;
}

export function normalizeDeepInfraTtsModel(raw?: string): string {
  const clean = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  return clean || DEEPINFRA_DEFAULT_TTS_MODEL;
}

export function normalizeDeepInfraSttModel(raw?: string): string {
  const clean = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  return clean || DEEPINFRA_DEFAULT_STT_MODEL;
}

export function estimateDeepInfraUnitUsd(
  mode: DeepInfraMode,
  megapixels: DeepInfraMegapixels
): number {
  const spec = DEEPINFRA_MODES.find((m) => m.id === mode) ?? DEEPINFRA_MODES[0];
  const mp = Number(megapixels);
  const safeMp = Number.isFinite(mp) && mp > 0 ? mp : 1;
  return spec.pricePer1MpUsd * safeMp;
}

export function formatDeepInfraUsd(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  let formatted: string;
  if (safe < 0.01 && safe > 0) {
    formatted = safe.toFixed(4).replace(/0$/, "");
    if (formatted.endsWith("00")) formatted = safe.toFixed(2);
  } else {
    formatted = safe.toFixed(3).replace(/0$/, "");
    if (formatted.endsWith(".")) formatted = formatted.slice(0, -1);
  }
  return `$${formatted.replace(".", ",")}`;
}

export function formatDeepInfraEstimateUsd(
  imageCount: number,
  mode: DeepInfraMode,
  megapixels: DeepInfraMegapixels
): string {
  const total = estimateDeepInfraUnitUsd(mode, megapixels) * Math.max(0, imageCount);
  return `perkiraan ${formatDeepInfraUsd(total)}`;
}

export function formatDeepInfraButtonSuffix(
  imageCount: number,
  mode: DeepInfraMode,
  megapixels: DeepInfraMegapixels
): string {
  return `(DeepInfra · ${formatDeepInfraEstimateUsd(imageCount, mode, megapixels)})`;
}
