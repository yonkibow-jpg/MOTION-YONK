import { base64ToBlob, blobToBase64 } from "./store";
import { measureAudioDuration } from "./audio";
import {
  DEEPINFRA_MISSING_KEY_MESSAGE,
  ImageProviderId,
} from "../config/deepinfra";
import { loadDeepInfraSettings } from "./imageProvider";
import { loadAgentModelConfig } from "./agentModels";
import { AgentId } from "../config/agentModels";
import { incrementSessionUsage } from "./usage";

export class AiApiError extends Error {
  status: number;
  code: string;
  unavailable?: boolean;
  detail?: string;
  finishReason?: string;
  provider?: ImageProviderId;
  agentId?: AgentId;

  constructor(
    message: string,
    status = 500,
    code = "AI_ERROR",
    unavailable = false,
    detail?: string,
    finishReason?: string,
    provider?: ImageProviderId,
    agentId?: AgentId
  ) {
    super(message);
    this.name = "AiApiError";
    this.status = status;
    this.code = code;
    this.unavailable = unavailable;
    this.detail = detail;
    this.finishReason = finishReason;
    this.provider = provider;
    this.agentId = agentId;
  }
}

export function isDeepInfraError(err: unknown): boolean {
  if (err instanceof AiApiError) {
    return err.provider === "deepinfra" || err.code.startsWith("DEEPINFRA_");
  }
  return false;
}

export function getErrorAgentId(err: unknown): AgentId | undefined {
  if (err instanceof AiApiError) {
    return err.agentId;
  }
  return undefined;
}

export function getErrorDetail(err: unknown): string {
  if (err instanceof AiApiError && err.detail) return err.detail;
  if (err instanceof Error && err.stack) return err.message;
  return "";
}

function buildHeaders(extraHeaders?: Record<string, string>): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(extraHeaders ?? {}),
  };
}

interface HttpPayloadMeta {
  status: number;
  contentType: string;
  rawSnippet: string;
  payloadKeys: string[];
  detail: string;
}

function formatHttpDetail(params: {
  status: number;
  contentType: string;
  payloadKeys: string[];
  rawSnippet: string;
  extra?: string;
}): string {
  const keysStr = params.payloadKeys.length ? params.payloadKeys.join(", ") : "(kosong)";
  const snippetStr = params.rawSnippet.trim() ? params.rawSnippet : "(kosong)";
  return `Status HTTP: ${params.status} | Content-Type: ${
    params.contentType || "(kosong)"
  } | Key payload: ${keysStr} | Body (200 kar): ${snippetStr}${
    params.extra ? ` | ${params.extra}` : ""
  }`;
}

