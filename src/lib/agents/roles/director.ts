import type { AgentTempo } from "../types";

// ============================================================================
// 3. SUTRADARA — VARIASI KAMERA, TEMPO SESUAI ISI, <= 8 DETIK, TRANSISI PERPINDAHAN
// ============================================================================

const CAMERA_ANGLE_ROTATION = [
  "Wide establishing shot",
  "Medium shot",
  "Medium close-up",
  "Close-up shot",
  "Over-the-shoulder shot",
  "Low-angle medium shot",
];

const SLOW_ATMOSPHERE_REGEX =
  /\b(tenang|hening|sunyi|sepi|malam|senja|haru|sedih|rindu|pelan|renung|santai|heningnya|calm|quiet|peaceful|serene|melancholy|gentle|slowly|still|contemplat|reflect)\b/i;

const FAST_ACTION_REGEX =
  /\b(lari|berlari|kejar|panik|cepat|darurat|ledak|tabrak|serang|bentrok|kaget|terkejut|tegang|hantam|lompat|chase|run|running|rush|sprint|panic|explode|crash|urgent|intense|sudden|action|fight|dodge)\b/i;

const SCENE_SHIFT_HINT_REGEX =
  /\b(pindah|beralih|berganti|keesokan|besok|malam\s+tiba|hari\s+berikut|flashback|kilas\s+balik|di\s+tempat\s+lain|waktu\s+berlalu|cut\s+to|dissolve|fade\s+to|time\s+skip|meanwhile|later\s+that|next\s+morning|suddenly\s+at)\b/i;

function extractSettingCue(text: string): string {
  const lower = text.toLowerCase();
  const cues = [
    "malam",
    "pagi",
    "siang",
    "senja",
    "hujan",
    "dapur",
    "kamar",
    "sekolah",
    "kelas",
    "kantor",
    "jalan",
    "hutan",
    "pantai",
    "cafe",
    "kafe",
    "rumah",
    "outdoor",
    "indoor",
    "night",
    "morning",
    "street",
    "forest",
    "kitchen",
    "room",
    "office",
    "school",
  ];
  return cues.filter((c) => new RegExp(`\\b${c}\\b`, "i").test(lower)).join(",");
}

export const DEFAULT_FRAME_DURATION = 5;

