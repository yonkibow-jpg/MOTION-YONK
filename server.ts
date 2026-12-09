import "dotenv/config";
import express, { Request, Response } from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { GEMINI_MODELS, MODEL_CHOICES } from "./src/config/models.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: "60mb" }));

interface ResolvedKeys {
  primary: string;
  backup?: string;
}

function resolveApiKeys(req: Request): ResolvedKeys | null {
  const envKey = process.env.GEMINI_API_KEY?.trim() || "";
  const headerKey =
    typeof req.headers["x-gemini-backup-key"] === "string"
      ? req.headers["x-gemini-backup-key"].trim()
      : "";

  if (envKey && headerKey && envKey !== headerKey) {
    return { primary: envKey, backup: headerKey };
  }
  if (envKey) {
    return { primary: envKey };
  }
  if (headerKey) {
    return { primary: headerKey };
  }
  return null;
}

function createStandardClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function createTtsClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function extractStatusCode(err: unknown): number {
  if (!err || typeof err !== "object") return 500;
  const anyErr = err as Record<string, unknown>;
  if (typeof anyErr.status === "number") return anyErr.status;
  if (typeof anyErr.statusCode === "number") return anyErr.statusCode;
  const msg = String(anyErr.message ?? "");
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) return 429;
  if (msg.includes("503") || msg.includes("UNAVAILABLE")) return 503;
  if (msg.includes("403") || msg.includes("PERMISSION_DENIED")) return 403;
  if (msg.includes("404") || msg.includes("NOT_FOUND")) return 404;
  if (msg.includes("400") || msg.includes("INVALID_ARGUMENT") || msg.includes("API_KEY_INVALID")) {
    return 400;
  }
  return 500;
}

function formatErrorMessage(err: unknown): { message: string; status: number; code: string } {
  const status = extractStatusCode(err);
  const raw = err instanceof Error ? err.message : String(err ?? "Terjadi kesalahan");
  const lower = raw.toLowerCase();

  if (
    lower.includes("safety") ||
    lower.includes("prohibited") ||
    lower.includes("block") ||
    lower.includes("ditolak") ||
    status === 422
  ) {
    return {
      status: 422,
      code: "CONTENT_BLOCKED",
      message: raw.includes("ditolak")
        ? raw
        : `Konten atau prompt ditolak oleh filter keamanan model (${raw}). Coba perhalus deskripsi aksi dan hindari kata sensitif.`,
    };
  }
  if (status === 429 || lower.includes("quota") || lower.includes("resource_exhausted")) {
    return {
      status: 429,
      code: "QUOTA_EXCEEDED",
      message: "Kuota API Gemini habis atau batas permintaan tercapai (429). Periksa kuota akun atau isi key cadangan di Pengaturan.",
    };
  }
  if (status === 503) {
    return {
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      message: "Layanan AI sedang sibuk (503). Silakan coba lagi beberapa saat lagi.",
    };
  }
  if (status === 403 || raw.includes("API_KEY_INVALID") || status === 401) {
    return {
      status,
      code: "AUTH_ERROR",
      message: "Kunci API Gemini tidak valid atau tidak memiliki izin untuk model ini. Periksa Secrets AI Studio atau key cadangan di Pengaturan.",
    };
  }
  if (status === 404 || lower.includes("not found") || lower.includes("not supported")) {
    return {
      status: 404,
      code: "MODEL_UNAVAILABLE",
      message: `Model tidak tersedia pada akun ini (${raw}).`,
    };
  }
  return {
    status,
    code: "AI_ERROR",
    message: raw || "Permintaan ke Gemini gagal diproses.",
  };
}

function resolveModelChoice(
  req: Request,
  category: keyof typeof MODEL_CHOICES,
  defaultModel: string
): string {
  const headerName = `x-model-${category}`;
  const requested =
    typeof req.headers[headerName] === "string"
      ? (req.headers[headerName] as string).trim()
      : "";
  if (requested && MODEL_CHOICES[category].some((m) => m.id === requested)) {
    return requested;
  }
  return defaultModel;
}

class ContentBlockedError extends Error {
  status = 422;
  constructor(message: string) {
    super(message);
    this.name = "ContentBlockedError";
  }
}

