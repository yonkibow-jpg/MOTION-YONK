import "dotenv/config";
import crypto from "crypto";
import dns from "dns";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import fs from "fs";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";
import { AudioTranscriptionConfigMode, GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { GEMINI_MODELS, MODEL_CHOICES } from "./src/config/models.ts";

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

interface ResolvedKeys {
  primary: string;
  backup?: string;
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  return ip.trim() || "unknown";
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function safeCompareStrings(a: string, b: string): boolean {
  const bufA = sha256Buffer(a);
  const bufB = sha256Buffer(b);
  return crypto.timingSafeEqual(bufA, bufB);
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

type GeminiApiVersion = "v1" | "v1beta";

const DEFAULT_GEMINI_API_VERSION: GeminiApiVersion =
  process.env.GEMINI_API_VERSION?.trim() === "v1" ? "v1" : "v1beta";

const modelApiVersionCache = new Map<string, GeminiApiVersion>();

function createClient(
  apiKey: string,
  apiVersion: GeminiApiVersion = DEFAULT_GEMINI_API_VERSION
) {
  return new GoogleGenAI({
    apiKey,
    apiVersion,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function isApiVersionMismatchError(err: unknown): boolean {
  const status = extractStatusCode(err);
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (status === 404) return true;
  return /not found for API version|unsupported.*api version|is not supported for this version/i.test(
    raw
  );
}

function isUnsupportedGenerateContentError(err: unknown): boolean {
  const status = extractStatusCode(err);
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (status === 404) return true;
  return (
    (status === 400 || status === 404) &&
    /generateContent|not supported|unsupported|not found/i.test(raw)
  );
}

export function isClientGone(res?: Response | null): boolean {
  return Boolean(res?.locals?.clientGone);
}

export class ClientAbortedError extends Error {
  status = 499;
  code = "CLIENT_ABORTED";
  constructor() {
    super("Permintaan dibatalkan oleh klien.");
    this.name = "ClientAbortedError";
  }
}

export async function executeWithApiVersionRetry<T>(
  model: string,
  apiKey: string,
  fn: (ai: GoogleGenAI, apiVersion: GeminiApiVersion) => Promise<T>,
  res?: Response
): Promise<{ data: T; apiVersionUsed: GeminiApiVersion }> {
  if (isClientGone(res)) {
    throw new ClientAbortedError();
  }
  const primaryVersion = modelApiVersionCache.get(model) ?? DEFAULT_GEMINI_API_VERSION;
  try {
    const data = await withNetworkRetry(
      () => fn(createClient(apiKey, primaryVersion), primaryVersion),
      res
    );
    modelApiVersionCache.set(model, primaryVersion);
    return { data, apiVersionUsed: primaryVersion };
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res)) {
      throw isClientAbortError(err) ? err : new ClientAbortedError();
    }
    if (!isApiVersionMismatchError(err)) {
      throw err;
    }
    const alternateVersion: GeminiApiVersion = primaryVersion === "v1beta" ? "v1" : "v1beta";
    const data = await withNetworkRetry(
      () => fn(createClient(apiKey, alternateVersion), alternateVersion),
      res
    );
    modelApiVersionCache.set(model, alternateVersion);
    return { data, apiVersionUsed: alternateVersion };
  }
}

export function sleepWithAbort(ms: number, res?: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    if (isClientGone(res)) {
      reject(new ClientAbortedError());
      return;
    }

    let timer: ReturnType<typeof setTimeout>;
    const onClose = () => {
      if (res && !res.writableEnded) {
        clearTimeout(timer);
        reject(new ClientAbortedError());
      }
    };

    timer = setTimeout(() => {
      res?.off("close", onClose);
      resolve();
    }, ms);

    res?.once("close", onClose);
  });
}

const NO_API_KEY_MESSAGE =
  "Kunci API Gemini belum dikonfigurasi. Atur GEMINI_API_KEY di Secrets atau isi key cadangan di Pengaturan.";

const NETWORK_ERROR_MESSAGE =
  "Tidak bisa menjangkau layanan AI (jaringan putus atau layanan sedang bermasalah). Coba lagi sebentar lagi.";

class MissingApiKeyError extends Error {
  status = 401;
  code = "NO_API_KEY";
  constructor() {
    super(NO_API_KEY_MESSAGE);
    this.name = "MissingApiKeyError";
  }
}

export function isClientAbortError(err: unknown): boolean {
  return (
    err instanceof ClientAbortedError ||
    (err instanceof Error && err.message === "Permintaan dibatalkan oleh klien.")
  );
}

function isNetworkError(err: unknown): boolean {
  if (isClientAbortError(err)) return false;

  const visited = new Set<unknown>();
  const queue: unknown[] = [err];

  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || visited.has(cur)) continue;
    visited.add(cur);

    if (typeof cur === "string") {
      if (/\bfetch failed\b|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR_/i.test(cur)) {
        return true;
      }
      continue;
    }

    if (typeof cur !== "object") continue;
    const obj = cur as Record<string, unknown>;

    const name = typeof obj.name === "string" ? obj.name : "";
    if (name === "AbortError" || name === "TimeoutError") {
      return true;
    }

    const code = typeof obj.code === "string" ? obj.code.toUpperCase() : "";
    const errno = typeof obj.errno === "string" ? obj.errno.toUpperCase() : "";
    for (const c of [code, errno]) {
      if (
        c === "ECONNRESET" ||
        c === "ETIMEDOUT" ||
        c === "ENOTFOUND" ||
        c === "EAI_AGAIN" ||
        c === "ECONNREFUSED" ||
        c === "EPIPE" ||
        c.startsWith("UND_ERR_")
      ) {
        return true;
      }
    }

    const msg = typeof obj.message === "string" ? obj.message : "";
    if (
      /\bfetch failed\b|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR_|socket hang up|network timeout|connect ETIMEDOUT/i.test(
        msg
      )
    ) {
      return true;
    }

    if (obj.cause) queue.push(obj.cause);
    if (obj.error) queue.push(obj.error);
  }

  return false;
}

export async function withNetworkRetry<T>(
  fn: () => Promise<T>,
  res?: Response,
  retryDelays = [2000, 5000]
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    if (isClientGone(res)) {
      throw new ClientAbortedError();
    }
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (isClientAbortError(err) || isClientGone(res)) {
        throw isClientAbortError(err) ? err : new ClientAbortedError();
      }
      if (!isNetworkError(err) || attempt >= retryDelays.length) {
        throw err;
      }
      await sleepWithAbort(retryDelays[attempt], res);
    }
  }
  throw lastErr;
}

