import { calculateCostScore, formatCostScore } from "../../usage";
import { isQueueQuotaError } from "../../queue";
import type { AgentCostSummary } from "../types";

// ============================================================================
// 7. PENJAGA BIAYA — ESTIMASI AKTIF + QUOTA CIRCUIT BREAKER
// ============================================================================

export const CostGuardAgent = {
  isQuotaExhaustedError(err: unknown): boolean {
    return isQueueQuotaError(err);
  },

  friendlyQuotaStopMessage(modality: "image" | "video" | "tts" = "image"): string {
    if (modality === "image") {
      return "Kuota pembuatan gambar habis atau mencapai batas. Pembuatan gambar dihentikan otomatis tanpa mengulang panggilan gagal; hasil media lain yang sudah dibuat tetap tersimpan.";
    }
    if (modality === "video") {
      return "Kuota pembuatan video AI habis atau mencapai batas. Proses video dihentikan otomatis tanpa mengulang panggilan gagal.";
    }
    return "Kuota suara AI habis atau mencapai batas. Proses suara dihentikan otomatis tanpa mengulang panggilan gagal.";
  },

  summarizePlanCost(params: {
    images: number;
    tts?: number;
    videos?: number;
    textCalls?: number;
  }): AgentCostSummary {
    const images = Math.max(0, params.images);
    const tts = Math.max(0, params.tts ?? 0);
    const videos = Math.max(0, params.videos ?? 0);
    const textCalls = Math.max(0, params.textCalls ?? 0);
    const score = calculateCostScore({ image: images, tts, video: videos, text: textCalls });
    const parts: string[] = [];
    if (images > 0) parts.push(`${images} gambar`);
    if (tts > 0) parts.push(`${tts} suara`);
    if (videos > 0) parts.push(`${videos} video AI`);
    if (textCalls > 0) parts.push(`${textCalls} teks`);
    const summaryText = parts.length ? parts.join(" + ") : "0 panggilan";
    return {
      images,
      tts,
      videos,
      textCalls,
      totalCalls: images + tts + videos + textCalls,
      score,
      label: `Perkiraan ${summaryText} · skor biaya ${formatCostScore(score)}`,
    };
  },
};