function assertNotBlocked(response: {
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
  candidates?: Array<{ finishReason?: string }>;
}) {
  const blockReason = response.promptFeedback?.blockReason;
  if (blockReason) {
    throw new ContentBlockedError(
      `Prompt ditolak oleh filter keamanan model (${blockReason}). Coba perhalus kalimat atau deskripsi visualnya.`
    );
  }
  const finishReason = response.candidates?.[0]?.finishReason;
  if (
    finishReason &&
    ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY"].includes(
      finishReason
    )
  ) {
    throw new ContentBlockedError(
      `Hasil ditolak oleh filter keamanan model (${finishReason}). Coba perhalus deskripsi adegan dan hindari unsur sensitif.`
    );
  }
}

async function withKeyFallback<T>(
  req: Request,
  fn: (apiKey: string) => Promise<T>
): Promise<T> {
  const keys = resolveApiKeys(req);
  if (!keys) {
    const err = new Error(
      "Kunci API Gemini belum dikonfigurasi. Atur GEMINI_API_KEY di environment AI Studio atau masukkan key cadangan di halaman Pengaturan."
    ) as Error & { status?: number };
    err.status = 401;
    throw err;
  }

  try {
    return await fn(keys.primary);
  } catch (err) {
    const code = extractStatusCode(err);
    if (keys.backup && (code === 401 || code === 403 || code === 429)) {
      return await fn(keys.backup);
    }
    throw err;
  }
}

app.get("/api/ai/status", (_req: Request, res: Response) => {
  const hasEnvKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  res.json({
    hasEnvKey,
    models: GEMINI_MODELS,
  });
});