async function postJsonWithMeta<T>(
  url: string,
  body: unknown,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<{ data: T; meta: HttpPayloadMeta }> {
  const headers = buildHeaders(extraHeaders);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new AiApiError(
      "Koneksi jaringan terputus atau server lokal tidak merespons. Periksa koneksi Anda lalu coba lagi.",
      0,
      "NETWORK_ERROR",
      false,
      err instanceof Error ? err.message : String(err ?? ""),
      undefined,
      "deepinfra"
    );
  }

  const contentType = res.headers.get("content-type") || "(kosong)";
  const rawText = await res.text().catch(() => "");
  const rawSnippet = rawText.slice(0, 200);

  let parsedJson: unknown = null;
  let validJson = false;
  if (rawText.trim().length > 0) {
    try {
      parsedJson = JSON.parse(rawText);
      validJson = true;
    } catch {
      validJson = false;
    }
  }

  const payloadObj =
    validJson &&
    parsedJson !== null &&
    typeof parsedJson === "object" &&
    !Array.isArray(parsedJson)
      ? (parsedJson as Record<string, unknown>)
      : null;

  const payloadKeys = payloadObj ? Object.keys(payloadObj) : [];

  if (!res.ok) {
    const code = payloadObj && typeof payloadObj.code === "string" ? payloadObj.code : "AI_ERROR";
    const finishReason =
      payloadObj && typeof payloadObj.finishReason === "string"
        ? payloadObj.finishReason
        : undefined;
    const defaultMsg =
      res.status === 401
        ? "API Key DeepInfra tidak valid atau otorisasi gagal (401). Periksa API Key di halaman Pengaturan."
        : `Permintaan gagal dengan kode ${res.status}.`;
    const detail = formatHttpDetail({
      status: res.status,
      contentType,
      payloadKeys,
      rawSnippet,
      extra: finishReason ? `code=${code}, finishReason=${finishReason}` : `code=${code}`,
    });
    const errAgentId =
      payloadObj && typeof payloadObj.agentId === "string"
        ? (payloadObj.agentId as AgentId)
        : undefined;
    throw new AiApiError(
      payloadObj && typeof payloadObj.error === "string" ? payloadObj.error : defaultMsg,
      res.status,
      code,
      Boolean(payloadObj?.unavailable),
      detail,
      finishReason,
      "deepinfra",
      errAgentId
    );
  }

  if (!rawText.trim() || !validJson || !payloadObj) {
    const detail = formatHttpDetail({
      status: res.status,
      contentType,
      payloadKeys,
      rawSnippet,
      extra: !rawText.trim()
        ? "body_kosong"
        : !validJson
        ? "json_tidak_valid"
        : "bukan_objek_json",
    });
    throw new AiApiError(
      "Server membalas tanpa hasil. Coba lagi.",
      res.status,
      "EMPTY_RESPONSE",
      false,
      detail,
      undefined,
      "deepinfra"
    );
  }

  const detail = formatHttpDetail({
    status: res.status,
    contentType,
    payloadKeys,
    rawSnippet,
  });

  return {
    data: payloadObj as T,
    meta: {
      status: res.status,
      contentType,
      rawSnippet,
      payloadKeys,
      detail,
    },
  };
}

async function postJson<T>(
  url: string,
  body: unknown,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const { data } = await postJsonWithMeta<T>(url, body, signal, extraHeaders);
  return data;
}

export async function getAiStatus(): Promise<{ provider: ImageProviderId }> {
  try {
    const res = await fetch("/api/ai/status");
    if (!res.ok) return { provider: "deepinfra" };
    return (await res.json()) as { provider: ImageProviderId };
  } catch {
    return { provider: "deepinfra" };
  }
}