class ContentBlockedError extends Error {
  status = 422;
  blockReason?: string;
  constructor(message: string, blockReason?: string) {
    super(message);
    this.name = "ContentBlockedError";
    this.blockReason = blockReason;
  }
}

function mapGrpcOrHttpCode(code: unknown): number | null {
  if (typeof code === "number" && Number.isFinite(code) && code >= 100 && code < 600) {
    return code;
  }
  if (typeof code !== "string") return null;
  const upper = code.trim().toUpperCase();
  if (upper === "RESOURCE_EXHAUSTED" || upper === "TOO_MANY_REQUESTS" || upper === "429") return 429;
  if (upper === "UNAVAILABLE" || upper === "SERVICE_UNAVAILABLE" || upper === "503") return 503;
  if (upper === "UNAUTHENTICATED" || upper === "401") return 401;
  if (upper === "PERMISSION_DENIED" || upper === "403") return 403;
  if (upper === "NOT_FOUND" || upper === "404") return 404;
  if (upper === "INVALID_ARGUMENT" || upper === "FAILED_PRECONDITION" || upper === "400") return 400;
  return null;
}

function extractStructuredErrorInfo(err: unknown): {
  status: number | null;
  grpcStatus: string | null;
  blockReason: string | null;
} {
  if (!err || typeof err !== "object") {
    return { status: null, grpcStatus: null, blockReason: null };
  }
  const obj = err as Record<string, unknown>;
  const nestedError =
    obj.error && typeof obj.error === "object"
      ? (obj.error as Record<string, unknown>)
      : null;
  const nestedResponse =
    obj.response && typeof obj.response === "object"
      ? (obj.response as Record<string, unknown>)
      : null;

  const blockReasonRaw =
    obj.blockReason ??
    obj.finishReason ??
    nestedError?.blockReason ??
    nestedError?.finishReason;
  const blockReason = typeof blockReasonRaw === "string" ? blockReasonRaw : null;

  const candidates = [
    obj.status,
    obj.statusCode,
    obj.code,
    nestedError?.status,
    nestedError?.statusCode,
    nestedError?.code,
    nestedResponse?.status,
  ];

  let status: number | null = null;
  let grpcStatus: string | null = null;

  for (const cand of candidates) {
    if (typeof cand === "string" && !grpcStatus) {
      grpcStatus = cand.toUpperCase();
    }
    const mapped = mapGrpcOrHttpCode(cand);
    if (mapped !== null) {
      status = mapped;
      break;
    }
  }

  return { status, grpcStatus, blockReason };
}

function extractStatusCode(err: unknown): number {
  if (err instanceof MissingApiKeyError) return 401;
  if (err instanceof ContentBlockedError) return 422;
  if (isNetworkError(err)) return 503;

  const msg =
    err instanceof Error
      ? err.message
      : err && typeof err === "object"
      ? String((err as Record<string, unknown>).message ?? "")
      : String(err ?? "");

  if (/\b(API_KEY_INVALID)\b|API key not valid/i.test(msg)) {
    return 401;
  }

  const structured = extractStructuredErrorInfo(err);
  if (structured.status !== null) return structured.status;
  if (structured.blockReason) return 422;

  if (/\b(RESOURCE_EXHAUSTED|TOO_MANY_REQUESTS)\b/i.test(msg) || /\bstatus\s*[:=]?\s*429\b/i.test(msg) || /\bHTTP\s*429\b/i.test(msg)) {
    return 429;
  }
  if (/\b(UNAVAILABLE|SERVICE_UNAVAILABLE)\b/i.test(msg) || /\bstatus\s*[:=]?\s*503\b/i.test(msg) || /\bHTTP\s*503\b/i.test(msg)) {
    return 503;
  }
  if (/\b(UNAUTHENTICATED|API_KEY_INVALID)\b/i.test(msg) || /\bstatus\s*[:=]?\s*401\b/i.test(msg)) {
    return 401;
  }
  if (/\b(PERMISSION_DENIED)\b/i.test(msg) || /\bstatus\s*[:=]?\s*403\b/i.test(msg) || /\bHTTP\s*403\b/i.test(msg)) {
    return 403;
  }
  if (/\b(NOT_FOUND)\b/i.test(msg) || /\bstatus\s*[:=]?\s*404\b/i.test(msg) || /\bHTTP\s*404\b/i.test(msg)) {
    return 404;
  }
  if (/\b(INVALID_ARGUMENT)\b/i.test(msg) || /\bstatus\s*[:=]?\s*400\b/i.test(msg) || /\bHTTP\s*400\b/i.test(msg)) {
    return 400;
  }
  return 500;
}

const SAFETY_REASONS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "IMAGE_SAFETY",
  "RECITATION",
  "OTHER",
]);

