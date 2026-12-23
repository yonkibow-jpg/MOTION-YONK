import { AiApiError, generateFlexibleJsonOrText } from "../../ai";
import { normalizeLanguageOption } from "../../../config/languages";
import {
  DEFAULT_TARGET_VIDEO_MODEL,
  getTargetVideoModelSpec,
  TargetVideoModelId,
} from "../../../config/videoModels";
import type {
  AgentBibleCharacter,
  AgentStoryBible,
  AgentTempo,
  AgentVoiceDirection,
  BuiltPromptBundle,
  PrimarySceneAction,
} from "../types";
import {
  cleanPunctuationSpacing,
  dedupeSentences,
  deduplicatePromptSentences,
  endWithSinglePeriod,
  escapeRegExp,
  extractContentTokens,
  filterRedundantClausesAndPhrases,
  finalizePromptPunctuation,
  isContentPhraseCovered,
  isDanglingConnectorStart,
  sanitizeImageOnlySubject,
  stripGenericPromptFiller,
  stripLeadingOrDuplicateShotMention,
} from "../text";
import {
  detectSceneLocationFromText,
  hasConcreteLightingMention,
  resolveConsistentLighting,
  resolveEffectiveStyleSentence,
  sanitizeNonRealisticPrompt,
  shouldAllowPhotorealistic,
  stripGenericLightingBoilerplate,
  stripNonRealisticConflicts,
  stripPhotorealisticTerms,
  stripRedundantStyleBoilerplateFromSubject,
} from "../visual";
import {
  characterMatchesText,
  findCharacterFirstMatchIndex,
  isExpressionOnlyFaceTrait,
  isTraitAlreadyCovered,
} from "../shared";
import { ConsistencyGuardAgent } from "./consistencyGuard";
import { DirectorAgent } from "./director";
import { VoiceDirectorAgent } from "./voiceDirector";

function resolveSceneMood(params: {
  sceneText: string;
  visualDirection?: string;
  lighting?: string;
}): string {
  const dir = cleanPunctuationSpacing(params.visualDirection ?? "").replace(/[.]+$/, "");
  if (dir) return dir;

  const ctx = `${params.sceneText} ${params.lighting ?? ""}`.toLowerCase();
  if (/\b(run|chase|urgent|fight|battle|panic|lari|kejar|bahaya|panik|darurat|kaget|terkejut|shock)\b/.test(ctx)) {
    return "tegang, waspada, mendesak";
  }
  if (/\b(sad|cry|lonely|tears|grief|sedih|menangis|sendiri|sepi|murung|lelah)\b/.test(ctx)) {
    return "sendu, tenang, reflektif";
  }
  if (/\b(laugh|smile|happy|joy|celebrate|party|play|tertawa|senyum|ceria|senang|gembira|bermain)\b/.test(ctx)) {
    return "ceria, hangat, ringan";
  }
  if (/\b(glow|glowing|mystery|mysterious|discover|neon|night|rain|shadow|dark|malam|hujan|bersinar|misteri|menemukan|gelap|bayangan)\b/.test(ctx)) {
    return "misterius, hening, atmosferik";
  }
  if (/\b(search|look|breakfast|kitchen|coffee|morning|wake|mencari|penasaran|sarapan|dapur|pagi|bangun|kopi)\b/.test(ctx)) {
    return "hangat, penasaran, santai";
  }
  if (/\b(warm|golden|sunrise|sunset|sunlight|daylight|pagi|hangat|matahari)\b/.test(ctx)) {
    return "hangat, tenang";
  }
  if (/\b(cool|blue\s+hour|moonlight|dim|dingin|biru|bulan|redup)\b/.test(ctx)) {
    return "hening, dramatis";
  }
  return "tenang, hangat, alami";
}

export function buildNegativePromptForVideoModel(
  modelId: TargetVideoModelId,
  allowPhotorealistic: boolean
): string {
  const spec = getTargetVideoModelSpec(modelId);
  if (!spec.supportsNegativePrompt) return "";
  const base = [
    "blurry",
    "distorted limbs",
    "flickering",
    "warped face",
    "sudden outfit change",
    "extra fingers",
    "text",
    "subtitles",
    "watermark",
  ];
  if (!allowPhotorealistic) {
    base.push("photorealistic", "3D render", "cinematic realism", "live-action skin texture");
  }
  return base.join(", ");
}

function extractConciseCharacterAnchor(params: {
  subjectAndAction: string;
  characters?: AgentBibleCharacter[];
  focusCharacterNames?: string[];
  allowPhotorealistic: boolean;
}): { subjectWithTraits: string; label: string; names: string[] } {
  const chars = params.characters ?? [];
  if (chars.length === 0) {
    return { subjectWithTraits: params.subjectAndAction, label: "", names: [] };
  }

  const subjectLower = params.subjectAndAction.toLowerCase();
  const focusSet = new Set(
    (params.focusCharacterNames ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean)
  );
  const relevant = chars
    .filter(
      (c) =>
        focusSet.has(c.name.trim().toLowerCase()) || characterMatchesText(c, subjectLower)
    )
    .slice(0, 2);

  if (relevant.length === 0) {
    return { subjectWithTraits: params.subjectAndAction, label: "", names: [] };
  }

  let subjectWithTraits = params.subjectAndAction;
  const labelParts: string[] = [];
  const names: string[] = [];
  const missingPrefixes: string[] = [];

  for (const ch of relevant) {
    const cleanName = ch.name.trim();
    if (!cleanName) continue;
    names.push(cleanName);
    const traits: string[] = [];
    for (const rawTrait of [ch.face, ch.outfit, ch.signatureColors]) {
      const chunks = rawTrait
        .split(/\s*[,;]\s*/)
        .map((part) =>
          cleanPunctuationSpacing(
            params.allowPhotorealistic ? part : stripNonRealisticConflicts(part)
          )
            .replace(/[.]+$/, "")
            .trim()
        )
        .filter(Boolean);
      for (const t of chunks) {
        if (/^(?:none|n\/a|-|consistent .*|signature .*)$/i.test(t)) continue;
        if (
          !isTraitAlreadyCovered(subjectWithTraits, t) &&
          !isTraitAlreadyCovered(traits.join(", "), t)
        ) {
          traits.push(t);
        }
      }
    }
    const conciseTraits = traits.slice(0, 2).join(", ");
    const nameRegex = new RegExp(`\\b${escapeRegExp(cleanName)}\\b`, "i");
    if (nameRegex.test(subjectWithTraits)) {
      if (conciseTraits) {
        subjectWithTraits = subjectWithTraits.replace(
          nameRegex,
          (match) => `${match} (${conciseTraits})`
        );
        labelParts.push(`${cleanName} (${conciseTraits})`);
      } else {
        labelParts.push(cleanName);
      }
    } else {
      const prefix = conciseTraits ? `${cleanName} (${conciseTraits})` : cleanName;
      missingPrefixes.push(prefix);
      labelParts.push(prefix);
    }
  }

  if (missingPrefixes.length > 0) {
    subjectWithTraits = `${missingPrefixes.join(" & ")} — ${subjectWithTraits}`;
  }

  return { subjectWithTraits, label: labelParts.join("; "), names };
}

// ============================================================================
// 1. PROMPT ENGINEER / BUILDER — PADAT, TANPA PENGISI, TERPISAH PER MODALITAS
// ============================================================================

const PROMPT_ENGINEER_ACCEPTED_KEYS = [
  "imagePrompt",
  "image_prompt",
  "prompt",
  "detailedPrompt",
  "finalPrompt",
  "final_image_prompt",
] as const;

function extractBalancedJsonObjects(text: string): string[] {
  const results: string[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let startIdx = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") {
      if (depth === 0) startIdx = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && startIdx >= 0) {
        results.push(text.slice(startIdx, i + 1));
        startIdx = -1;
      }
    }
  }
  return results;
}

function tryParseJsonObjectTolerant(candidate: string): Record<string, unknown> | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  const attempts = [
    trimmed,
    trimmed.replace(/,\s*([}\]])/g, "$1"),
    trimmed.replace(/\r?\n/g, " ").replace(/,\s*([}\]])/g, "$1"),
  ];
  for (const attempt of attempts) {
    try {
      const parsed = JSON.parse(attempt);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Lanjut ke variasi berikutnya
    }
  }
  return null;
}

function pickPromptValueFromObject(obj: unknown, depth = 0): string {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return "";
  const record = obj as Record<string, unknown>;

  for (const key of PROMPT_ENGINEER_ACCEPTED_KEYS) {
    const val = record[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }

  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(record)) {
    lowerMap.set(k.trim().toLowerCase(), v);
  }
  for (const key of PROMPT_ENGINEER_ACCEPTED_KEYS) {
    const val = lowerMap.get(key.toLowerCase());
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }

  if (depth < 2) {
    for (const nestedKey of ["data", "result", "output", "response", "frame"]) {
      const nestedVal = record[nestedKey];
      const extracted = pickPromptValueFromObject(nestedVal, depth + 1);
      if (extracted) return extracted;
    }
    if (Array.isArray(record.frames) && record.frames.length > 0) {
      const extracted = pickPromptValueFromObject(record.frames[0], depth + 1);
      if (extracted) return extracted;
    }
  }

  return "";
}

/**
 * Parser toleran untuk respons Prompt Engineer LLM:
 * 1) Kupas markdown code fence, cari objek JSON di mana pun dalam teks,
 *    terima kunci alternatif (imagePrompt, image_prompt, prompt, detailedPrompt, finalPrompt, final_image_prompt).
 * 2) Jika respons bukan JSON melainkan teks deskriptif panjang (>80 kar) yang memuat kata kunci adegan/karakter,
 *    pakai teks itu langsung sebagai imagePrompt.
 */
