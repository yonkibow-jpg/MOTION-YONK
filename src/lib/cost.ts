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

export function estimateTextPlanCost(
  label = "Rencanakan naskah",
  promptEngineerFrameCount = 0
): CostEstimate {
  const peCalls = Math.max(0, Math.floor(promptEngineerFrameCount));
  const minCalls = 1 + peCalls;
  const maxCalls = 2 + peCalls;
  const minScore = calculateCostScore({ text: minCalls });
  const maxScore = calculateCostScore({ text: maxCalls });
  return {
    totalCalls: minCalls,
    score: minScore,
    label: `${label} · ${minCalls}–${maxCalls} pgl teks (perkiraan ${formatCostScore(minScore)}–${formatCostScore(maxScore)})`,
    detail:
      peCalls > 0
        ? `1 panggilan Penulis Cerita (+1 jika Kritikus mengulang hasil kosong) + ${peCalls} panggilan Prompt Engineer AI (1 per frame)`
        : `1 panggilan AI teks utama (skor 0,2), atau 2 panggilan (0,4) jika Kritikus mengulang hasil kosong`,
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
  const totalImages = chars + frames;
  const textCalls = frames;
  const score = calculateCostScore({ image: totalImages, text: textCalls });
  return {
    totalCalls: totalImages,
    score,
    label:
      chars > 0
        ? `Buat ${chars} lembar karakter + ${frames} frame (+${textCalls} teks Prompt Engineer · skor ${formatCostScore(score)})`
        : `Buat ${frames} frame (+${textCalls} teks Prompt Engineer · skor ${formatCostScore(score)})`,
    detail:
      chars > 0
        ? `${chars} gambar karakter konsisten, lalu untuk tiap frame: 1 panggilan Prompt Engineer AI + ${frames} gambar frame`
        : `Untuk tiap frame: ${textCalls} panggilan Prompt Engineer AI + ${frames} gambar frame berkesinambungan`,
    requiresConfirmation: totalImages > 10,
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
    label: `Analisis naskah · skor biaya ${formatCostScore(score)}`,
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
      detail: `${imgs} gambar (lembar & frame awal) dan ${vids} klip Video AI`,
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
  panelCount = pageCount,
  highQuality = true
): CostEstimate {
  const chars = Math.max(0, characterCount);
  const pages = Math.max(0, pageCount);
  const panels = Math.max(0, panelCount);
  const total = chars + panels;
  const score = calculateCostScore({ image: total });
  const qualityNote = highQuality ? "Kualitas Tajam" : "Mode Hemat";
  return {
    totalCalls: total,
    score,
    label: `Buat ${chars > 0 ? `${chars} lembar karakter + ` : ""}${pages} halaman komik (${panels} panel · ${qualityNote} · skor biaya ${formatCostScore(score)})`,
    detail: `${chars > 0 ? `${chars} lembar karakter + ` : ""}${panels} panel pada ${pages} halaman (${qualityNote}) dengan balon dialog yang bisa disunting`,
    requiresConfirmation: total > 10,
  };
}