function formatErrorMessage(
  err: unknown,
  category?: "text" | "image" | "tts" | "video" | "transcribe" | "agent"
): { message: string; status: number; code: string } {
  if (err instanceof MissingApiKeyError) {
    return {
      status: 401,
      code: "NO_API_KEY",
      message: NO_API_KEY_MESSAGE,
    };
  }

  if (isNetworkError(err)) {
    return {
      status: 503,
      code: "NETWORK_ERROR",
      message: NETWORK_ERROR_MESSAGE,
    };
  }

  const structured = extractStructuredErrorInfo(err);
  const status = extractStatusCode(err);
  const raw = err instanceof Error ? err.message : String(err ?? "Terjadi kesalahan");

  if (
    err instanceof ContentBlockedError ||
    status === 422 ||
    (structured.blockReason && SAFETY_REASONS.has(structured.blockReason.toUpperCase()))
  ) {
    return {
      status: 422,
      code: "CONTENT_BLOCKED",
      message: raw.includes("ditolak oleh filter keamanan")
        ? raw
        : `Konten atau prompt ditolak oleh filter keamanan model (${structured.blockReason || raw}). Coba perhalus deskripsi aksi dan hindari kata sensitif.`,
    };
  }

  if (status === 429 || structured.grpcStatus === "RESOURCE_EXHAUSTED") {
    return {
      status: 429,
      code: "QUOTA_EXCEEDED",
      message:
        category === "image"
          ? "Kuota gambar API key Anda habis atau terbatas. Cek batas kuota key di AI Studio, atau isi key cadangan di Pengaturan."
          : category === "text"
          ? "Kuota teks API key Anda habis atau terbatas (429). Tunggu sebentar atau isi key cadangan di Pengaturan."
          : "Kuota API Gemini habis atau batas permintaan tercapai (429). Periksa kuota akun atau isi key cadangan di Pengaturan.",
    };
  }

  if (status === 503 || structured.grpcStatus === "UNAVAILABLE") {
    return {
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      message: "Layanan AI sedang sibuk (503). Silakan coba lagi beberapa saat lagi.",
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    structured.grpcStatus === "PERMISSION_DENIED" ||
    structured.grpcStatus === "UNAUTHENTICATED" ||
    /\b(API_KEY_INVALID)\b|API key not valid/i.test(raw)
  ) {
    return {
      status: status === 403 ? 403 : 401,
      code: "AUTH_ERROR",
      message:
        "Kunci API Gemini tidak valid atau tidak memiliki izin untuk model ini. Periksa Secrets AI Studio atau key cadangan di Pengaturan.",
    };
  }

  if (status === 404 || structured.grpcStatus === "NOT_FOUND") {
    return {
      status: 404,
      code: "MODEL_UNAVAILABLE",
      message: `Model tidak tersedia pada akun ini (${raw}).`,
    };
  }

  // Last-resort whole-word fallback only when structured status was 500
  if (status === 500) {
    if (/\b(RESOURCE_EXHAUSTED|QUOTA_EXCEEDED)\b/i.test(raw)) {
      return {
        status: 429,
        code: "QUOTA_EXCEEDED",
        message:
          category === "image"
            ? "Kuota gambar API key Anda habis atau terbatas. Cek batas kuota key di AI Studio, atau isi key cadangan di Pengaturan."
            : "Kuota API Gemini habis atau batas permintaan tercapai (429). Periksa kuota akun atau isi key cadangan di Pengaturan.",
      };
    }
    if (/\b(SAFETY|PROHIBITED_CONTENT|IMAGE_SAFETY|BLOCKLIST|SPII)\b/i.test(raw)) {
      return {
        status: 422,
        code: "CONTENT_BLOCKED",
        message: `Konten atau prompt ditolak oleh filter keamanan model (${raw}). Coba perhalus deskripsi aksi dan hindari kata sensitif.`,
      };
    }
    if (/\b(API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED)\b/i.test(raw)) {
      return {
        status: 403,
        code: "AUTH_ERROR",
        message:
          "Kunci API Gemini tidak valid atau tidak memiliki izin untuk model ini. Periksa Secrets AI Studio atau key cadangan di Pengaturan.",
      };
    }
    if (/\b(NOT_FOUND|MODEL_NOT_FOUND)\b/i.test(raw)) {
      return {
        status: 404,
        code: "MODEL_UNAVAILABLE",
        message: `Model tidak tersedia pada akun ini (${raw}).`,
      };
    }
  }

  const sanitizedMessage = /\bfetch failed\b/i.test(raw) ? NETWORK_ERROR_MESSAGE : raw;
  return {
    status,
    code: /\bfetch failed\b/i.test(raw) ? "NETWORK_ERROR" : "AI_ERROR",
    message: sanitizedMessage || "Permintaan ke Gemini gagal diproses.",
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

function assertNotBlocked(response: {
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
  candidates?: Array<{ finishReason?: string }>;
}) {
  const blockReason = response.promptFeedback?.blockReason;
  if (blockReason) {
    throw new ContentBlockedError(
      `Prompt ditolak oleh filter keamanan model (${blockReason}). Coba perhalus kalimat atau deskripsi visualnya.`,
      blockReason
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
      `Hasil ditolak oleh filter keamanan model (${finishReason}). Coba perhalus deskripsi adegan dan hindari unsur sensitif.`,
      finishReason
    );
  }
}

async function withKeyFallback<T>(
  req: Request,
  fn: (apiKey: string) => Promise<T>
): Promise<T> {
  const keys = resolveApiKeys(req);
  if (!keys) {
    throw new MissingApiKeyError();
  }

  try {
    return await fn(keys.primary);
  } catch (err) {
    if (isClientAbortError(err)) {
      throw err;
    }
    const code = extractStatusCode(err);
    if (keys.backup && !isNetworkError(err) && (code === 401 || code === 403 || code === 429)) {
      return await fn(keys.backup);
    }
    throw err;
  }
}

// ---------- SSRF Validation Helpers ----------
function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  return false;
}

function parseIpv6Groups(ip: string): number[] | null {
  const cleaned = ip.split("%")[0].toLowerCase();
  const doubleColonParts = cleaned.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = tok.split(".").map((n) => Number(n));
        if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null;
        }
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegment(cleaned);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegment(doubleColonParts[0]);
  const right = parseSegment(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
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
    const allZero = groups.every((g) => g === 0);
    if (allZero) return true; // ::
    const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (isLoopback) return true; // ::1
    if ((groups[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((groups[0] & 0xffc0) === 0xfe80) return true; // fe80::/10

    // ::ffff:0:0/96 (IPv4-mapped IPv6) or deprecated IPv4-compatible ::w.x.y.z
    const isMappedOrCompat =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      (groups[5] === 0xffff || groups[5] === 0);
    if (isMappedOrCompat) {
      const a = (groups[6] >> 8) & 0xff;
      const b = groups[6] & 0xff;
      const c = (groups[7] >> 8) & 0xff;
      const d = groups[7] & 0xff;
      return isBlockedIpv4Octets(a, b, c, d);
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

// ---------- TTS Helpers (Point 6) ----------
function parseWavOrRawPcm(base64Audio: string): {
  pcmBase64: string;
  sampleRate: number;
  channels: number;
  bitDepth: number;
} {
  const buf = Buffer.from(base64Audio, "base64");
  const isRiff =
    buf.length > 44 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WAVE";

  if (isRiff) {
    const sampleRate = buf.readUInt32LE(24) || 24000;
    const channels = buf.readUInt16LE(22) || 1;
    const bitDepth = buf.readUInt16LE(34) || 16;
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
    pcmBase64: base64Audio,
    sampleRate: 24000,
    channels: 1,
    bitDepth: 16,
  };
}

async function generateTtsWithFormatFallback(
  apiKey: string,
  model: string,
  text: string,
  voiceName: string,
  stylePrompt?: string,
  res?: Response
) {
  const partPayload: Record<string, unknown> = { text: text.trim() };
  if (stylePrompt && stylePrompt.trim()) {
    partPayload.speechMetadata = { style: stylePrompt.trim() };
  }
  const contents = [{ role: "user", parts: [partPayload] }];

  const { data: response, apiVersionUsed } = await executeWithApiVersionRetry(
    model,
    apiKey,
    async (ttsAi) => {
      const callWithVoiceConfig = (voiceConfig: Record<string, unknown>) =>
        ttsAi.models.generateContent({
          model,
          contents: contents as never,
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: voiceConfig as never,
            },
          },
        });

      try {
        // Format terbaru Gemini 3.8 TTS: speechConfig.voiceConfig.voice
        return await callWithVoiceConfig({ voice: voiceName });
      } catch (err) {
        if (isClientAbortError(err) || isClientGone(res)) {
          throw isClientAbortError(err) ? err : new ClientAbortedError();
        }
        const code = extractStatusCode(err);
        if (code === 400 || code === 500) {
          // Cadangan sekali saja dengan format lama prebuiltVoiceConfig
          return await callWithVoiceConfig({
            prebuiltVoiceConfig: { voiceName },
          });
        }
        throw err;
      }
    },
    res
  );

  assertNotBlocked(response as never);
  const outParts = response.candidates?.[0]?.content?.parts ?? [];
  for (const part of outParts) {
    if (part.inlineData?.data) {
      return {
        ...parseWavOrRawPcm(part.inlineData.data),
        apiVersionUsed,
      };
    }
  }
  throw new Error("Model TTS tidak mengembalikan data audio.");
}

// ---------- Transcription Helpers (Points 4 & 10) ----------
interface CaptionSegment {
  startSec: number;
  endSec: number;
  text: string;
}

function parseOffsetSeconds(offset: unknown): number | null {
  if (typeof offset === "number" && Number.isFinite(offset)) return offset;
  if (typeof offset !== "string") return null;
  const trimmed = offset.trim().toLowerCase();
  if (trimmed.endsWith("ms")) {
    const v = parseFloat(trimmed.slice(0, -2));
    return Number.isFinite(v) ? v / 1000 : null;
  }
  if (trimmed.endsWith("s")) {
    const v = parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(v) ? v : null;
  }
  const v = parseFloat(trimmed);
  return Number.isFinite(v) ? v : null;
}

function normalizeCaptionSegments(
  rawSegments: CaptionSegment[],
  totalDur: number
): CaptionSegment[] {
  const safeTotal = Math.max(0.5, totalDur);
  const filtered = rawSegments
    .filter((s) => s && typeof s.text === "string" && s.text.trim())
    .map((s) => {
      const start = Math.max(0, Math.min(safeTotal - 0.1, Number(s.startSec) || 0));
      const end = Math.max(start + 0.1, Math.min(safeTotal, Number(s.endSec) || safeTotal));
      return {
        startSec: Number(start.toFixed(2)),
        endSec: Number(end.toFixed(2)),
        text: s.text.trim(),
      };
    })
    .sort((a, b) => a.startSec - b.startSec);

  const fixed: CaptionSegment[] = [];
  for (let i = 0; i < filtered.length; i++) {
    const seg = { ...filtered[i] };
    const prev = fixed[fixed.length - 1];
    if (prev) {
      if (seg.startSec < prev.endSec) {
        seg.startSec = prev.endSec;
      }
      if (seg.startSec >= safeTotal) {
        // Compress slightly into remaining tail if earlier segments filled up to safeTotal
        const shift = Math.min(0.25, prev.endSec - prev.startSec - 0.15);
        if (shift > 0) {
          prev.endSec = Number((prev.endSec - shift).toFixed(2));
          seg.startSec = prev.endSec;
        } else {
          break;
        }
      }
    }
    if (seg.endSec <= seg.startSec) {
      seg.endSec = Number(Math.min(safeTotal, seg.startSec + 0.4).toFixed(2));
    }
    seg.startSec = Number(Math.max(0, Math.min(safeTotal, seg.startSec)).toFixed(2));
    seg.endSec = Number(Math.max(seg.startSec + 0.05, Math.min(safeTotal, seg.endSec)).toFixed(2));
    fixed.push(seg);
  }
  return fixed;
}

function groupWordsIntoCaptions(
  words: Array<{ word: string; startSec: number; endSec: number }>,
  totalDur: number
): CaptionSegment[] {
  const segments: CaptionSegment[] = [];
  let bucket: Array<{ word: string; startSec: number; endSec: number }> = [];

  const flush = () => {
    if (bucket.length === 0) return;
    segments.push({
      startSec: bucket[0].startSec,
      endSec: bucket[bucket.length - 1].endSec,
      text: bucket.map((w) => w.word).join(" "),
    });
    bucket = [];
  };

  for (const w of words) {
    bucket.push(w);
    const endsSentence = /[.!?;:]$/.test(w.word);
    if (bucket.length >= 6 || (bucket.length >= 3 && endsSentence)) {
      flush();
    }
  }
  flush();
  return normalizeCaptionSegments(segments, totalDur);
}

function extractOfficialWords(response: unknown): Array<{ word: string; startSec: number; endSec: number }> {
  if (!response || typeof response !== "object") return [];
  const r = response as Record<string, unknown>;
  const candidate = Array.isArray(r.candidates) ? (r.candidates[0] as Record<string, unknown> | undefined) : undefined;

  const candidateSources: unknown[] = [
    r.words,
    (r.transcription as Record<string, unknown> | undefined)?.words,
    candidate?.words,
    (candidate?.transcription as Record<string, unknown> | undefined)?.words,
  ];

  const parts = Array.isArray((candidate?.content as Record<string, unknown> | undefined)?.parts)
    ? ((candidate?.content as Record<string, unknown>).parts as Array<Record<string, unknown>>)
    : [];
  for (const part of parts) {
    if (Array.isArray(part.words)) candidateSources.push(part.words);
    if (part.transcription && typeof part.transcription === "object") {
      candidateSources.push((part.transcription as Record<string, unknown>).words);
    }
  }

  for (const src of candidateSources) {
    if (!Array.isArray(src) || src.length === 0) continue;
    const mapped: Array<{ word: string; startSec: number; endSec: number }> = [];
    for (const item of src) {
      if (!item || typeof item !== "object") continue;
      const w = item as Record<string, unknown>;
      const wordText = String(w.word ?? w.text ?? "").trim();
      const s = parseOffsetSeconds(w.startOffset ?? w.start_offset ?? w.startSec);
      const e = parseOffsetSeconds(w.endOffset ?? w.end_offset ?? w.endSec);
      if (wordText && s !== null && e !== null) {
        mapped.push({
          word: wordText,
          startSec: Math.max(0, s),
          endSec: Math.max(s + 0.05, e),
        });
      }
    }
    if (mapped.length > 0) return mapped;
  }

  return [];
}

function createSilentWavBase64(seconds = 1, sampleRate = 16000): string {
  const numSamples = Math.max(1, Math.round(seconds * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf.toString("base64");
}

// ---------- Routes ----------

class EmptyModelOutputError extends Error {
  status = 502;
  code = "EMPTY_MODEL_OUTPUT";
  finishReason: string;
  constructor(finishReason = "UNKNOWN") {
    super("Model tidak menghasilkan keluaran. Coba lagi.");
    this.name = "EmptyModelOutputError";
    this.finishReason = finishReason;
  }
}

export interface TextModelCallResult {
  text?: string;
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
  candidates?: Array<{ finishReason?: string }>;
}

export async function runTextWithRetriesAndFallback(params: {
  apiKey: string;
  requestedModel: string;
  prompt: string;
  config: Record<string, unknown>;
  res?: Response;
  retryDelaysMs?: number[];
  mockCall?: (model: string, apiVersion: GeminiApiVersion) => Promise<TextModelCallResult>;
}) {
  const callSingleModel = async (model: string) =>
    executeWithApiVersionRetry<TextModelCallResult>(
      model,
      params.apiKey,
      async (ai, apiVersion) => {
        if (params.mockCall) {
          return params.mockCall(model, apiVersion);
        }
        return ai.models.generateContent({
          model,
          contents: params.prompt,
          config: params.config,
        });
      },
      params.res
    );

  // Retry primary model on 503 with 2s, 5s, 10s delays
  const retryDelays = params.retryDelaysMs ?? [2000, 5000, 10000];
  let lastErr: unknown = null;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    if (isClientGone(params.res)) {
      throw new ClientAbortedError();
    }
    try {
      const { data: response, apiVersionUsed } = await callSingleModel(
        params.requestedModel
      );
      return {
        response,
        modelUsed: params.requestedModel,
        requestedModel: params.requestedModel,
        fallbackUsed: false,
        apiVersionUsed,
      };
    } catch (err) {
      lastErr = err;
      if (isClientAbortError(err) || isClientGone(params.res)) {
        throw isClientAbortError(err) ? err : new ClientAbortedError();
      }
      if (isNetworkError(err)) {
        // Network retries (2s, 5s) already ran inside executeWithApiVersionRetry
        throw err;
      }
      const status = extractStatusCode(err);
      if (status !== 503) {
        // Never fall back to another model on 429 or other non-503 errors
        throw err;
      }
      if (attempt < retryDelays.length) {
        await sleepWithAbort(retryDelays[attempt], params.res);
      }
    }
  }

  // Primary exhausted 503 retries: try fallback text models from MODEL_CHOICES.text sequentially
  const fallbackModels = MODEL_CHOICES.text
    .map((m) => m.id)
    .filter((id) => id !== params.requestedModel);

  for (const fallbackModel of fallbackModels) {
    if (isClientGone(params.res)) {
      throw new ClientAbortedError();
    }
    try {
      const { data: response, apiVersionUsed } = await callSingleModel(fallbackModel);
      return {
        response,
        modelUsed: fallbackModel,
        requestedModel: params.requestedModel,
        fallbackUsed: true,
        apiVersionUsed,
      };
    } catch (err) {
      lastErr = err;
      if (isClientAbortError(err) || isClientGone(params.res)) {
        throw isClientAbortError(err) ? err : new ClientAbortedError();
      }
      if (isNetworkError(err)) {
        throw err;
      }
      const status = extractStatusCode(err);
      if (status === 429) {
        // Never continue model fallback on 429 quota exhaustion
        throw err;
      }
      if (status !== 503 && status !== 404) {
        throw err;
      }
    }
  }

  throw lastErr;
}

async function runTranscriptionWithFallback(params: {
  apiKey: string;
  audioBase64: string;
  mimeType: string;
  totalDur: number;
  language?: string;
  res?: Response;
}) {
  const audioPart = {
    inlineData: {
      mimeType: params.mimeType || "audio/wav",
      data: params.audioBase64,
    },
  };

  try {
    let officialWords: Array<{ word: string; startSec: number; endSec: number }> = [];
    let rawTextFromOfficial = "";
    let apiVersionUsed: GeminiApiVersion = DEFAULT_GEMINI_API_VERSION;

    try {
      const resOfficial = await executeWithApiVersionRetry(
        GEMINI_MODELS.transcribe,
        params.apiKey,
        (ai) =>
          ai.models.generateContent({
            model: GEMINI_MODELS.transcribe,
            contents: {
              parts: [
                audioPart,
                {
                  text: params.language
                    ? `Transkripsikan audio ini dalam bahasa ${params.language}.`
                    : "Transkripsikan audio ini secara akurat.",
                },
              ],
            },
            config: {
              audioTranscriptionConfig: {
                wordTimestamp: true,
                mode: AudioTranscriptionConfigMode.VERBATIM,
              },
            },
          }),
        params.res
      );
      apiVersionUsed = resOfficial.apiVersionUsed;
      assertNotBlocked(resOfficial.data as never);
      rawTextFromOfficial = (resOfficial.data.text ?? "").trim();
      officialWords = extractOfficialWords(resOfficial.data);
    } catch (err) {
      if (isClientAbortError(err) || isClientGone(params.res)) {
        throw isClientAbortError(err) ? err : new ClientAbortedError();
      }
      const code = extractStatusCode(err);
      if (isUnsupportedGenerateContentError(err)) {
        throw err;
      }
      if (code !== 400 && code !== 500) {
        throw err;
      }
    }

    if (officialWords.length > 0) {
      const segments = groupWordsIntoCaptions(officialWords, params.totalDur);
      return {
        rawText: rawTextFromOfficial || segments.map((s) => s.text).join(" "),
        segments,
        timingMode: "official" as const,
        modelUsed: GEMINI_MODELS.transcribe,
        routeUsed: "transcribe-model" as const,
        apiVersionUsed,
      };
    }

    const promptText = `Transkripsikan audio ini dengan tepat${
      params.language ? ` (bahasa utama: ${params.language})` : ""
    }. Total durasi audio adalah ${params.totalDur.toFixed(2)} detik.
Kembalikan HANYA JSON array berisi segmen caption berwaktu (masing-masing 3 hingga 6 kata) dengan format persis:
[{"startSec": 0.0, "endSec": 2.1, "text": "..."}]
Pastikan semua segmen berurutan, tidak tumpang tindih, dan berada di antara 0 dan ${params.totalDur.toFixed(2)}.`;

    const resPrompt = await executeWithApiVersionRetry(
      GEMINI_MODELS.transcribe,
      params.apiKey,
      (ai) =>
        ai.models.generateContent({
          model: GEMINI_MODELS.transcribe,
          contents: {
            parts: [audioPart, { text: promptText }],
          },
        }),
      params.res
    );
    apiVersionUsed = resPrompt.apiVersionUsed;
    assertNotBlocked(resPrompt.data as never);
    const raw = (resPrompt.data.text ?? "").trim();
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();

    let segments: CaptionSegment[] = [];
    try {
      const match = cleaned.match(/(\[[\s\S]*\])/);
      const parsed = JSON.parse(match ? match[1] : cleaned);
      if (Array.isArray(parsed)) {
        segments = normalizeCaptionSegments(
          parsed.map((s) => ({
            startSec: Number(s?.startSec) || 0,
            endSec: Number(s?.endSec) || params.totalDur,
            text: String(s?.text ?? ""),
          })),
          params.totalDur
        );
      }
    } catch {
      const words = (raw || rawTextFromOfficial).split(/\s+/).filter(Boolean);
      if (words.length > 0) {
        const chunks: string[][] = [];
        for (let i = 0; i < words.length; i += 4) {
          chunks.push(words.slice(i, i + 4));
        }
        let cursor = 0;
        const draft: CaptionSegment[] = [];
        for (const ch of chunks) {
          const dur = (ch.length / words.length) * params.totalDur;
          draft.push({
            startSec: cursor,
            endSec: Math.min(params.totalDur, cursor + dur),
            text: ch.join(" "),
          });
          cursor += dur;
        }
        segments = normalizeCaptionSegments(draft, params.totalDur);
      }
    }

    return {
      rawText: raw || rawTextFromOfficial,
      segments,
      timingMode: "estimated" as const,
      modelUsed: GEMINI_MODELS.transcribe,
      routeUsed: "transcribe-model" as const,
      apiVersionUsed,
    };
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(params.res)) {
      throw isClientAbortError(err) ? err : new ClientAbortedError();
    }
    if (!isUnsupportedGenerateContentError(err)) {
      throw err;
    }

    // Fallback ke GEMINI_MODELS.text (gemini-4-hydrogen) dengan audio inline + responseSchema segmen terstruktur
    const fallbackPrompt = `Dengarkan audio ini dan transkripsikan secara akurat${
      params.language ? ` dalam bahasa ${params.language}` : ""
    }. Total durasi audio adalah ${params.totalDur.toFixed(2)} detik.
Bagi transkripsi menjadi segmen caption berurutan (3–6 kata per segmen) dalam rentang waktu 0 sampai ${params.totalDur.toFixed(2)} detik.`;

    const { data: fallbackResp, apiVersionUsed } = await executeWithApiVersionRetry(
      GEMINI_MODELS.text,
      params.apiKey,
      (ai) =>
        ai.models.generateContent({
          model: GEMINI_MODELS.text,
          contents: {
            parts: [audioPart, { text: fallbackPrompt }],
          },
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                segments: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      startSec: { type: Type.NUMBER },
                      endSec: { type: Type.NUMBER },
                      text: { type: Type.STRING },
                    },
                    required: ["startSec", "endSec", "text"],
                  },
                },
              },
              required: ["segments"],
            },
          },
        }),
      params.res
    );

    assertNotBlocked(fallbackResp as never);
    const raw = (fallbackResp.text ?? "").trim();
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
    let segments: CaptionSegment[] = [];
    try {
      const parsed = JSON.parse(cleaned) as {
        segments?: Array<{ startSec?: unknown; endSec?: unknown; text?: unknown }>;
      };
      if (Array.isArray(parsed?.segments)) {
        segments = normalizeCaptionSegments(
          parsed.segments.map((s) => ({
            startSec: Number(s?.startSec) || 0,
            endSec: Number(s?.endSec) || params.totalDur,
            text: String(s?.text ?? ""),
          })),
          params.totalDur
        );
      }
    } catch {
      const words = raw.split(/\s+/).filter(Boolean);
      if (words.length > 0) {
        const chunks: string[][] = [];
        for (let i = 0; i < words.length; i += 4) {
          chunks.push(words.slice(i, i + 4));
        }
        let cursor = 0;
        const draft: CaptionSegment[] = [];
        for (const ch of chunks) {
          const dur = (ch.length / words.length) * params.totalDur;
          draft.push({
            startSec: cursor,
            endSec: Math.min(params.totalDur, cursor + dur),
            text: ch.join(" "),
          });
          cursor += dur;
        }
        segments = normalizeCaptionSegments(draft, params.totalDur);
      }
    }

    return {
      rawText: segments.map((s) => s.text).join(" ") || raw,
      segments,
      timingMode: "estimated" as const,
      modelUsed: GEMINI_MODELS.text,
      routeUsed: "fallback-text-audio" as const,
      apiVersionUsed,
    };
  }
}