export function extractDetailedImagePromptFromLlmResponse(params: {
  rawText: string;
  parsed?: Record<string, unknown> | null;
  sceneKeywords?: string[];
}): { imagePrompt: string; source: "json" | "descriptive-text" | "none" } {
  if (params.parsed) {
    const direct = pickPromptValueFromObject(params.parsed);
    if (direct) {
      return { imagePrompt: direct, source: "json" };
    }
  }

  const raw = (params.rawText || "").trim();
  if (!raw) return { imagePrompt: "", source: "none" };

  const fencedBlocks: string[] = [];
  for (const match of raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    if (match[1]?.trim()) fencedBlocks.push(match[1].trim());
  }

  const strippedFences = raw
    .replace(/```(?:json)?\s*/gi, "")
    .replace(/\s*```/g, "")
    .trim();

  const textCandidates = [...fencedBlocks, strippedFences, raw];

  for (const cand of textCandidates) {
    const directObj = tryParseJsonObjectTolerant(cand);
    if (directObj) {
      const extracted = pickPromptValueFromObject(directObj);
      if (extracted) return { imagePrompt: extracted, source: "json" };
    }
    const jsonBlocks = extractBalancedJsonObjects(cand);
    for (const block of jsonBlocks) {
      const parsedBlock = tryParseJsonObjectTolerant(block);
      if (parsedBlock) {
        const extracted = pickPromptValueFromObject(parsedBlock);
        if (extracted) return { imagePrompt: extracted, source: "json" };
      }
    }
  }

  // Tangani JSON terpotong ringan yang memuat kunci yang diterima
  const partialJsonMatch = strippedFences.match(
    /["'](?:imagePrompt|image_prompt|prompt|detailedPrompt|finalPrompt|final_image_prompt)["']\s*:\s*["']([\s\S]{30,}?)(?:["']\s*(?:[,}]|$)|$)/i
  );
  if (partialJsonMatch?.[1]) {
    const recovered = partialJsonMatch[1]
      .replace(/\\"/g, '"')
      .replace(/\\n/g, " ")
      .replace(/["'}\s]+$/, "")
      .trim();
    if (recovered.length >= 30) {
      return { imagePrompt: recovered, source: "json" };
    }
  }

  // Fallback teks deskriptif non-JSON: jangan buang jawaban deskriptif model hanya karena bukan JSON.
  let plain = strippedFences
    .replace(
      /^(?:(?:here\s+is|berikut(?:\s+adalah)?|ini\s+(?:adalah\s+)?)(?:the\s+|prompt\s+)?(?:final\s+)?(?:detailed\s+)?(?:image\s*)?prompt(?:\s+gambar)?(?:\s+final)?\s*[:\-–]\s*)/i,
      ""
    )
    .trim();
  if (
    (plain.startsWith('"') && plain.endsWith('"')) ||
    (plain.startsWith("'") && plain.endsWith("'"))
  ) {
    plain = plain.slice(1, -1).trim();
  }

  const looksLikeBrokenJsonOnly =
    plain.startsWith("{") && !plain.includes(" ") && plain.length < 120;
  const looksLikeRefusal =
    /^(?:i['’]?m\s+sorry|i\s+cannot|as\s+an\s+ai|maaf,?\s+saya\s+tidak\s+(?:bisa|dapat)|error\s*:)/i.test(
      plain
    );

  if (!looksLikeBrokenJsonOnly && !looksLikeRefusal && plain.length > 80) {
    const plainWords = plain.split(/\s+/).filter(Boolean).length;
    const lowerPlain = plain.toLowerCase();
    const keywords = (params.sceneKeywords ?? [])
      .map((k) => k.trim().toLowerCase())
      .filter((k) => k.length >= 3);
    const matchesKeyword =
      keywords.length === 0 || keywords.some((kw) => lowerPlain.includes(kw));

    if (plainWords >= 12 && matchesKeyword) {
      return { imagePrompt: plain, source: "descriptive-text" };
    }
  }

  return { imagePrompt: "", source: "none" };
}

const SCENE_STOPWORDS = new Set([
  "yang", "dan", "atau", "di", "ke", "dari", "pada", "untuk", "dengan", "ini", "itu", "nya",
  "sedang", "akan", "sudah", "telah", "masih", "lagi", "juga", "sangat", "lebih", "dalam",
  "atas", "bawah", "samping", "depan", "belakang", "tengah", "antara", "menuju", "secara",
  "terlihat", "tampak", "saat", "ketika", "lalu", "kemudian", "sambil", "saja", "ada", "oleh",
  "karena", "agar", "hingga", "sampai", "setelah", "sebelum", "mereka", "kami", "kita", "aku",
  "saya", "kamu", "dia", "satu", "dua", "tiga", "the", "and", "for", "with", "from", "into",
  "onto", "that", "this", "his", "her", "their", "are", "was", "were", "very", "just", "frame",
  "shot", "close", "medium", "wide", "angle", "camera", "view",
]);

const GENERIC_WEAK_VERBS = new Set([
  "datang", "pergi", "mulai", "selesai", "lihat", "melihat", "tampak", "terlihat", "membuat",
  "menjadi", "punya", "memiliki", "berada", "adalah", "lebar", "besar", "kecil",
]);

const GENERIC_NON_BLEED_WORDS = new Set([
  ...SCENE_STOPWORDS,
  ...GENERIC_WEAK_VERBS,
  "masuk", "keluar", "berdiri", "duduk", "jalan", "pelan", "cepat", "lambat", "panjang", "pendek",
  "cahaya", "sinar", "terang", "gelap", "lembut", "hangat", "dingin", "putih", "hitam", "abu",
  "merah", "biru", "hijau", "kuning", "coklat", "cokelat", "pagi", "siang", "sore", "malam",
  "ruang", "ruangan", "tempat", "bagian", "arah", "sisi", "latar", "mata", "ekor", "kaki",
  "tangan", "wajah", "mulut", "hidung", "telinga", "kepala", "tubuh", "badan", "bulu", "rambut",
  "ekspresi", "suasana", "gerakan", "makan", "minum", "baru", "lama",
  "kanan", "kiri", "depan", "belakang", "atas", "bawah", "tengah", "dalam", "luar",
  "sudut", "samping", "dekat", "jauh", "bingkai", "kamera",
]);

const BLEED_CLUSTER_MAP: Record<string, string[]> = {
  kasur: ["sprei", "bantal", "selimut", "ranjang"],
  tidur: ["sprei", "bantal", "selimut", "ranjang", "tertidur", "mengantuk"],
  menguap: ["mengantuk", "kuap"],
};

function normalizeSceneWordVariants(word: string): string[] {
  const clean = word.toLowerCase().trim();
  if (!clean) return [];
  const variants = new Set<string>([clean]);
  if (clean.length > 5 && /(?:nya|ku|mu)$/i.test(clean)) {
    variants.add(clean.replace(/(?:nya|ku|mu)$/i, ""));
  }
  return Array.from(variants);
}

interface ActionCatalogEntry {
  canonical: string;
  triggers: RegExp[];
  acceptedForms: string[];
  isDynamicMotion: boolean;
  dynamicPoseGuidance: string;
  conflictingActions: string[];
  conflictingPhrases: RegExp[];
  backgroundObjectRule: string;
  priority: number;
}

const STATIC_FRAME_CONFLICT_PHRASES: RegExp[] = [
  /\bdi\s+depan\s+(?:mangkuk|piring|pintu|meja|wadah|tempat\s+makan)\b/i,
  /\btepat\s+di\s+depan\s+(?:mangkuk|piring|pintu|meja|wadah)\b/i,
  /\b(?:sambil|sembari)\s+(?:menatap|memandang|melihat|duduk|berdiri)\b/i,
  /\bstanding\s+still\b/i,
  /\bsitting\s+still\b/i,
  /\bin\s+front\s+of\s+(?:the\s+)?(?:bowl|plate|dish)\b/i,
  /\bpose\s+diam\b/i,
  /\bduduk\s+manis\b/i,
  /\bberdiri\s+diam\b/i,
];

const ACTION_CATALOG: ActionCatalogEntry[] = [
  {
    canonical: "melompat",
    triggers: [/\b(?:melompat|lompat|meloncat|loncat|melompati|jumping|jump|leaping|leap)\b/i],
    acceptedForms: [
      "melompat",
      "lompat",
      "meloncat",
      "loncat",
      "melompati",
      "jumping",
      "leaping",
      "terbang ke udara",
    ],
    isDynamicMotion: true,
    dynamicPoseGuidance:
      "SATU MOMEN LOMPATAN DI UDARA: kaki-kaki terangkat lepas dari lantai di tengah lompatan penuh energi, tubuh melengkung dinamis ke atas/depan, ekor mengayun seimbang — momen berada di udara saat melompat.",
    conflictingActions: [
      "duduk",
      "diam",
      "berdiri",
      "jongkok",
      "berjongkok",
      "tidur",
      "tertidur",
      "berbaring",
      "terbaring",
      "menguap",
      "menatap",
      "memandang",
      "menunggu",
      "bersimpuh",
      "sitting",
      "seated",
      "standing",
      "sleeping",
      "staring",
      "gazing",
      "motionless",
      "lying",
    ],
    conflictingPhrases: STATIC_FRAME_CONFLICT_PHRASES,
    backgroundObjectRule:
      "Jika ada objek/aktor lain (mis. pemilik atau ikan), tampilkan sebagai konteks ruang yang memicu lompatan di kejauhan/tepi bingkai tanpa membuat subjek utama duduk atau berdiri diam menatapnya.",
    priority: 100,
  },
  {
    canonical: "berlari",
    triggers: [/\b(?:berlari|lari|berlarian|mengejar|kejar|menerjang|running|run|sprinting|chasing)\b/i],
    acceptedForms: [
      "berlari",
      "lari",
      "berlarian",
      "mengejar",
      "menerjang",
      "running",
      "sprinting",
      "chasing",
    ],
    isDynamicMotion: true,
    dynamicPoseGuidance:
      "SATU MOMEN LARI CEPAT: kaki terentang lebar dalam langkah lari cepat, satu atau lebih kaki terangkat dari lantai/tanah, tubuh condong maju penuh momentum.",
    conflictingActions: [
      "duduk",
      "diam",
      "berdiri",
      "jongkok",
      "berjongkok",
      "tidur",
      "tertidur",
      "berbaring",
      "terbaring",
      "menguap",
      "menatap",
      "memandang",
      "menunggu",
      "bersimpuh",
      "sitting",
      "seated",
      "standing",
      "sleeping",
      "staring",
      "gazing",
      "motionless",
      "lying",
    ],
    conflictingPhrases: STATIC_FRAME_CONFLICT_PHRASES,
    backgroundObjectRule:
      "Objek sekunder/tujuan hanya boleh terlihat sebagai bagian latar di kejauhan, tidak berada tepat di depan hidung subjek atau membuat subjek berhenti menatap.",
    priority: 95,
  },
  {
    canonical: "berjalan",
    triggers: [
      /\b(?:berjalan|melangkah|menelusuri|menyusuri|berkeliling|walking|stepping|strolling)\b/i,
      /(?<!\b(?:di|ke|dari|pinggir|tepi)\s)\bjalan\b/i,
    ],
    acceptedForms: [
      "berjalan",
      "melangkah",
      "menelusuri",
      "menyusuri",
      "berkeliling",
      "walking",
      "stepping",
      "strolling",
    ],
    isDynamicMotion: true,
    dynamicPoseGuidance:
      "SATU MOMEN BERJALAN AKTIF: perkuat aksi berjalan di seluruh prompt — kaki-kaki sedang melangkah nyata dengan satu kaki terangkat di tengah langkah, kaki lainnya mendorong lantai, tubuh condong bergerak maju, posisi jelas di tengah perjalanan.",
    conflictingActions: [
      "duduk",
      "diam",
      "berdiri",
      "jongkok",
      "berjongkok",
      "tidur",
      "tertidur",
      "berbaring",
      "terbaring",
      "menguap",
      "menatap",
      "memandang",
      "menunggu",
      "bersimpuh",
      "sitting",
      "seated",
      "standing",
      "sleeping",
      "staring",
      "gazing",
      "motionless",
      "lying",
    ],
    conflictingPhrases: STATIC_FRAME_CONFLICT_PHRASES,
    backgroundObjectRule:
      "Objek sekunder (seperti mangkuk kosong) HANYA boleh disebut sebagai latar jauh di kejauhan (contoh: 'mangkuk kosong terlihat di lantai dapur di kejauhan'), BUKAN objek yang berada di depan karakter atau dipandangi.",
    priority: 90,
  },
  {
    canonical: "terbang",
    triggers: [/\b(?:terbang|melayang|flying|soaring|gliding)\b/i],
    acceptedForms: ["terbang", "melayang", "flying", "soaring", "gliding"],
    isDynamicMotion: true,
    dynamicPoseGuidance:
      "SATU MOMEN TERBANG DI UDARA: tubuh melayang tinggi lepas dari permukaan tanah, sayap/anggota gerak terentang aktif di udara.",
    conflictingActions: [
      "duduk",
      "diam",
      "berdiri",
      "tidur",
      "tertidur",
      "berbaring",
      "sitting",
      "standing",
      "sleeping",
    ],
    conflictingPhrases: STATIC_FRAME_CONFLICT_PHRASES,
    backgroundObjectRule: "Objek lain tampil sebagai latar di kejauhan di bawah/sekitar jalur terbang.",
    priority: 90,
  },
  {
    canonical: "berenang",
    triggers: [/\b(?:berenang|menyelam|swimming|diving)\b/i],
    acceptedForms: ["berenang", "menyelam", "swimming", "diving"],
    isDynamicMotion: true,
    dynamicPoseGuidance:
      "SATU MOMEN BERENANG AKTIF: tubuh meluncur di dalam air dengan gerakan dayungan kaki/sirip yang nyata.",
    conflictingActions: [
      "duduk",
      "diam",
      "berdiri",
      "tidur",
      "tertidur",
      "berbaring",
      "sitting",
      "standing",
      "sleeping",
    ],
    conflictingPhrases: STATIC_FRAME_CONFLICT_PHRASES,
    backgroundObjectRule: "Objek lain tampil sebagai bagian lingkungan air di kejauhan.",
    priority: 90,
  },
  {
    canonical: "menguap",
    triggers: [/\b(?:menguap|yawning|yawn)\b/i],
    acceptedForms: ["menguap", "bangun", "terbangun", "menggeliat", "yawning", "waking"],
    isDynamicMotion: true,
    dynamicPoseGuidance:
      "SATU MOMEN BANGUN & MENGUAP: mulut terbuka lebar menguap, mata setengah terpejam mengantuk di atas alas tidur.",
    conflictingActions: [
      "berjalan",
      "berlari",
      "melompat",
      "berdiri",
      "jongkok",
      "menatap",
      "memandang",
      "walking",
      "running",
      "jumping",
      "standing",
      "staring",
    ],
    conflictingPhrases: STATIC_FRAME_CONFLICT_PHRASES,
    backgroundObjectRule: "Pertahankan suasana tempat tidur/istirahat tanpa properti dapur atau aksi luar kamar.",
    priority: 86,
  },
  {
    canonical: "bangun",
    triggers: [/\b(?:bangun|terbangun|waking|woke)\b/i],
    acceptedForms: ["bangun", "terbangun", "menguap", "menggeliat", "waking", "yawning"],
    isDynamicMotion: true,
    dynamicPoseGuidance:
      "SATU MOMEN TERBANGUN: tubuh menggeliat bangun dari alas tidur dengan gerakan mata terbuka perlahan.",
    conflictingActions: [
      "berjalan",
      "berlari",
      "melompat",
      "berdiri",
      "jongkok",
      "menatap",
      "memandang",
      "walking",
      "running",
      "jumping",
      "standing",
      "staring",
    ],
    conflictingPhrases: STATIC_FRAME_CONFLICT_PHRASES,
    backgroundObjectRule: "Pertahankan suasana tempat bangun tanpa berpindah ke aksi lokasi lain.",
    priority: 85,
  },
  {
    canonical: "bermain",
    triggers: [/\b(?:bermain|menerkam|menangkap|playing|pouncing|catching)\b/i],
    acceptedForms: ["bermain", "menerkam", "menangkap", "playing", "pouncing", "catching"],
    isDynamicMotion: true,
    dynamicPoseGuidance:
      "SATU MOMEN BERMAIN AKTIF: pose dinamis tangan/cakar terulur atau tubuh condong beraksi dengan energi ceria.",
    conflictingActions: [
      "diam",
      "tidur",
      "tertidur",
      "berbaring",
      "menguap",
      "sleeping",
      "yawning",
      "motionless",
    ],
    conflictingPhrases: STATIC_FRAME_CONFLICT_PHRASES,
    backgroundObjectRule: "Fokuskan interaksi dengan objek mainan/pemicu bermain tanpa pose diam pasif.",
    priority: 82,
  },
  {
    canonical: "makan",
    triggers: [/\b(?:makan|memakan|minum|meminum|menyantap|menggigit|menjilat|eating|drinking)\b/i],
    acceptedForms: [
      "makan",
      "memakan",
      "minum",
      "meminum",
      "menyantap",
      "menggigit",
      "menjilat",
      "eating",
      "drinking",
    ],
    isDynamicMotion: false,
    dynamicPoseGuidance: "SATU MOMEN MAKAN/MINUM: fokus pada aksi mulut/tangan menikmati makanan atau minuman.",
    conflictingActions: [
      "tidur",
      "tertidur",
      "menguap",
      "berlari",
      "melompat",
      "berjalan",
      "sleeping",
      "yawning",
      "running",
      "jumping",
      "walking",
    ],
    conflictingPhrases: [],
    backgroundObjectRule: "Makanan/minuman terlibat langsung dalam aksi makan/minum di satu momen ini.",
    priority: 70,
  },
  {
    canonical: "menangis",
    triggers: [/\b(?:menangis|terseduh|tersedu|crying|weeping)\b/i],
    acceptedForms: ["menangis", "tersedu", "crying", "weeping"],
    isDynamicMotion: false,
    dynamicPoseGuidance: "SATU MOMEN MENANGIS: fokus pada ekspresi emosional dan air mata.",
    conflictingActions: ["tidur", "tertidur", "berlari", "melompat", "tertawa", "sleeping", "running", "jumping"],
    conflictingPhrases: [],
    backgroundObjectRule: "Latar mendukung suasana emosional tanpa mencampur aksi berpindah tempat.",
    priority: 65,
  },
  {
    canonical: "tersenyum",
    triggers: [/\b(?:tersenyum|tertawa|smiling|laughing)\b/i],
    acceptedForms: ["tersenyum", "tertawa", "smiling", "laughing"],
    isDynamicMotion: false,
    dynamicPoseGuidance: "SATU MOMEN TERSENYUM/TERTAWA: fokus pada ekspresi gembira di wajah.",
    conflictingActions: ["tidur", "tertidur", "menangis", "menguap", "sleeping", "crying", "yawning"],
    conflictingPhrases: [],
    backgroundObjectRule: "Pertahankan satu momen ekspresi ceria tanpa mencampur aksi lain.",
    priority: 60,
  },
  {
    canonical: "duduk",
    triggers: [/\b(?:duduk|bersantai|jongkok|berjongkok|sitting|seated)\b/i],
    acceptedForms: ["duduk", "bersantai", "jongkok", "berjongkok", "sitting", "seated"],
    isDynamicMotion: false,
    dynamicPoseGuidance: "SATU MOMEN DUDUK: tubuh bertumpu tenang pada posisi duduk yang jelas.",
    conflictingActions: [
      "berjalan",
      "berlari",
      "melompat",
      "tidur",
      "tertidur",
      "berbaring",
      "walking",
      "running",
      "jumping",
      "sleeping",
    ],
    conflictingPhrases: [],
    backgroundObjectRule: "Objek sekitar menjadi konteks tempat duduk tanpa aksi berpindah tempat.",
    priority: 40,
  },
  {
    canonical: "berdiri",
    triggers: [/\b(?:berdiri|standing)\b/i],
    acceptedForms: ["berdiri", "standing"],
    isDynamicMotion: false,
    dynamicPoseGuidance: "SATU MOMEN BERDIRI: keempat/kedua kaki menapak stabil dalam posisi berdiri tegak.",
    conflictingActions: [
      "duduk",
      "berjalan",
      "berlari",
      "melompat",
      "tidur",
      "tertidur",
      "berbaring",
      "sitting",
      "walking",
      "running",
      "jumping",
      "sleeping",
    ],
    conflictingPhrases: [],
    backgroundObjectRule: "Pertahankan satu momen berdiri tanpa gerakan melangkah atau duduk.",
    priority: 35,
  },
  {
    canonical: "tidur",
    triggers: [/\b(?:tidur|tertidur|berbaring|terbaring|sleeping|lying)\b/i],
    acceptedForms: ["tidur", "tertidur", "berbaring", "terbaring", "sleeping", "lying"],
    isDynamicMotion: false,
    dynamicPoseGuidance: "SATU MOMEN TIDUR: mata terpejam tenang, tubuh berbaring rileks.",
    conflictingActions: [
      "berjalan",
      "berlari",
      "melompat",
      "berdiri",
      "duduk",
      "bangun",
      "walking",
      "running",
      "jumping",
      "standing",
      "sitting",
      "waking",
    ],
    conflictingPhrases: [],
    backgroundObjectRule: "Pertahankan suasana tidur tenang tanpa aksi bergerak.",
    priority: 30,
  },
  {
    canonical: "menatap",
    triggers: [/\b(?:menatap|memandang|memerhatikan|mengintip|staring|gazing|watching)\b/i],
    acceptedForms: ["menatap", "memandang", "memerhatikan", "mengintip", "staring", "gazing", "watching"],
    isDynamicMotion: false,
    dynamicPoseGuidance: "SATU MOMEN MENATAP: fokus penuh pada arah pandangan dan ekspresi mata.",
    conflictingActions: [
      "berjalan",
      "berlari",
      "melompat",
      "tidur",
      "tertidur",
      "menguap",
      "walking",
      "running",
      "jumping",
      "sleeping",
      "yawning",
    ],
    conflictingPhrases: [],
    backgroundObjectRule: "Objek yang ditatap berada dalam garis pandang alami.",
    priority: 20,
  },
];

const ALL_TRACKED_ACTION_VERBS = new Set<string>(
  ACTION_CATALOG.flatMap((entry) => [
    entry.canonical,
    ...entry.acceptedForms.filter((f) => !f.includes(" ")),
    ...entry.conflictingActions.filter((f) => !f.includes(" ")),
  ])
);

function stripActionPlaceholder(text: string): string {
  return cleanPunctuationSpacing(text.replace(/\bmelakukan\s+aksi\s+utama\s+adegan\s*/gi, " "));
}

function splitRelativeYangClauses(text: string): { outside: string; inside: string } {
  const insideParts: string[] = [];
  const outside = text.replace(/\byang\b[^,.;!?–—]*/gi, (m) => {
    insideParts.push(m);
    return " ";
  });
  return { outside, inside: insideParts.join(" ") };
}

function findActionMatches(
  text: string
): Array<{ entry: ActionCatalogEntry; pos: number; matchedWord: string }> {
  const matches: Array<{ entry: ActionCatalogEntry; pos: number; matchedWord: string }> = [];
  for (const entry of ACTION_CATALOG) {
    let bestPos = Number.POSITIVE_INFINITY;
    let bestWord = entry.canonical;
    for (const re of entry.triggers) {
      const m = text.match(re);
      if (m && typeof m.index === "number" && m.index < bestPos) {
        bestPos = m.index;
        bestWord = m[0].toLowerCase();
      }
    }
    if (bestPos < Number.POSITIVE_INFINITY) {
      matches.push({ entry, pos: bestPos, matchedWord: bestWord });
    }
  }
  return matches;
}

function expandActionFamily(word: string): string[] {
  const lower = word.toLowerCase();
  const out = new Set<string>([lower]);
  for (const entry of ACTION_CATALOG) {
    if (
      entry.canonical === lower ||
      entry.acceptedForms.some((f) => f.toLowerCase() === lower) ||
      entry.triggers.some((re) => re.test(lower))
    ) {
      out.add(entry.canonical);
      for (const f of entry.acceptedForms) out.add(f.toLowerCase());
    }
  }
  return Array.from(out);
}

export function extractPrimarySceneAction(scenePrompt: string): PrimarySceneAction | null {
  const clean = scenePrompt.trim();
  if (!clean) return null;

  const { outside, inside } = splitRelativeYangClauses(clean);
  const outsideMatches = findActionMatches(outside);
  const matches = outsideMatches.length > 0 ? outsideMatches : findActionMatches(clean);

  if (matches.length === 0) return null;

  matches.sort((a, b) => {
    if (b.entry.priority !== a.entry.priority) return b.entry.priority - a.entry.priority;
    return a.pos - b.pos;
  });

  const winnerMatch = matches[0];
  const winner = winnerMatch.entry;
  const lowerScene = clean.toLowerCase();
  // Saat adegan adalah "bangun tidur ... menguap" (atau "bangun ... menguap"), jangan larang kata "tidur"
  // bila berasal dari frasa idiomatik "bangun tidur", tetapi tetap larang aksi berpindah/duduk/menatap.
  const hasBangunMenguap =
    (winner.canonical === "menguap" || winner.canonical === "bangun") &&
    /\bbangun\b/i.test(lowerScene);

  // Never forbid verbs that the scene text itself attributes to another subject
  // (e.g., verbs inside a "yang ..." relative clause or a separate subordinate clause with its own subject).
  const allowedByOtherSubject = new Set<string>();
  const clauses = clean
    .split(/\s*(?:\byang\b|\bsementara\b|\bsedangkan\b|\bketika\b|\bsaat\b|[,;–—])\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const winnerWordRe = new RegExp(`\\b${escapeRegExp(winnerMatch.matchedWord)}\\b`, "i");
  const winnerClauseIdx = clauses.findIndex((c) => winnerWordRe.test(c));
  const winnerClauseTokens =
    winnerClauseIdx >= 0
      ? new Set(
          clauses[winnerClauseIdx]
            .toLowerCase()
            .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
            .split(/\s+/)
            .filter((t) => t.length >= 3)
        )
      : new Set<string>();

  for (const conflictWord of winner.conflictingActions) {
    const conflictRe = new RegExp(`\\b${escapeRegExp(conflictWord)}\\b`, "i");
    if (inside && conflictRe.test(inside)) {
      for (const fam of expandActionFamily(conflictWord)) allowedByOtherSubject.add(fam);
      continue;
    }
    if (conflictRe.test(clean) && clauses.length > 1) {
      const otherClauseIdx = clauses.findIndex(
        (c, idx) => idx !== winnerClauseIdx && conflictRe.test(c)
      );
      if (otherClauseIdx >= 0) {
        const beforeVerb = clauses[otherClauseIdx].split(conflictRe)[0] || "";
        const subjectTokens = beforeVerb
          .toLowerCase()
          .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
          .split(/\s+/)
          .filter((t) => t.length >= 3);
        const hasDifferentSubject = subjectTokens.some((t) => !winnerClauseTokens.has(t));
        if (hasDifferentSubject) {
          for (const fam of expandActionFamily(conflictWord)) allowedByOtherSubject.add(fam);
        }
      }
    }
  }

  const filteredConflicts = winner.conflictingActions.filter((w) => {
    const lw = w.toLowerCase();
    if (hasBangunMenguap && (lw === "tidur" || lw === "tertidur")) return false;
    if (allowedByOtherSubject.has(lw)) return false;
    return true;
  });

  return {
    canonical: winner.canonical,
    acceptedForms: winner.acceptedForms,
    isDynamicMotion: winner.isDynamicMotion,
    dynamicPoseGuidance: winner.dynamicPoseGuidance,
    conflictingActions: filteredConflicts,
    conflictingPhrases: winner.conflictingPhrases,
    backgroundObjectRule: winner.backgroundObjectRule,
    priority: winner.priority,
  };
}

/**
 * Ambil kata-kata pembeda dari teks adegan frame ini (aksi, objek, emosi, aktor, lokasi)
 * sambil menyaring kata henti, ciri karakter yang selalu berulang di semua frame,
 * serta kata aksi sekunder yang justru bertentangan dengan aksi tunggal utama (mis. "menatap" saat adegan "berjalan").
 */
export function extractDistinctiveSceneKeywords(params: {
  scenePrompt: string;
  bible?: AgentStoryBible;
}): string[] {
  const charTokens = new Set<string>();
  for (const ch of params.bible?.characters ?? []) {
    const combined = `${ch.name} ${ch.face} ${ch.hair} ${ch.age} ${ch.outfit} ${ch.signatureColors}`;
    for (const tok of combined
      .toLowerCase()
      .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
      .split(/\s+/)) {
      if (tok.length >= 3) charTokens.add(tok);
    }
  }
  // Spesies/kata karakter umum yang muncul di semua frame
  for (const genericActor of ["kucing", "cat", "anak", "tokoh", "karakter"]) {
    charTokens.add(genericActor);
  }

  const primaryAction = extractPrimarySceneAction(params.scenePrompt);
  const conflictingConflictTokens = new Set<string>(
    (primaryAction?.conflictingActions ?? []).flatMap((w) => normalizeSceneWordVariants(w))
  );

  const allTokens = params.scenePrompt
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(
      (w) =>
        w.length >= 3 &&
        !SCENE_STOPWORDS.has(w) &&
        !normalizeSceneWordVariants(w).some((v) => conflictingConflictTokens.has(v))
    );

  const distinctive = Array.from(
    new Set(allTokens.filter((w) => !charTokens.has(w)))
  );
  if (distinctive.length > 0) return distinctive;
  return Array.from(new Set(allTokens));
}

export function validateSceneFidelity(params: {
  generatedPrompt: string;
  scenePrompt: string;
  narration?: string;
  location?: string;
  bible?: AgentStoryBible;
  otherFrameScenes?: string[];
}): {
  ok: boolean;
  distinctiveKeywords: string[];
  matchedKeywords: string[];
  bleedWordsFound: string[];
  primaryAction?: PrimarySceneAction | null;
  firstVerbOk?: boolean;
  conflictingActionsFound?: string[];
  reason?: string;
} {
  const trimmedGen = params.generatedPrompt.trim();
  const lowerGen = trimmedGen.toLowerCase();
  const primaryAction = extractPrimarySceneAction(params.scenePrompt);
  const distinctiveKeywords = extractDistinctiveSceneKeywords({
    scenePrompt: params.scenePrompt,
    bible: params.bible,
  });

  // (a) Verifikasi kata kerja aksi utama berada di PALING DEPAN setelah subjek/karakter
  let firstVerbOk = true;
  let firstVerbReason = "";
  if (primaryAction) {
    const startsWithFrameLabel = /^frame\s*\d+\s*[:.\-–]/i.test(trimmedGen);
    const startsWithCameraShot =
      /^(?:wide|medium|close[- ]?up|extreme|over[- ]the[- ]shoulder|low[- ]angle|high[- ]angle|bird['’]?s[- ]eye|establishing|macro|pov)\b/i.test(
        trimmedGen
      );
    const startsWithLocationPrep =
      /^(?:di|dalam|pada|at|in|inside|outside|interior|exterior)\s+/i.test(trimmedGen);
    const cleanLoc = (params.location || "").trim();
    const startsWithLocationName = Boolean(
      cleanLoc &&
        new RegExp(
          `^${escapeRegExp(cleanLoc)}(?:\\s*[:,.\\-–]|\\s+(?:yang|dengan|terlihat|tampak|di))`,
          "i"
        ).test(trimmedGen)
    );

    if (startsWithFrameLabel) {
      firstVerbOk = false;
      firstVerbReason = `Prompt tidak boleh diawali label "Frame X:" — harus langsung dimulai dengan subjek + kata kerja aksi utama "${primaryAction.canonical}"`;
    } else if (startsWithCameraShot) {
      firstVerbOk = false;
      firstVerbReason = `Prompt tidak boleh diawali sudut kamera — harus langsung dimulai dengan subjek + kata kerja aksi utama "${primaryAction.canonical}"`;
    } else if (startsWithLocationPrep || startsWithLocationName) {
      firstVerbOk = false;
      firstVerbReason = `Prompt tidak boleh diawali deskripsi lokasi — harus langsung dimulai dengan subjek + kata kerja aksi utama "${primaryAction.canonical}"`;
    } else {
      const promptWords = lowerGen
        .replace(/[^a-z0-9\u00c0-\u024f\s-]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
      const acceptedSet = new Set(primaryAction.acceptedForms.map((f) => f.toLowerCase()));
      let primaryIdx = -1;
      for (let i = 0; i < promptWords.length; i++) {
        if (acceptedSet.has(promptWords[i])) {
          primaryIdx = i;
          break;
        }
      }
      if (primaryIdx === -1) {
        firstVerbOk = false;
        firstVerbReason = `Kata kerja aksi utama "${primaryAction.canonical}" tidak ditemukan di prompt`;
      } else if (primaryIdx > 7) {
        firstVerbOk = false;
        firstVerbReason = `Kata kerja aksi utama "${primaryAction.canonical}" terlambat muncul (kata ke-${primaryIdx + 1}); wajib langsung di depan setelah nama karakter/subjek`;
      } else {
        const conflictingSet = new Set(
          primaryAction.conflictingActions.map((c) => c.toLowerCase())
        );
        const earlierOtherVerb = promptWords.slice(0, primaryIdx).find((w) => {
          if (acceptedSet.has(w)) return false;
          return conflictingSet.has(w) || ALL_TRACKED_ACTION_VERBS.has(w);
        });
        if (earlierOtherVerb) {
          firstVerbOk = false;
          firstVerbReason = `Ada kata kerja/pose lain ("${earlierOtherVerb}") sebelum aksi utama "${primaryAction.canonical}"`;
        }
      }
    }
  }

  // (b) Verifikasi TIDAK ADA kata kerja/pose konflik di seluruh prompt
  const conflictingFoundSet = new Set<string>();
  if (primaryAction) {
    for (const conflictWord of primaryAction.conflictingActions) {
      const re = new RegExp(`\\b${escapeRegExp(conflictWord)}\\b`, "i");
      if (re.test(lowerGen)) {
        conflictingFoundSet.add(conflictWord);
      }
    }
    for (const phraseRe of primaryAction.conflictingPhrases) {
      const m = trimmedGen.match(phraseRe);
      if (m?.[0]) {
        conflictingFoundSet.add(m[0].toLowerCase());
      }
    }
  }
  const conflictingActionsFound = Array.from(conflictingFoundSet);

  const matchedKeywords = distinctiveKeywords.filter((kw) =>
    normalizeSceneWordVariants(kw).some((variant) =>
      new RegExp(`\\b${escapeRegExp(variant)}\\b`, "i").test(lowerGen)
    )
  );

  const hasStrongMatch = matchedKeywords.some((w) => !GENERIC_WEAK_VERBS.has(w));
  const missingSceneMatch =
    distinctiveKeywords.length > 0 &&
    (matchedKeywords.length === 0 || (distinctiveKeywords.length >= 3 && !hasStrongMatch));

  // Kumpulkan kata konkret dari adegan frame lain yang TIDAK ada di frame ini
  const currentContextLower = `${params.scenePrompt} ${params.narration || ""} ${params.location || ""}`
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ");
  const currentWordSet = new Set(
    currentContextLower
      .split(/\s+/)
      .flatMap((w) => normalizeSceneWordVariants(w))
      .filter((w) => w.length >= 3)
  );
  for (const kw of distinctiveKeywords) {
    for (const v of normalizeSceneWordVariants(kw)) currentWordSet.add(v);
  }

  const charIdentitySet = new Set<string>(["kucing", "cat", "muda"]);
  for (const ch of params.bible?.characters ?? []) {
    const combined = `${ch.name} ${ch.face} ${ch.hair} ${ch.age} ${ch.outfit} ${ch.signatureColors}`;
    for (const tok of combined
      .toLowerCase()
      .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
      .split(/\s+/)) {
      if (tok.length >= 3) charIdentitySet.add(tok);
    }
  }

  const forbiddenBleedCandidates = new Set<string>();
  for (const otherScene of params.otherFrameScenes ?? []) {
    const otherTokens = otherScene
      .toLowerCase()
      .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    for (const tok of otherTokens) {
      if (GENERIC_NON_BLEED_WORDS.has(tok) || charIdentitySet.has(tok)) continue;
      if (normalizeSceneWordVariants(tok).some((v) => currentWordSet.has(v))) continue;
      forbiddenBleedCandidates.add(tok);
      const cluster = BLEED_CLUSTER_MAP[tok];
      if (cluster) {
        for (const extra of cluster) {
          if (!currentWordSet.has(extra) && !charIdentitySet.has(extra)) {
            forbiddenBleedCandidates.add(extra);
          }
        }
      }
    }
  }

  const bleedWordsFound = Array.from(forbiddenBleedCandidates).filter((bw) =>
    new RegExp(`\\b${escapeRegExp(bw)}\\b`, "i").test(lowerGen)
  );

  if (!firstVerbOk) {
    return {
      ok: false,
      distinctiveKeywords,
      matchedKeywords,
      bleedWordsFound,
      primaryAction,
      firstVerbOk: false,
      conflictingActionsFound,
      reason: firstVerbReason,
    };
  }
  if (conflictingActionsFound.length > 0) {
    return {
      ok: false,
      distinctiveKeywords,
      matchedKeywords,
      bleedWordsFound,
      primaryAction,
      firstVerbOk: true,
      conflictingActionsFound,
      reason: `Prompt mencampur aksi/pose konflik (${conflictingActionsFound.join(", ")}) yang bertentangan dengan aksi utama "${primaryAction?.canonical ?? "adegan"}"`,
    };
  }
  if (missingSceneMatch) {
    return {
      ok: false,
      distinctiveKeywords,
      matchedKeywords,
      bleedWordsFound,
      primaryAction,
      firstVerbOk: true,
      conflictingActionsFound: [],
      reason: `Prompt tidak menyebut satu pun kata pembeda adegan frame ini (${distinctiveKeywords.join(", ")})`,
    };
  }
  if (bleedWordsFound.length > 0) {
    return {
      ok: false,
      distinctiveKeywords,
      matchedKeywords,
      bleedWordsFound,
      primaryAction,
      firstVerbOk: true,
      conflictingActionsFound: [],
      reason: `Prompt mencampur adegan/properti frame lain (${bleedWordsFound.join(", ")})`,
    };
  }

  return {
    ok: true,
    distinctiveKeywords,
    matchedKeywords,
    bleedWordsFound: [],
    primaryAction,
    firstVerbOk: true,
    conflictingActionsFound: [],
  };
}

export const PromptEngineerAgent = {
  /**
   * Panggil LLM khusus agen Prompt Engineer (agentId: "prompt_engineer") untuk
   * menulis prompt gambar final yang detail dan visual untuk SATU frame
   * (komposisi, ekspresi karakter, detail latar, warna/palet, pencahayaan, kamera)
   * — bukan template tempelan.
   */
  async composeDetailedImagePrompt(params: {
    frameIndex: number;
    totalFrames: number;
    scenePrompt: string;
    narration?: string;
    location: string;
    lighting: string;
    cameraAngle: string;
    tempo: AgentTempo;
    continuityNote?: string;
    styleName: string;
    styleSentence: string;
    presetName: string;
    presetDescription: string;
    presetRule: string;
    aspectRatio: string;
    visualDirection?: string;
    bible: AgentStoryBible;
    relevantCharacterNames: string[];
    prevFrameVisualSummary?: string;
    otherFrameScenes?: string[];
    language: string;
    allowPhotorealistic: boolean;
    signal?: AbortSignal;
    onFallbackModelUsed?: (info: { modelUsed: string }) => void;
  }): Promise<{ imagePrompt: string; callsUsed: number }> {
    const activeLang = normalizeLanguageOption(params.language || "Indonesian");
    const langLabel =
      activeLang === "Auto-detect"
        ? "ikuti bahasa adegan cerita pengguna"
        : activeLang;

    const relevantSet = new Set(
      params.relevantCharacterNames.map((n) => n.trim().toLowerCase()).filter(Boolean)
    );
    const chosenChars =
      params.bible.characters.filter((c) => relevantSet.has(c.name.trim().toLowerCase()));
    const charsForPrompt =
      chosenChars.length > 0
        ? chosenChars
        : params.bible.characters.length === 1
        ? [params.bible.characters[0]]
        : [];

    const safePermanentFace = (faceVal: string): string => {
      const cleaned = cleanPunctuationSpacing(faceVal).replace(/[.]+$/, "").trim();
      if (!cleaned || isExpressionOnlyFaceTrait(cleaned)) return "";
      return cleaned
        .split(/\s*[,;]\s*/)
        .map((p) => p.trim())
        .filter((p) => p && !isExpressionOnlyFaceTrait(p))
        .join(", ");
    };

    const charLines = charsForPrompt.length
      ? charsForPrompt
          .map(
            (c) =>
              `- Nama: ${c.name} | Warna ciri khas (WAJIB PERSIS): ${c.signatureColors || "-"} | Usia: ${c.age || "-"} | Wajah: ${safePermanentFace(c.face || "") || "-"} | Rambut/Bulu: ${c.hair || "-"} | Pakaian: ${c.outfit || "-"}`
          )
          .join("\n")
      : "- Tidak ada karakter khusus; fokus pada subjek & objek adegan.";

    const cleanSceneQuote = params.scenePrompt.trim();
    const cleanSceneLower = cleanSceneQuote.toLowerCase();
    const primaryAction = extractPrimarySceneAction(cleanSceneQuote);
    const orderedLeadChars = charsForPrompt
      .map((c, idx) => ({
        char: c,
        idx,
        pos: findCharacterFirstMatchIndex(c, cleanSceneLower),
      }))
      .sort((a, b) => {
        if (a.pos !== b.pos) return a.pos - b.pos;
        return a.idx - b.idx;
      });
    const subjectLeadName = orderedLeadChars[0]?.char.name?.trim() || "Subjek utama";
    const actionOpenerExample = primaryAction ? `${subjectLeadName} ${primaryAction.canonical}` : "";
    const openerInstruction = actionOpenerExample
      ? `contoh persis pembuka: "${actionOpenerExample} ..."`
      : `langsung tulis "${subjectLeadName}" diikuti langsung kata kerja aksi nyata dari adegan "${cleanSceneQuote}" (JANGAN pakai frasa placeholder apa pun)`;
    const forbiddenConflictPreview = primaryAction
      ? primaryAction.conflictingActions.slice(0, 12).join(", ")
      : "";

    const distinctiveKeywords = extractDistinctiveSceneKeywords({
      scenePrompt: cleanSceneQuote,
      bible: params.bible,
    });
    const otherScenesClean = (params.otherFrameScenes ?? [])
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== cleanSceneQuote.toLowerCase());

    const singleMomentActionRules = primaryAction
      ? `ATURAN SATU MOMEN, SATU AKSI (WAJIB KERAS — JANGAN DILANGGAR):
- KATA KERJA AKSI UTAMA WAJIB DI PALING DEPAN: Kata pertama–kedua prompt HARUS langsung menyebut karakter/subjek diikuti kata kerja aksi utama adegan (${openerInstruction}). DILARANG keras membuka prompt dengan label "Frame ${params.frameIndex + 1}:", deskripsi lokasi terlebih dahulu ("${params.location}.", "Di ${params.location}..."), atau jenis shot kamera terlebih dahulu ("${params.cameraAngle}...", "Medium shot...", "Close-up...").
- SATU MOMEN SAJA (DILARANG AKSI KEDUA): Frame ini menggambarkan HANYA satu momen aksi utama "${primaryAction.canonical}". ${primaryAction.dynamicPoseGuidance}
- DILARANG KATA/POSE KONFLIK (TERMASUK DALAM KALIMAT NEGATIF): Jangan menulis kata kerja atau pose yang bertentangan dengan "${primaryAction.canonical}" seperti: ${forbiddenConflictPreview}, atau frasa "di depan mangkuk/piring/pintu". JANGAN tulis kata-kata terlarang itu meskipun dalam bentuk sangkalan seperti "bukan duduk" atau "tidak diam" (karena model gambar tetap menggambar kata yang tertulis!).
- OBJEK SEKUNDER HANYA DI LATAR JAUH: ${primaryAction.backgroundObjectRule}`
      : `ATURAN SATU MOMEN, SATU AKSI:
- Langsung buka kalimat pertama dengan ${openerInstruction}, tanpa awalan "Frame ${params.frameIndex + 1}:", nama lokasi dulu, atau jenis shot dulu.
- Fokus pada SATU momen aksi utama saja tanpa mencampur dua pose yang bertentangan.`;

    const systemInstruction = `Kamu adalah Prompt Engineer AI profesional untuk Storyboard visual.
Tugasmu: HANYA merender ADEGAN DETAIL FRAME INI apa adanya ke bentuk SATU prompt gambar final yang detail, visual, dan sinematik-spesifik untuk 1 frame saja (sekitar 60–115 kata dalam 3–5 kalimat deskriptif). BUKAN ringkasan satu kalimat dan BUKAN tempelan template label.

ADEGAN DETAIL EKSKLUSIF FRAME INI (SATU-SATUNYA SUMBER AKSI, POSE, TOKOH, EMOSI & FAKTA):
"${cleanSceneQuote}"
${params.narration?.trim() ? `Narasi & emosi frame ini: "${params.narration.trim()}"` : ""}

${singleMomentActionRules}

ATURAN RENDER KETAT (DILARANG MENAMBAH FAKTA/AKSI BARU):
- HANYA render isi adegan detail di atas dan ciri fisik di Buku Karakter ke bahasa visual (komposisi kamera, palet warna, pencahayaan, dan rasa gaya visual).
- DILARANG KERAS menambah aksi baru, pose tambahan, tokoh baru, objek cerita baru, atau fakta cerita yang TIDAK ada di adegan detail frame ini (dan jangan pernah menyalin aksi/properti/emosi dari frame lain).
- WAJIB menyebut kata kunci pembeda dari adegan ini secara nyata: ${distinctiveKeywords.join(", ") || cleanSceneQuote}.

WAJIB mencakup ke-6 unsur berikut secara menyatu dan konkret:
1. Pembuka Aksi Utama, Karakter & Pose: WAJIB buka kalimat pertama langsung dengan ${openerInstruction} (TANPA awalan "Frame X:", tanpa nama lokasi dulu, tanpa label kamera dulu!). Render pose & gerak tubuh/kaki/tangan/ekor persis seperti yang tertulis pada adegan detail (tanpa menambah aksi kedua), ekspresi wajah sesuai emosi frame ini, serta sebutkan NAMA dan KATA CIRI FISIK KARAKTER PERSIS seperti di Buku Karakter (contoh: jika ciri menyebut warna "oren", WAJIB tulis kata "oren" persis — DILARANG menggantinya dengan "jingga", "oranye", "cokelat", atau menghilangkannya!). ARAH PANDANG & SUDUT TUBUH: bila seorang tokoh melihat/menatap/memandang sesuatu, WAJIB sebutkan arah mata, arah kepala, dan sudut tubuh mengarah ke objek/tokoh tersebut — DILARANG menatap kamera kecuali adegan secara eksplisit menyuruhnya menatap kamera.
2. Kamera & Komposisi (setelah atau di dalam lanjutan kalimat, BUKAN di kata pertama prompt): sebut sudut/jarak kamera (${params.cameraAngle}), penempatan subjek di bingkai, serta kedalaman latar depan/tengah/belakang.
3. Detail Latar & Properti Nyata: render detail ruangan/lingkungan KHUSUS yang tertulis atau langsung melekat pada adegan detail "${cleanSceneQuote}" (acuan lokasi: ${params.location}) — jangan menciptakan benda/aksi cerita di luar adegan detail ini, dan objek tujuan sekunder (jika ada) hanya terlihat jauh di latar belakang agar tidak memicu pose diam!
4. Warna & Palet: jelaskan palet warna dominan dan kontras warna antara karakter dengan latar.
5. Pencahayaan: sebut sumber cahaya, arah datang cahaya, bayangan, dan suasana cahaya yang selaras dengan pencahayaan proyek (${params.lighting}).
6. Gaya & Arah Preset: terapkan rasa visual gaya "${params.styleName}" dan arah preset "${params.presetName}" (${params.presetDescription}) ke dalam cara kamu mendeskripsikan gambar frame ini. DILARANG menyalin kalimat instruksi preset mentah-mentah seperti "Preset direction (Film): Use classic...", DILARANG menulis tag filler generik ("masterpiece", "8k", "ultra-detailed"), dan DILARANG meminta teks/tulisan/subtitle di dalam gambar.${
      params.allowPhotorealistic
        ? ""
        : ' DILARANG keras menulis kata "photorealistic", "photorealism", "realistic photo", "cinematic realism", "35mm film grain", atau "authentic textures" karena gaya ini bukan foto nyata.'
    }

ATURAN ANTI-PENGULANGAN: Jangan mengulang kalimat atau klausa yang sama. Setiap kalimat harus menambah detail visual baru dan tidak boleh mengulang deskripsi gerak, tatapan, atau benda yang sudah ditulis sebelumnya.
FORMAT BALASAN: Balas HANYA dengan satu objek JSON valid {"imagePrompt": "..."} tanpa teks pengantar dan tanpa markdown code fence.
Tulis isi "imagePrompt" dalam bahasa ${langLabel} (pertahankan istilah shot kamera standar bila perlu dan pertahankan kata ciri karakter persis dari Buku Karakter).`;

    const consistencyColorNote = charsForPrompt.length
      ? charsForPrompt.map((c) => `${c.name} (${c.signatureColors})`).join("; ")
      : "warna konsisten";

    const userPrompt = `Render adegan detail Frame ${params.frameIndex + 1} dari ${params.totalFrames} menjadi prompt gambar final (HANYA render adegan detail ini, DILARANG menambah aksi/pose/fakta di luar adegan detail):
- PEMBUKA WAJIB KALIMAT PERTAMA: langsung mulai dengan ${openerInstruction} (JANGAN mulai dengan "Frame ${params.frameIndex + 1}:", "${params.location}", atau "${params.cameraAngle}")!
- AKSI TUNGGAL EKSKLUSIF (SATU MOMEN SAJA): ${primaryAction ? `"${primaryAction.canonical}" — ${primaryAction.dynamicPoseGuidance}` : `"${cleanSceneQuote}"`}
${primaryAction ? `- KATA/POSE TERLARANG (jangan ditulis di mana pun, bahkan dalam kalimat larangan): ${forbiddenConflictPreview}, di depan mangkuk/piring.` : ""}
- ADEGAN DETAIL SUMBER TUNGGAL FRAME INI: "${cleanSceneQuote}"
- Kata pembeda adegan yang WAJIB hadir: ${distinctiveKeywords.join(", ") || cleanSceneQuote}
- Konteks narasi/emosi frame ini: ${params.narration?.trim() || "-"}
- Lokasi acuan frame ini: ${params.location}
- Pencahayaan proyek: ${params.lighting}
- Sudut kamera (Sutradara — tulis setelah kalimat aksi): ${params.cameraAngle} (tempo: ${params.tempo})
- Fokus konsistensi lintas frame: pertahankan HANYA penampilan & warna karakter (${consistencyColorNote}) serta pencahayaan (${params.lighting}) — JANGAN mengulang aksi atau latar dari frame lain.
- Gaya visual: ${params.styleName} (${params.styleSentence})
- Preset arah: ${params.presetName} — ${params.presetDescription} (${params.presetRule})
- Visual direction: ${params.visualDirection?.trim() || "-"}
- Rasio aspek: ${params.aspectRatio}
- Karakter relevan:
${charLines}`;

    const schema = {
      type: "OBJECT",
      properties: {
        imagePrompt: { type: "STRING" },
      },
      required: ["imagePrompt"],
    };

    const sceneKeywordTokens = new Set<string>(
      [
        params.scenePrompt,
        params.location,
        params.cameraAngle,
        ...charsForPrompt.flatMap((c) => [c.name, c.signatureColors, safePermanentFace(c.face || ""), c.hair]),
      ]
        .join(" ")
        .toLowerCase()
        .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3)
    );
    const biLingualHintPairs: Array<[string, string]> = [
      ["kucing", "cat"],
      ["oren", "orange"],
      ["dapur", "kitchen"],
      ["kasur", "bed"],
      ["kamar", "bedroom"],
      ["mangkuk", "bowl"],
      ["jendela", "window"],
      ["tidur", "sleeping"],
      ["bangun", "wake"],
      ["berjalan", "walking"],
      ["ikan", "fish"],
      ["melompat", "jumping"],
      ["senang", "happy"],
      ["pemilik", "owner"],
    ];
    for (const [idWord, enWord] of biLingualHintPairs) {
      if (sceneKeywordTokens.has(idWord)) sceneKeywordTokens.add(enWord);
      if (sceneKeywordTokens.has(enWord)) sceneKeywordTokens.add(idWord);
    }
    const sceneKeywords = Array.from(sceneKeywordTokens);

    const normalizeOutput = (rawText: string): string => {
      let cleaned = stripActionPlaceholder(sanitizeImageOnlySubject(rawText, false));
      if (!params.allowPhotorealistic) {
        cleaned = stripNonRealisticConflicts(cleaned);
      }
      cleaned = stripGenericPromptFiller(cleaned);
      return deduplicatePromptSentences(cleaned);
    };

    const wrapPromptEngineerError = (err: unknown): never => {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      if (err instanceof AiApiError) {
        const msg = err.message.startsWith("Prompt Engineer gagal:")
          ? err.message
          : `Prompt Engineer gagal: ${err.message}`;
        throw new AiApiError(
          msg,
          err.status,
          err.code,
          err.unavailable,
          err.detail,
          err.finishReason,
          err.provider ?? "deepinfra",
          "prompt_engineer"
        );
      }
      const msg = err instanceof Error ? err.message : String(err ?? "Kesalahan tidak diketahui.");
      throw new AiApiError(
        msg.startsWith("Prompt Engineer gagal:") ? msg : `Prompt Engineer gagal: ${msg}`,
        500,
        "PROMPT_ENGINEER_FAILED",
        false,
        undefined,
        undefined,
        "deepinfra",
        "prompt_engineer"
      );
    };

    let callsUsed = 1;
    let lastRawText = "";
    let detailed = "";
    let wordCount = 0;

    try {
      const res1 = await generateFlexibleJsonOrText({
        prompt: userPrompt,
        systemInstruction,
        responseSchema: schema,
        requiredKeys: ["imagePrompt"],
        expectJson: true,
        agentId: "prompt_engineer",
        signal: params.signal,
        onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
      });
      lastRawText = res1.rawText;
      const extracted1 = extractDetailedImagePromptFromLlmResponse({
        rawText: res1.rawText,
        parsed: res1.parsed,
        sceneKeywords,
      });
      detailed = normalizeOutput(extracted1.imagePrompt);
      wordCount = detailed.split(/\s+/).filter(Boolean).length;
    } catch (err) {
      wrapPromptEngineerError(err);
    }

    let fidelityCheck =
      detailed && wordCount >= 12
        ? validateSceneFidelity({
            generatedPrompt: detailed,
            scenePrompt: cleanSceneQuote,
            narration: params.narration,
            location: params.location,
            bible: params.bible,
            otherFrameScenes: otherScenesClean,
          })
        : null;

    const isBleedOnlyFidelityFailure = (
      check: ReturnType<typeof validateSceneFidelity>
    ): boolean => {
      const hasStrongMatch = check.matchedKeywords.some((w) => !GENERIC_WEAK_VERBS.has(w));
      const missingSceneMatch =
        check.distinctiveKeywords.length > 0 &&
        (check.matchedKeywords.length === 0 ||
          (check.distinctiveKeywords.length >= 3 && !hasStrongMatch));
      return (
        check.firstVerbOk === true &&
        (check.conflictingActionsFound?.length ?? 0) === 0 &&
        !missingSceneMatch &&
        check.bleedWordsFound.length > 0
      );
    };

    const bleedOnlyOnFirstPass =
      Boolean(detailed && wordCount >= 12) &&
      fidelityCheck !== null &&
      !fidelityCheck.ok &&
      isBleedOnlyFidelityFailure(fidelityCheck);

    const needsStrictRetry =
      !detailed ||
      wordCount < 12 ||
      (fidelityCheck !== null && !fidelityCheck.ok && !bleedOnlyOnFirstPass);

    if (needsStrictRetry) {
      callsUsed += 1;
      const forbiddenList = fidelityCheck?.bleedWordsFound?.length
        ? fidelityCheck.bleedWordsFound
        : otherScenesClean
            .flatMap((s) =>
              s
                .toLowerCase()
                .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
                .split(/\s+/)
            )
            .filter(
              (w) =>
                w.length >= 4 &&
                !GENERIC_NON_BLEED_WORDS.has(w) &&
                !distinctiveKeywords.includes(w)
            )
            .slice(0, 12);

      const strictReasons: string[] = [];
      if (!detailed || wordCount < 12) {
        strictReasons.push("respons sebelumnya tidak valid/kosong");
      } else if (fidelityCheck && !fidelityCheck.ok) {
        strictReasons.push(fidelityCheck.reason || "menyimpang dari adegan frame ini");
      }

      const explicitAnchorLine = primaryAction
        ? `WAJIB mulai kata pertama prompt langsung dengan "${actionOpenerExample} ..." (tanpa "Frame ${params.frameIndex + 1}:", tanpa nama lokasi dulu, tanpa jenis shot kamera dulu) dan sebutkan kata pembeda (${distinctiveKeywords.join(", ") || cleanSceneQuote}).`
        : `WAJIB sebutkan secara eksplisit kata pembeda adegan Frame ${
            params.frameIndex + 1
          } (${distinctiveKeywords.join(", ") || cleanSceneQuote}) untuk adegan persis "${cleanSceneQuote}".`;

      const conflictForbidWords = Array.from(
        new Set([
          ...forbiddenList,
          ...(primaryAction?.conflictingActions ?? []),
          ...(fidelityCheck?.conflictingActionsFound ?? []),
        ])
      );
      const explicitForbidLine = conflictForbidWords.length
        ? `DILARANG KERAS menulis kata/aksi/pose konflik maupun properti frame lain (bahkan dalam kalimat larangan): ${conflictForbidWords.join(", ")}, atau frasa "di depan mangkuk/piring".`
        : "DILARANG KERAS menyalin aksi, emosi, atau properti frame lain.";

      try {
        const res2 = await generateFlexibleJsonOrText({
          prompt: `${userPrompt}\n\nPERBAIKAN WAJIB (${strictReasons.join("; ")}): balas HANYA JSON {"imagePrompt": "..."} tanpa teks lain. ${explicitAnchorLine} ${explicitForbidLine} Tulis 3–5 kalimat deskriptif (minimal 45 kata, tanpa mengulang kalimat yang sama) yang fokus HANYA pada SATU momen aksi (${primaryAction ? primaryAction.dynamicPoseGuidance : cleanSceneQuote}), mencakup ciri warna karakter persis, sudut kamera ${params.cameraAngle} setelah kalimat aksi, detail latar relevan (objek sekunder hanya di latar jauh), palet warna, dan pencahayaan.`,
          systemInstruction: `${systemInstruction}\n\nINSTRUKSI KETAT ULANGAN: balas HANYA JSON {"imagePrompt": "..."} tanpa teks lain. ${explicitAnchorLine} ${explicitForbidLine}`,
          responseSchema: schema,
          requiredKeys: ["imagePrompt"],
          expectJson: true,
          agentId: "prompt_engineer",
          signal: params.signal,
          onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
        });
        if (res2.rawText.trim()) {
          lastRawText = res2.rawText;
        }
        const extracted2 = extractDetailedImagePromptFromLlmResponse({
          rawText: res2.rawText,
          parsed: res2.parsed,
          sceneKeywords,
        });
        const retryClean = normalizeOutput(extracted2.imagePrompt);
        const retryWords = retryClean.split(/\s+/).filter(Boolean).length;
        if (retryClean && retryWords >= 12) {
          detailed = retryClean;
          wordCount = retryWords;
        } else if (!detailed && retryClean) {
          detailed = retryClean;
          wordCount = retryWords;
        }
      } catch (err) {
        wrapPromptEngineerError(err);
      }
    }

    if (!detailed || wordCount < 12) {
      const rawSnippet =
        (lastRawText || "(kosong)").replace(/\s+/g, " ").trim().slice(0, 200) || "(kosong)";
      throw new AiApiError(
        `Prompt Engineer gagal: respons model tidak dapat diparsing menjadi prompt gambar (${wordCount} kata). Cuplikan mentah: "${rawSnippet}"`,
        502,
        "PROMPT_ENGINEER_EMPTY",
        false,
        `wordCount=${wordCount} | rawSnippet=${rawSnippet}`,
        undefined,
        "deepinfra",
        "prompt_engineer"
      );
    }

    const finalFidelity = validateSceneFidelity({
      generatedPrompt: detailed,
      scenePrompt: cleanSceneQuote,
      narration: params.narration,
      location: params.location,
      bible: params.bible,
      otherFrameScenes: otherScenesClean,
    });
    if (!finalFidelity.ok) {
      const onlyBleedFailure = isBleedOnlyFidelityFailure(finalFidelity);
      if (onlyBleedFailure) {
        console.warn(
          `[PromptEngineer] Frame ${params.frameIndex + 1} tetap dipakai meski terdeteksi kata bleed (${finalFidelity.bleedWordsFound.join(", ")}).`
        );
      } else {
        const snippet = detailed.replace(/\s+/g, " ").trim().slice(0, 180);
        throw new AiApiError(
          `Prompt Engineer gagal: prompt Frame ${params.frameIndex + 1} menyimpang dari adegan ("${cleanSceneQuote}") — ${finalFidelity.reason}. Cuplikan: "${snippet}"`,
          502,
          "PROMPT_ENGINEER_SCENE_DRIFT",
          false,
          `${finalFidelity.reason} | expected=${distinctiveKeywords.join(",")} | snippet=${snippet}`,
          undefined,
          "deepinfra",
          "prompt_engineer"
        );
      }
    }

    return {
      imagePrompt: detailed,
      callsUsed,
    };
  },

  /**
   * Bangun prompt detail yang padat dan bebas pengulangan untuk Gambar, Video, dan Suara.
   * Jika `engineeredImagePrompt` (hasil LLM Prompt Engineer) tersedia, ia dijadikan badan utama
   * lalu tetap diperiksa oleh Penjaga Konsistensi agar ciri karakter & blok karakter tidak hilang.
   */
  buildBundle(params: {
    mode: "image" | "comic-panel" | "character-sheet" | "location-sheet";
    subjectAndAction: string;
    engineeredImagePrompt?: string;
    compositionOrCamera?: string;
    cameraMotion?: string;
    tempo?: AgentTempo;
    transitionNote?: string;
    styleSentence: string;
    aspectRatio: string;
    visualDirection?: string;
    bible: AgentStoryBible;
    projectLighting?: string;
    focusCharacterNames?: string[];
    focusLocationName?: string;
    poseAndExpression?: string;
    dialogueForVideo?: string;
    voiceBaseHint?: string;
    voiceToneHint?: string;
    voiceDirection?: AgentVoiceDirection;
    language?: string;
    extraRules?: string;
    customImagePrompt?: string;
    targetVideoModel?: TargetVideoModelId;
    styleName?: string;
    durationSec?: number;
  }): BuiltPromptBundle {
    const lang = normalizeLanguageOption(params.language || "Indonesian");
    const targetVideoModel = params.targetVideoModel ?? DEFAULT_TARGET_VIDEO_MODEL;
    const styleContexts = [
      params.subjectAndAction,
      params.engineeredImagePrompt,
      params.customImagePrompt,
      params.visualDirection,
      params.extraRules,
      params.poseAndExpression,
      params.bible.location,
      ...params.bible.characters.map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ];
    const allowPhoto = shouldAllowPhotorealistic({
      styleName: params.styleName,
      styleSentence: params.styleSentence,
      contextTexts: styleContexts,
    });

    const effectiveStyle = resolveEffectiveStyleSentence({
      styleName: params.styleName,
      styleSentence: params.styleSentence,
      contextTexts: styleContexts,
    });
    const visualDirRaw = stripGenericPromptFiller(params.visualDirection ?? "");
    const visualDir = allowPhoto ? visualDirRaw : stripNonRealisticConflicts(visualDirRaw);
    const lightingResolution = resolveConsistentLighting({
      sceneText: params.subjectAndAction,
      lighting: params.projectLighting ?? params.bible.lighting ?? "",
      allowPhotorealistic: allowPhoto,
    });
    const activeLighting = lightingResolution.lighting;
    const cleanFocusLoc = cleanPunctuationSpacing(params.focusLocationName || "").replace(
      /[.]+$/,
      ""
    );
    const detectedLoc = detectSceneLocationFromText(
      params.subjectAndAction,
      cleanFocusLoc || params.bible.location
    );
    const resolvedLocation =
      (cleanFocusLoc && !isDanglingConnectorStart(cleanFocusLoc) ? cleanFocusLoc : "") ||
      (detectedLoc && !isDanglingConnectorStart(detectedLoc) ? detectedLoc : "") ||
      cleanPunctuationSpacing(params.bible.location || "").replace(/[.]+$/, "");
    // Saat pencahayaan proyek/adegan sudah ada, buang boilerplate cahaya generik dari gaya agar cahaya hanya 1x
    const cleanStyle =
      activeLighting || lightingResolution.sceneHasOwnLighting
        ? stripGenericLightingBoilerplate(effectiveStyle)
        : effectiveStyle;

    const ttsStylePrompt = VoiceDirectorAgent.buildTtsStylePrompt({
      baseVoiceHint: params.voiceBaseHint,
      toneHint: params.voiceToneHint,
      language: lang,
      direction: params.voiceDirection,
    });

    const relevanceContext = [
      params.poseAndExpression,
      params.dialogueForVideo,
    ]
      .filter(Boolean)
      .join(" ");

    const appendMissingCharacterTraits = (
      currentPrompt: string,
      currentInjected: string[],
      contextLower: string
    ): { prompt: string; injectedNotes: string[] } => {
      if (params.mode === "location-sheet") {
        return { prompt: currentPrompt, injectedNotes: currentInjected };
      }
      const targetNames = new Set(
        (params.focusCharacterNames ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean)
      );
      let checkedChars = params.bible.characters.filter(
        (c) =>
          targetNames.has(c.name.trim().toLowerCase()) ||
          characterMatchesText(c, contextLower)
      );
      if (checkedChars.length === 0 && params.bible.characters.length === 1 && contextLower.trim()) {
        checkedChars = [params.bible.characters[0]];
      }
      const missingKeyClauses: string[] = [];
      const nextInjected = [...currentInjected];
      for (const ch of checkedChars) {
        const missingTraits: string[] = [];
        const traitEntries: Array<[string, string]> = [
          ["colors", ch.signatureColors],
          ["hair", ch.hair],
          ["face", ch.face],
          ["outfit", ch.outfit],
          ["age", ch.age],
        ];
        for (const [label, val] of traitEntries) {
          let cleanVal = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
          if (!allowPhoto) {
            cleanVal = stripNonRealisticConflicts(cleanVal).replace(/[.]+$/, "").trim();
          }
          if (!cleanVal) continue;
          if (label === "face" && isExpressionOnlyFaceTrait(cleanVal)) continue;
          const traitParts = cleanVal
            .split(/\s*[,;]\s*/)
            .map((p) => cleanPunctuationSpacing(p).replace(/[.]+$/, "").trim())
            .filter(Boolean)
            .filter((p) => !(label === "face" && isExpressionOnlyFaceTrait(p)));
          for (const tp of traitParts) {
            if (!isTraitAlreadyCovered(`${currentPrompt} ${missingTraits.join(", ")}`, tp)) {
              missingTraits.push(tp);
            }
          }
        }
        if (missingTraits.length > 0) {
          missingKeyClauses.push(`${ch.name.trim()} (${missingTraits.join(", ")})`);
          const badge = `Ciri "${ch.name}"`;
          if (!nextInjected.includes(badge)) nextInjected.push(badge);
        }
      }
      const updatedPrompt =
        missingKeyClauses.length > 0
          ? finalizePromptPunctuation(
              `${endWithSinglePeriod(currentPrompt)} Character traits: ${missingKeyClauses.join("; ")}.`
            )
          : currentPrompt;
      return { prompt: updatedPrompt, injectedNotes: nextInjected };
    };

    // Jika user menyunting manual kolom "Prompt gambar final" di panel "Lihat prompt",
    // tetap jalankan Penjaga Konsistensi & verifikasi ciri karakter agar warna/ciri kunci tidak hilang.
    if (params.customImagePrompt !== undefined) {
      let edited = cleanPunctuationSpacing(params.customImagePrompt);
      if (!edited) {
        return {
          imagePrompt: "",
          videoPrompt: "",
          negativePrompt: buildNegativePromptForVideoModel(targetVideoModel, allowPhoto),
          ttsStylePrompt,
          consistencyInjected: [],
          effectiveStyleSentence: effectiveStyle,
          resolvedLocation,
        };
      }
      if (!allowPhoto) {
        edited = stripNonRealisticConflicts(edited);
      }
      const dedupedStyle = cleanStyle
        ? filterRedundantClausesAndPhrases(edited, cleanStyle)
        : "";
      const withStyle = dedupedStyle
        ? `${endWithSinglePeriod(edited)} ${endWithSinglePeriod(`Style: ${dedupedStyle}`)}`
        : endWithSinglePeriod(edited);
      const customContext = `${params.subjectAndAction}\n${relevanceContext}`.trim();
      // WAJIB ulangi ciri kunci karakter (warna, wajah, umur, pakaian, ciri khas) di setiap frame
      const consistency = ConsistencyGuardAgent.enforcePromptConsistency({
        basePrompt: withStyle,
        bible: params.bible,
        projectLighting: activeLighting,
        focusCharacterNames: params.focusCharacterNames,
        focusLocationName: resolvedLocation || params.focusLocationName,
        contextText: customContext,
        skipCharacters: params.mode === "location-sheet",
        skipLocation: params.mode === "character-sheet",
        allowPhotorealistic: allowPhoto,
        alwaysIncludeCharacterBlock: params.mode === "image",
      });
      const verifiedCustom = appendMissingCharacterTraits(
        consistency.prompt,
        consistency.injectedNotes,
        `${withStyle}\n${customContext}`.toLowerCase()
      );
      const formattedMotion = params.subjectAndAction.trim()
        ? PromptEngineerAgent.formatMotionPromptForModel({
            model: targetVideoModel,
            subjectAndAction: params.subjectAndAction,
            characters: params.bible.characters,
            focusCharacterNames: params.focusCharacterNames,
            camera: params.compositionOrCamera,
            cameraMotion: params.cameraMotion,
            tempo: params.tempo,
            durationSec: params.durationSec,
            location: resolvedLocation,
            lighting: activeLighting,
            styleName: params.styleName,
            styleSentence: cleanStyle,
            visualDirection: visualDir,
            dialogue: params.dialogueForVideo,
            language: lang,
            allowPhotorealistic: allowPhoto,
          })
        : {
            videoPrompt: "",
            negativePrompt: buildNegativePromptForVideoModel(targetVideoModel, allowPhoto),
            targetModel: targetVideoModel,
          };
      return {
        imagePrompt: allowPhoto
          ? verifiedCustom.prompt
          : finalizePromptPunctuation(stripNonRealisticConflicts(verifiedCustom.prompt)),
        videoPrompt: formattedMotion.videoPrompt,
        negativePrompt: formattedMotion.negativePrompt,
        ttsStylePrompt,
        consistencyInjected: verifiedCustom.injectedNotes,
        effectiveStyleSentence: effectiveStyle,
        resolvedLocation,
      };
    }

    const hasEngineeredBase = Boolean(
      params.mode === "image" && params.engineeredImagePrompt?.trim()
    );
    const primarySource = hasEngineeredBase
      ? params.engineeredImagePrompt!.trim()
      : params.subjectAndAction;

    // Jika prompt adegan kosong, JANGAN ganti diam-diam dengan fallback generik!
    let cleanSubject = sanitizeImageOnlySubject(
      primarySource,
      params.mode === "comic-panel"
    );
    if (!allowPhoto) {
      cleanSubject = stripNonRealisticConflicts(cleanSubject);
    }
    if (!hasEngineeredBase) {
      cleanSubject = stripRedundantStyleBoilerplateFromSubject(cleanSubject, cleanStyle);
    }
    if (params.compositionOrCamera?.trim()) {
      cleanSubject = stripLeadingOrDuplicateShotMention(cleanSubject, params.compositionOrCamera);
    }
    if (!cleanSubject) {
      return {
        imagePrompt: "",
        videoPrompt: "",
        negativePrompt: buildNegativePromptForVideoModel(targetVideoModel, allowPhoto),
        ttsStylePrompt,
        consistencyInjected: [],
        effectiveStyleSentence: effectiveStyle,
        resolvedLocation,
      };
    }

    const parts: string[] = [];
    const seenText = () => parts.join(" ");

    const camClean = params.compositionOrCamera?.trim()
      ? cleanPunctuationSpacing(params.compositionOrCamera).replace(/[.]+$/, "")
      : "";
    if (hasEngineeredBase) {
      // Pertahankan subjek + kata kerja aksi utama di posisi PALING DEPAN prompt gambar final
      parts.push(endWithSinglePeriod(cleanSubject));
      if (camClean && !isContentPhraseCovered(cleanSubject, camClean)) {
        parts.push(endWithSinglePeriod(camClean));
      }
    } else {
      if (camClean && !isContentPhraseCovered(cleanSubject, camClean)) {
        parts.push(endWithSinglePeriod(camClean));
      }
      parts.push(endWithSinglePeriod(cleanSubject));
    }

    if (params.mode === "comic-panel" && params.poseAndExpression?.trim()) {
      let cleanPose = stripGenericPromptFiller(params.poseAndExpression);
      if (!allowPhoto) cleanPose = stripNonRealisticConflicts(cleanPose);
      cleanPose = filterRedundantClausesAndPhrases(seenText(), cleanPose);
      if (cleanPose) {
        parts.push(endWithSinglePeriod(`Pose & expression: ${cleanPose}`));
      }
    }

    // Aturan khusus mode ditulis HANYA SEKALI dan jelas
    if (params.mode === "comic-panel") {
      parts.push("Comic artwork only; no text, speech bubbles, captions, or letters.");
    } else if (params.mode === "character-sheet") {
      parts.push(
        "Character turnaround reference sheet, clean solid light-neutral background, front portrait and full body side by side, no text."
      );
    } else if (params.mode === "location-sheet") {
      parts.push(
        "Empty environment establishing sheet with clear architecture and props, no characters, no text."
      );
    }

    if (params.extraRules?.trim()) {
      let cleanRules = stripGenericPromptFiller(params.extraRules);
      if (!allowPhoto) cleanRules = stripNonRealisticConflicts(cleanRules);
      if (activeLighting || hasConcreteLightingMention(cleanSubject)) {
        cleanRules = stripGenericLightingBoilerplate(cleanRules);
      }
      cleanRules = filterRedundantClausesAndPhrases(seenText(), cleanRules);
      if (cleanRules) {
        parts.push(endWithSinglePeriod(cleanRules));
      }
    }

    if (cleanStyle) {
      const dedupedStyle = filterRedundantClausesAndPhrases(seenText(), cleanStyle);
      if (dedupedStyle) {
        parts.push(endWithSinglePeriod(`Style: ${dedupedStyle}`));
      }
    }

    if (!seenText().toLowerCase().includes(params.aspectRatio.trim().toLowerCase())) {
      parts.push(endWithSinglePeriod(`Aspect ratio: ${params.aspectRatio.trim()}`));
    }

    if (visualDir) {
      const dedupedVisualDir = filterRedundantClausesAndPhrases(seenText(), visualDir);
      if (dedupedVisualDir) {
        parts.push(endWithSinglePeriod(`Visual direction: ${dedupedVisualDir}`));
      }
    }

    // Penjaga Konsistensi WAJIB menyuntikkan & mengulang ciri kunci karakter relevan
    // (warna, wajah, umur, pakaian, ciri khas), Setting UTUH, dan Lighting yang BELUM ada
    // di setiap prompt gambar final agar tidak ada frame yang kehilangan identitas karakter.
    let rawAssembled = finalizePromptPunctuation(parts.join(" "));
    if (!allowPhoto) {
      rawAssembled = finalizePromptPunctuation(stripNonRealisticConflicts(rawAssembled));
    }
    const consistency = ConsistencyGuardAgent.enforcePromptConsistency({
      basePrompt: rawAssembled,
      bible: params.bible,
      projectLighting: activeLighting,
      focusCharacterNames: params.focusCharacterNames,
      focusLocationName: resolvedLocation || params.focusLocationName,
      contextText: `${params.subjectAndAction}\n${relevanceContext}`,
      skipCharacters: params.mode === "location-sheet",
      skipLocation: params.mode === "character-sheet",
      allowPhotorealistic: allowPhoto,
      alwaysIncludeCharacterBlock: params.mode === "image",
    });
    // Lapisan verifikasi akhir Prompt Engineer: pastikan tidak ada warna/ciri kunci karakter yang terlewat di frame mana pun
    const verifiedStandard = appendMissingCharacterTraits(
      consistency.prompt,
      consistency.injectedNotes,
      `${rawAssembled}\n${params.subjectAndAction}\n${relevanceContext}`.toLowerCase()
    );
    const finalImagePrompt = verifiedStandard.prompt;

    const formattedMotion = PromptEngineerAgent.formatMotionPromptForModel({
      model: targetVideoModel,
      subjectAndAction: cleanSubject,
      characters: params.bible.characters,
      focusCharacterNames: params.focusCharacterNames,
      camera: params.compositionOrCamera,
      cameraMotion: params.cameraMotion,
      tempo: params.tempo,
      durationSec: params.durationSec,
      location: resolvedLocation,
      lighting: activeLighting,
      styleName: params.styleName,
      styleSentence: cleanStyle,
      visualDirection: visualDir,
      dialogue: params.dialogueForVideo,
      language: lang,
      allowPhotorealistic: allowPhoto,
    });

    return {
      imagePrompt: allowPhoto
        ? finalImagePrompt
        : finalizePromptPunctuation(stripNonRealisticConflicts(finalImagePrompt)),
      videoPrompt: formattedMotion.videoPrompt,
      negativePrompt: formattedMotion.negativePrompt,
      ttsStylePrompt,
      consistencyInjected: verifiedStandard.injectedNotes,
      effectiveStyleSentence: effectiveStyle,
      resolvedLocation,
    };
  },

  buildVideoPrompt(params: {
    subjectAndAction: string;
    camera?: string;
    cameraMotion?: string;
    tempo?: AgentTempo;
    lighting?: string;
    styleSentence: string;
    visualDirection?: string;
    dialogue?: string;
    language?: string;
    allowPhotorealistic?: boolean;
  }): string {
    const allowPhoto =
      params.allowPhotorealistic !== undefined
        ? params.allowPhotorealistic
        : shouldAllowPhotorealistic({
            styleSentence: params.styleSentence,
            contextTexts: [params.subjectAndAction, params.visualDirection],
          });

    let cleanSubject = sanitizeImageOnlySubject(params.subjectAndAction, true);
    if (!allowPhoto) {
      cleanSubject = stripPhotorealisticTerms(cleanSubject);
    }
    const styleClean = allowPhoto
      ? cleanPunctuationSpacing(params.styleSentence)
      : stripPhotorealisticTerms(params.styleSentence);
    cleanSubject = stripRedundantStyleBoilerplateFromSubject(cleanSubject, styleClean);
    if (!cleanSubject) return "";

    const cam = cleanPunctuationSpacing(params.camera || "Medium shot").replace(/[.]+$/, "");
    const motion = cleanPunctuationSpacing(
      params.cameraMotion?.trim() ||
        DirectorAgent.normalizeCameraMotion(undefined, params.tempo ?? "sedang")
    ).replace(/[.]+$/, "");
    const tempoCue =
      params.tempo === "cepat"
        ? "brisk dynamic pacing"
        : params.tempo === "lambat"
        ? "calm unhurried pacing"
        : "steady pacing";
    const lang = normalizeLanguageOption(params.language || "Indonesian");
    const speechPart = params.dialogue?.trim()
      ? `Spoken line (${lang === "Auto-detect" ? "script language" : lang}): "${params.dialogue.trim()}".`
      : "Subtle natural ambient motion.";

    const segs: string[] = [
      endWithSinglePeriod(`${cam}, ${motion} (${tempoCue})`),
      endWithSinglePeriod(`Motion & action: ${cleanSubject}`),
    ];

    const seen = () => segs.join(" ");

    const lightClean = allowPhoto
      ? cleanPunctuationSpacing(params.lighting ?? "")
      : stripPhotorealisticTerms(params.lighting ?? "");
    const subjectHasLight = hasConcreteLightingMention(cleanSubject);
    if (lightClean && !subjectHasLight) {
      const dedupedLight = filterRedundantClausesAndPhrases(seen(), lightClean);
      if (dedupedLight) segs.push(endWithSinglePeriod(`Lighting: ${dedupedLight}`));
    }

    segs.push(speechPart);

    const styleForVideo =
      lightClean || subjectHasLight ? stripGenericLightingBoilerplate(styleClean) : styleClean;
    if (styleForVideo) {
      const dedupedStyle = filterRedundantClausesAndPhrases(seen(), styleForVideo);
      if (dedupedStyle) segs.push(endWithSinglePeriod(`Style: ${dedupedStyle}`));
    }

    const dirRaw = stripGenericPromptFiller(params.visualDirection ?? "");
    const dirClean = allowPhoto ? dirRaw : stripPhotorealisticTerms(dirRaw);
    if (dirClean) {
      const dedupedDir = filterRedundantClausesAndPhrases(seen(), dirClean);
      if (dedupedDir) segs.push(endWithSinglePeriod(`Visual direction: ${dedupedDir}`));
    }

    const finalVideo = finalizePromptPunctuation(segs.join(" "));
    return allowPhoto
      ? finalVideo
      : finalizePromptPunctuation(sanitizeNonRealisticPrompt(finalVideo));
  },

  /**
   * Pemformat prompt gerak video (motion prompt) yang dibangun langsung dari ISI adegan
   * (karakter + ciri ringkas, aksi nyata, lokasi adegan ini, waktu/cahaya selaras, kamera, durasi, gaya sesuai bentuk karakter)
   * dengan struktur benar-benar berbeda untuk tiap target model video.
   * Murni sinkron — tidak memanggil AI ulang dan tidak mengubah prompt gambar final.
   */
  formatMotionPromptForModel(params: {
    model?: TargetVideoModelId;
    subjectAndAction: string;
    characters?: AgentBibleCharacter[];
    focusCharacterNames?: string[];
    camera?: string;
    cameraMotion?: string;
    tempo?: AgentTempo;
    durationSec?: number;
    location?: string;
    lighting?: string;
    styleName?: string;
    styleSentence: string;
    visualDirection?: string;
    dialogue?: string;
    language?: string;
    allowPhotorealistic?: boolean;
  }): {
    targetModel: TargetVideoModelId;
    videoPrompt: string;
    negativePrompt: string;
  } {
    const spec = getTargetVideoModelSpec(params.model ?? DEFAULT_TARGET_VIDEO_MODEL);
    const charTexts = (params.characters ?? []).map(
      (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
    );
    const styleContexts = [
      params.subjectAndAction,
      params.visualDirection,
      params.location,
      ...charTexts,
    ];
    const allowPhoto =
      params.allowPhotorealistic !== undefined
        ? params.allowPhotorealistic
        : shouldAllowPhotorealistic({
            styleName: params.styleName,
            styleSentence: params.styleSentence,
            contextTexts: styleContexts,
          });

    let cleanSubject = sanitizeImageOnlySubject(params.subjectAndAction, true);
    if (!allowPhoto) cleanSubject = stripNonRealisticConflicts(cleanSubject);
    const effectiveStyle = resolveEffectiveStyleSentence({
      styleName: params.styleName,
      styleSentence: params.styleSentence,
      contextTexts: styleContexts,
    });
    cleanSubject = stripRedundantStyleBoilerplateFromSubject(cleanSubject, effectiveStyle);
    const cam = cleanPunctuationSpacing(params.camera || "Medium shot").replace(/[.]+$/, "");
    cleanSubject = stripLeadingOrDuplicateShotMention(cleanSubject, cam)
      .replace(/[.]+$/, "")
      .trim();
    if (!cleanSubject) {
      return {
        targetModel: spec.id,
        videoPrompt: "",
        negativePrompt: buildNegativePromptForVideoModel(spec.id, allowPhoto),
      };
    }

    const motion = cleanPunctuationSpacing(
      params.cameraMotion?.trim() ||
        DirectorAgent.normalizeCameraMotion(undefined, params.tempo ?? "sedang")
    ).replace(/[.]+$/, "");
    const durationVal =
      typeof params.durationSec === "number" && Number.isFinite(params.durationSec) && params.durationSec > 0
        ? Number(Math.min(8, Math.max(2, params.durationSec)).toFixed(1))
        : undefined;
    const durTagEn = durationVal ? `${durationVal}s` : "";
    const durTagId = durationVal ? `${durationVal} detik` : "";
    const tempoCue =
      params.tempo === "cepat"
        ? "brisk dynamic pacing"
        : params.tempo === "lambat"
        ? "calm unhurried pacing"
        : "steady natural pacing";
    const tempoId =
      params.tempo === "cepat"
        ? "tempo cepat dinamis"
        : params.tempo === "lambat"
        ? "tempo tenang perlahan"
        : "tempo stabil";

    const capFirst = (s: string): string =>
      s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
    const lowerFirst = (s: string): string =>
      s && /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;

    const hasLocationOverlap = (sceneText: string, locText: string): boolean => {
      if (!locText.trim()) return true;
      if (isContentPhraseCovered(sceneText, locText)) return true;
      const locTokens = extractContentTokens(locText);
      const sceneTokens = new Set(extractContentTokens(sceneText));
      if (locTokens.length === 0) return true;
      const shared = locTokens.filter((t) => sceneTokens.has(t));
      return shared.length >= 2 || shared.length / locTokens.length >= 0.65;
    };

    // Deteksi lokasi milik adegan INI (jangan pernah bawa kamar ke adegan dapur!)
    const detectedLoc = detectSceneLocationFromText(cleanSubject, params.location);
    const locClean = cleanPunctuationSpacing(
      allowPhoto
        ? detectedLoc || params.location || ""
        : stripNonRealisticConflicts(detectedLoc || params.location || "")
    ).replace(/[.]+$/, "");
    const settingNeeded =
      locClean && !hasLocationOverlap(cleanSubject, locClean) ? locClean : "";
    const locAddsNewDetail =
      Boolean(locClean) && !cleanSubject.toLowerCase().includes(locClean.toLowerCase());

    // Cek kontradiksi waktu/cahaya & pastikan cahaya hanya 1x
    const lightRes = resolveConsistentLighting({
      sceneText: cleanSubject,
      lighting: params.lighting,
      allowPhotorealistic: allowPhoto,
    });
    const lightOnce = lightRes.lighting;

    // Bersihkan boilerplate cahaya dari gaya bila sudah ada cahaya konkret
    const styleClean = (
      lightOnce || lightRes.sceneHasOwnLighting
        ? stripGenericLightingBoilerplate(effectiveStyle)
        : effectiveStyle
    )
      .replace(/[.]+$/, "")
      .trim();

    const dirRaw = stripGenericPromptFiller(params.visualDirection ?? "");
    const dirClean = cleanPunctuationSpacing(
      allowPhoto ? dirRaw : stripNonRealisticConflicts(dirRaw)
    ).replace(/[.]+$/, "");

    // Ciri karakter relevan saja (maks 1x per frame)
    const charAnchor = extractConciseCharacterAnchor({
      subjectAndAction: cleanSubject,
      characters: params.characters,
      focusCharacterNames: params.focusCharacterNames,
      allowPhotorealistic: allowPhoto,
    });

    const lang = normalizeLanguageOption(params.language || "Indonesian");
    const speechPart = params.dialogue?.trim()
      ? `Spoken (${lang === "Auto-detect" ? "script language" : lang}): "${params.dialogue.trim()}"`
      : "";

    const buildNegativePrompt = (): string =>
      buildNegativePromptForVideoModel(spec.id, allowPhoto);
    const sceneMoodId = resolveSceneMood({
      sceneText: cleanSubject,
      visualDirection: dirClean,
      lighting: lightOnce,
    });

    let videoPrompt = "";
    const subjectEnriched = charAnchor.subjectWithTraits;
    switch (spec.id) {
      case "Veo 3.1": {
        // Paragraf sinematik panjang yang dirangkai dari isi adegan nyata (tanpa kalimat pengisi baku & tanpa ulang nama karakter)
        const parts: string[] = [];
        parts.push(
          `${cam}${durTagEn ? ` (${durTagEn})` : ""}: ${subjectEnriched}${
            settingNeeded ? ` in ${lowerFirst(settingNeeded)}` : ""
          }.`
        );
        parts.push(`The camera moves with ${lowerFirst(motion)} and ${tempoCue}.`);
        if (lightOnce) {
          parts.push(`The scene is illuminated by ${lowerFirst(lightOnce)}.`);
        }
        if (styleClean) {
          parts.push(`Visual aesthetic follows ${styleClean}.`);
        }
        if (dirClean) {
          parts.push(`${capFirst(dirClean)}.`);
        }
        if (speechPart) {
          parts.push(`${speechPart}.`);
        }
        videoPrompt = finalizePromptPunctuation(dedupeSentences(parts).join(" "));
        break;
      }

      case "Seedance": {
        // Blok terstruktur berbahasa Indonesia + penekanan first frame berbasis data adegan ini
        const lines: string[] = [
          `Gambar pertama (First frame): Kunci identitas ${
            charAnchor.names.length > 0 ? charAnchor.names.join(" & ") : "subjek"
          } dan gaya (${styleClean || "sesuai frame awal"}) dari frame pertama.`,
          `Subjek & aksi: ${subjectEnriched}.`,
          ...(locAddsNewDetail ? [`Adegan: ${capFirst(locClean)}.`] : []),
          `Gerak kamera: ${cam}, ${motion}${durTagId ? `, ${durTagId}` : ""} (${tempoId}).`,
          ...(lightOnce ? [`Cahaya: ${capFirst(lightOnce)}.`] : []),
          `Suasana: ${[capFirst(sceneMoodId), speechPart].filter(Boolean).join(" · ")}.`,
        ];
        videoPrompt = lines.join("\n");
        break;
      }

      case "Kling": {
        // Pendek, tajam: subjek + aksi + lokasi + kamera eksplisit (tanpa basa-basi)
        const subjectShort =
          charAnchor.names.length > 0 &&
          !cleanSubject.toLowerCase().includes(charAnchor.names[0].toLowerCase())
            ? `${charAnchor.names.join(" & ")} — ${cleanSubject}`
            : cleanSubject;
        const parts = dedupeSentences([
          `${subjectShort}${settingNeeded ? ` at ${lowerFirst(settingNeeded)}` : ""}.`,
          `Camera: ${cam}, ${motion}.`,
          `${durTagEn ? `${durTagEn}, ` : ""}${tempoCue}.`,
        ]);
        videoPrompt = finalizePromptPunctuation(parts.join(" "));
        break;
      }

      case "Runway Gen-4": {
        // Fokus delta gerak terhadap frame pertama (tanpa esai statis)
        const parts = dedupeSentences([
          `Move camera: ${lowerFirst(motion)} (${lowerFirst(cam)}${durTagEn ? `, ${durTagEn}` : ""}).`,
          `Action: ${cleanSubject}${settingNeeded ? ` in ${lowerFirst(settingNeeded)}` : ""}.`,
          ...(lightOnce ? [`Light: ${capFirst(lightOnce)}.`] : []),
          `Pace: ${tempoCue}.`,
        ]);
        videoPrompt = finalizePromptPunctuation(parts.join(" "));
        break;
      }

      case "Luma Dream Machine": {
        // Satu alur kalimat kontinu yang dimulai dari lintasan kamera
        const clause = [
          `${capFirst(motion)} from a ${lowerFirst(cam)}`,
          `as ${cleanSubject}${settingNeeded ? ` in ${lowerFirst(settingNeeded)}` : ""}`,
          ...(lightOnce ? [`under ${lowerFirst(lightOnce)}`] : []),
          ...(styleClean ? [`(${styleClean})`] : []),
        ].join(" ");
        videoPrompt = finalizePromptPunctuation(
          `${clause}, ${durTagEn ? `${durTagEn}, ` : ""}${tempoCue}.`
        );
        break;
      }

      case "Pika": {
        // Aksi dulu di depan + tag kamera ringkas
        const tag = `[Camera: ${motion} | ${cam}${durTagEn ? ` | ${durTagEn}` : ""}]`;
        const body = `${cleanSubject}${settingNeeded ? `, ${lowerFirst(settingNeeded)}` : ""}${
          lightOnce ? `, ${lowerFirst(lightOnce)}` : ""
        }. ${tag}`;
        videoPrompt = finalizePromptPunctuation(body);
        break;
      }

      case "Hailuo (MiniMax)": {
        // Narasi akting & ekspresi karakter mengikuti alur kamera
        const parts = dedupeSentences([
          `In a ${lowerFirst(cam)}, ${subjectEnriched}${
            settingNeeded ? ` inside ${lowerFirst(settingNeeded)}` : ""
          }.`,
          `${capFirst(motion)} with ${tempoCue}${durTagEn ? ` over ${durTagEn}` : ""}.`,
          ...(lightOnce ? [`${capFirst(lightOnce)}.`] : []),
          ...(styleClean ? [`Visual look: ${styleClean}.`] : []),
          ...(dirClean ? [`Mood: ${capFirst(dirClean)}.`] : []),
          ...(speechPart ? [`${speechPart}.`] : []),
        ]);
        videoPrompt = finalizePromptPunctuation(parts.join(" "));
        break;
      }

      case "Wan": {
        // Format deskriptif ringkas terpisah pipe (|)
        const segments = [
          "[I2V]",
          styleClean,
          subjectEnriched,
          locAddsNewDetail ? locClean : "",
          lightOnce,
          `${cam}, ${motion}`,
          `${durTagEn ? `${durTagEn} ` : ""}${tempoCue}`,
        ]
          .map((s) => cleanPunctuationSpacing(s || "").replace(/[.]+$/, ""))
          .filter(Boolean);
        videoPrompt = segments.join(" | ");
        break;
      }

      case "Sora": {
        // Format kartu shot sutradara: SHOT / MOVEMENT / LOOK
        const sLines = [
          `SHOT${durTagEn ? ` (${durTagEn} · ${cam})` : ` (${cam})`}: ${subjectEnriched}${
            settingNeeded ? ` @ ${lowerFirst(settingNeeded)}` : ""
          }.`,
          `MOVEMENT: ${capFirst(motion)} (${tempoCue}).`,
          `LOOK: ${[styleClean, lowerFirst(lightOnce), lowerFirst(dirClean)].filter(Boolean).join("; ")}.`,
          ...(speechPart ? [`AUDIO: ${speechPart}.`] : []),
        ];
        videoPrompt = sLines.join("\n");
        break;
      }

      case "Omni 1.2 Flash":
      default: {
        // Instruksi image-to-video natural yang langsung merangkum subjek+aksi+lokasi+kamera+durasi+cahaya+gaya
        const parts = dedupeSentences([
          `${cam}${durTagEn ? ` (${durTagEn})` : ""}, ${lowerFirst(motion)} (${tempoCue}).`,
          `${subjectEnriched}${settingNeeded ? ` in ${lowerFirst(settingNeeded)}` : ""}.`,
          ...(lightOnce ? [`Lighting: ${capFirst(lightOnce)}.`] : []),
          ...(speechPart ? [`${speechPart}.`] : []),
          ...(styleClean ? [`Style: ${styleClean}.`] : []),
          ...(dirClean ? [`Direction: ${capFirst(dirClean)}.`] : []),
        ]);
        videoPrompt = finalizePromptPunctuation(parts.join(" "));
        break;
      }
    }

    const sanitizedVideoPrompt = allowPhoto
      ? videoPrompt
      : sanitizeNonRealisticPrompt(videoPrompt);

    return {
      targetModel: spec.id,
      videoPrompt: sanitizedVideoPrompt,
      negativePrompt: buildNegativePrompt(),
    };
  },
};