export async function generateJsonText<T>(params: {
  prompt: string;
  systemInstruction?: string;
  responseSchema?: Record<string, unknown>;
  lowThinking?: boolean;
  requiredKeys?: string[];
  agentId?: AgentId;
  onFallbackModelUsed?: (info: {
    modelUsed: string;
    requestedModel?: string;
    apiVersionUsed?: string;
  }) => void;
  signal?: AbortSignal;
}): Promise<T> {
  const effectiveAgentId: AgentId = params.agentId ?? "penulis_cerita";
  const [agentCfg, deepInfraCfg] = await Promise.all([
    loadAgentModelConfig(effectiveAgentId),
    loadDeepInfraSettings(),
  ]);

  if (!deepInfraCfg.apiKey.trim()) {
    throw new AiApiError(
      DEEPINFRA_MISSING_KEY_MESSAGE,
      401,
      "DEEPINFRA_MISSING_KEY",
      false,
      undefined,
      undefined,
      "deepinfra",
      effectiveAgentId
    );
  }

  const { data: diData, meta: diMeta } = await postJsonWithMeta<{
    text?: string;
    parsed?: unknown;
    modelUsed?: string;
    requestedModel?: string;
    provider?: ImageProviderId;
    agentId?: AgentId;
    usage?: {
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
    };
  }>(
    "/api/ai/deepinfra-text",
    {
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      responseSchema: params.responseSchema,
      requiredKeys: params.requiredKeys,
      model: agentCfg.model,
      expectJson: true,
      agentId: effectiveAgentId,
    },
    params.signal,
    { "X-DeepInfra-Key": deepInfraCfg.apiKey.trim() }
  );

  // Hitung setiap panggilan teks yang benar-benar dijawab DeepInfra, termasuk jika respons gagal parse.
  incrementSessionUsage("text");
  const rawModelSnippet =
    typeof diData.text === "string" && diData.text.trim()
      ? diData.text.replace(/\s+/g, " ").trim().slice(0, 200)
      : "";

  if (
    diData.parsed === null ||
    diData.parsed === undefined ||
    typeof diData.parsed !== "object" ||
    Array.isArray(diData.parsed)
  ) {
    throw new AiApiError(
      rawModelSnippet
        ? `DeepInfra tidak mengembalikan JSON yang bisa dibaca. Cuplikan mentah: "${rawModelSnippet}"`
        : "DeepInfra tidak mengembalikan JSON yang bisa dibaca. Coba ulang atau periksa model agen di Pengaturan.",
      diMeta.status,
      "DEEPINFRA_EMPTY_RESPONSE",
      false,
      `${diMeta.detail} | rawText=${rawModelSnippet || "(kosong)"}`,
      undefined,
      "deepinfra",
      effectiveAgentId
    );
  }

  const parsedObj = diData.parsed as Record<string, unknown>;
  if (params.requiredKeys && params.requiredKeys.length > 0) {
    const missing = params.requiredKeys.filter(
      (key) => !(key in parsedObj) || parsedObj[key] === undefined || parsedObj[key] === null
    );
    if (missing.length > 0) {
      throw new AiApiError(
        rawModelSnippet
          ? `DeepInfra mengembalikan format yang tidak lengkap (kurang: ${missing.join(", ")}). Cuplikan mentah: "${rawModelSnippet}"`
          : `DeepInfra mengembalikan format yang tidak lengkap (kurang: ${missing.join(", ")}).`,
        diMeta.status,
        "DEEPINFRA_INCOMPLETE_FORMAT",
        false,
        `${diMeta.detail} | parsedKeys=${Object.keys(parsedObj).join(", ") || "(kosong)"} | rawText=${rawModelSnippet || "(kosong)"}`,
        undefined,
        "deepinfra",
        effectiveAgentId
      );
    }
  }

  return parsedObj as T;
}

export async function generateFlexibleJsonOrText(params: {
  prompt: string;
  systemInstruction?: string;
  responseSchema?: Record<string, unknown>;
  requiredKeys?: string[];
  expectJson?: boolean;
  agentId?: AgentId;
  onFallbackModelUsed?: (info: {
    modelUsed: string;
    requestedModel?: string;
    apiVersionUsed?: string;
  }) => void;
  signal?: AbortSignal;
}): Promise<{
  rawText: string;
  parsed: Record<string, unknown> | null;
  modelUsed?: string;
}> {
  const effectiveAgentId: AgentId = params.agentId ?? "prompt_engineer";
  const [agentCfg, deepInfraCfg] = await Promise.all([
    loadAgentModelConfig(effectiveAgentId),
    loadDeepInfraSettings(),
  ]);

  if (!deepInfraCfg.apiKey.trim()) {
    throw new AiApiError(
      DEEPINFRA_MISSING_KEY_MESSAGE,
      401,
      "DEEPINFRA_MISSING_KEY",
      false,
      undefined,
      undefined,
      "deepinfra",
      effectiveAgentId
    );
  }

  const { data: diData } = await postJsonWithMeta<{
    text?: string;
    parsed?: unknown;
    modelUsed?: string;
    requestedModel?: string;
    provider?: ImageProviderId;
    agentId?: AgentId;
  }>(
    "/api/ai/deepinfra-text",
    {
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      responseSchema: params.responseSchema,
      requiredKeys: params.requiredKeys,
      model: agentCfg.model,
      expectJson: params.expectJson ?? true,
      agentId: effectiveAgentId,
    },
    params.signal,
    { "X-DeepInfra-Key": deepInfraCfg.apiKey.trim() }
  );

  // Hitung setiap panggilan teks yang dikirim & dijawab DeepInfra, termasuk yang nantinya gagal parse.
  incrementSessionUsage("text");

  const parsedObj =
    diData.parsed !== null &&
    diData.parsed !== undefined &&
    typeof diData.parsed === "object" &&
    !Array.isArray(diData.parsed)
      ? (diData.parsed as Record<string, unknown>)
      : null;

  return {
    rawText: typeof diData.text === "string" ? diData.text : "",
    parsed: parsedObj,
    modelUsed: diData.modelUsed || agentCfg.model,
  };
}