export const DirectorAgent = {
  clampShotDuration(rawSec: unknown, fallback = DEFAULT_FRAME_DURATION): number {
    const n = Number(rawSec);
    if (!Number.isFinite(n) || n <= 0) return Math.min(8, Math.max(2, fallback));
    return Number(Math.min(8, Math.max(2, n)).toFixed(1));
  },

  normalizeTempo(raw?: string): AgentTempo {
    const val = (raw || "").toLowerCase();
    if (val.includes("lambat") || val.includes("slow") || val.includes("tenang")) return "lambat";
    if (val.includes("cepat") || val.includes("fast") || val.includes("tegang")) return "cepat";
    return "sedang";
  },

  /**
   * Tempo mengikuti isi adegan: lambat untuk suasana/refleksi, cepat untuk aksi/tegang.
   */
  inferTempo(sceneText: string, rawTempo?: string): AgentTempo {
    const clean = sceneText.trim();
    if (clean) {
      if (FAST_ACTION_REGEX.test(clean)) return "cepat";
      if (SLOW_ATMOSPHERE_REGEX.test(clean)) return "lambat";
    }
    return DirectorAgent.normalizeTempo(rawTempo);
  },

  /**
   * Variasikan Wide / Medium / Close-up sesuai momen & cegah pengulangan kamera yang sama berturut-turut.
   */
  pickVariedCameraAngle(params: {
    raw?: string;
    sceneText?: string;
    index: number;
    prevAngle?: string;
  }): string {
    const rawClean = (params.raw || "").trim();
    const prevLower = (params.prevAngle || "").trim().toLowerCase();
    const text = (params.sceneText || "").toLowerCase();

    if (rawClean && rawClean.toLowerCase() !== prevLower) {
      return rawClean;
    }

    let candidate: string;
    if (params.index === 0 && !/\bclose[- ]?up|wajah|ekspresi|mata\b/i.test(text)) {
      candidate = "Wide establishing shot";
    } else if (/\b(air\s*mata|menangis|senyum|ekspresi|mata|detail|tangan|wajah|close[- ]?up|shock|whisper|bisik)\b/i.test(text)) {
      candidate = "Close-up shot";
    } else if (FAST_ACTION_REGEX.test(text)) {
      candidate = "Low-angle medium shot";
    } else if (/\b(bicara|jawab|tanya|dialog|percakapan|menatap|tatap|reply|ask|speak)\b/i.test(text)) {
      candidate = "Medium close-up";
    } else if (/\b(pemandangan|kota|gedung|hutan|langit|ruangan|luas|landscape|hall|street)\b/i.test(text)) {
      candidate = "Wide establishing shot";
    } else {
      candidate = CAMERA_ANGLE_ROTATION[params.index % CAMERA_ANGLE_ROTATION.length];
    }

    if (candidate.toLowerCase() === prevLower) {
      const idx = CAMERA_ANGLE_ROTATION.findIndex(
        (c) => c.toLowerCase() !== prevLower
      );
      return idx >= 0 ? CAMERA_ANGLE_ROTATION[(idx + params.index) % CAMERA_ANGLE_ROTATION.length] : "Wide establishing shot";
    }
    return candidate;
  },

  normalizeCameraMotion(raw?: string, tempo: AgentTempo = "sedang"): string {
    const cleaned = (raw || "").trim();
    if (cleaned) return cleaned;
    if (tempo === "lambat") return "Static atau slow push-in halus";
    if (tempo === "cepat") return "Dynamic tracking cepat atau quick push-in";
    return "Gentle pan stabil mengikuti subjek";
  },

  /**
   * Catatan transisi HANYA ditulis saat benar-benar pindah adegan / lokasi / waktu.
   */
  normalizeTransitionNote(
    raw?: string,
    index = 0,
    ctx?: {
      prevSceneTitle?: string;
      currentSceneTitle?: string;
      prevLocation?: string;
      currentLocation?: string;
      prevSceneText?: string;
      currentSceneText?: string;
    }
  ): string {
    if (index === 0) return "";
    const cleaned = (raw || "").trim();
    const isGenericContinuity = /sambungan\s+mulus|match-?cut\s+visual/i.test(cleaned);

    if (ctx && (ctx.prevSceneTitle !== undefined || ctx.prevLocation !== undefined)) {
      const titleChanged =
        Boolean(ctx.prevSceneTitle && ctx.currentSceneTitle) &&
        ctx.prevSceneTitle!.trim().toLowerCase() !== ctx.currentSceneTitle!.trim().toLowerCase();
      const locChanged =
        Boolean(ctx.prevLocation && ctx.currentLocation) &&
        ctx.prevLocation!.trim().toLowerCase() !== ctx.currentLocation!.trim().toLowerCase();

      if (!titleChanged && !locChanged) {
        return "";
      }
      if (cleaned && !isGenericContinuity) return cleaned;
      if (locChanged) return `Pindah lokasi ke ${ctx.currentLocation!.trim()}`;
      return `Pindah ke ${ctx.currentSceneTitle!.trim()}`;
    }

    if (cleaned && !isGenericContinuity && SCENE_SHIFT_HINT_REGEX.test(cleaned)) {
      return cleaned;
    }

    if (ctx?.prevSceneText && ctx?.currentSceneText) {
      if (SCENE_SHIFT_HINT_REGEX.test(ctx.currentSceneText)) {
        return cleaned && !isGenericContinuity
          ? cleaned
          : "Pindah waktu/adegan (dissolve singkat)";
      }
      const prevCue = extractSettingCue(ctx.prevSceneText);
      const currCue = extractSettingCue(ctx.currentSceneText);
      if (currCue && prevCue && currCue !== prevCue) {
        return cleaned && !isGenericContinuity
          ? cleaned
          : "Pindah latar/suasana adegan";
      }
    }

    return "";
  },
};