app.get("/api/ai/status", (_req: Request, res: Response) => {
  const hasEnvKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  res.json({
    hasEnvKey,
    defaultApiVersion: DEFAULT_GEMINI_API_VERSION,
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

    const requestedModel = resolveModelChoice(req, "text", GEMINI_MODELS.text);

    const result = await withKeyFallback(req, async (apiKey) => {
      const execResult = await runTextWithRetriesAndFallback({
        apiKey,
        requestedModel,
        prompt,
        config,
        res,
      });

      const response = execResult.response;
      assertNotBlocked(response as never);

      const finishReason = response.candidates?.[0]?.finishReason || "UNKNOWN";
      const rawText = (response.text ?? "").trim();

      if (!rawText) {
        console.log(
          `[ai/text] model=${execResult.modelUsed} apiVersion=${execResult.apiVersionUsed} finishReason=${finishReason} textLen=0 jsonOk=false`
        );
        throw new EmptyModelOutputError(finishReason);
      }

      const cleaned = rawText
        .replace(/^```json\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();

      let parsed: unknown = null;
      let jsonOk = false;
      try {
        parsed = JSON.parse(cleaned);
        jsonOk = parsed !== null && typeof parsed === "object";
      } catch {
        const match = cleaned.match(/([\{\[][\s\S]*[\}\]])/);
        if (match) {
          try {
            parsed = JSON.parse(match[1]);
            jsonOk = parsed !== null && typeof parsed === "object";
          } catch {
            jsonOk = false;
          }
        }
      }

      console.log(
        `[ai/text] model=${execResult.modelUsed} apiVersion=${execResult.apiVersionUsed} finishReason=${finishReason} textLen=${rawText.length} jsonOk=${jsonOk}`
      );

      if (!jsonOk) {
        throw new Error("Respons AI tidak berbentuk JSON yang valid.");
      }

      return {
        text: cleaned,
        parsed,
        modelUsed: execResult.modelUsed,
        requestedModel: execResult.requestedModel,
        fallbackUsed: execResult.fallbackUsed,
        apiVersionUsed: execResult.apiVersionUsed,
      };
    });

    if (isClientGone(res) || res.writableEnded) return;
    res.json(result);
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    if (err instanceof EmptyModelOutputError) {
      res.status(502).json({
        error: err.message,
        code: err.code,
        finishReason: err.finishReason,
      });
      return;
    }
    const formatted = formatErrorMessage(err, "text");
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

      const { data: response, apiVersionUsed } = await executeWithApiVersionRetry(
        chosenImageModel,
        apiKey,
        (ai) =>
          ai.models.generateContent({
            model: chosenImageModel,
            contents: { parts },
            config: {
              imageConfig: {
                aspectRatio: aspectRatio || "16:9",
              },
            },
          }),
        res
      );

      assertNotBlocked(response as never);

      const outParts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of outParts) {
        if (part.thought) continue;
        if (part.inlineData?.data) {
          return {
            data: part.inlineData.data,
            mimeType: part.inlineData.mimeType || "image/png",
            apiVersionUsed,
          };
        }
      }

      throw new Error("Model tidak mengembalikan data gambar. Coba sesuaikan deskripsi prompt.");
    });

    if (isClientGone(res) || res.writableEnded) return;
    res.json(result);
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const formatted = formatErrorMessage(err, "image");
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

    const chosenTtsModel = resolveModelChoice(req, "tts", GEMINI_MODELS.tts);
    const result = await withKeyFallback(req, async (apiKey) =>
      generateTtsWithFormatFallback(
        apiKey,
        chosenTtsModel,
        text,
        voiceName || "Kore",
        stylePrompt,
        res
      )
    );

    if (isClientGone(res) || res.writableEnded) return;
    res.json(result);
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const formatted = formatErrorMessage(err, "tts");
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

      const { data: finalInteraction, apiVersionUsed } = await executeWithApiVersionRetry(
        chosenVideoModel,
        apiKey,
        async (ai) => {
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

          let pollCount = 0;
          while (
            interaction.id &&
            (interaction.status === "in_progress" || interaction.status === "requires_action") &&
            pollCount < 30
          ) {
            pollCount += 1;
            await sleepWithAbort(4000, res);
            interaction = await ai.interactions.get(interaction.id);
          }
          return interaction;
        },
        res
      );

      const videoPart = finalInteraction.output_video;
      if (videoPart?.data) {
        return {
          data: videoPart.data,
          mimeType: videoPart.mime_type || "video/mp4",
          usedAspectRatio: validRatio,
          apiVersionUsed,
        };
      }
      if (videoPart?.uri) {
        const fetched = await withNetworkRetry(
          () =>
            fetch(videoPart.uri!, {
              headers: { "x-goog-api-key": apiKey },
            }),
          res
        );
        if (!fetched.ok) {
          throw new Error(`Gagal mengunduh hasil video (${fetched.status}).`);
        }
        const arrBuf = await fetched.arrayBuffer();
        return {
          data: Buffer.from(arrBuf).toString("base64"),
          mimeType: videoPart.mime_type || "video/mp4",
          usedAspectRatio: validRatio,
          apiVersionUsed,
        };
      }

      throw new Error("Model video tidak mengembalikan output video.");
    });

    if (isClientGone(res) || res.writableEnded) return;
    res.json(result);
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const formatted = formatErrorMessage(err, "video");
    const unavailable =
      formatted.code !== "NO_API_KEY" &&
      formatted.code !== "NETWORK_ERROR" &&
      (formatted.status === 404 ||
        formatted.status === 403 ||
        formatted.code === "MODEL_UNAVAILABLE" ||
        formatted.code === "AUTH_ERROR");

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

    const totalDur = Math.max(0.5, Number(durationSec) || 10);

    const result = await withKeyFallback(req, async (apiKey) =>
      runTranscriptionWithFallback({
        apiKey,
        audioBase64,
        mimeType: mimeType || "audio/wav",
        totalDur,
        language,
        res,
      })
    );

    if (isClientGone(res) || res.writableEnded) return;
    res.json(result);
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const formatted = formatErrorMessage(err, "transcribe");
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

    const chosenTextModel = resolveModelChoice(req, "text", GEMINI_MODELS.text);
    const config: Record<string, unknown> = {};
    if (systemInstruction) {
      config.systemInstruction = systemInstruction;
    }
    if (Array.isArray(functionDeclarations) && functionDeclarations.length > 0) {
      config.tools = [{ functionDeclarations }];
    }

    const result = await withKeyFallback(req, async (apiKey) => {
      const { data: response, apiVersionUsed } = await executeWithApiVersionRetry(
        chosenTextModel,
        apiKey,
        (ai) =>
          ai.models.generateContent({
            model: chosenTextModel,
            contents: contents as never,
            config,
          }),
        res
      );

      assertNotBlocked(response as never);
      return {
        candidateContent: response.candidates?.[0]?.content ?? null,
        text: response.text ?? "",
        functionCalls: response.functionCalls ?? [],
        apiVersionUsed,
      };
    });

    if (isClientGone(res) || res.writableEnded) return;
    res.json(result);
  } catch (err) {
    if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) {
      return;
    }
    const formatted = formatErrorMessage(err, "agent");
    res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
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

app.post("/api/ai/test", async (req: Request, res: Response) => {
  const keys = resolveApiKeys(req);
  if (!keys) {
    res.status(401).json({
      error: NO_API_KEY_MESSAGE,
      code: "NO_API_KEY",
    });
    return;
  }

  const body = (req.body && typeof req.body === "object" ? req.body : {}) as {
    includeVideo?: boolean;
  };
  const includeVideo = Boolean(body.includeVideo);

  const textModel = resolveModelChoice(req, "text", GEMINI_MODELS.text);
  const imageModel = resolveModelChoice(req, "image", GEMINI_MODELS.image);
  const ttsModel = resolveModelChoice(req, "tts", GEMINI_MODELS.tts);
  const transcribeModel = GEMINI_MODELS.transcribe;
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

  type TestEntry = {
    model: string;
    ok: boolean | null;
    message: string;
    apiVersionUsed?: GeminiApiVersion;
    routeUsed?: string;
  };
  const results: Record<"text" | "image" | "tts" | "transcribe" | "video", TestEntry> = {
    text: { model: textModel, ok: false, message: "Belum diuji" },
    image: { model: imageModel, ok: false, message: "Belum diuji" },
    tts: { model: ttsModel, ok: false, message: "Belum diuji" },
    transcribe: { model: transcribeModel, ok: false, message: "Belum diuji" },
    video: includeVideo
      ? { model: videoModel, ok: false, message: "Belum diuji" }
      : { model: videoModel, ok: null, message: "Dilewati (hemat kuota)" },
  };

  const tasks: Array<Promise<void>> = [
    runWithKey(async (apiKey) => {
      const { data: r, apiVersionUsed } = await executeWithApiVersionRetry(
        textModel,
        apiKey,
        (ai) =>
          ai.models.generateContent({
            model: textModel,
            contents: 'Balas persis {"ok":true}',
            config: { responseMimeType: "application/json" },
          }),
        res
      );
      if (r.text) {
        results.text = {
          model: textModel,
          ok: true,
          message: "Terhubung & siap digunakan",
          apiVersionUsed,
        };
      } else {
        throw new Error("Respons teks kosong");
      }
    }).catch((err) => {
      if (isClientAbortError(err) || isClientGone(res)) return;
      const f = formatErrorMessage(err, "text");
      results.text = {
        model: textModel,
        ok: false,
        message: f.message,
        apiVersionUsed: modelApiVersionCache.get(textModel) ?? DEFAULT_GEMINI_API_VERSION,
      };
    }),

    runWithKey(async (apiKey) => {
      const { data: r, apiVersionUsed } = await executeWithApiVersionRetry(
        imageModel,
        apiKey,
        (ai) =>
          ai.models.generateContent({
            model: imageModel,
            contents: "Minimalist solid blue square icon on white background, no text.",
            config: { imageConfig: { aspectRatio: "1:1" } },
          }),
        res
      );
      const hasImg = (r.candidates?.[0]?.content?.parts ?? []).some((p) => p.inlineData?.data);
      if (hasImg) {
        results.image = {
          model: imageModel,
          ok: true,
          message: "Terhubung & siap digunakan",
          apiVersionUsed,
        };
      } else {
        throw new Error("Tidak ada gambar yang dihasilkan");
      }
    }).catch((err) => {
      if (isClientAbortError(err) || isClientGone(res)) return;
      const f = formatErrorMessage(err, "image");
      results.image = {
        model: imageModel,
        ok: false,
        message: f.message,
        apiVersionUsed: modelApiVersionCache.get(imageModel) ?? DEFAULT_GEMINI_API_VERSION,
      };
    }),

    runWithKey(async (apiKey) => {
      const ttsOut = await generateTtsWithFormatFallback(
        apiKey,
        ttsModel,
        "Tes suara",
        "Kore",
        undefined,
        res
      );
      if (ttsOut.pcmBase64) {
        results.tts = {
          model: ttsModel,
          ok: true,
          message: "Terhubung & siap digunakan",
          apiVersionUsed: ttsOut.apiVersionUsed,
        };
      } else {
        throw new Error("Tidak ada data audio yang dihasilkan");
      }
    }).catch((err) => {
      if (isClientAbortError(err) || isClientGone(res)) return;
      const f = formatErrorMessage(err, "tts");
      results.tts = {
        model: ttsModel,
        ok: false,
        message: f.message,
        apiVersionUsed: modelApiVersionCache.get(ttsModel) ?? DEFAULT_GEMINI_API_VERSION,
      };
    }),

    runWithKey(async (apiKey) => {
      const silentWav = createSilentWavBase64(1, 16000);
      const tr = await runTranscriptionWithFallback({
        apiKey,
        audioBase64: silentWav,
        mimeType: "audio/wav",
        totalDur: 1,
        language: "Bahasa Indonesia",
        res,
      });
      results.transcribe = {
        model: tr.modelUsed,
        ok: true,
        message:
          tr.routeUsed === "fallback-text-audio"
            ? "Terhubung via fallback audio teks"
            : "Terhubung & siap digunakan",
        apiVersionUsed: tr.apiVersionUsed,
        routeUsed: tr.routeUsed,
      };
    }).catch((err) => {
      if (isClientAbortError(err) || isClientGone(res)) return;
      const f = formatErrorMessage(err, "transcribe");
      results.transcribe = {
        model: transcribeModel,
        ok: false,
        message: f.message,
        apiVersionUsed: modelApiVersionCache.get(transcribeModel) ?? DEFAULT_GEMINI_API_VERSION,
      };
    }),
  ];

  if (includeVideo) {
    tasks.push(
      runWithKey(async (apiKey) => {
        const { data: interaction, apiVersionUsed } = await executeWithApiVersionRetry(
          videoModel,
          apiKey,
          (ai) =>
            ai.interactions.create(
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
            ),
          res
        );
        if (interaction.output_video?.data || interaction.output_video?.uri) {
          results.video = {
            model: videoModel,
            ok: true,
            message: "Terhubung & siap digunakan",
            apiVersionUsed,
          };
        } else {
          throw new Error("Output video tidak tersedia");
        }
      }).catch((err) => {
        if (isClientAbortError(err) || isClientGone(res)) return;
        const f = formatErrorMessage(err, "video");
        results.video = {
          model: videoModel,
          ok: false,
          message: f.message,
          apiVersionUsed: modelApiVersionCache.get(videoModel) ?? DEFAULT_GEMINI_API_VERSION,
        };
      })
    );
  }

  await Promise.all(tasks);
  if (isClientGone(res) || res.writableEnded) return;
  res.json({ results });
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