export interface ReferenceImageInput {
  blob: Blob;
  label?: string;
}

export async function generateImage(params: {
  prompt: string;
  aspectRatio?: string;
  referenceImages?: ReferenceImageInput[];
  highQuality?: boolean;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string; provider?: ImageProviderId }> {
  const deepInfraCfg = await loadDeepInfraSettings();
  if (!deepInfraCfg.apiKey.trim()) {
    throw new AiApiError(
      DEEPINFRA_MISSING_KEY_MESSAGE,
      401,
      "DEEPINFRA_MISSING_KEY",
      false,
      undefined,
      undefined,
      "deepinfra"
    );
  }

  const encodedRefs = await Promise.all(
    (params.referenceImages ?? []).slice(0, 10).map(async (ref) => {
      const rawMime = (ref.blob.type || "image/png").split(";")[0].trim().toLowerCase();
      const mimeType = rawMime.startsWith("image/") ? rawMime : "image/png";
      const base64 = await blobToBase64(ref.blob);
      return {
        dataUri: `data:${mimeType};base64,${base64}`,
        mimeType,
        label: ref.label?.trim() || undefined,
      };
    })
  );

  const payload: Record<string, unknown> = {
    prompt: params.prompt,
    aspectRatio: params.aspectRatio || "16:9",
    endpoint: deepInfraCfg.endpoint,
    model: deepInfraCfg.model,
    mode: deepInfraCfg.mode,
    megapixels: deepInfraCfg.megapixels,
  };
  if (encodedRefs.length > 0) {
    payload.referenceImages = encodedRefs;
  }

  const data = await postJson<{ data: string; mimeType: string; provider?: ImageProviderId }>(
    "/api/ai/deepinfra",
    payload,
    params.signal,
    { "X-DeepInfra-Key": deepInfraCfg.apiKey.trim() }
  );

  incrementSessionUsage("image");
  const blob = base64ToBlob(data.data, data.mimeType || "image/png");
  return {
    blob,
    mimeType: data.mimeType || "image/png",
    provider: "deepinfra",
  };
}

export async function generateTts(params: {
  text: string;
  voiceName?: string;
  stylePrompt?: string;
  signal?: AbortSignal;
}): Promise<{
  wavBlob: Blob;
  durationSec: number;
  voiceApplied?: boolean;
  stylePromptApplied?: boolean;
}> {
  const deepInfraCfg = await loadDeepInfraSettings();
  if (!deepInfraCfg.apiKey.trim()) {
    throw new AiApiError(
      DEEPINFRA_MISSING_KEY_MESSAGE,
      401,
      "DEEPINFRA_MISSING_KEY",
      false,
      undefined,
      undefined,
      "deepinfra"
    );
  }

  const data = await postJson<{
    audioBase64: string;
    mimeType?: string;
    modelUsed?: string;
    provider?: ImageProviderId;
    voiceApplied?: boolean;
    stylePromptApplied?: boolean;
  }>(
    "/api/ai/deepinfra-tts",
    {
      text: params.text,
      model: deepInfraCfg.ttsModel,
      endpoint: deepInfraCfg.endpoint,
      voiceName: params.voiceName,
      stylePrompt: params.stylePrompt,
    },
    params.signal,
    { "X-DeepInfra-Key": deepInfraCfg.apiKey.trim() }
  );

  if (!data.audioBase64) {
    throw new AiApiError(
      "DeepInfra tidak mengembalikan data audio TTS.",
      502,
      "DEEPINFRA_EMPTY_AUDIO",
      false,
      undefined,
      undefined,
      "deepinfra"
    );
  }

  incrementSessionUsage("tts");
  const mimeType = data.mimeType || "audio/wav";
  const wavBlob = base64ToBlob(data.audioBase64, mimeType);
  let durationSec = 1;
  try {
    const measured = await measureAudioDuration(wavBlob);
    if (Number.isFinite(measured) && measured > 0) {
      durationSec = measured;
    }
  } catch {
    const approxWords = params.text.trim().split(/\s+/).filter(Boolean).length;
    durationSec = Math.max(1, approxWords * 0.42);
  }
  return {
    wavBlob,
    durationSec,
    voiceApplied: data.voiceApplied,
    stylePromptApplied: data.stylePromptApplied,
  };
}

export function mapVideoAspectRatio(ratio?: string): "16:9" | "9:16" {
  if (ratio === "9:16" || ratio === "4:5") return "9:16";
  return "16:9";
}

export const AI_VIDEO_ENABLED = false;
export const AI_VIDEO_DISABLED_MESSAGE = "Video AI dimatikan sementara.";

export async function generateVideoFromImage(_params: {
  prompt: string;
  imageBlob?: Blob;
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:5" | "4:3";
  durationSeconds?: number;
  quality?: "draft" | "standard";
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string; usedAspectRatio: "16:9" | "9:16" }> {
  throw new AiApiError(AI_VIDEO_DISABLED_MESSAGE, 503, "VIDEO_DISABLED", true, undefined, undefined, "deepinfra");
}

function normalizeClientSegments(
  segments: Array<{ startSec: number; endSec: number; text: string }>,
  durationSec: number
): Array<{ startSec: number; endSec: number; text: string }> {
  const safeTotal = Math.max(0.5, durationSec);
  const sorted = [...segments]
    .filter((s) => s && typeof s.text === "string" && s.text.trim())
    .map((s) => ({
      startSec: Math.max(0, Math.min(safeTotal - 0.1, Number(s.startSec) || 0)),
      endSec: Math.max(0.1, Math.min(safeTotal, Number(s.endSec) || safeTotal)),
      text: s.text.trim(),
    }))
    .sort((a, b) => a.startSec - b.startSec);

  const fixed: Array<{ startSec: number; endSec: number; text: string }> = [];
  for (const s of sorted) {
    const seg = { ...s };
    const prev = fixed[fixed.length - 1];
    if (prev && seg.startSec < prev.endSec) {
      seg.startSec = prev.endSec;
    }
    if (seg.startSec >= safeTotal) break;
    if (seg.endSec <= seg.startSec) {
      seg.endSec = Math.min(safeTotal, seg.startSec + 0.3);
    }
    fixed.push({
      startSec: Number(seg.startSec.toFixed(2)),
      endSec: Number(Math.min(safeTotal, seg.endSec).toFixed(2)),
      text: seg.text,
    });
  }
  return fixed;
}

export async function transcribeAudioForCaptions(params: {
  audioBlob: Blob;
  durationSec: number;
  language?: string;
  signal?: AbortSignal;
}): Promise<{
  rawText: string;
  segments: Array<{ startSec: number; endSec: number; text: string }>;
  timingMode: "official" | "estimated";
  modelUsed?: string;
  routeUsed?: string;
  apiVersionUsed?: string;
}> {
  const deepInfraCfg = await loadDeepInfraSettings();
  if (!deepInfraCfg.apiKey.trim()) {
    throw new AiApiError(
      DEEPINFRA_MISSING_KEY_MESSAGE,
      401,
      "DEEPINFRA_MISSING_KEY",
      false,
      undefined,
      undefined,
      "deepinfra"
    );
  }

  const audioBase64 = await blobToBase64(params.audioBlob);
  const res = await postJson<{
    rawText?: string;
    segments?: Array<{ startSec: number; endSec: number; text: string }>;
    timingMode?: "official" | "estimated";
    modelUsed?: string;
    routeUsed?: string;
  }>(
    "/api/ai/deepinfra-transcribe",
    {
      audioBase64,
      mimeType: params.audioBlob.type || "audio/wav",
      durationSec: params.durationSec,
      language: params.language?.trim() || "Indonesian",
      model: deepInfraCfg.sttModel,
      endpoint: deepInfraCfg.endpoint,
    },
    params.signal,
    { "X-DeepInfra-Key": deepInfraCfg.apiKey.trim() }
  );

  incrementSessionUsage("transcribe");
  return {
    rawText: typeof res.rawText === "string" ? res.rawText : "",
    segments: normalizeClientSegments(Array.isArray(res.segments) ? res.segments : [], params.durationSec),
    timingMode: res.timingMode === "official" ? "official" : "estimated",
    modelUsed: res.modelUsed || deepInfraCfg.sttModel,
    routeUsed: res.routeUsed || "deepinfra-stt",
  };
}

export interface AgentFunctionCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export async function callAgentStep(params: {
  contents: unknown[];
  systemInstruction: string;
  functionDeclarations: unknown[];
  agentId?: AgentId;
  signal?: AbortSignal;
}): Promise<{
  candidateContent: unknown;
  text: string;
  functionCalls: AgentFunctionCall[];
  apiVersionUsed?: string;
  provider?: ImageProviderId;
  modelUsed?: string;
}> {
  const effectiveAgentId: AgentId = params.agentId ?? "sutradara";
  const [agentCfg, deepInfraCfg] = await Promise.all([
    loadAgentModelConfig(effectiveAgentId),
    loadDeepInfraSettings(),
  ]);

  if (!deepInfraCfg.apiKey.trim()) {
    throw new AiApiError(
      DEEPINFRA_MISSING_KEY_MESSAGE,
      401,
      "DEEPINFRA_MISSING_KEY",
      false,
      undefined,
      undefined,
      "deepinfra",
      effectiveAgentId
    );
  }

  const res = await postJson<{
    candidateContent?: unknown;
    text?: string;
    functionCalls?: AgentFunctionCall[];
    modelUsed?: string;
    provider?: ImageProviderId;
  }>(
    "/api/ai/deepinfra-text",
    {
      contents: params.contents,
      systemInstruction: params.systemInstruction,
      functionDeclarations: params.functionDeclarations,
      model: agentCfg.model,
      agentId: effectiveAgentId,
    },
    params.signal,
    { "X-DeepInfra-Key": deepInfraCfg.apiKey.trim() }
  );

  incrementSessionUsage("text");
  return {
    candidateContent: res.candidateContent ?? null,
    text: typeof res.text === "string" ? res.text : "",
    functionCalls: Array.isArray(res.functionCalls) ? res.functionCalls : [],
    provider: "deepinfra",
    modelUsed: res.modelUsed || agentCfg.model,
  };
}

export async function importUrlAsset(
  url: string,
  signal?: AbortSignal
): Promise<{ blob: Blob; mimeType: string; filename: string }> {
  const data = await postJson<{ data: string; mimeType: string; filename: string }>(
    "/api/ai/fetch-url",
    { url },
    signal
  );
  const blob = base64ToBlob(data.data, data.mimeType || "application/octet-stream");
  return { blob, mimeType: data.mimeType, filename: data.filename };
}

export interface ConnectionTestResult {
  results: Record<
    "text" | "image" | "tts" | "transcribe" | "video",
    {
      model: string;
      ok: boolean | null;
      message: string;
      apiVersionUsed?: string;
      routeUsed?: string;
    }
  >;
}

function createSilentWavBase64(durationSec = 1, sampleRate = 16000): string {
  const numSamples = Math.max(1, Math.floor(sampleRate * durationSec));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function testAiConnections(): Promise<ConnectionTestResult> {
  const [textAgentCfg, deepInfraCfg] = await Promise.all([
    loadAgentModelConfig("penulis_cerita"),
    loadDeepInfraSettings(),
  ]);

  const videoEntry = {
    model: "Video AI",
    ok: null as boolean | null,
    message: AI_VIDEO_DISABLED_MESSAGE,
    routeUsed: "nonaktif",
  };

  if (!deepInfraCfg.apiKey.trim()) {
    return {
      results: {
        text: {
          model: textAgentCfg.model,
          ok: false,
          message: DEEPINFRA_MISSING_KEY_MESSAGE,
          routeUsed: "deepinfra",
        },
        image: {
          model: deepInfraCfg.model,
          ok: false,
          message: DEEPINFRA_MISSING_KEY_MESSAGE,
          routeUsed: "deepinfra",
        },
        tts: {
          model: deepInfraCfg.ttsModel,
          ok: false,
          message: DEEPINFRA_MISSING_KEY_MESSAGE,
          routeUsed: "deepinfra-tts",
        },
        transcribe: {
          model: deepInfraCfg.sttModel,
          ok: false,
          message: DEEPINFRA_MISSING_KEY_MESSAGE,
          routeUsed: "deepinfra-stt",
        },
        video: videoEntry,
      },
    };
  }

  const diHeaders = { "X-DeepInfra-Key": deepInfraCfg.apiKey.trim() };

  const textPromise = (async () => {
    try {
      const diRes = await postJson<{ modelUsed?: string }>(
        "/api/ai/deepinfra-text",
        {
          prompt: 'Balas singkat dengan JSON: {"ok": true}',
          model: textAgentCfg.model,
          expectJson: true,
          agentId: "penulis_cerita",
        },
        undefined,
        diHeaders
      );
      incrementSessionUsage("text");
      return {
        model: diRes.modelUsed || textAgentCfg.model,
        ok: true,
        message: "Koneksi teks DeepInfra berhasil.",
        routeUsed: "deepinfra",
      };
    } catch (err) {
      return {
        model: textAgentCfg.model,
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : "Gagal menguji koneksi teks DeepInfra.",
        routeUsed: "deepinfra",
      };
    }
  })();

  const imageEntry = {
    model: deepInfraCfg.model,
    ok: null as boolean | null,
    message:
      "Dilewati (hemat biaya — gunakan Uji sistem kecil untuk tes gambar DeepInfra).",
    routeUsed: "deepinfra",
  };

  const ttsPromise = (async () => {
    try {
      const ttsRes = await postJson<{ audioBase64?: string; modelUsed?: string }>(
        "/api/ai/deepinfra-tts",
        {
          text: "Tes suara",
          model: deepInfraCfg.ttsModel,
          endpoint: deepInfraCfg.endpoint,
        },
        undefined,
        diHeaders
      );
      if (!ttsRes.audioBase64) {
        throw new Error("Respons audio TTS kosong.");
      }
      incrementSessionUsage("tts");
      return {
        model: ttsRes.modelUsed || deepInfraCfg.ttsModel,
        ok: true,
        message: "Koneksi suara (TTS) DeepInfra berhasil.",
        routeUsed: "deepinfra-tts",
      };
    } catch (err) {
      return {
        model: deepInfraCfg.ttsModel,
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : "Gagal menguji koneksi TTS DeepInfra.",
        routeUsed: "deepinfra-tts",
      };
    }
  })();

  const sttPromise = (async () => {
    try {
      const sttRes = await postJson<{ modelUsed?: string; routeUsed?: string }>(
        "/api/ai/deepinfra-transcribe",
        {
          audioBase64: createSilentWavBase64(1, 16000),
          mimeType: "audio/wav",
          durationSec: 1,
          language: "Indonesian",
          model: deepInfraCfg.sttModel,
          endpoint: deepInfraCfg.endpoint,
        },
        undefined,
        diHeaders
      );
      incrementSessionUsage("transcribe");
      return {
        model: sttRes.modelUsed || deepInfraCfg.sttModel,
        ok: true,
        message: "Koneksi transkripsi (STT) DeepInfra berhasil.",
        routeUsed: sttRes.routeUsed || "deepinfra-stt",
      };
    } catch (err) {
      return {
        model: deepInfraCfg.sttModel,
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : "Gagal menguji koneksi transkripsi DeepInfra.",
        routeUsed: "deepinfra-stt",
      };
    }
  })();

  const [text, tts, transcribe] = await Promise.all([textPromise, ttsPromise, sttPromise]);

  return {
    results: {
      text,
      image: imageEntry,
      tts,
      transcribe,
      video: videoEntry,
    },
  };
}
