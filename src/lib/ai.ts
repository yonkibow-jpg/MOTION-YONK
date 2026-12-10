import { base64ToBlob, blobToBase64, getSetting } from "./store";
import { decodeBase64ToBytes, pcmToWav } from "./audio";
import { incrementSessionUsage } from "./usage";

export class AiApiError extends Error {
  status: number;
  code: string;
  unavailable?: boolean;
  detail?: string;
  finishReason?: string;

  constructor(
    message: string,
    status = 500,
    code = "AI_ERROR",
    unavailable = false,
    detail?: string,
    finishReason?: string
  ) {
    super(message);
    this.name = "AiApiError";
    this.status = status;
    this.code = code;
    this.unavailable = unavailable;
    this.detail = detail;
    this.finishReason = finishReason;
  }
}

export function getErrorDetail(err: unknown): string {
  if (err instanceof AiApiError && err.detail) return err.detail;
  if (err instanceof Error && err.stack) return err.message;
  return "";
}

async function buildHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const [backupKey, mText, mImage, mTts, mVideo] = await Promise.all([
    getSetting("backupApiKey").catch(() => ""),
    getSetting("model_text").catch(() => ""),
    getSetting("model_image").catch(() => ""),
    getSetting("model_tts").catch(() => ""),
    getSetting("model_video").catch(() => ""),
  ]);
  if (backupKey.trim()) headers["X-Gemini-Backup-Key"] = backupKey.trim();
  if (mText.trim()) headers["X-Model-Text"] = mText.trim();
  if (mImage.trim()) headers["X-Model-Image"] = mImage.trim();
  if (mTts.trim()) headers["X-Model-Tts"] = mTts.trim();
  if (mVideo.trim()) headers["X-Model-Video"] = mVideo.trim();
  return headers;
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
  signal?: AbortSignal
): Promise<{ data: T; meta: HttpPayloadMeta }> {
  const headers = await buildHeaders();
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
      err instanceof Error ? err.message : String(err ?? "")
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
        ? "Kunci API tidak valid atau otorisasi gagal (401). Periksa Secrets AI Studio atau key cadangan di halaman Pengaturan."
        : `Permintaan gagal dengan kode ${res.status}.`;
    const detail = formatHttpDetail({
      status: res.status,
      contentType,
      payloadKeys,
      rawSnippet,
      extra: finishReason ? `code=${code}, finishReason=${finishReason}` : `code=${code}`,
    });
    throw new AiApiError(
      payloadObj && typeof payloadObj.error === "string" ? payloadObj.error : defaultMsg,
      res.status,
      code,
      Boolean(payloadObj?.unavailable),
      detail,
      finishReason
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
      detail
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

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const { data } = await postJsonWithMeta<T>(url, body, signal);
  return data;
}

export async function getAiStatus(): Promise<{
  hasEnvKey: boolean;
  defaultApiVersion?: string;
}> {
  const res = await fetch("/api/ai/status");
  if (!res.ok) {
    return { hasEnvKey: false };
  }
  return (await res.json()) as {
    hasEnvKey: boolean;
    defaultApiVersion?: string;
  };
}

export async function generateJsonText<T>(params: {
  prompt: string;
  systemInstruction?: string;
  responseSchema?: Record<string, unknown>;
  lowThinking?: boolean;
  requiredKeys?: string[];
  onFallbackModelUsed?: (info: {
    modelUsed: string;
    requestedModel?: string;
    apiVersionUsed?: string;
  }) => void;
  signal?: AbortSignal;
}): Promise<T> {
  incrementSessionUsage("text");
  const { data, meta } = await postJsonWithMeta<{
    text?: string;
    parsed?: unknown;
    modelUsed?: string;
    requestedModel?: string;
    fallbackUsed?: boolean;
    apiVersionUsed?: string;
  }>(
    "/api/ai/text",
    {
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      responseSchema: params.responseSchema,
      lowThinking: params.lowThinking,
    },
    params.signal
  );

  if (
    data.parsed === null ||
    data.parsed === undefined ||
    typeof data.parsed !== "object" ||
    Array.isArray(data.parsed)
  ) {
    throw new AiApiError(
      "AI tidak mengembalikan hasil yang bisa dibaca. Coba lagi.",
      meta.status,
      "EMPTY_RESPONSE",
      false,
      `${meta.detail} | parsed=${String(data.parsed)}`
    );
  }

  const parsedObj = data.parsed as Record<string, unknown>;
  if (params.requiredKeys && params.requiredKeys.length > 0) {
    const missing = params.requiredKeys.filter(
      (key) => !(key in parsedObj) || parsedObj[key] === undefined || parsedObj[key] === null
    );
    if (missing.length > 0) {
      throw new AiApiError(
        `AI mengembalikan format yang tidak lengkap (kurang: ${missing.join(", ")})`,
        meta.status,
        "INCOMPLETE_FORMAT",
        false,
        `${meta.detail} | parsedKeys=${Object.keys(parsedObj).join(", ") || "(kosong)"}`
      );
    }
  }

  if (data.fallbackUsed && data.modelUsed) {
    params.onFallbackModelUsed?.({
      modelUsed: data.modelUsed,
      requestedModel: data.requestedModel,
      apiVersionUsed: data.apiVersionUsed,
    });
  }

  return parsedObj as T;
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
}): Promise<{ blob: Blob; mimeType: string }> {
  incrementSessionUsage("image");
  const encodedRefs = await Promise.all(
    (params.referenceImages ?? []).map(async (ref) => ({
      data: await blobToBase64(ref.blob),
      mimeType: ref.blob.type || "image/png",
      label: ref.label,
    }))
  );

  const data = await postJson<{ data: string; mimeType: string }>(
    "/api/ai/image",
    {
      prompt: params.prompt,
      aspectRatio: params.aspectRatio || "16:9",
      referenceImages: encodedRefs,
      highQuality: params.highQuality,
    },
    params.signal
  );

  const blob = base64ToBlob(data.data, data.mimeType || "image/png");
  return { blob, mimeType: data.mimeType || "image/png" };
}

