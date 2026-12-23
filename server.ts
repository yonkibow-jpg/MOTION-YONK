import "dotenv/config";
import crypto from "crypto";
import dns from "dns";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import fs from "fs";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";

const currentDir =
  typeof __dirname === "string"
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));

const distPath =
  path.basename(currentDir) === "dist"
    ? currentDir
    : path.resolve(currentDir, "dist");

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "60mb" }));

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

const DEEPINFRA_DEFAULT_IMAGE_ENDPOINT = "https://api.deepinfra.com/v1/inference";
const DEEPINFRA_DEFAULT_IMAGE_MODEL = "PrunaAI/p-image-2";
const DEEPINFRA_DEFAULT_TEXT_MODEL = "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo";
const DEEPINFRA_DEFAULT_TTS_MODEL = "XiaomiMiMo/MiMo-V2.5-tts";
const DEEPINFRA_DEFAULT_STT_MODEL = "openai/whisper-large-v3-turbo";
const DEEPINFRA_CHAT_URL = "https://api.deepinfra.com/v1/openai/chat/completions";
const DEEPINFRA_MODEL_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

const NETWORK_ERROR_MESSAGE =
  "Koneksi ke server AI gagal atau terputus. Periksa koneksi internet Anda lalu coba lagi.";

function getClientIp(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  return ip.trim() || "unknown";
}

export function isClientGone(res?: Response | null): boolean {
  if (!res) return false;
  return Boolean(res.locals?.clientGone || res.destroyed || res.writableEnded);
}

export function isClientAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { name?: string; code?: string; message?: string };
  if (anyErr.name === "ClientAbortedError") return true;
  if (anyErr.code === "ECONNABORTED" || anyErr.code === "ERR_STREAM_DESTROYED") return true;
  return false;
}

function isNetworkError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { code?: string; message?: string; cause?: { code?: string } };
  const code = anyErr.code || anyErr.cause?.code || "";
  if (["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"].includes(code)) {
    return true;
  }
  return /\bfetch failed\b|network error|socket hang up/i.test(anyErr.message || "");
}

function redactSecrets(text: string): string {
  return text.replace(/Bearer\s+\S+/gi, "Bearer [redacted]");
}

function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6Groups(raw: string): number[] | null {
  let s = raw.trim().toLowerCase();
  if (s.includes(".")) {
    const lastColon = s.lastIndexOf(":");
    if (lastColon < 0) return null;
    const v4Part = s.slice(lastColon + 1).split(".").map((n) => Number(n));
    if (v4Part.length !== 4 || v4Part.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const g6 = ((v4Part[0] << 8) | v4Part[1]).toString(16);
    const g7 = ((v4Part[2] << 8) | v4Part[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${g6}:${g7}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const full = halves.length === 2 ? [...left, ...Array(missing).fill("0"), ...right] : left;
  if (full.length !== 8) return null;
  const nums = full.map((h) => parseInt(h, 16));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}

function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const kind = net.isIP(ip);
  if (kind === 4) {
    const parts = ip.split(".").map((n) => Number(n));
    return parts.length !== 4 || isBlockedIpv4Octets(parts[0], parts[1], parts[2], parts[3]);
  }
  if (kind === 6) {
    const groups = parseIpv6Groups(ip);
    if (!groups) return true;
    if (groups.every((g) => g === 0)) return true;
    if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true;
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    const isMappedOrCompat =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      (groups[5] === 0xffff || groups[5] === 0);
    if (isMappedOrCompat) {
      return isBlockedIpv4Octets(
        (groups[6] >> 8) & 0xff,
        groups[6] & 0xff,
        (groups[7] >> 8) & 0xff,
        groups[7] & 0xff
      );
    }
    return false;
  }
  return true;
}

class SsrfBlockedError extends Error {
  status = 400;
  code = "FORBIDDEN_URL";
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    const err = new Error("Format URL tidak valid.") as Error & { status?: number; code?: string };
    err.status = 400;
    err.code = "BAD_REQUEST";
    throw err;
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    const err = new Error("Hanya protokol HTTP/HTTPS yang didukung.") as Error & {
      status?: number;
      code?: string;
    };
    err.status = 400;
    err.code = "BAD_REQUEST";
    throw err;
  }

  const cleanHost = parsedUrl.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!cleanHost) {
    throw new SsrfBlockedError("Hostname URL tidak valid.");
  }

  if (
    cleanHost === "localhost" ||
    cleanHost.endsWith(".localhost") ||
    cleanHost === "metadata.google.internal" ||
    cleanHost.endsWith(".internal")
  ) {
    throw new SsrfBlockedError("URL jaringan lokal atau internal tidak diizinkan.");
  }

  if (net.isIP(cleanHost)) {
    if (isBlockedIp(cleanHost)) {
      throw new SsrfBlockedError("Alamat IP privat, loopback, atau link-local tidak diizinkan.");
    }
    return parsedUrl;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.promises.lookup(cleanHost, { all: true });
  } catch {
    throw new SsrfBlockedError("Hostname URL tidak dapat di-resolve.");
  }

  if (!resolved || resolved.length === 0) {
    throw new SsrfBlockedError("Hostname URL tidak memiliki alamat IP yang valid.");
  }

  for (const addr of resolved) {
    if (isBlockedIp(addr.address)) {
      throw new SsrfBlockedError(
        "URL mengarah ke alamat IP privat, loopback, atau jaringan internal yang tidak diizinkan."
      );
    }
  }

  return parsedUrl;
}

function normalizeSchemaTypes(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(normalizeSchemaTypes);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === "type" && typeof v === "string") {
      out[k] = v.toLowerCase();
    } else {
      out[k] = normalizeSchemaTypes(v);
    }
  }
  return out;
}

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function respondDeepInfraError(params: {
  res: Response;
  status: number;
  jsonBody: Record<string, unknown> | null;
  rawText: string;
  model: string;
  actionLabel: string;
  agentId?: string;
}): void {
  const { res, status, jsonBody, rawText, model, actionLabel, agentId } = params;
  const rawErrObj =
    jsonBody && jsonBody.error && typeof jsonBody.error === "object"
      ? (jsonBody.error as Record<string, unknown>)
      : null;
  const errField = rawErrObj?.message ?? jsonBody?.detail ?? jsonBody?.error ?? jsonBody?.message;
  const detailText = String(errField ?? rawText.slice(0, 240)).toLowerCase();

  if (status === 401 || status === 403) {
    res.status(status).json({
      error: "API Key DeepInfra salah atau tidak diizinkan. Periksa kunci Anda di Pengaturan.",
      code: "DEEPINFRA_AUTH",
      provider: "deepinfra",
      agentId,
    });
    return;
  }
  if (status === 402 || /insufficient|credit|balance|billing|payment|saldo/.test(detailText)) {
    res.status(402).json({
      error: "Saldo/kredit DeepInfra tidak cukup atau habis. Isi saldo DeepInfra Anda.",
      code: "DEEPINFRA_BALANCE",
      provider: "deepinfra",
      agentId,
    });
    return;
  }
  if (status === 404 || /model.*not\s+found|does\s+not\s+exist/.test(detailText)) {
    res.status(404).json({
      error: `Model DeepInfra "${model}" tidak ditemukan. Periksa nama model di Pengaturan.`,
      code: "DEEPINFRA_MODEL_NOT_FOUND",
      provider: "deepinfra",
      agentId,
    });
    return;
  }
  if (status === 429) {
    res.status(429).json({
      error: "Batas kecepatan permintaan DeepInfra tercapai (429). Tunggu sebentar lalu coba lagi.",
      code: "DEEPINFRA_RATE_LIMIT",
      provider: "deepinfra",
      agentId,
    });
    return;
  }
  const upstreamMsg = redactSecrets(String(errField ?? `HTTP ${status}`)).slice(0, 240);
  res.status(status >= 400 && status < 600 ? status : 502).json({
    error: `DeepInfra gagal ${actionLabel}: ${upstreamMsg}.`,
    code: "DEEPINFRA_ERROR",
    provider: "deepinfra",
    agentId,
  });
}

