import { ImageProviderId } from "./deepinfra";

export type AgentId =
  | "penulis_cerita"
  | "sutradara"
  | "penjaga_konsistensi"
  | "prompt_engineer"
  | "pengarah_suara"
  | "kritikus"
  | "penjaga_biaya";

export type AgentProviderId = ImageProviderId;

export interface AgentDefinition {
  id: AgentId;
  name: string;
}

export const AGENT_DEFINITIONS: readonly AgentDefinition[] = [
  { id: "penulis_cerita", name: "Penulis Cerita" },
  { id: "sutradara", name: "Sutradara" },
  { id: "penjaga_konsistensi", name: "Penjaga Konsistensi" },
  { id: "prompt_engineer", name: "Prompt Engineer" },
  { id: "pengarah_suara", name: "Pengarah Suara" },
  { id: "kritikus", name: "Kritikus" },
  { id: "penjaga_biaya", name: "Penjaga Biaya" },
] as const;

export const DEFAULT_DEEPINFRA_TEXT_MODEL =
  "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo";
export const DEEPINFRA_TEXT_ENDPOINT =
  "https://api.deepinfra.com/v1/openai/chat/completions";

export const DEEPINFRA_UNKNOWN_PRICE_NOTE =
  "harga belum diketahui, cek di deepinfra.com";

export interface DeepInfraTextPriceSpec {
  inputPer1MUsd: number;
  outputPer1MUsd: number;
  contextTokens?: number;
}

export const DEFAULT_DEEPINFRA_MODEL_BY_AGENT: Record<AgentId, string> = {
  penulis_cerita: DEFAULT_DEEPINFRA_TEXT_MODEL,
  sutradara: DEFAULT_DEEPINFRA_TEXT_MODEL,
  penjaga_konsistensi: DEFAULT_DEEPINFRA_TEXT_MODEL,
  prompt_engineer: DEFAULT_DEEPINFRA_TEXT_MODEL,
  pengarah_suara: DEFAULT_DEEPINFRA_TEXT_MODEL,
  kritikus: "openai/gpt-oss-20b",
  penjaga_biaya: DEFAULT_DEEPINFRA_TEXT_MODEL,
};

export const KNOWN_DEEPINFRA_TEXT_PRICES: Record<string, DeepInfraTextPriceSpec> = {
  "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo": {
    inputPer1MUsd: 0.02,
    outputPer1MUsd: 0.04,
    contextTokens: 131072,
  },
  "openai/gpt-oss-20b": {
    inputPer1MUsd: 0.03,
    outputPer1MUsd: 0.14,
  },
};

export interface AgentModelConfig {
  provider: AgentProviderId;
  model: string;
}

export function getAgentName(agentId: AgentId): string {
  return AGENT_DEFINITIONS.find((a) => a.id === agentId)?.name ?? agentId;
}

export function agentProviderSettingKey(agentId: AgentId): string {
  return `agent_${agentId}_provider`;
}

export function agentModelSettingKey(agentId: AgentId): string {
  return `agent_${agentId}_model`;
}

export const ALL_AGENT_SETTING_KEYS: readonly string[] = AGENT_DEFINITIONS.flatMap(
  (a) => [agentProviderSettingKey(a.id), agentModelSettingKey(a.id)]
);

export function defaultModelForAgentProvider(
  _provider: AgentProviderId,
  agentId?: AgentId
): string {
  return (agentId && DEFAULT_DEEPINFRA_MODEL_BY_AGENT[agentId]) || DEFAULT_DEEPINFRA_TEXT_MODEL;
}

export function normalizeAgentProvider(_raw?: string): AgentProviderId {
  return "deepinfra";
}

export function normalizeAgentModel(
  raw: string | undefined,
  _provider: AgentProviderId,
  agentId?: AgentId
): string {
  const clean = (raw ?? "").trim();
  if (clean && clean.includes("/")) return clean;
  return defaultModelForAgentProvider("deepinfra", agentId);
}

export function getDeepInfraTextPrice(
  model: string
): DeepInfraTextPriceSpec | null {
  const clean = model.trim();
  if (!clean) return null;
  if (clean in KNOWN_DEEPINFRA_TEXT_PRICES) {
    return KNOWN_DEEPINFRA_TEXT_PRICES[clean];
  }
  const lower = clean.toLowerCase();
  const matchKey = Object.keys(KNOWN_DEEPINFRA_TEXT_PRICES).find(
    (k) => k.toLowerCase() === lower
  );
  return matchKey ? KNOWN_DEEPINFRA_TEXT_PRICES[matchKey] : null;
}

function formatUsdCompact(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  if (safe === 0) return "$0";
  if (safe < 0.0001) return `$${safe.toFixed(6).replace(".", ",")}`;
  if (safe < 0.01) return `$${safe.toFixed(4).replace(/0+$/, "").replace(".", ",")}`;
  return `$${safe.toFixed(2).replace(".", ",")}`;
}

export function formatDeepInfraTextPriceNote(model: string): string {
  const spec = getDeepInfraTextPrice(model);
  if (!spec) return DEEPINFRA_UNKNOWN_PRICE_NOTE;
  return `~${formatUsdCompact(spec.inputPer1MUsd)} in / ${formatUsdCompact(spec.outputPer1MUsd)} out per 1 jt token`;
}

export function estimateDeepInfraTextCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number
): number | null {
  const spec = getDeepInfraTextPrice(model);
  if (!spec) return null;
  const safeIn = Math.max(0, Number.isFinite(promptTokens) ? promptTokens : 0);
  const safeOut = Math.max(0, Number.isFinite(completionTokens) ? completionTokens : 0);
  return (safeIn / 1_000_000) * spec.inputPer1MUsd + (safeOut / 1_000_000) * spec.outputPer1MUsd;
}