export async function generateTts(params: {
  text: string;
  voiceName?: string;
  stylePrompt?: string;
  signal?: AbortSignal;
}): Promise<{ wavBlob: Blob; durationSec: number }> {
  incrementSessionUsage("tts");
  const data = await postJson<{
    pcmBase64: string;
    sampleRate?: number;
    channels?: number;
    bitDepth?: number;
  }>(
    "/api/ai/tts",
    {
      text: params.text,
      voiceName: params.voiceName,
      stylePrompt: params.stylePrompt,
    },
    params.signal
  );

  const pcmBytes = decodeBase64ToBytes(data.pcmBase64);
  const { wavBlob, durationSec } = pcmToWav(
    pcmBytes,
    data.sampleRate ?? 24000,
    data.channels ?? 1,
    data.bitDepth ?? 16
  );
  return { wavBlob, durationSec };
}

export function mapVideoAspectRatio(ratio?: string): "16:9" | "9:16" {
  if (ratio === "9:16" || ratio === "4:5") return "9:16";
  return "16:9";
}

export async function generateVideoFromImage(params: {
  prompt: string;
  imageBlob?: Blob;
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:5" | "4:3";
  durationSeconds?: number;
  quality?: "draft" | "standard";
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string; usedAspectRatio: "16:9" | "9:16" }> {
  incrementSessionUsage("video");
  const imageBase64 = params.imageBlob ? await blobToBase64(params.imageBlob) : undefined;
  const targetRatio = mapVideoAspectRatio(params.aspectRatio);
  const data = await postJson<{
    data: string;
    mimeType: string;
    usedAspectRatio?: "16:9" | "9:16";
  }>(
    "/api/ai/video",
    {
      prompt: params.prompt,
      imageBase64,
      imageMimeType: params.imageBlob?.type || "image/png",
      aspectRatio: targetRatio,
      durationSeconds: params.durationSeconds ?? 5,
      quality: params.quality ?? "standard",
    },
    params.signal
  );

  const blob = base64ToBlob(data.data, data.mimeType || "video/mp4");
  return {
    blob,
    mimeType: data.mimeType || "video/mp4",
    usedAspectRatio: data.usedAspectRatio ?? targetRatio,
  };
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
  incrementSessionUsage("transcribe");
  const audioBase64 = await blobToBase64(params.audioBlob);
  const res = await postJson<{
    rawText?: string;
    segments?: Array<{ startSec: number; endSec: number; text: string }>;
    timingMode?: "official" | "estimated";
    modelUsed?: string;
    routeUsed?: string;
    apiVersionUsed?: string;
  }>(
    "/api/ai/transcribe",
    {
      audioBase64,
      mimeType: params.audioBlob.type || "audio/wav",
      durationSec: params.durationSec,
      language: params.language,
    },
    params.signal
  );

  return {
    rawText: typeof res.rawText === "string" ? res.rawText : "",
    segments: normalizeClientSegments(Array.isArray(res.segments) ? res.segments : [], params.durationSec),
    timingMode: res.timingMode === "official" ? "official" : "estimated",
    modelUsed: res.modelUsed,
    routeUsed: res.routeUsed,
    apiVersionUsed: res.apiVersionUsed,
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
  signal?: AbortSignal;
}): Promise<{
  candidateContent: unknown;
  text: string;
  functionCalls: AgentFunctionCall[];
  apiVersionUsed?: string;
}> {
  incrementSessionUsage("text");
  const res = await postJson<{
    candidateContent?: unknown;
    text?: string;
    functionCalls?: AgentFunctionCall[];
    apiVersionUsed?: string;
  }>(
    "/api/ai/agent",
    {
      contents: params.contents,
      systemInstruction: params.systemInstruction,
      functionDeclarations: params.functionDeclarations,
    },
    params.signal
  );

  return {
    candidateContent: res.candidateContent ?? null,
    text: typeof res.text === "string" ? res.text : "",
    functionCalls: Array.isArray(res.functionCalls) ? res.functionCalls : [],
    apiVersionUsed: res.apiVersionUsed,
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

export async function testAiConnections(includeVideo = false): Promise<ConnectionTestResult> {
  incrementSessionUsage("text");
  incrementSessionUsage("image");
  incrementSessionUsage("tts");
  incrementSessionUsage("transcribe");
  if (includeVideo) {
    incrementSessionUsage("video");
  }
  return postJson<ConnectionTestResult>("/api/ai/test", { includeVideo });
}