function buildDeepInfraInferenceUrl(
  rawEndpoint: unknown,
  rawModel: unknown,
  defaultModel: string
): { targetUrl: string; safeModel: string } | { error: string; code: string } {
  const cleanedEndpoint =
    typeof rawEndpoint === "string" && rawEndpoint.trim()
      ? rawEndpoint.trim().replace(/\/+$/, "")
      : DEEPINFRA_DEFAULT_IMAGE_ENDPOINT;

  let endpointUrl: URL;
  try {
    endpointUrl = new URL(cleanedEndpoint);
  } catch {
    return {
      error: "Format Endpoint DeepInfra tidak valid. Gunakan https://api.deepinfra.com/v1/inference.",
      code: "DEEPINFRA_BAD_ENDPOINT",
    };
  }

  if (endpointUrl.protocol !== "https:" || endpointUrl.hostname.toLowerCase() !== "api.deepinfra.com") {
    return {
      error: "Endpoint DeepInfra harus menggunakan HTTPS ke host api.deepinfra.com.",
      code: "DEEPINFRA_BAD_ENDPOINT",
    };
  }

  const safeModel =
    typeof rawModel === "string" && rawModel.trim()
      ? rawModel.trim().replace(/^\/+|\/+$/g, "")
      : defaultModel;
  if (!DEEPINFRA_MODEL_RE.test(safeModel)) {
    return {
      error: `Format Model DeepInfra tidak valid (contoh: ${defaultModel}).`,
      code: "DEEPINFRA_BAD_MODEL",
    };
  }

  return {
    targetUrl: `${endpointUrl.toString().replace(/\/+$/, "")}/${safeModel}`,
    safeModel,
  };
}

app.use("/api/ai", (req: Request, res: Response, next: NextFunction) => {
  res.locals.clientGone = false;
  res.once("close", () => {
    if (!res.writableEnded) {
      res.locals.clientGone = true;
    }
  });

  const normalizedPath = req.path.replace(/\/+$/, "") || "/";
  if (normalizedPath === "/status") {
    next();
    return;
  }

  const now = Date.now();
  const ip = getClientIp(req);

  if (rateLimitMap.size > 1000) {
    for (const [key, entry] of rateLimitMap.entries()) {
      if (entry.resetAt <= now) {
        rateLimitMap.delete(key);
      }
    }
  }

  let entry = rateLimitMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    rateLimitMap.set(ip, entry);
  }
  entry.count += 1;

  if (entry.count > RATE_LIMIT_MAX_REQUESTS) {
    res.status(429).json({
      error: "Terlalu banyak permintaan dari alamat IP ini (maksimal 60 per menit). Tunggu sebentar lalu coba lagi.",
      code: "RATE_LIMITED",
    });
    return;
  }

  next();
});

app.get("/api/ai/status", (_req: Request, res: Response) => {
  res.json({ provider: "deepinfra" });
});

