import { getSetting } from "./store";
import {
  calculateCostScore,
  DEFAULT_SESSION_COST_LIMIT,
  formatCostScore,
  getSessionCostScore,
} from "./usage";

export interface CostEstimate {
  totalCalls: number;
  score: number;
  label: string;
  detail: string;
  requiresConfirmation: boolean;
  isHighCost?: boolean;
}

export interface SessionCostLimitCheck {
  limit: number | null;
  currentScore: number;
  estimateScore: number;
  projectedScore: number;
  exceeded: boolean;
}

export async function getConfiguredSessionCostLimit(): Promise<number | null> {
  const raw = (await getSetting("sessionCostLimit").catch(() => "")).trim();
  if (!raw) return DEFAULT_SESSION_COST_LIMIT;
  if (raw === "unlimited") return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export async function checkSessionCostLimit(estimateScore: number): Promise<SessionCostLimitCheck> {
  const limit = await getConfiguredSessionCostLimit();
  const currentScore = getSessionCostScore();
  const projectedScore = Math.round((currentScore + estimateScore) * 10) / 10;
  return {
    limit,
    currentScore,
    estimateScore,
    projectedScore,
    exceeded: limit !== null && projectedScore > limit,
  };
}

export function estimateTextPlanCost(label = "Rencanakan naskah (~1 panggilan AI)"): CostEstimate {
  const score = calculateCostScore({ text: 1 });
  return {
    totalCalls: 1,
    score,
    label: `${label} · ${formatCostScore(score)} skor biaya`,
    detail: `1 panggilan model teks JSON berbiaya rendah (skor biaya ${formatCostScore(score)})`,
    requiresConfirmation: false,
  };
}

export function estimateNarratedProductionCost(
  sceneCount: number,
  voicePerScene = true
): CostEstimate {
  const images = Math.max(0, sceneCount);
  const voices = voicePerScene ? Math.max(0, sceneCount) : 1;
  const total = images + voices;
  const score = calculateCostScore({ image: images, tts: voices });
  return {
    totalCalls: total,
    score,
    label: `Render ${images} gambar + ${voices} suara (~${total} panggilan · skor biaya ${formatCostScore(score)})`,
    detail: `${images} gambar adegan dan ${voices} audio narasi + perakitan video lokal`,
    requiresConfirmation: total > 10,
  };
}

export function estimateStoryboardFramesCost(
  characterCount: number,
  frameCount: number
): CostEstimate {
  const chars = Math.max(0, characterCount);
  const frames = Math.max(0, frameCount);
  const total = chars + frames;
  const score = calculateCostScore({ image: total });
  return {
    totalCalls: total,
    score,
    label:
      chars > 0
        ? `Buat ${chars} lembar karakter + ${frames} frame (~${total} panggilan · skor biaya ${formatCostScore(score)})`
        : `Buat ${frames} frame (~${total} panggilan · skor biaya ${formatCostScore(score)})`,
    detail:
      chars > 0
        ? `${chars} gambar karakter konsisten terlebih dahulu, lalu ${frames} gambar frame berkesinambungan`
        : `${frames} gambar frame berkesinambungan`,
    requiresConfirmation: total > 10,
  };
}

export function estimateStoryboardVideoCost(
  frameCount: number,
  mode: "motion" | "ai"
): CostEstimate {
  if (mode === "motion") {
    return {
      totalCalls: 0,
      score: 0,
      label: "Buat video gerak halus (0 panggilan AI, skor biaya 0)",
      detail: "Menggunakan gerak kamera Ken Burns dan transisi langsung di browser",
      requiresConfirmation: false,
    };
  }
  const clips = Math.max(1, frameCount);
  const score = calculateCostScore({ video: clips });
  return {
    totalCalls: clips,
    score,
    label: `Buat ${clips} klip Video AI (~${clips} panggilan · skor biaya ${formatCostScore(score)})`,
    detail: "Setiap frame dijadikan klip video AI 4–8 detik lalu digabung menjadi satu video",
    requiresConfirmation: true,
    isHighCost: true,
  };
}

export function estimateSeriesScriptCost(): CostEstimate {
  const score = calculateCostScore({ text: 1 });
  return {
    totalCalls: 1,
    score,
    label: `Analisis naskah (~1 panggilan teks · skor biaya ${formatCostScore(score)})`,
    detail: "Mengurai karakter, lokasi, episode, adegan, dan shot dari naskah",
    requiresConfirmation: false,
  };
}

export function estimateSeriesEpisodeCost(params: {
  missingSheets: number;
  missingLocations: number;
  missingShotImages: number;
  missingVoices: number;
  missingVideos: number;
  productionMode: "voice-image" | "video";
}): CostEstimate {
  const imgs = params.missingSheets + params.missingLocations + params.missingShotImages;
  if (params.productionMode === "video") {
    const vids = params.missingVideos;
    const total = imgs + vids;
    const score = calculateCostScore({ image: imgs, video: vids });
    return {
      totalCalls: total,
      score,
      label:
        total === 0
          ? "Rakit episode (0 panggilan AI baru · skor biaya 0)"
          : `Rencanakan → Buat → Rakit (~${imgs} gambar + ${vids} video AI · skor biaya ${formatCostScore(score)})`,
      detail: `${imgs} gambar (lembar & frame awal) dan ${vids} klip Video AI berdialog`,
      requiresConfirmation: total > 10 || vids > 0,
      isHighCost: vids > 0,
    };
  }
  const voices = params.missingVoices;
  const total = imgs + voices;
  const score = calculateCostScore({ image: imgs, tts: voices });
  return {
    totalCalls: total,
    score,
    label:
      total === 0
        ? "Rakit episode (0 panggilan AI baru · skor biaya 0)"
        : `Rencanakan → Buat → Rakit (~${imgs} gambar + ${voices} suara · skor biaya ${formatCostScore(score)})`,
    detail: `${imgs} gambar (lembar & shot) + ${voices} audio suara TTS karakter + perakitan video lokal`,
    requiresConfirmation: total > 10,
  };
}

export function estimateComicCost(
  characterCount: number,
  pageCount: number,
  highQuality = true
): CostEstimate {
  const chars = Math.max(0, characterCount);
  const pages = Math.max(0, pageCount);
  const total = chars + pages;
  const score = calculateCostScore({ image: total });
  const qualityNote = highQuality ? "Kualitas Tajam" : "Mode Hemat";
  return {
    totalCalls: total,
    score,
    label: `Buat ${chars > 0 ? `${chars} lembar karakter + ` : ""}${pages} halaman komik (${qualityNote} · skor biaya ${formatCostScore(score)})`,
    detail: `${total} panggilan gambar (${qualityNote}) dengan balon dialog yang bisa disunting`,
    requiresConfirmation: total > 10,
  };
}
