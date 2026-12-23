import { normalizeLanguageOption } from "../../../config/languages";
import type { AgentTempo, AgentVoiceDirection } from "../types";

// ============================================================================
// 5. PENGARAH SUARA — PARAMETER AKUSTIK KONKRET (NADA, KECEPATAN, JEDA DETIK) & VARIASI
// ============================================================================

interface VoicePresetCurve {
  emotion: string;
  pitchHint: string;
  rateMultiplier: number;
  pauseSec: number;
  pauseCue: string;
}

const VOICE_CURVES_SEDANG: VoicePresetCurve[] = [
  {
    emotion: "penasaran hangat",
    pitchHint: "sedikit naik (+1 st)",
    rateMultiplier: 1.04,
    pauseSec: 0.35,
    pauseCue: "jeda 0.35 detik setelah kalimat pembuka",
  },
  {
    emotion: "jernih meyakinkan",
    pitchHint: "netral mantap (0 st)",
    rateMultiplier: 1.0,
    pauseSec: 0.3,
    pauseCue: "jeda 0.3 detik sebelum poin utama",
  },
  {
    emotion: "antusias akrab",
    pitchHint: "cerah (+1.5 st)",
    rateMultiplier: 1.08,
    pauseSec: 0.25,
    pauseCue: "jeda 0.25 detik antar frasa penting",
  },
  {
    emotion: "serius menekankan",
    pitchHint: "sedikit turun (-0.5 st)",
    rateMultiplier: 0.94,
    pauseSec: 0.45,
    pauseCue: "jeda 0.45 detik sebelum penutup",
  },
];

const VOICE_CURVES_LAMBAT: VoicePresetCurve[] = [
  {
    emotion: "tenang reflektif",
    pitchHint: "hangat turun (-1 st)",
    rateMultiplier: 0.88,
    pauseSec: 0.55,
    pauseCue: "jeda 0.55 detik untuk memberi ruang napas",
  },
  {
    emotion: "lembut mendalam",
    pitchHint: "rendah hangat (-1.5 st)",
    rateMultiplier: 0.85,
    pauseSec: 0.6,
    pauseCue: "jeda 0.6 detik sebelum kata kunci",
  },
];

const VOICE_CURVES_CEPAT: VoicePresetCurve[] = [
  {
    emotion: "tegas berenergi",
    pitchHint: "naik fokus (+1.5 st)",
    rateMultiplier: 1.14,
    pauseSec: 0.2,
    pauseCue: "jeda singkat 0.2 detik menjaga momentum",
  },
  {
    emotion: "mendesak dinamis",
    pitchHint: "tinggi ekspresif (+2 st)",
    rateMultiplier: 1.18,
    pauseSec: 0.18,
    pauseCue: "jeda cepat 0.18 detik sebelum aksi",
  },
];

function extractPauseSec(rawPause?: string, fallback = 0.35): number {
  const match = (rawPause || "").match(/(\d+(?:[.,]\d+)?)\s*(?:s|sec|detik|dtk)\b/i);
  if (match) {
    const val = Number(match[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 0.1 && val <= 1.5) return Number(val.toFixed(2));
  }
  return fallback;
}

export const VoiceDirectorAgent = {
  normalizeDirection(
    raw?: Partial<AgentVoiceDirection> | null,
    tempo: AgentTempo = "sedang",
    context?: { sceneIndex?: number; prevEmotion?: string; text?: string }
  ): AgentVoiceDirection {
    const idx = context?.sceneIndex ?? 0;
    const rawPace = (raw?.pace || "").toLowerCase();
    const pace: AgentVoiceDirection["pace"] =
      rawPace.includes("lambat") || rawPace.includes("slow")
        ? "lambat"
        : rawPace.includes("cepat") || rawPace.includes("fast")
        ? "cepat"
        : tempo === "lambat"
        ? "lambat"
        : tempo === "cepat"
        ? "cepat"
        : "normal";

    const pool =
      pace === "lambat"
        ? VOICE_CURVES_LAMBAT
        : pace === "cepat"
        ? VOICE_CURVES_CEPAT
        : VOICE_CURVES_SEDANG;

    let curve = pool[idx % pool.length];
    if (
      context?.prevEmotion &&
      curve.emotion.toLowerCase() === context.prevEmotion.trim().toLowerCase() &&
      pool.length > 1
    ) {
      curve = pool[(idx + 1) % pool.length];
    }

    let emotion = (raw?.emotion || "").trim();
    if (
      !emotion ||
      (context?.prevEmotion &&
        emotion.toLowerCase() === context.prevEmotion.trim().toLowerCase())
    ) {
      emotion = curve.emotion;
    }

    const pitchHint = (raw?.pitchHint || "").trim() || curve.pitchHint;
    const rateMultiplier =
      typeof raw?.rateMultiplier === "number" && Number.isFinite(raw.rateMultiplier)
        ? raw.rateMultiplier
        : curve.rateMultiplier;
    const pauseSec =
      typeof raw?.pauseSec === "number" && Number.isFinite(raw.pauseSec)
        ? raw.pauseSec
        : extractPauseSec(raw?.pauseCue, curve.pauseSec);
    const rawPauseTrim = (raw?.pauseCue || "").trim();
    const pauseCue =
      rawPauseTrim && /\d/.test(rawPauseTrim)
        ? rawPauseTrim
        : rawPauseTrim
        ? `${rawPauseTrim} (${pauseSec} detik)`
        : curve.pauseCue;

    return {
      emotion,
      pace,
      pauseCue,
      pitchHint,
      rateMultiplier,
      pauseSec,
    };
  },

  buildTtsStylePrompt(params: {
    baseVoiceHint?: string;
    toneHint?: string;
    language: string;
    direction?: AgentVoiceDirection;
  }): string {
    const activeLang = normalizeLanguageOption(params.language);
    const dir = params.direction ?? VoiceDirectorAgent.normalizeDirection(undefined);
    const paceEnglish =
      dir.pace === "lambat"
        ? "slow deliberate pace"
        : dir.pace === "cepat"
        ? "energetic brisk pace"
        : "balanced natural pace";
    const rate = dir.rateMultiplier ?? (dir.pace === "lambat" ? 0.88 : dir.pace === "cepat" ? 1.14 : 1.0);
    const pitch = dir.pitchHint || "natural pitch";
    const pauseSec = dir.pauseSec ?? extractPauseSec(dir.pauseCue, 0.35);
    const langHint =
      activeLang === "Auto-detect"
        ? "matching script language"
        : `spoken clearly in ${activeLang}`;

    return [
      params.baseVoiceHint?.trim(),
      params.toneHint?.trim(),
      `emotion: ${dir.emotion}`,
      `pitch: ${pitch}`,
      `speaking rate: ${rate}x (${paceEnglish})`,
      `pause: ${pauseSec}s (${dir.pauseCue})`,
      langHint,
    ]
      .filter(Boolean)
      .join(", ");
  },
};

export function formatVoiceDirectionLabel(dir: AgentVoiceDirection): string {
  const pauseSec = dir.pauseSec ?? extractPauseSec(dir.pauseCue, 0.35);
  const pauseText = `jeda ${String(pauseSec).replace(".", ",")} detik`;
  return `${dir.emotion} · tempo ${dir.pace} · ${pauseText}`;
}
