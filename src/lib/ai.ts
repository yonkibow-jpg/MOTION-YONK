import { base64ToBlob, blobToBase64, getSetting } from "./store";
import { decodeBase64ToBytes, pcmToWav } from "./audio";
import { incrementSessionUsage } from "./usage";

export class AiApiError extends Error {
  status: number;
  code: string;
  unavailable?: boolean;

  constructor(message: string, status = 500, code = "AI_ERROR", unavailable = false) {
    super(message);
    this.name = "AiApiError";
    this.status = status;
    this.code = code;
    this.unavailable = unavailable;
  }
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

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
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
      "NETWORK_ERROR"
    );
  }

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AiApiError(
      typeof payload.error === "string"
        ? payload.error
        : `Permintaan gagal dengan kode ${res.status}.`,
      res.status,
      typeof payload.code === "string" ? payload.code : "AI_ERROR",
      Boolean(payload.unavailable)
    );
  }
  return payload as T;
}

export async function getAiStatus(): Promise<{ hasEnvKey: boolean }> {
  const res = await fetch("/api/ai/status");
  if (!res.ok) {
    return { hasEnvKey: false };
  }
  return (await res.json()) as { hasEnvKey: boolean };
}

export async function generateJsonText<T>(params: {
  prompt: string;
  systemInstruction?: string;
  responseSchema?: Record<string, unknown>;
  lowThinking?: boolean;
  signal?: AbortSignal;
}): Promise<T> {
  incrementSessionUsage("text");
  const data = await postJson<{ text: string; parsed: T }>(
    "/api/ai/text",
    {
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      responseSchema: params.responseSchema,
      lowThinking: params.lowThinking,
    },
    params.signal
  );
  return data.parsed;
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

export async function generateVideoFromImage(params: {
  prompt: string;
  imageBlob?: Blob;
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:5" | "4:3";
  durationSeconds?: number;
  quality?: "draft" | "standard";
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string }> {
  incrementSessionUsage("video");
  const imageBase64 = params.imageBlob ? await blobToBase64(params.imageBlob) : undefined;
  const data = await postJson<{ data: string; mimeType: string }>(
    "/api/ai/video",
    {
      prompt: params.prompt,
      imageBase64,
      imageMimeType: params.imageBlob?.type || "image/png",
      aspectRatio: params.aspectRatio === "9:16" ? "9:16" : "16:9",
      durationSeconds: params.durationSeconds ?? 5,
      quality: params.quality ?? "standard",
    },
    params.signal
  );

  const blob = base64ToBlob(data.data, data.mimeType || "video/mp4");
  return { blob, mimeType: data.mimeType || "video/mp4" };
}

export async function transcribeAudioForCaptions(params: {
  audioBlob: Blob;
  durationSec: number;
  language?: string;
  signal?: AbortSignal;
}): Promise<{
  rawText: string;
  segments: Array<{ startSec: number; endSec: number; text: string }>;
}> {
  incrementSessionUsage("text");
  const audioBase64 = await blobToBase64(params.audioBlob);
  return postJson(
    "/api/ai/transcribe",
    {
      audioBase64,
      mimeType: params.audioBlob.type || "audio/wav",
      durationSec: params.durationSec,
      language: params.language,
    },
    params.signal
  );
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
}> {
  incrementSessionUsage("text");
  return postJson(
    "/api/ai/agent",
    {
      contents: params.contents,
      systemInstruction: params.systemInstruction,
      functionDeclarations: params.functionDeclarations,
    },
    params.signal
  );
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
    "text" | "image" | "tts" | "video",
    { model: string; ok: boolean; message: string }
  >;
}

export async function testAiConnections(): Promise<ConnectionTestResult> {
  incrementSessionUsage("text");
  incrementSessionUsage("image");
  incrementSessionUsage("tts");
  incrementSessionUsage("video");
  return postJson<ConnectionTestResult>("/api/ai/test", {});
}