app.post("/api/ai/text", async (req: Request, res: Response) => {
  try {
    const { prompt, systemInstruction, responseSchema, lowThinking } = req.body as {
      prompt?: string;
      systemInstruction?: string;
      responseSchema?: Record<string, unknown>;
      lowThinking?: boolean;
    };

    if (!prompt || typeof prompt !== "string") {
      res.status(400).json({ error: "Prompt teks wajib diisi.", code: "BAD_REQUEST" });
      return;
    }

    const result = await withKeyFallback(req, async (apiKey) => {
      const ai = createStandardClient(apiKey);
      const config: Record<string, unknown> = {
        responseMimeType: "application/json",
      };
      if (systemInstruction) {
        config.systemInstruction = systemInstruction;
      }
      if (responseSchema) {
        config.responseSchema = responseSchema;
      }
      if (lowThinking) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }

      const chosenTextModel = resolveModelChoice(req, "text", GEMINI_MODELS.text);
      const response = await ai.models.generateContent({
        model: chosenTextModel,
        contents: prompt,
        config,
      });

      assertNotBlocked(response as never);
      const rawText = (response.text ?? "{}").trim();
      const cleaned = rawText
        .replace(/^```json\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();

      let parsed: unknown = null;
      try {
        parsed = JSON.parse(cleaned);
      } catch {
        const match = cleaned.match(/([\{\[][\s\S]*[\}\]])/);
        if (match) {
          parsed = JSON.parse(match[1]);
        } else {
          throw new Error("Respons AI tidak berbentuk JSON yang valid.");
        }
      }
      return { text: cleaned, parsed };
    });

    res.json(result);
  } catch (err) {
    const formatted = formatErrorMessage(err);
    res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
  }
});

app.post("/api/ai/image", async (req: Request, res: Response) => {
  try {
    const { prompt, aspectRatio, referenceImages, highQuality } = req.body as {
      prompt?: string;
      aspectRatio?: string;
      referenceImages?: Array<{ data: string; mimeType: string; label?: string }>;
      highQuality?: boolean;
    };

    if (!prompt || typeof prompt !== "string") {
      res.status(400).json({ error: "Prompt gambar wajib diisi.", code: "BAD_REQUEST" });
      return;
    }

    const result = await withKeyFallback(req, async (apiKey) => {
      const ai = createStandardClient(apiKey);
      const parts: Array<Record<string, unknown>> = [];

      if (Array.isArray(referenceImages)) {
        for (const ref of referenceImages) {
          if (ref?.data) {
            if (ref.label) {
              parts.push({ text: `Referensi visual (${ref.label}):` });
            }
            parts.push({
              inlineData: {
                data: ref.data,
                mimeType: ref.mimeType || "image/png",
              },
            });
          }
        }
      }

      parts.push({ text: prompt });

      const chosenImageModel = highQuality
        ? GEMINI_MODELS.imageHighQuality
        : resolveModelChoice(req, "image", GEMINI_MODELS.image);

      const response = await ai.models.generateContent({
        model: chosenImageModel,
        contents: { parts },
        config: {
          imageConfig: {
            aspectRatio: aspectRatio || "16:9",
          },
        },
      });

      assertNotBlocked(response as never);

      const outParts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of outParts) {
        if (part.thought) continue;
        if (part.inlineData?.data) {
          return {
            data: part.inlineData.data,
            mimeType: part.inlineData.mimeType || "image/png",
          };
        }
      }

      throw new Error("Model tidak mengembalikan data gambar. Coba sesuaikan deskripsi prompt.");
    });

    res.json(result);
  } catch (err) {
    const formatted = formatErrorMessage(err);
    res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
  }
});

app.post("/api/ai/tts", async (req: Request, res: Response) => {
  try {
    const { text, voiceName, stylePrompt } = req.body as {
      text?: string;
      voiceName?: string;
      stylePrompt?: string;
    };

    if (!text || typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Teks narasi wajib diisi untuk TTS.", code: "BAD_REQUEST" });
      return;
    }

    const result = await withKeyFallback(req, async (apiKey) => {
      const ttsAi = createTtsClient(apiKey);

      const partPayload: Record<string, unknown> = { text: text.trim() };
      if (stylePrompt && stylePrompt.trim()) {
        partPayload.speechMetadata = { style: stylePrompt.trim() };
      }

      const chosenTtsModel = resolveModelChoice(req, "tts", GEMINI_MODELS.tts);
      const response = await ttsAi.models.generateContent({
        model: chosenTtsModel,
        contents: [
          {
            role: "user",
            parts: [partPayload],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voiceName || "Kore",
              },
            },
          },
        },
      });

      const outParts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of outParts) {
        if (part.inlineData?.data) {
          const buf = Buffer.from(part.inlineData.data, "base64");
          const isRiff =
            buf.length > 44 &&
            buf.toString("ascii", 0, 4) === "RIFF" &&
            buf.toString("ascii", 8, 12) === "WAVE";

          if (isRiff) {
            const sampleRate = buf.readUInt32LE(24) || 24000;
            const channels = buf.readUInt16LE(22) || 1;
            const bitDepth = buf.readUInt16LE(34) || 16;
            // Find 'data' chunk offset safely
            let offset = 12;
            let pcmBuffer = buf.subarray(44);
            while (offset + 8 <= buf.length) {
              const chunkId = buf.toString("ascii", offset, offset + 4);
              const chunkSize = buf.readUInt32LE(offset + 4);
              if (chunkId === "data") {
                pcmBuffer = buf.subarray(offset + 8, offset + 8 + chunkSize);
                break;
              }
              offset += 8 + chunkSize;
            }
            return {
              pcmBase64: pcmBuffer.toString("base64"),
              sampleRate,
              channels,
              bitDepth,
            };
          }

          return {
            pcmBase64: part.inlineData.data,
            sampleRate: 24000,
            channels: 1,
            bitDepth: 16,
          };
        }
      }

      throw new Error("Model TTS tidak mengembalikan data audio.");
    });

    res.json(result);
  } catch (err) {
    const formatted = formatErrorMessage(err);
    res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
  }
});

app.post("/api/ai/video", async (req: Request, res: Response) => {
  try {
    const { prompt, imageBase64, imageMimeType, aspectRatio, durationSeconds, quality } = req.body as {
      prompt?: string;
      imageBase64?: string;
      imageMimeType?: string;
      aspectRatio?: string;
      durationSeconds?: number;
      quality?: "draft" | "standard";
    };

    if (!prompt) {
      res.status(400).json({ error: "Prompt video wajib diisi.", code: "BAD_REQUEST" });
      return;
    }

    const durationSec = Math.min(8, Math.max(4, Math.round(durationSeconds || 5)));
    const validRatio = aspectRatio === "9:16" ? "9:16" : "16:9";
    const chosenVideoModel = resolveModelChoice(req, "video", GEMINI_MODELS.video);
    const resolution = quality === "draft" ? "360p" : "720p";

    const result = await withKeyFallback(req, async (apiKey) => {
      const ai = createStandardClient(apiKey);
      const inputPayload = imageBase64
        ? [
            {
              type: "image" as const,
              mime_type: imageMimeType || "image/png",
              data: imageBase64,
            },
            {
              type: "text" as const,
              text: prompt,
            },
          ]
        : prompt;

      let interaction = await ai.interactions.create(
        {
          model: chosenVideoModel,
          input: inputPayload,
          background: false,
          store: false,
          stream: false,
          response_format: {
            type: "video",
            aspect_ratio: validRatio,
            duration: `${durationSec}s`,
            resolution,
          },
        },
        { timeout: 300000 }
      );

      // Poll if backend returned a background/in_progress interaction
      let pollCount = 0;
      while (
        interaction.id &&
        (interaction.status === "in_progress" || interaction.status === "requires_action") &&
        pollCount < 30
      ) {
        pollCount += 1;
        await new Promise((r) => setTimeout(r, 4000));
        interaction = await ai.interactions.get(interaction.id);
      }

      const videoPart = interaction.output_video;
      if (videoPart?.data) {
        return {
          data: videoPart.data,
          mimeType: videoPart.mime_type || "video/mp4",
        };
      }
      if (videoPart?.uri) {
        const fetched = await fetch(videoPart.uri, {
          headers: { "x-goog-api-key": apiKey },
        });
        if (!fetched.ok) {
          throw new Error(`Gagal mengunduh hasil video (${fetched.status}).`);
        }
        const arrBuf = await fetched.arrayBuffer();
        return {
          data: Buffer.from(arrBuf).toString("base64"),
          mimeType: videoPart.mime_type || "video/mp4",
        };
      }

      throw new Error("Model video tidak mengembalikan output video.");
    });

    res.json(result);
  } catch (err) {
    const formatted = formatErrorMessage(err);
    const unavailable =
      formatted.status === 404 ||
      formatted.status === 403 ||
      formatted.message.toLowerCase().includes("not found") ||
      formatted.message.toLowerCase().includes("unsupported") ||
      formatted.message.toLowerCase().includes("permission");

    res.status(formatted.status).json({
      error: unavailable
        ? "Model Video AI belum tersedia atau belum diaktifkan pada akun API key ini. Gunakan opsi 'Gerak halus (gratis, cepat)' atau unggah klip video Anda sendiri."
        : formatted.message,
      code: unavailable ? "VIDEO_MODEL_UNAVAILABLE" : formatted.code,
      unavailable,
    });
  }
});

app.post("/api/ai/transcribe", async (req: Request, res: Response) => {
  try {
    const { audioBase64, mimeType, durationSec, language } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      durationSec?: number;
      language?: string;
    };

    if (!audioBase64) {
      res.status(400).json({ error: "Data audio wajib diisi untuk transkripsi.", code: "BAD_REQUEST" });
      return;
    }

    const totalDur = Math.max(1, Number(durationSec) || 10);

    const result = await withKeyFallback(req, async (apiKey) => {
      const ai = createStandardClient(apiKey);
      const promptText = `Transkripsikan audio ini dengan tepat${
        language ? ` (bahasa utama: ${language})` : ""
      }. Total durasi audio adalah ${totalDur.toFixed(2)} detik.
Kembalikan HANYA JSON array berisi segmen caption berwaktu (masing-masing 3 hingga 6 kata) dengan format persis:
[{"startSec": 0.0, "endSec": 2.1, "text": "..."}]
Pastikan semua segmen berurutan dan berada di antara 0 dan ${totalDur.toFixed(2)}.`;

      const response = await ai.models.generateContent({
        model: GEMINI_MODELS.transcribe,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType || "audio/wav",
                data: audioBase64,
              },
            },
            { text: promptText },
          ],
        },
      });

      const raw = (response.text ?? "").trim();
      const cleaned = raw.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();

      let segments: Array<{ startSec: number; endSec: number; text: string }> = [];
      try {
        const match = cleaned.match(/(\[[\s\S]*\])/);
        const parsed = JSON.parse(match ? match[1] : cleaned);
        if (Array.isArray(parsed)) {
          segments = parsed
            .filter((s) => s && typeof s.text === "string" && s.text.trim())
            .map((s) => ({
              startSec: Math.max(0, Number(s.startSec) || 0),
              endSec: Math.min(totalDur, Math.max(0.2, Number(s.endSec) || totalDur)),
              text: String(s.text).trim(),
            }));
        }
      } catch {
        // If transcribe model returns plain prose, split proportionally into 4-word captions
        const words = raw.split(/\s+/).filter(Boolean);
        if (words.length > 0) {
          const chunks: string[][] = [];
          for (let i = 0; i < words.length; i += 4) {
            chunks.push(words.slice(i, i + 4));
          }
          let cursor = 0;
          for (const ch of chunks) {
            const dur = (ch.length / words.length) * totalDur;
            segments.push({
              startSec: Number(cursor.toFixed(2)),
              endSec: Number(Math.min(totalDur, cursor + dur).toFixed(2)),
              text: ch.join(" "),
            });
            cursor += dur;
          }
        }
      }

      return { rawText: raw, segments };
    });

    res.json(result);
  } catch (err) {
    const formatted = formatErrorMessage(err);
    res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
  }
});

app.post("/api/ai/agent", async (req: Request, res: Response) => {
  try {
    const { contents, systemInstruction, functionDeclarations } = req.body as {
      contents?: unknown[];
      systemInstruction?: string;
      functionDeclarations?: unknown[];
    };

    if (!Array.isArray(contents) || contents.length === 0) {
      res.status(400).json({ error: "Riwayat percakapan agen wajib diisi.", code: "BAD_REQUEST" });
      return;
    }

    const result = await withKeyFallback(req, async (apiKey) => {
      const ai = createStandardClient(apiKey);
      const config: Record<string, unknown> = {};
      if (systemInstruction) {
        config.systemInstruction = systemInstruction;
      }
      if (Array.isArray(functionDeclarations) && functionDeclarations.length > 0) {
        config.tools = [{ functionDeclarations }];
      }

      const chosenTextModel = resolveModelChoice(req, "text", GEMINI_MODELS.text);
      const response = await ai.models.generateContent({
        model: chosenTextModel,
        contents: contents as never,
        config,
      });

      return {
        candidateContent: response.candidates?.[0]?.content ?? null,
        text: response.text ?? "",
        functionCalls: response.functionCalls ?? [],
      };
    });

    res.json(result);
  } catch (err) {
    const formatted = formatErrorMessage(err);
    res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
  }
});

app.post("/api/ai/fetch-url", async (req: Request, res: Response) => {
  try {
    const { url } = req.body as { url?: string };
    if (!url || typeof url !== "string") {
      res.status(400).json({ error: "URL aset wajib diisi.", code: "BAD_REQUEST" });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      res.status(400).json({ error: "Format URL tidak valid.", code: "BAD_REQUEST" });
      return;
    }

    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      res.status(400).json({ error: "Hanya protokol HTTP/HTTPS yang didukung.", code: "BAD_REQUEST" });
      return;
    }

    const host = parsedUrl.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.")
    ) {
      res.status(400).json({ error: "URL jaringan lokal tidak diizinkan.", code: "FORBIDDEN_URL" });
      return;
    }

    const fetched = await fetch(parsedUrl.toString());
    if (!fetched.ok) {
      res.status(400).json({ error: `Gagal mengunduh URL (${fetched.status}).`, code: "FETCH_FAILED" });
      return;
    }

    const mimeType = (fetched.headers.get("content-type") || "application/octet-stream")
      .split(";")[0]
      .trim();
    const arrBuf = await fetched.arrayBuffer();
    if (arrBuf.byteLength > 30 * 1024 * 1024) {
      res.status(400).json({ error: "Ukuran berkas dari URL melebihi batas 30 MB.", code: "TOO_LARGE" });
      return;
    }

    const filename = parsedUrl.pathname.split("/").pop() || "aset-url";
    res.json({
      data: Buffer.from(arrBuf).toString("base64"),
      mimeType,
      filename,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Gagal mengambil aset dari URL.",
      code: "FETCH_ERROR",
    });
  }
});

app.post("/api/ai/test", async (req: Request, res: Response) => {
  const keys = resolveApiKeys(req);
  if (!keys) {
    res.status(401).json({
      error:
        "Kunci API Gemini belum dikonfigurasi. Atur GEMINI_API_KEY di Secrets atau isi key cadangan di Pengaturan.",
      code: "AUTH_ERROR",
    });
    return;
  }

  const textModel = resolveModelChoice(req, "text", GEMINI_MODELS.text);
  const imageModel = resolveModelChoice(req, "image", GEMINI_MODELS.image);
  const ttsModel = resolveModelChoice(req, "tts", GEMINI_MODELS.tts);
  const videoModel = resolveModelChoice(req, "video", GEMINI_MODELS.video);

  const runWithKey = async <T>(fn: (key: string) => Promise<T>) => {
    try {
      return await fn(keys.primary);
    } catch (err) {
      const code = extractStatusCode(err);
      if (keys.backup && (code === 401 || code === 403 || code === 429)) {
        return await fn(keys.backup);
      }
      throw err;
    }
  };

  const results: Record<
    "text" | "image" | "tts" | "video",
    { model: string; ok: boolean; message: string }
  > = {
    text: { model: textModel, ok: false, message: "Belum diuji" },
    image: { model: imageModel, ok: false, message: "Belum diuji" },
    tts: { model: ttsModel, ok: false, message: "Belum diuji" },
    video: { model: videoModel, ok: false, message: "Belum diuji" },
  };

  await Promise.all([
    runWithKey(async (apiKey) => {
      const ai = createStandardClient(apiKey);
      const r = await ai.models.generateContent({
        model: textModel,
        contents: 'Balas persis {"ok":true}',
        config: { responseMimeType: "application/json" },
      });
      if (r.text) {
        results.text = { model: textModel, ok: true, message: "Terhubung & siap digunakan" };
      } else {
        throw new Error("Respons teks kosong");
      }
    }).catch((err) => {
      const f = formatErrorMessage(err);
      results.text = { model: textModel, ok: false, message: f.message };
    }),

    runWithKey(async (apiKey) => {
      const ai = createStandardClient(apiKey);
      const r = await ai.models.generateContent({
        model: imageModel,
        contents: "Minimalist solid blue square icon on white background, no text.",
        config: { imageConfig: { aspectRatio: "1:1" } },
      });
      const hasImg = (r.candidates?.[0]?.content?.parts ?? []).some((p) => p.inlineData?.data);
      if (hasImg) {
        results.image = { model: imageModel, ok: true, message: "Terhubung & siap digunakan" };
      } else {
        throw new Error("Tidak ada gambar yang dihasilkan");
      }
    }).catch((err) => {
      const f = formatErrorMessage(err);
      results.image = { model: imageModel, ok: false, message: f.message };
    }),

    runWithKey(async (apiKey) => {
      const ttsAi = createTtsClient(apiKey);
      const r = await ttsAi.models.generateContent({
        model: ttsModel,
        contents: [{ role: "user", parts: [{ text: "Tes suara" }] }],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } },
        },
      });
      const hasAudio = (r.candidates?.[0]?.content?.parts ?? []).some((p) => p.inlineData?.data);
      if (hasAudio) {
        results.tts = { model: ttsModel, ok: true, message: "Terhubung & siap digunakan" };
      } else {
        throw new Error("Tidak ada data audio yang dihasilkan");
      }
    }).catch((err) => {
      const f = formatErrorMessage(err);
      results.tts = { model: ttsModel, ok: false, message: f.message };
    }),

    runWithKey(async (apiKey) => {
      const ai = createStandardClient(apiKey);
      const interaction = await ai.interactions.create(
        {
          model: videoModel,
          input: "Simple slow moving abstract blue light wave.",
          background: false,
          store: false,
          stream: false,
          response_format: {
            type: "video",
            aspect_ratio: "16:9",
            duration: "4s",
            resolution: "360p",
          },
        },
        { timeout: 120000 }
      );
      if (interaction.output_video?.data || interaction.output_video?.uri) {
        results.video = { model: videoModel, ok: true, message: "Terhubung & siap digunakan" };
      } else {
        throw new Error("Output video tidak tersedia");
      }
    }).catch((err) => {
      const f = formatErrorMessage(err);
      results.video = { model: videoModel, ok: false, message: f.message };
    }),
  ]);

  res.json({ results });
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === "production";

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      const indexHtml = path.join(distPath, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build tidak ditemukan. Jalankan npm run build terlebih dahulu.");
      }
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`MotionKu server berjalan di http://0.0.0.0:${port}`);
  });
}

startServer();