app.post("/api/ai/deepinfra", async (req: Request, res: Response) => {
  const VALID_MODES = new Set(["quality", "speed", "cost", "max"]);
  const VALID_MEGAPIXELS = new Set(["0.25", "0.5", "1", "2", "4", "8"]);
  const VALID_RATIOS = new Set(["16:9", "9:16", "1:1", "4:5", "4:3"]);
  const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

  const headerKey = String(req.headers["x-deepinfra-key"] || "").trim();
  const { prompt, aspectRatio, endpoint, model, mode, megapixels, referenceImages } = (req.body ?? {}) as {
    prompt?: string;
    aspectRatio?: string;
    endpoint?: string;
    model?: string;
    mode?: string;
    megapixels?: string | number;
    referenceImages?: Array<{ dataUri?: string; mimeType?: string; label?: string } | string>;
  };

  if (!headerKey) {
    res.status(401).json({
      error: "Isi API Key DeepInfra di Pengaturan dulu.",
      code: "DEEPINFRA_MISSING_KEY",
      provider: "deepinfra",
    });
    return;
  }

  if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
    res.status(400).json({
      error: "Prompt gambar wajib diisi.",
      code: "DEEPINFRA_BAD_REQUEST",
      provider: "deepinfra",
    });
    return;
  }

  const MAX_REF_IMAGES = 10;
  const MAX_REF_BASE64_LEN = 16 * 1024 * 1024; // ~12 MB raw decoded image
  const DATA_URI_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
  const validRefImages: string[] = [];
  const refLabels: string[] = [];

  if (Array.isArray(referenceImages)) {
    for (const rawRef of referenceImages.slice(0, MAX_REF_IMAGES)) {
      const candidate =
        typeof rawRef === "string"
          ? rawRef.trim()
          : rawRef && typeof rawRef === "object" && typeof rawRef.dataUri === "string"
          ? rawRef.dataUri.trim()
          : "";
      if (!candidate) continue;
      if (!DATA_URI_IMAGE_RE.test(candidate) || candidate.length > MAX_REF_BASE64_LEN) {
        res.status(400).json({
          error: "Format atau ukuran gambar referensi tidak valid (maks. ~12 MB per gambar, format PNG/JPEG/WEBP/GIF).",
          code: "DEEPINFRA_BAD_REFERENCE",
          provider: "deepinfra",
        });
        return;
      }
      validRefImages.push(candidate.replace(/\s+/g, ""));
      const label =
        rawRef && typeof rawRef === "object" && typeof rawRef.label === "string"
          ? rawRef.label.trim().slice(0, 140)
          : "";
      refLabels.push(label);
    }
  }

  const built = buildDeepInfraInferenceUrl(endpoint, model, DEEPINFRA_DEFAULT_IMAGE_MODEL);
  if ("error" in built) {
    res.status(400).json({ error: built.error, code: built.code, provider: "deepinfra" });
    return;
  }

  const { targetUrl, safeModel } = built;
  const normalizedMode = String(mode ?? "quality").trim().toLowerCase();
  const safeMode = VALID_MODES.has(normalizedMode) ? normalizedMode : "quality";
  const normalizedMp = String(megapixels ?? "1").trim();
  const safeMp = VALID_MEGAPIXELS.has(normalizedMp) ? normalizedMp : "1";
  const normalizedRatio = String(aspectRatio ?? "16:9").trim();
  const safeRatio = VALID_RATIOS.has(normalizedRatio) ? normalizedRatio : "16:9";

  const controller = new AbortController();
  const timeoutMs = safeMode === "max" || validRefImages.length > 0 ? 110_000 : 60_000;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once("close", onClose);

  let effectivePrompt = prompt.trim();
  if (validRefImages.length > 0) {
    const previousFrameIndices: number[] = [];
    const charSheetIndices: number[] = [];
    const otherRefIndices: number[] = [];
    for (let i = 0; i < validRefImages.length; i++) {
      if (refLabels[i].startsWith("Previous frame")) {
        previousFrameIndices.push(i);
      } else if (refLabels[i].startsWith("Character sheet")) {
        charSheetIndices.push(i);
      } else {
        otherRefIndices.push(i);
      }
    }

    if (previousFrameIndices.length === 0 && charSheetIndices.length === 0) {
      const labelSummary = validRefImages
        .map((_, i) => (refLabels[i] ? `image ${i + 1} (${refLabels[i]})` : `image ${i + 1}`))
        .join(", ");
      effectivePrompt = `${effectivePrompt} Strictly match character identity, fur/hair colors, outfit, and visual appearance from ${labelSummary}.`;
    } else {
      if (charSheetIndices.length > 0) {
        const charSheetSummary = charSheetIndices
          .map((i) => (refLabels[i] ? `image ${i + 1} (${refLabels[i]})` : `image ${i + 1}`))
          .join(", ");
        effectivePrompt = `${effectivePrompt} Use ${charSheetSummary} only for identity (face, hair, fur colors, outfit); pose, gaze, and framing must follow the scene text.`;
      }
      if (otherRefIndices.length > 0) {
        const otherSummary = otherRefIndices
          .map((i) => (refLabels[i] ? `image ${i + 1} (${refLabels[i]})` : `image ${i + 1}`))
          .join(", ");
        effectivePrompt = `${effectivePrompt} Strictly match character identity, fur/hair colors, outfit, and visual appearance from ${otherSummary}.`;
      }
      if (previousFrameIndices.length > 0) {
        const prevRefs = previousFrameIndices.map((i) => `image ${i + 1}`).join(", ");
        const prevClause =
          previousFrameIndices.length === 1
            ? `${prevRefs} is the previous frame`
            : `${prevRefs} are the previous frames`;
        effectivePrompt = `${effectivePrompt} ${prevClause}, to be used only for lighting and color mood, never copying its pose, composition, camera framing, or subjects not described in this prompt.`;
      }
    }
  }

  const upstreamPayload: Record<string, unknown> = {
    prompt: effectivePrompt,
    aspect_ratio: safeRatio,
    mode: safeMode,
    megapixels: Number(safeMp),
  };
  if (validRefImages.length > 0) {
    upstreamPayload.images = validRefImages;
  }

  try {
    await assertSafeExternalUrl(targetUrl);

    const upstream = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${headerKey}`,
      },
      body: JSON.stringify(upstreamPayload),
      signal: controller.signal,
    });

    const rawText = await upstream.text().catch(() => "");
    const jsonBody = parseJsonSafe(rawText);

    if (!upstream.ok) {
      respondDeepInfraError({
        res,
        status: upstream.status,
        jsonBody,
        rawText,
        model: safeModel,
        actionLabel: "menghasilkan gambar",
      });
      return;
    }

    const extractFirstImage = (obj: Record<string, unknown> | null): string => {
      if (!obj) return "";
      if (Array.isArray(obj.images) && typeof obj.images[0] === "string") return obj.images[0];
      if (Array.isArray(obj.output) && typeof obj.output[0] === "string") return obj.output[0];
      if (typeof obj.output === "string") return obj.output;
      if (typeof obj.image === "string") return obj.image;
      if (Array.isArray(obj.data) && obj.data[0] && typeof obj.data[0] === "object") {
        const first = obj.data[0] as Record<string, unknown>;
        if (typeof first.b64_json === "string") return `data:image/png;base64,${first.b64_json}`;
        if (typeof first.url === "string") return first.url;
      }
      return "";
    };

    const imageEntry = extractFirstImage(jsonBody).trim();
    if (!imageEntry) {
      res.status(502).json({
        error: "DeepInfra tidak mengembalikan data gambar. Coba sesuaikan deskripsi prompt.",
        code: "DEEPINFRA_EMPTY",
        provider: "deepinfra",
      });
      return;
    }

    let outBase64 = "";
    let outMimeType = "image/png";

    if (imageEntry.startsWith("data:image/")) {
      const m = imageEntry.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
      if (!m) {
        res.status(502).json({
          error: "Format gambar base64 dari DeepInfra tidak dapat dibaca.",
          code: "DEEPINFRA_BAD_IMAGE",
          provider: "deepinfra",
        });
        return;
      }
      outMimeType = m[1].toLowerCase();
      outBase64 = m[2].replace(/\s+/g, "");
    } else if (/^https?:\/\//i.test(imageEntry)) {
      const safeImgUrl = await assertSafeExternalUrl(imageEntry);
      const imgResp = await fetch(safeImgUrl.toString(), {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
      });
      if (!imgResp.ok) {
        await imgResp.body?.cancel().catch(() => {});
        res.status(502).json({
          error: `Gagal mengunduh gambar hasil dari DeepInfra (HTTP ${imgResp.status}).`,
          code: "DEEPINFRA_DOWNLOAD_FAILED",
          provider: "deepinfra",
        });
        return;
      }
      const contentType = (imgResp.headers.get("content-type") || "image/png")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (!contentType.startsWith("image/")) {
        await imgResp.body?.cancel().catch(() => {});
        res.status(502).json({
          error: "Tautan hasil DeepInfra bukan berkas gambar yang valid.",
          code: "DEEPINFRA_BAD_IMAGE",
          provider: "deepinfra",
        });
        return;
      }
      const declaredLen = Number(imgResp.headers.get("content-length") || "0");
      if (Number.isFinite(declaredLen) && declaredLen > MAX_IMAGE_BYTES) {
        await imgResp.body?.cancel().catch(() => {});
        res.status(502).json({
          error: "Ukuran gambar hasil DeepInfra terlalu besar (>20 MB).",
          code: "DEEPINFRA_IMAGE_TOO_LARGE",
          provider: "deepinfra",
        });
        return;
      }
      const arrayBuf = await imgResp.arrayBuffer();
      if (arrayBuf.byteLength > MAX_IMAGE_BYTES) {
        res.status(502).json({
          error: "Ukuran gambar hasil DeepInfra terlalu besar (>20 MB).",
          code: "DEEPINFRA_IMAGE_TOO_LARGE",
          provider: "deepinfra",
        });
        return;
      }
      outMimeType = contentType;
      outBase64 = Buffer.from(arrayBuf).toString("base64");
    } else if (/^[A-Za-z0-9+/=]+$/.test(imageEntry.slice(0, 128))) {
      outBase64 = imageEntry.replace(/\s+/g, "");
      outMimeType = "image/png";
    } else {
      res.status(502).json({
        error: "Respons gambar DeepInfra tidak dikenali.",
        code: "DEEPINFRA_BAD_IMAGE",
        provider: "deepinfra",
      });
      return;
    }

    if (isClientGone(res) || res.writableEnded) return;
    res.json({
      data: outBase64,
      mimeType: outMimeType,
      provider: "deepinfra",
      model: safeModel,
      mode: safeMode,
      megapixels: safeMp,
    });
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const isTimeout = err instanceof DOMException && err.name === "AbortError";
    const msg = isTimeout
      ? "Permintaan ke DeepInfra melewati batas waktu. Coba mode speed atau ulangi sebentar lagi."
      : err instanceof Error
      ? redactSecrets(err.message)
      : "Gagal menghubungi layanan DeepInfra.";
    res.status(isTimeout ? 504 : 502).json({
      error: msg,
      code: isTimeout ? "DEEPINFRA_TIMEOUT" : "DEEPINFRA_ERROR",
      provider: "deepinfra",
    });
  } finally {
    clearTimeout(timeoutId);
    res.off("close", onClose);
  }
});

app.post("/api/ai/deepinfra-text", async (req: Request, res: Response) => {
  const headerKey = String(req.headers["x-deepinfra-key"] || "").trim();
  const {
    prompt,
    systemInstruction,
    model,
    expectJson = true,
    agentId,
    contents,
    functionDeclarations,
    responseSchema,
    requiredKeys,
  } = (req.body ?? {}) as {
    prompt?: string;
    systemInstruction?: string;
    model?: string;
    expectJson?: boolean;
    agentId?: string;
    contents?: unknown[];
    functionDeclarations?: unknown[];
    responseSchema?: Record<string, unknown>;
    requiredKeys?: string[];
  };

  const isAgentMode = Array.isArray(contents);
  const safeAgentId =
    typeof agentId === "string" && /^[a-z0-9_]+$/.test(agentId) ? agentId : undefined;
  const reqStartedAt = Date.now();
  let logModel = "unknown";
  let reqLogged = false;
  const logDeepInfraText = (status: number) => {
    if (reqLogged) return;
    reqLogged = true;
    console.log(
      `[deepinfra-text] agentId=${safeAgentId ?? "none"} model=${logModel} durationMs=${Date.now() - reqStartedAt} status=${status}`
    );
  };
  res.once("finish", () => logDeepInfraText(res.statusCode));
  res.once("close", () => {
    if (!res.writableEnded) logDeepInfraText(499);
  });

  if (!headerKey) {
    res.status(401).json({
      error: "Isi API Key DeepInfra di Pengaturan dulu.",
      code: "DEEPINFRA_MISSING_KEY",
      provider: "deepinfra",
      agentId: safeAgentId,
    });
    return;
  }

  if (isAgentMode) {
    if (!contents || contents.length === 0 || contents.length > 100) {
      res.status(400).json({
        error: "Riwayat percakapan agen wajib diisi (maks. 100 pesan).",
        code: "DEEPINFRA_BAD_REQUEST",
        provider: "deepinfra",
        agentId: safeAgentId,
      });
      return;
    }
  } else if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
    res.status(400).json({
      error: "Prompt teks wajib diisi.",
      code: "DEEPINFRA_BAD_REQUEST",
      provider: "deepinfra",
      agentId: safeAgentId,
    });
    return;
  }

  const safeModel =
    typeof model === "string" && model.trim()
      ? model.trim().replace(/^\/+|\/+$/g, "")
      : DEEPINFRA_DEFAULT_TEXT_MODEL;
  if (!DEEPINFRA_MODEL_RE.test(safeModel)) {
    logModel = "invalid";
    res.status(400).json({
      error: `Format Model DeepInfra tidak valid (contoh: ${DEEPINFRA_DEFAULT_TEXT_MODEL}).`,
      code: "DEEPINFRA_BAD_MODEL",
      provider: "deepinfra",
      agentId: safeAgentId,
    });
    return;
  }
  logModel = safeModel;

  type OpenAiMessage = {
    role: "system" | "user" | "assistant" | "tool";
    content: string | null;
    tool_calls?: Array<{
      id: string;
      type: "function";
      function: { name: string; arguments: string };
    }>;
    tool_call_id?: string;
    name?: string;
  };

  const messages: OpenAiMessage[] = [];
  if (typeof systemInstruction === "string" && systemInstruction.trim()) {
    messages.push({ role: "system", content: systemInstruction });
  }

  let openAiTools:
    | Array<{
        type: "function";
        function: {
          name: string;
          description?: string;
          parameters: Record<string, unknown>;
        };
      }>
    | undefined;

  if (isAgentMode && contents) {
    let syntheticCallCounter = 0;
    const pendingCallIdsByName = new Map<string, string[]>();

    for (const entry of contents) {
      if (!entry || typeof entry !== "object") continue;
      const entryObj = entry as { role?: unknown; parts?: unknown };
      const role = entryObj.role === "model" ? "assistant" : "user";
      const parts = Array.isArray(entryObj.parts) ? entryObj.parts : [];

      const textChunks: string[] = [];
      const toolCalls: NonNullable<OpenAiMessage["tool_calls"]> = [];
      const toolResponses: OpenAiMessage[] = [];

      for (const rawPart of parts) {
        if (!rawPart || typeof rawPart !== "object") continue;
        const part = rawPart as {
          text?: unknown;
          functionCall?: { id?: unknown; name?: unknown; args?: unknown };
          functionResponse?: { id?: unknown; name?: unknown; response?: unknown };
        };
        if (typeof part.text === "string" && part.text.length > 0) {
          textChunks.push(part.text);
        }
        if (part.functionCall && typeof part.functionCall.name === "string") {
          const fcName = part.functionCall.name;
          const callId =
            typeof part.functionCall.id === "string" && part.functionCall.id.trim()
              ? part.functionCall.id.trim()
              : `call_di_${++syntheticCallCounter}`;
          const queue = pendingCallIdsByName.get(fcName) ?? [];
          queue.push(callId);
          pendingCallIdsByName.set(fcName, queue);
          const argsObj =
            part.functionCall.args &&
            typeof part.functionCall.args === "object" &&
            !Array.isArray(part.functionCall.args)
              ? part.functionCall.args
              : {};
          toolCalls.push({
            id: callId,
            type: "function",
            function: {
              name: fcName,
              arguments: JSON.stringify(argsObj),
            },
          });
        }
        if (part.functionResponse && typeof part.functionResponse.name === "string") {
          const frName = part.functionResponse.name;
          const queue = pendingCallIdsByName.get(frName);
          const shiftedId = queue && queue.length > 0 ? queue.shift() : undefined;
          const callId =
            typeof part.functionResponse.id === "string" && part.functionResponse.id.trim()
              ? part.functionResponse.id.trim()
              : shiftedId || `call_di_resp_${++syntheticCallCounter}`;
          toolResponses.push({
            role: "tool",
            tool_call_id: callId,
            name: frName,
            content: JSON.stringify(part.functionResponse.response ?? {}),
          });
        }
      }

      if (role === "assistant" && (textChunks.length > 0 || toolCalls.length > 0)) {
        const msg: OpenAiMessage = {
          role: "assistant",
          content: textChunks.length > 0 ? textChunks.join("\n") : null,
        };
        if (toolCalls.length > 0) {
          msg.tool_calls = toolCalls;
        }
        messages.push(msg);
      } else if (role === "user") {
        if (toolResponses.length > 0) {
          messages.push(...toolResponses);
        }
        if (textChunks.length > 0) {
          messages.push({ role: "user", content: textChunks.join("\n") });
        }
      }
    }

    if (messages.length === (systemInstruction?.trim() ? 1 : 0)) {
      res.status(400).json({
        error: "Riwayat percakapan agen kosong atau tidak valid.",
        code: "DEEPINFRA_BAD_REQUEST",
        provider: "deepinfra",
        agentId: safeAgentId,
      });
      return;
    }

    if (Array.isArray(functionDeclarations) && functionDeclarations.length > 0) {
      const mappedTools = functionDeclarations
        .slice(0, 64)
        .filter((decl): decl is { name: string; description?: string; parameters?: unknown } => {
          if (!decl || typeof decl !== "object") return false;
          const name = (decl as { name?: unknown }).name;
          return typeof name === "string" && /^[A-Za-z0-9_-]+$/.test(name);
        })
        .map((decl) => {
          const normalizedParams = normalizeSchemaTypes(decl.parameters);
          const paramsObj =
            normalizedParams &&
            typeof normalizedParams === "object" &&
            !Array.isArray(normalizedParams)
              ? (normalizedParams as Record<string, unknown>)
              : { type: "object", properties: {} };
          if (!paramsObj.type) paramsObj.type = "object";
          if (!paramsObj.properties) paramsObj.properties = {};
          return {
            type: "function" as const,
            function: {
              name: decl.name,
              description: typeof decl.description === "string" ? decl.description : undefined,
              parameters: paramsObj,
            },
          };
        });
      if (mappedTools.length > 0) {
        openAiTools = mappedTools;
      }
    }
  } else if (prompt) {
    messages.push({ role: "user", content: prompt });
  }

  let normalizedResponseSchema: Record<string, unknown> | null = null;
  if (!isAgentMode && expectJson) {
    const rawSchema =
      responseSchema && typeof responseSchema === "object" && !Array.isArray(responseSchema)
        ? normalizeSchemaTypes(responseSchema)
        : null;
    if (
      rawSchema &&
      typeof rawSchema === "object" &&
      !Array.isArray(rawSchema) &&
      (rawSchema as Record<string, unknown>).type === "object"
    ) {
      const candidate = rawSchema as Record<string, unknown>;
      if (JSON.stringify(candidate).length <= 32_000) {
        normalizedResponseSchema = candidate;
      }
    }

    const safeRequiredKeys = Array.isArray(requiredKeys)
      ? requiredKeys
          .filter((k): k is string => typeof k === "string" && k.trim().length > 0)
          .slice(0, 64)
      : [];

    if (normalizedResponseSchema || safeRequiredKeys.length > 0) {
      const schemaParts: string[] = [
        "ATURAN FORMAT JSON WAJIB: Balas HANYA dengan satu objek JSON valid tanpa markdown atau penjelasan tambahan. Gunakan PERSIS nama key dalam bahasa Inggris/asli sesuai skema (JANGAN diterjemahkan atau diganti namanya).",
      ];
      if (safeRequiredKeys.length > 0) {
        schemaParts.push(`Key wajib di level utama: ${safeRequiredKeys.map((k) => `"${k}"`).join(", ")}.`);
      }
      if (normalizedResponseSchema) {
        schemaParts.push(`Skema JSON yang wajib diikuti:\n${JSON.stringify(normalizedResponseSchema)}`);
      }
      const schemaInstruction = schemaParts.join("\n");
      if (messages[0]?.role === "system") {
        messages[0].content = `${messages[0].content ?? ""}\n\n${schemaInstruction}`;
      } else {
        messages.unshift({ role: "system", content: schemaInstruction });
      }
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once("close", onClose);

  type JsonFormatMode = "none" | "json_object" | "json_schema";
  const sendCompletion = async (jsonMode: JsonFormatMode) => {
    const payload: Record<string, unknown> = {
      model: safeModel,
      messages,
      temperature: 0.7,
    };
    if (!isAgentMode && safeModel.startsWith("openai/gpt-oss")) {
      payload.reasoning_effort = "medium";
    }
    if (isAgentMode) {
      if (openAiTools && openAiTools.length > 0) {
        payload.tools = openAiTools;
        payload.tool_choice = "auto";
      }
    } else if (jsonMode === "json_schema" && normalizedResponseSchema) {
      payload.response_format = {
        type: "json_schema",
        json_schema: {
          name: "response",
          strict: false,
          schema: normalizedResponseSchema,
        },
      };
    } else if (jsonMode === "json_object") {
      payload.response_format = { type: "json_object" };
    }
    return fetch(DEEPINFRA_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${headerKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  };

  try {
    await assertSafeExternalUrl(DEEPINFRA_CHAT_URL);

    let activeMode: JsonFormatMode =
      !isAgentMode && expectJson
        ? normalizedResponseSchema
          ? "json_schema"
          : "json_object"
        : "none";

    let upstream = await sendCompletion(activeMode);
    let rawText = await upstream.text().catch(() => "");
    let jsonBody = parseJsonSafe(rawText);

    if (
      !isAgentMode &&
      expectJson &&
      activeMode === "json_schema" &&
      upstream.status === 400 &&
      /response_format|json_schema|schema|invalid/i.test(rawText)
    ) {
      activeMode = "json_object";
      upstream = await sendCompletion(activeMode);
      rawText = await upstream.text().catch(() => "");
      jsonBody = parseJsonSafe(rawText);
    }

    if (
      !isAgentMode &&
      expectJson &&
      activeMode === "json_object" &&
      upstream.status === 400 &&
      /response_format|json_object/i.test(rawText)
    ) {
      activeMode = "none";
      upstream = await sendCompletion(activeMode);
      rawText = await upstream.text().catch(() => "");
      jsonBody = parseJsonSafe(rawText);
    }

    if (!upstream.ok) {
      respondDeepInfraError({
        res,
        status: upstream.status,
        jsonBody,
        rawText,
        model: safeModel,
        actionLabel: "menjawab",
        agentId: safeAgentId,
      });
      return;
    }

    const choices = Array.isArray(jsonBody?.choices) ? jsonBody.choices : [];
    const firstChoice =
      choices[0] && typeof choices[0] === "object"
        ? (choices[0] as Record<string, unknown>)
        : null;
    const messageObj =
      firstChoice?.message && typeof firstChoice.message === "object"
        ? (firstChoice.message as Record<string, unknown>)
        : null;
    const contentText =
      typeof messageObj?.content === "string"
        ? messageObj.content
        : Array.isArray(messageObj?.content)
        ? messageObj.content
            .map((part) =>
              part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
                ? (part as { text: string }).text
                : ""
            )
            .join("")
        : "";

    const usageObj =
      jsonBody?.usage && typeof jsonBody.usage === "object"
        ? (jsonBody.usage as Record<string, unknown>)
        : null;
    const usage = usageObj
      ? {
          prompt_tokens: Number(usageObj.prompt_tokens) || 0,
          completion_tokens: Number(usageObj.completion_tokens) || 0,
          total_tokens: Number(usageObj.total_tokens) || 0,
        }
      : undefined;

    if (isAgentMode) {
      const rawToolCalls = Array.isArray(messageObj?.tool_calls) ? messageObj.tool_calls : [];
      const functionCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
      const candidateParts: Array<Record<string, unknown>> = [];
      if (contentText.trim()) {
        candidateParts.push({ text: contentText });
      }
      rawToolCalls.forEach((rawTc, idx) => {
        if (!rawTc || typeof rawTc !== "object") return;
        const tc = rawTc as {
          id?: unknown;
          function?: { name?: unknown; arguments?: unknown };
        };
        const fnName = typeof tc.function?.name === "string" ? tc.function.name.trim() : "";
        if (!fnName) return;
        const callId =
          typeof tc.id === "string" && tc.id.trim()
            ? tc.id.trim()
            : `call_di_${Date.now()}_${idx}`;
        let parsedArgs: Record<string, unknown> = {};
        if (typeof tc.function?.arguments === "string" && tc.function.arguments.trim()) {
          const p = parseJsonSafe(tc.function.arguments);
          if (p) parsedArgs = p;
        } else if (
          tc.function?.arguments &&
          typeof tc.function.arguments === "object" &&
          !Array.isArray(tc.function.arguments)
        ) {
          parsedArgs = tc.function.arguments as Record<string, unknown>;
        }
        const fc = { id: callId, name: fnName, args: parsedArgs };
        functionCalls.push(fc);
        candidateParts.push({ functionCall: fc });
      });

      const candidateContent =
        candidateParts.length > 0 ? { role: "model", parts: candidateParts } : null;

      if (isClientGone(res) || res.writableEnded) return;
      res.json({
        candidateContent,
        text: contentText,
        functionCalls,
        modelUsed: typeof jsonBody?.model === "string" ? jsonBody.model : safeModel,
        requestedModel: safeModel,
        provider: "deepinfra",
        agentId: safeAgentId,
        usage,
      });
      return;
    }

    let parsedObj: Record<string, unknown> | null = null;
    if (expectJson && contentText.trim()) {
      const candidates: string[] = [];
      for (const m of contentText.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
        if (m[1]?.trim()) candidates.push(m[1].trim());
      }
      const stripped = contentText
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      candidates.push(stripped);

      for (const cand of candidates) {
        parsedObj = parseJsonSafe(cand);
        if (parsedObj) break;
        const firstBrace = cand.indexOf("{");
        const lastBrace = cand.lastIndexOf("}");
        if (firstBrace >= 0 && lastBrace > firstBrace) {
          parsedObj = parseJsonSafe(cand.slice(firstBrace, lastBrace + 1));
          if (parsedObj) break;
        }
      }
    }

    if (isClientGone(res) || res.writableEnded) return;
    res.json({
      text: contentText,
      parsed: expectJson ? parsedObj : undefined,
      modelUsed: typeof jsonBody?.model === "string" ? jsonBody.model : safeModel,
      requestedModel: safeModel,
      provider: "deepinfra",
      agentId: safeAgentId,
      usage,
    });
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const isTimeout = err instanceof DOMException && err.name === "AbortError";
    const msg = isTimeout
      ? "Permintaan teks ke DeepInfra melewati batas waktu. Coba lagi sebentar."
      : err instanceof Error
      ? redactSecrets(err.message)
      : "Gagal menghubungi layanan DeepInfra.";
    res.status(isTimeout ? 504 : 502).json({
      error: msg,
      code: isTimeout ? "DEEPINFRA_TIMEOUT" : "DEEPINFRA_ERROR",
      provider: "deepinfra",
      agentId: safeAgentId,
    });
  } finally {
    clearTimeout(timeoutId);
    res.off("close", onClose);
  }
});

app.post("/api/ai/deepinfra-tts", async (req: Request, res: Response) => {
  const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
  const headerKey = String(req.headers["x-deepinfra-key"] || "").trim();
  const { text, model, endpoint, voiceName, stylePrompt } = (req.body ?? {}) as {
    text?: string;
    model?: string;
    endpoint?: string;
    voiceName?: string;
    stylePrompt?: string;
  };

  if (!headerKey) {
    res.status(401).json({
      error: "Isi API Key DeepInfra di Pengaturan dulu.",
      code: "DEEPINFRA_MISSING_KEY",
      provider: "deepinfra",
    });
    return;
  }

  if (!text || typeof text !== "string" || !text.trim()) {
    res.status(400).json({
      error: "Teks narasi wajib diisi untuk TTS.",
      code: "DEEPINFRA_BAD_REQUEST",
      provider: "deepinfra",
    });
    return;
  }

  const built = buildDeepInfraInferenceUrl(endpoint, model, DEEPINFRA_DEFAULT_TTS_MODEL);
  if ("error" in built) {
    res.status(400).json({ error: built.error, code: built.code, provider: "deepinfra" });
    return;
  }

  const { targetUrl, safeModel } = built;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once("close", onClose);

  const hasVoice = typeof voiceName === "string" && voiceName.trim().length > 0;
  const hasInstructions = typeof stylePrompt === "string" && stylePrompt.trim().length > 0;

  const sendTts = async (opts: { includeVoice: boolean; includeInstructions: boolean }) => {
    const payload: Record<string, unknown> = {
      text: text.trim().slice(0, 4000),
    };
    if (opts.includeVoice && hasVoice) {
      payload.voice_id = voiceName!.trim();
    }
    if (opts.includeInstructions && hasInstructions) {
      payload.instructions = stylePrompt!.trim().slice(0, 400);
    }
    return fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${headerKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  };

  try {
    await assertSafeExternalUrl(targetUrl);

    let voiceApplied = hasVoice;
    let stylePromptApplied = hasInstructions;
    let upstream = await sendTts({
      includeVoice: voiceApplied,
      includeInstructions: stylePromptApplied,
    });
    let contentType = (upstream.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();

    const isParamReject = (status: number) => status === 400 || status === 422;

    if (!upstream.ok && isParamReject(upstream.status) && (voiceApplied || stylePromptApplied)) {
      let errText = await upstream.text().catch(() => "");
      // Preset suara lama (mis. Zephyr/Puck/Kore) mungkin tidak dikenal MiMo; buang voice_id saja sambil TETAP mengirim instructions (stylePrompt)
      if (voiceApplied && /voice/i.test(errText)) {
        voiceApplied = false;
        upstream = await sendTts({
          includeVoice: false,
          includeInstructions: stylePromptApplied,
        });
        contentType = (upstream.headers.get("content-type") || "")
          .split(";")[0]
          .trim()
          .toLowerCase();
        if (!upstream.ok && isParamReject(upstream.status) && stylePromptApplied) {
          errText = await upstream.text().catch(() => "");
        }
      }
      if (
        !upstream.ok &&
        isParamReject(upstream.status) &&
        stylePromptApplied &&
        /(instruction|style|extra|unexpected|unknown|unrecognized|not permitted|additional)/i.test(
          errText
        )
      ) {
        stylePromptApplied = false;
        upstream = await sendTts({
          includeVoice: voiceApplied,
          includeInstructions: false,
        });
        contentType = (upstream.headers.get("content-type") || "")
          .split(";")[0]
          .trim()
          .toLowerCase();
      } else if (!upstream.ok && isParamReject(upstream.status) && errText) {
        respondDeepInfraError({
          res,
          status: upstream.status,
          jsonBody: parseJsonSafe(errText),
          rawText: errText,
          model: safeModel,
          actionLabel: "membuat suara (TTS)",
        });
        return;
      }
    }

    if (contentType.startsWith("audio/") || contentType === "application/octet-stream") {
      if (!upstream.ok) {
        respondDeepInfraError({
          res,
          status: upstream.status,
          jsonBody: null,
          rawText: `HTTP ${upstream.status}`,
          model: safeModel,
          actionLabel: "membuat suara (TTS)",
        });
        return;
      }
      const arrBuf = await upstream.arrayBuffer();
      if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_AUDIO_BYTES) {
        res.status(502).json({
          error: "Data audio hasil DeepInfra kosong atau terlalu besar.",
          code: "DEEPINFRA_BAD_AUDIO",
          provider: "deepinfra",
        });
        return;
      }
      if (isClientGone(res) || res.writableEnded) return;
      res.json({
        audioBase64: Buffer.from(arrBuf).toString("base64"),
        mimeType: contentType === "application/octet-stream" ? "audio/wav" : contentType,
        modelUsed: safeModel,
        provider: "deepinfra",
        voiceApplied,
        stylePromptApplied,
      });
      return;
    }

    const rawText = await upstream.text().catch(() => "");
    const jsonBody = parseJsonSafe(rawText);

    if (!upstream.ok) {
      respondDeepInfraError({
        res,
        status: upstream.status,
        jsonBody,
        rawText,
        model: safeModel,
        actionLabel: "membuat suara (TTS)",
      });
      return;
    }

    const rawAudio =
      (typeof jsonBody?.audio === "string" && jsonBody.audio) ||
      (typeof jsonBody?.audio_base64 === "string" && jsonBody.audio_base64) ||
      (typeof jsonBody?.output === "string" && jsonBody.output) ||
      "";
    if (!rawAudio.trim()) {
      res.status(502).json({
        error: "DeepInfra tidak mengembalikan data audio TTS.",
        code: "DEEPINFRA_EMPTY_AUDIO",
        provider: "deepinfra",
      });
      return;
    }

    let outMimeType = "audio/wav";
    let outBase64 = rawAudio.trim();
    const dataUriMatch = outBase64.match(/^data:(audio\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
    if (dataUriMatch) {
      outMimeType = dataUriMatch[1].toLowerCase();
      outBase64 = dataUriMatch[2].replace(/\s+/g, "");
    } else if (/^https?:\/\//i.test(outBase64)) {
      const safeAudioUrl = await assertSafeExternalUrl(outBase64);
      const audioResp = await fetch(safeAudioUrl.toString(), {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
      });
      if (!audioResp.ok) {
        await audioResp.body?.cancel().catch(() => {});
        res.status(502).json({
          error: `Gagal mengunduh audio TTS dari DeepInfra (HTTP ${audioResp.status}).`,
          code: "DEEPINFRA_AUDIO_DOWNLOAD_FAILED",
          provider: "deepinfra",
        });
        return;
      }
      const dlType = (audioResp.headers.get("content-type") || "audio/wav")
        .split(";")[0]
        .trim()
        .toLowerCase();
      const arrBuf = await audioResp.arrayBuffer();
      if (arrBuf.byteLength > MAX_AUDIO_BYTES) {
        res.status(502).json({
          error: "Ukuran audio TTS hasil DeepInfra terlalu besar.",
          code: "DEEPINFRA_BAD_AUDIO",
          provider: "deepinfra",
        });
        return;
      }
      outMimeType = dlType.startsWith("audio/") ? dlType : "audio/wav";
      outBase64 = Buffer.from(arrBuf).toString("base64");
    } else {
      outBase64 = outBase64.replace(/\s+/g, "");
    }

    if (isClientGone(res) || res.writableEnded) return;
    res.json({
      audioBase64: outBase64,
      mimeType: outMimeType,
      modelUsed: safeModel,
      provider: "deepinfra",
      voiceApplied,
      stylePromptApplied,
    });
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const isTimeout = err instanceof DOMException && err.name === "AbortError";
    res.status(isTimeout ? 504 : 502).json({
      error: isTimeout
        ? "Permintaan TTS DeepInfra melewati batas waktu. Coba lagi sebentar."
        : err instanceof Error
        ? redactSecrets(err.message)
        : "Gagal menghubungi layanan TTS DeepInfra.",
      code: isTimeout ? "DEEPINFRA_TIMEOUT" : "DEEPINFRA_ERROR",
      provider: "deepinfra",
    });
  } finally {
    clearTimeout(timeoutId);
    res.off("close", onClose);
  }
});

app.post("/api/ai/deepinfra-transcribe", async (req: Request, res: Response) => {
  const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
  const headerKey = String(req.headers["x-deepinfra-key"] || "").trim();
  const { audioBase64, mimeType, durationSec, language, model, endpoint } = (req.body ?? {}) as {
    audioBase64?: string;
    mimeType?: string;
    durationSec?: number;
    language?: string;
    model?: string;
    endpoint?: string;
  };

  if (!headerKey) {
    res.status(401).json({
      error: "Isi API Key DeepInfra di Pengaturan dulu.",
      code: "DEEPINFRA_MISSING_KEY",
      provider: "deepinfra",
    });
    return;
  }

  if (!audioBase64 || typeof audioBase64 !== "string") {
    res.status(400).json({
      error: "Data audio wajib diisi untuk transkripsi.",
      code: "DEEPINFRA_BAD_REQUEST",
      provider: "deepinfra",
    });
    return;
  }

  const built = buildDeepInfraInferenceUrl(endpoint, model, DEEPINFRA_DEFAULT_STT_MODEL);
  if ("error" in built) {
    res.status(400).json({ error: built.error, code: built.code, provider: "deepinfra" });
    return;
  }

  const { targetUrl, safeModel } = built;
  const safeMime =
    typeof mimeType === "string" && mimeType.startsWith("audio/") ? mimeType : "audio/wav";
  const ext = safeMime.includes("mp3") || safeMime.includes("mpeg")
    ? "mp3"
    : safeMime.includes("webm")
    ? "webm"
    : safeMime.includes("ogg")
    ? "ogg"
    : safeMime.includes("m4a") || safeMime.includes("mp4")
    ? "m4a"
    : "wav";

  const audioBuf = Buffer.from(audioBase64, "base64");
  if (audioBuf.byteLength === 0 || audioBuf.byteLength > MAX_AUDIO_BYTES) {
    res.status(400).json({
      error: "Ukuran berkas audio tidak valid atau melebihi 25 MB.",
      code: "DEEPINFRA_BAD_AUDIO",
      provider: "deepinfra",
    });
    return;
  }

  const totalDur = Math.max(0.5, Number(durationSec) || 10);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once("close", onClose);

  try {
    await assertSafeExternalUrl(targetUrl);

    const formData = new FormData();
    formData.append("audio", new Blob([audioBuf], { type: safeMime }), `audio.${ext}`);
    if (typeof language === "string" && language.trim()) {
      const langClean = language.trim().toLowerCase();
      const isoMap: Record<string, string> = {
        indonesian: "id",
        "bahasa indonesia": "id",
        id: "id",
        english: "en",
        en: "en",
        japanese: "ja",
        ja: "ja",
        korean: "ko",
        ko: "ko",
        mandarin: "zh",
        chinese: "zh",
        zh: "zh",
      };
      if (isoMap[langClean]) {
        formData.append("language", isoMap[langClean]);
      }
    }

    const upstream = await fetch(targetUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${headerKey}`,
      },
      body: formData,
      signal: controller.signal,
    });

    const rawText = await upstream.text().catch(() => "");
    const jsonBody = parseJsonSafe(rawText);

    if (!upstream.ok) {
      respondDeepInfraError({
        res,
        status: upstream.status,
        jsonBody,
        rawText,
        model: safeModel,
        actionLabel: "mentranskripsi audio",
      });
      return;
    }

    const transcriptText = typeof jsonBody?.text === "string" ? jsonBody.text.trim() : "";
    const rawSegments = Array.isArray(jsonBody?.segments) ? jsonBody.segments : [];
    const mappedSegments = rawSegments
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
      .map((s) => ({
        startSec: Math.max(0, Number(s.start) || 0),
        endSec: Math.max(0.1, Number(s.end) || totalDur),
        text: typeof s.text === "string" ? s.text.trim() : "",
      }))
      .filter((s) => s.text.length > 0);

    let timingMode: "official" | "estimated" = "official";
    let segments = mappedSegments;
    if (segments.length === 0 && transcriptText) {
      timingMode = "estimated";
      segments = [{ startSec: 0, endSec: totalDur, text: transcriptText }];
    }

    if (isClientGone(res) || res.writableEnded) return;
    res.json({
      rawText: transcriptText,
      segments,
      timingMode,
      modelUsed: safeModel,
      routeUsed: "deepinfra-stt",
    });
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const isTimeout = err instanceof DOMException && err.name === "AbortError";
    res.status(isTimeout ? 504 : 502).json({
      error: isTimeout
        ? "Permintaan transkripsi DeepInfra melewati batas waktu. Coba lagi sebentar."
        : err instanceof Error
        ? redactSecrets(err.message)
        : "Gagal menghubungi layanan transkripsi DeepInfra.",
      code: isTimeout ? "DEEPINFRA_TIMEOUT" : "DEEPINFRA_ERROR",
      provider: "deepinfra",
    });
  } finally {
    clearTimeout(timeoutId);
    res.off("close", onClose);
  }
});

app.post("/api/ai/fetch-url", async (req: Request, res: Response) => {
  const MAX_BYTES = 30 * 1024 * 1024;
  const MAX_REDIRECTS = 3;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);

  try {
    const { url } = req.body as { url?: string };
    if (!url || typeof url !== "string") {
      res.status(400).json({ error: "URL aset wajib diisi.", code: "BAD_REQUEST" });
      return;
    }

    let currentUrl = url.trim();
    let finalUrlObj: URL | null = null;
    let fetched: globalThis.Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      finalUrlObj = await assertSafeExternalUrl(currentUrl);
      const resp = await fetch(finalUrlObj.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
      });

      if (resp.status >= 300 && resp.status < 400) {
        await resp.body?.cancel().catch(() => {});
        const location = resp.headers.get("location");
        if (!location) {
          res.status(400).json({ error: "URL redirect tidak memiliki tujuan.", code: "FETCH_FAILED" });
          return;
        }
        if (hop >= MAX_REDIRECTS) {
          res.status(400).json({ error: "Terlalu banyak pengalihan URL (maksimal 3 kali).", code: "TOO_MANY_REDIRECTS" });
          return;
        }
        currentUrl = new URL(location, finalUrlObj).toString();
        continue;
      }

      fetched = resp;
      break;
    }

    if (!fetched || !finalUrlObj) {
      res.status(400).json({ error: "Gagal mengunduh URL.", code: "FETCH_FAILED" });
      return;
    }

    if (!fetched.ok) {
      await fetched.body?.cancel().catch(() => {});
      res.status(400).json({ error: `Gagal mengunduh URL (${fetched.status}).`, code: "FETCH_FAILED" });
      return;
    }

    const mimeType = (fetched.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();

    if (
      !mimeType.startsWith("image/") &&
      !mimeType.startsWith("audio/") &&
      !mimeType.startsWith("video/")
    ) {
      await fetched.body?.cancel().catch(() => {});
      res.status(400).json({
        error: `Tipe berkas tidak diizinkan (${mimeType || "tidak diketahui"}). Hanya image/*, audio/*, atau video/* yang diizinkan.`,
        code: "INVALID_CONTENT_TYPE",
      });
      return;
    }

    const contentLengthHeader = fetched.headers.get("content-length");
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_BYTES) {
      await fetched.body?.cancel().catch(() => {});
      res.status(400).json({ error: "Ukuran berkas dari URL melebihi batas 30 MB.", code: "TOO_LARGE" });
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;

    if (fetched.body) {
      const reader = fetched.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > MAX_BYTES) {
              await reader.cancel().catch(() => {});
              controller.abort();
              res.status(400).json({
                error: "Ukuran berkas dari URL melebihi batas 30 MB.",
                code: "TOO_LARGE",
              });
              return;
            }
            chunks.push(Buffer.from(value));
          }
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const arrBuf = await fetched.arrayBuffer();
      if (arrBuf.byteLength > MAX_BYTES) {
        res.status(400).json({ error: "Ukuran berkas dari URL melebihi batas 30 MB.", code: "TOO_LARGE" });
        return;
      }
      chunks.push(Buffer.from(arrBuf));
    }

    const combined = Buffer.concat(chunks);
    const filename = finalUrlObj.pathname.split("/").pop() || "aset-url";
    res.json({
      data: combined.toString("base64"),
      mimeType,
      filename,
    });
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      res.status(400).json({ error: err.message, code: err.code });
      return;
    }
    const anyErr = err as { name?: string; status?: number; code?: string; message?: string };
    if (anyErr?.name === "AbortError") {
      res.status(408).json({
        error: "Waktu pengunduhan URL habis (batas 15 detik).",
        code: "FETCH_TIMEOUT",
      });
      return;
    }
    if (isNetworkError(err)) {
      res.status(503).json({
        error: NETWORK_ERROR_MESSAGE,
        code: "NETWORK_ERROR",
      });
      return;
    }
    const status = typeof anyErr?.status === "number" ? anyErr.status : 500;
    const rawMsg = anyErr?.message || "";
    res.status(status).json({
      error: /\bfetch failed\b/i.test(rawMsg)
        ? NETWORK_ERROR_MESSAGE
        : rawMsg || "Gagal mengambil aset dari URL.",
      code: anyErr?.code || "FETCH_ERROR",
    });
  } finally {
    clearTimeout(timeoutId);
  }
});

// Express error handling middleware for malformed JSON and unexpected server errors
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
    return;
  }
  if (res.headersSent) {
    return next(err);
  }
  const anyErr = err as { type?: string; status?: number; statusCode?: number };
  if (anyErr?.type === "entity.parse.failed" || anyErr?.status === 400 || anyErr?.statusCode === 400) {
    res.status(400).json({
      error: "Format body JSON tidak valid atau rusak.",
      code: "BAD_JSON",
    });
    return;
  }
  const status = Number(anyErr?.status || anyErr?.statusCode || 500);
  res.status(status >= 400 && status < 600 ? status : 500).json({
    error: "Terjadi kesalahan internal pada server.",
    code: "SERVER_ERROR",
  });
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

export { app };

if (process.env.MOTIONKU_NO_AUTOSTART !== "1") {
  startServer();
}
