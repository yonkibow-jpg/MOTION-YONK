import { AiApiError, generateFlexibleJsonOrText, generateJsonText } from "./ai";
import { normalizeLanguageOption } from "../config/languages";
import {
  DEFAULT_TARGET_VIDEO_MODEL,
  getTargetVideoModelSpec,
  TargetVideoModelId,
} from "../config/videoModels";
import { calculateCostScore, formatCostScore } from "./usage";
import { isQueueQuotaError } from "./queue";

// ============================================================================
// SHARED TYPES — ONE CENTRAL ENGINE FOR ALL 5 MOTIONKU TABS
// ============================================================================

export type AgentTabTool =
  | "story-studio"
  | "narrated-video"
  | "storyboard"
  | "comic"
  | "series";

export type AgentTempo = "lambat" | "sedang" | "cepat";

export interface AgentBibleCharacter {
  id: string;
  name: string;
  face: string;
  hair: string;
  age: string;
  outfit: string;
  signatureColors: string;
  voiceTraits?: string;
}

export interface SharedBibleLocation {
  id: string;
  name: string;
  visualDescription: string;
}

export interface AgentBibleLocation extends SharedBibleLocation {
  lighting: string;
}

/**
 * Satu Buku Karakter + Lokasi Bersama lintas semua tab.
 * HANYA menyimpan ciri tetap karakter & lokasi. Cahaya/pencahayaan disimpan terpisah per proyek.
 */
export interface SharedStoryBible {
  title: string;
  location: string;
  characters: AgentBibleCharacter[];
  locations?: SharedBibleLocation[];
  sourceTool?: AgentTabTool;
  updatedAt: number;
}

/**
 * Buku Cerita aktif milik satu proyek (memuat karakter + lokasi + pencahayaan khusus proyek itu).
 */
export interface AgentStoryBible extends SharedStoryBible {
  lighting: string;
  locations?: AgentBibleLocation[];
}

export interface AgentVoiceDirection {
  emotion: string;
  pace: "lambat" | "normal" | "cepat";
  pauseCue: string;
  pitchHint?: string;
  rateMultiplier?: number;
  pauseSec?: number;
}

export interface AgentCriticReport {
  checkedAt: number;
  passed: boolean;
  repairedOnce: boolean;
  issues: string[];
  repairReasons: string[];
  summary: string;
}

export interface AgentPromptCheckResult {
  passed: boolean;
  warnings: string[];
  checkedItems: number;
}

export interface AgentCostSummary {
  images: number;
  tts: number;
  videos: number;
  textCalls: number;
  totalCalls: number;
  score: number;
  label: string;
}

export interface BuiltPromptBundle {
  imagePrompt: string;
  videoPrompt: string;
  negativePrompt?: string;
  ttsStylePrompt: string;
  consistencyInjected: string[];
  effectiveStyleSentence?: string;
  resolvedLocation?: string;
}

// ============================================================================
// PROMPT CLEANING, PHOTOREALISTIC GUARD & DEDUPLICATION HELPERS
// ============================================================================

const GENERIC_FILLER_REGEX =
  /\b(ultra[- ]detailed|hyper[- ]detailed|highest\s+quality|high\s+quality|best\s+quality|cinematic\s+masterpiece|photorealistic\s+masterpiece|masterpiece|8k\s+resolution|4k\s+resolution|8k|4k|uhd|visually\s+stunning|stunning\s+visuals?|breathtaking|award[- ]winning|amazing\s+detail|insane\s+detail|intricate\s+details|dynamic\s+character\s+scene|expressive\s+character\s+scene)\b/gi;

const PHOTOREALISTIC_SYNONYM_REGEX =
  /\b(photorealistic|photorealism|photoreal|photo[- ]?realistic|photo[- ]?realism|foto[- ]?realistis|fotorealistis|realistic\s+photography|realistic\s+photo|hyper[- ]?realistic|hyper[- ]?realism|hyperrealistic|hyperrealism)\b/gi;

const NON_REALISTIC_STYLE_HINT_REGEX =
  /\b(stickman|stick[- ]?figure|chalkboard|chalk\s+illustration|flat\s+(?:vector\s+)?illustration|flat\s+vector|watercolor|anime|manga|comic|webtoon|cartoon|chibi|pixar(?:\s+3d)?|paper\s+cut[- ]?out|cut[- ]?out\s+diorama|claymation|stop[- ]?motion|2d\s+(?:illustrated|illustration|cartoon|character|art|flat|animated|animation|line|ink|vector)|hand[- ]drawn|hand[- ]painted|cel[- ]?shad(?:ing|ed)|line\s+art|ink\s+(?:lines?|outlines?|linework)|gouache|3d\s+(?:animated|animation|cartoon|stylized)|stylized\s+3d|gambar\s+datar|ilustrasi|kartun|komik|sketsa|coretan|cat\s+air|animasi\s+(?:2d|3d))\b/i;

const NON_REALISTIC_SUBJECT_HINT_REGEX =
  /\b(stickman|stick[- ]?figure|stick\s+character|2d[-\s]+(?:flat|character|drawing|cartoon|illustrated|illustration|animated|animation|stickman|art|line|ink|vector|style|cel|comic|manga|webtoon|anime|cat|dog|animal|bird|fox|rabbit|bear|robot|bot|mecha|boy|girl|kid|child|man|woman|hero|creature|monster|mascot|figure|sprite|pet|kucing|anjing|hewan|anak|karakter|tokoh)|3d[-\s]+(?:cartoon|animated|animation|stylized|pixar|cute|chibi|toy|mascot|character|robot|bot|illustration)|stylized\s+3d|robot\s+3d|bot\s+3d|pixar(?:\s+3d)?|flat\s+(?:illustration|2d|character|vector|art)|hand[- ]drawn|hand[- ]painted|cartoon|anime|manga|webtoon|comic(?:\s+(?:book|panel|art|strip|character|style))?|chibi|kawaii|cel[- ]?shad(?:ing|ed)|line\s+art|line\s+drawing|minimalist\s+line|clean\s+black\s+ink|black\s+ink\s+lines?|ink\s+(?:lines?|outlines?|linework|drawing)|illustrated|illustration|vector\s+art|watercolor|gouache|paper\s+cut[- ]?out|claymation|stop[- ]?motion|doodle|pencil\s+sketch|gambar\s+datar|gambar\s+2d|gambar\s+garis|garis\s+tinta|tinta\s+hitam|karakter\s+(?:stickman|2d|3d|kartun|anime|manga)|tokoh\s+(?:garis|kartun|2d|3d)|orang\s+lidi|manusia\s+lidi|ilustrasi|kartun|komik|animasi\s+(?:2d|3d)|cat\s+air|sketsa|coretan)\b/i;

const STYLIZED_3D_HINT_REGEX =
  /\b(pixar(?:\s+3d)?|3d[-\s]+(?:animated|animation|cartoon|stylized|cute|chibi|toy|mascot|character|robot|bot|illustration)|stylized\s+3d|robot\s+3d|bot\s+3d|animasi\s+3d|karakter\s+3d)\b/i;

const REALISTIC_STYLE_HINT_REGEX =
  /\b(photorealistic|photorealism|cinematic\s+realism|live[- ]action|documentary|smartphone\s+ugc)\b/i;

const PROMPT_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "with", "without", "in", "on", "at", "by", "of",
  "to", "from", "for", "into", "onto", "through", "beside", "near", "around",
  "over", "under", "against", "across", "showing", "overlooking", "illuminating",
  "casting", "streaming", "shining", "glowing", "featuring", "inside", "outside",
  "between", "next", "is", "are", "was", "were", "be", "has", "have", "its",
  "their", "his", "her", "this", "that", "very", "clean", "clear", "simple",
]);

function cleanPunctuationSpacing(text: string): string {
  return text
    .replace(/\(\s*\)/g, "")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/([,;:])\s*\./g, ".")
    .replace(/\.(\s*\.+)+/g, ".")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,.;:]+|[\s,;]+$/g, "")
    .trim();
}

function endWithSinglePeriod(text: string): string {
  const cleaned = cleanPunctuationSpacing(text).replace(/[.,;:]+$/, "").trim();
  return cleaned ? `${cleaned}.` : "";
}

function finalizePromptPunctuation(text: string): string {
  if (!text.trim()) return "";
  const cleaned = cleanPunctuationSpacing(text)
    .replace(/\s+([.,;!?])/g, "$1")
    .replace(/\.(\s*\.+)+/g, ".")
    .replace(/([,;:])\s*\./g, ".")
    .trim();
  if (!cleaned) return "";
  return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

const STICKMAN_HINT_REGEX =
  /\b(stickman|stick[- ]?figure|stick\s+character|karakter\s+stickman|orang\s+lidi|manusia\s+lidi|gambar\s+garis|tokoh\s+garis|thin\s+black\s+line|round\s+stickman)\b/i;

const GENERIC_LIGHTING_BOILERPLATE_REGEX =
  /\b(?:natural\s+motivated\s+lighting|motivated\s+lighting|consistent\s+(?:motivated\s+)?lighting|keep\s+screen\s+direction\s+and\s+motivated\s+lighting\s+consistent|natural\s+volumetric\s+lighting|atmospheric\s+lighting|cohesive\s+atmospheric\s+light|balanced\s+studio\s+lighting|natural\s+unforced\s+lighting|dramatic\s+rim\s+lighting|cinematic\s+rim\s+lighting|luminous\s+atmospheric\s+mood)\b/gi;

const CONCRETE_LIGHTING_REGEX =
  /\b(lighting:|sunlight|moonlight|daylight|sunrise|sunset|golden\s+hour|blue\s+hour|neon\s+light|warm\s+light|cool\s+light|soft\s+light|harsh\s+light|dim\s+light|candlelight|lamplight|street\s+lamp|desk\s+lamp|fluorescent|backlight|rim\s+light|overcast|ambient\s+glow|warm\s+glow|soft\s+glow|morning\s+light|evening\s+light|night\s+light|afternoon\s+light|cahaya\s+pagi|cahaya\s+malam|cahaya\s+hangat|sinar\s+matahari|cahaya\s+bulan|lampu)\b/i;

const REALISTIC_FILM_BOILERPLATE_REGEX =
  /\b(cinematic\s+realism(?:\s+movie\s+frame)?|movie\s+frame|35mm\s+film\s+grain|16mm\s+(?:indie\s+arthouse\s+)?film\s+still|organic\s+film\s+grain|film\s+grain|authentic\s+textures?|realistic\s+textures?|live[- ]action\s+skin\s+texture|live[- ]action(?:\s+(?:television\s+drama|movie|film)(?:\s+frame)?)?|3d\s+render(?:ed|ing)?|35mm\s+anamorphic\s+lens|photorealistic(?:\s+still\s+frame)?|dslr|raw\s+photo|real\s+skin\s+texture)\b/i;

const CONTRADICTORY_REALISTIC_CLAUSE_REGEX =
  /\b(cinematic\s+realism(?:\s+movie\s+frame)?|cinematic\s+realistic|realistic\s+cinematic|movie\s+frame|35mm\s+film\s+grain|16mm\s+(?:indie\s+arthouse\s+)?film\s+still|organic\s+film\s+grain|film\s+grain|authentic\s+textures?|realistic\s+textures?|live[- ]action\s+skin\s+texture|live[- ]action(?:\s+(?:television\s+drama|movie|film)(?:\s+frame)?)?|3d\s+render(?:ed|ing)?|35mm\s+anamorphic\s+lens|35mm\s+lens|natural\s+depth\s+of\s+field|shallow\s+depth\s+of\s+field|photorealistic(?:\s+still\s+frame)?|photorealism|photoreal|photo[- ]?realistic|photo[- ]?realism|foto[- ]?realistis|fotorealistis|realistic\s+photography|realistic\s+photo|hyper[- ]?realistic|hyper[- ]?realism|hyperrealistic|hyperrealism|dslr|raw\s+photo|real\s+skin\s+texture|skin\s+texture)\b/gi;

const LOCATION_KEYWORDS: Array<{ id: string; pattern: RegExp; defaultLabel: string }> = [
  { id: "kitchen", pattern: /\b(kitchen|dapur)\b/i, defaultLabel: "kitchen" },
  { id: "bedroom", pattern: /\b(bedroom|kamar\s+tidur|kamar)\b/i, defaultLabel: "bedroom" },
  { id: "bathroom", pattern: /\b(bathroom|washroom|kamar\s+mandi|toilet)\b/i, defaultLabel: "bathroom" },
  { id: "living-room", pattern: /\b(living\s+room|ruang\s+tamu|ruang\s+keluarga)\b/i, defaultLabel: "living room" },
  { id: "dining-room", pattern: /\b(dining\s+room|ruang\s+makan)\b/i, defaultLabel: "dining room" },
  { id: "hallway", pattern: /\b(hallway|corridor|lorong|koridor)\b/i, defaultLabel: "hallway" },
  { id: "balcony", pattern: /\b(balcony|balkon|terrace|teras)\b/i, defaultLabel: "balcony" },
  { id: "backyard", pattern: /\b(backyard|halaman\s+belakang|courtyard)\b/i, defaultLabel: "backyard" },
  { id: "garden", pattern: /\b(garden|taman|yard|halaman)\b/i, defaultLabel: "garden" },
  { id: "rooftop", pattern: /\b(rooftop|atap)\b/i, defaultLabel: "rooftop" },
  { id: "garage", pattern: /\b(garage|garasi)\b/i, defaultLabel: "garage" },
  { id: "office", pattern: /\b(office|kantor|workspace|ruang\s+kerja)\b/i, defaultLabel: "office" },
  { id: "classroom", pattern: /\b(classroom|kelas|ruang\s+kelas)\b/i, defaultLabel: "classroom" },
  { id: "school", pattern: /\b(school|sekolah|campus|kampus)\b/i, defaultLabel: "school" },
  { id: "library", pattern: /\b(library|perpustakaan)\b/i, defaultLabel: "library" },
  { id: "cafe", pattern: /\b(cafe|café|coffee\s+shop|kafe|kedai\s+kopi)\b/i, defaultLabel: "cafe" },
  { id: "restaurant", pattern: /\b(restaurant|restoran|warung|diner)\b/i, defaultLabel: "restaurant" },
  { id: "market", pattern: /\b(supermarket|market|pasar|grocery\s+store|minimarket)\b/i, defaultLabel: "market" },
  { id: "store", pattern: /\b(store|shop|toko|mall|boutique)\b/i, defaultLabel: "store" },
  { id: "hospital", pattern: /\b(hospital|clinic|rumah\s+sakit|klinik)\b/i, defaultLabel: "hospital" },
  { id: "station", pattern: /\b(train\s+station|station|stasiun|terminal)\b/i, defaultLabel: "station" },
  { id: "train", pattern: /\b(train|subway|kereta|mrt)\b/i, defaultLabel: "train" },
  { id: "car", pattern: /\b(car\s+interior|inside\s+(?:a|the)\s+car|mobil)\b/i, defaultLabel: "car interior" },
  { id: "alley", pattern: /\b(alley|alleyway|gang|lorong\s+kota)\b/i, defaultLabel: "alley" },
  { id: "street", pattern: /\b(street|sidewalk|road|jalan\s+raya|jalan|trotoar)\b/i, defaultLabel: "street" },
  { id: "park", pattern: /\b(park|taman\s+kota|playground)\b/i, defaultLabel: "park" },
  { id: "forest", pattern: /\b(forest|woods|jungle|hutan)\b/i, defaultLabel: "forest" },
  { id: "beach", pattern: /\b(beach|shore|seaside|pantai)\b/i, defaultLabel: "beach" },
  { id: "mountain", pattern: /\b(mountain|hilltop|gunung|bukit)\b/i, defaultLabel: "mountain" },
  { id: "river", pattern: /\b(river|lake|sungai|danau)\b/i, defaultLabel: "riverbank" },
  { id: "studio", pattern: /\b(studio|panggung|stage)\b/i, defaultLabel: "studio" },
  { id: "house-exterior", pattern: /\b(front\s+door|porch|outside\s+(?:the\s+)?house|depan\s+rumah)\b/i, defaultLabel: "front porch" },
];

type TimeOfDayBucket = "morning" | "day" | "evening" | "night";

function detectTimeOfDay(text: string): TimeOfDayBucket | null {
  if (!text.trim()) return null;
  if (/\b(night|midnight|moonlight|nighttime|malam|tengah\s+malam|larut\s+malam|dini\s+hari|cahaya\s+bulan)\b/i.test(text)) {
    return "night";
  }
  if (/\b(sunset|dusk|twilight|senja|petang|magrib|golden\s+hour)\b/i.test(text)) {
    return "evening";
  }
  if (/\b(morning|sunrise|dawn|breakfast|pagi|fajar|sarapan|bangun\s+tidur|wakes?\s+up)\b/i.test(text)) {
    return "morning";
  }
  if (/\b(noon|midday|afternoon|daylight|daytime|bright\s+day|sunlit|siang|tengah\s+hari|sore|terik)\b/i.test(text)) {
    return "day";
  }
  return null;
}

function isTimeOfDayContradictory(a: TimeOfDayBucket | null, b: TimeOfDayBucket | null): boolean {
  if (!a || !b || a === b) return false;
  if ((a === "morning" || a === "day") && b === "night") return true;
  if (a === "night" && (b === "morning" || b === "day")) return true;
  return false;
}

function fallbackLightingForTime(time: TimeOfDayBucket): string {
  switch (time) {
    case "morning":
      return "soft morning daylight";
    case "day":
      return "clear natural daylight";
    case "evening":
      return "warm sunset light";
    case "night":
      return "cool night ambient light";
  }
}

/**
 * Cegah kontradiksi waktu/cahaya (mis. adegan pagi/siang tapi cahaya proyek malam/bulan,
 * atau adegan malam tapi cahaya proyek matahari pagi).
 */
export function resolveConsistentLighting(params: {
  sceneText: string;
  lighting?: string;
  allowPhotorealistic?: boolean;
}): { lighting: string; hadContradiction: boolean; sceneHasOwnLighting: boolean } {
  const allowPhoto = params.allowPhotorealistic !== false;
  const cleanScene = cleanPunctuationSpacing(params.sceneText);
  const rawLight = cleanPunctuationSpacing(
    allowPhoto ? params.lighting ?? "" : stripNonRealisticConflicts(params.lighting ?? "")
  ).replace(/[.]+$/, "");

  const sceneHasOwnLighting = hasConcreteLightingMention(cleanScene);
  const sceneTime = detectTimeOfDay(cleanScene);
  const lightTime = detectTimeOfDay(rawLight);

  if (sceneHasOwnLighting) {
    // Jika adegan sendiri sudah menyebut cahaya konkret (mis. "glowing package", "warm morning sunlight"),
    // jangan tumpuk cahaya proyek yang berbeda/kontradiktif.
    return {
      lighting: "",
      hadContradiction: isTimeOfDayContradictory(sceneTime, lightTime),
      sceneHasOwnLighting: true,
    };
  }

  if (isTimeOfDayContradictory(sceneTime, lightTime) && sceneTime) {
    return {
      lighting: fallbackLightingForTime(sceneTime),
      hadContradiction: true,
      sceneHasOwnLighting: false,
    };
  }

  if (rawLight) {
    return { lighting: rawLight, hadContradiction: false, sceneHasOwnLighting: false };
  }

  if (sceneTime) {
    return {
      lighting: fallbackLightingForTime(sceneTime),
      hadContradiction: false,
      sceneHasOwnLighting: false,
    };
  }

  return { lighting: "", hadContradiction: false, sceneHasOwnLighting: false };
}

export function sanitizeNonRealisticPrompt(text: string): string {
  if (!text.trim()) return "";
  const cleanLine = (line: string): string =>
    cleanPunctuationSpacing(
      line
        .replace(CONTRADICTORY_REALISTIC_CLAUSE_REGEX, "")
        .replace(/\(\s*[,.;:\s]*\)/g, "")
        .replace(/\s*,\s*,+/g, ", ")
        .replace(/\(\s*,\s*/g, "(")
        .replace(/\s*,\s*\)/g, ")")
        .replace(/\s*;\s*;+/g, "; ")
        .replace(/\b(?:Style|Visual\s+aesthetic\s+follows|Visual\s+look|Look)\s*:\s*(?=[.;|]|$)/gi, "")
        .replace(/\b(?:with|under|and)\s+(?=[.,;:|]|$)/gi, "")
        .replace(/^[\s,;:.|]+/, "")
    )
      .replace(/^\s*(?:Style|Visual\s+look|LOOK)\s*:\s*\.?\s*$/i, "")
      .trim();

  if (!text.includes("\n")) {
    return cleanLine(text);
  }
  return text
    .split("\n")
    .map(cleanLine)
    .filter(Boolean)
    .join("\n");
}

function stripNonRealisticConflicts(text: string): string {
  return sanitizeNonRealisticPrompt(text);
}

const BILINGUAL_TRAIT_SYNONYMS: Array<[string, RegExp]> = [
  ["collar", /\b(kalung|collar|necklace|choker)\b/i],
  ["scarf", /\b(syal|scarf|muffler)\b/i],
  ["hat", /\b(topi|hat|cap|beanie|helmet|helm)\b/i],
  ["jacket", /\b(jaket|jacket|coat|mantel|hoodie)\b/i],
  ["glasses", /\b(kacamata|glasses|spectacles)\b/i],
  ["bag", /\b(tas|bag|backpack|ransel)\b/i],
  ["ribbon", /\b(pita|ribbon|bow)\b/i],
  ["shirt", /\b(baju|kaos|kemeja|shirt|t-?shirt|tee)\b/i],
  ["pants", /\b(celana|pants|trousers|jeans)\b/i],
  ["shoes", /\b(sepatu|shoes|boots|sneakers)\b/i],
  ["blue", /\b(biru|blue|azure|navy|sky[- ]?blue|pastel\s+blue)\b/i],
  ["red", /\b(merah|red|crimson|maroon)\b/i],
  ["green", /\b(hijau|green|emerald|sage)\b/i],
  ["yellow", /\b(kuning|yellow|gold|golden|amber)\b/i],
  ["orange", /\b(oren|oranye|orange|ginger|tangerine)\b/i],
  ["pink", /\b(merah\s+muda|pink|rose)\b/i],
  ["black", /\b(hitam|black|dark\s+ink)\b/i],
  ["white", /\b(putih|white)\b/i],
  ["pastel", /\b(pastel)\b/i],
  ["brown", /\b(cokelat|coklat|brown)\b/i],
  ["gray", /\b(abu[- ]?abu|gray|grey)\b/i],
  ["fur", /\b(bulu|rambut|fur|hair)\b/i],
  ["eyes", /\b(mata|eyes?)\b/i],
];

function extractCanonicalTraitKeys(text: string): { nouns: Set<string>; colors: Set<string> } {
  const nounKeys = new Set(["collar", "scarf", "hat", "jacket", "glasses", "bag", "ribbon", "shirt", "pants", "shoes", "fur", "eyes"]);
  const nouns = new Set<string>();
  const colors = new Set<string>();
  for (const [key, rx] of BILINGUAL_TRAIT_SYNONYMS) {
    if (rx.test(text)) {
      if (nounKeys.has(key)) nouns.add(key);
      else colors.add(key);
    }
  }
  return { nouns, colors };
}

function isTraitAlreadyCovered(haystack: string, trait: string): boolean {
  const hayClean = cleanPunctuationSpacing(haystack).toLowerCase();
  const trClean = cleanPunctuationSpacing(trait).replace(/[.]+$/, "").toLowerCase();
  if (!trClean || !hayClean) return false;
  if (isContentPhraseCovered(hayClean, trClean)) return true;

  const hayKeys = extractCanonicalTraitKeys(hayClean);
  const trKeys = extractCanonicalTraitKeys(trClean);
  // Pastikan SEMUA warna kunci pada trait benar-benar ada di haystack (jangan anggap cocok jika ada warna yang hilang, mis. "oren" hilang walau "putih" ada)
  const missingColors = [...trKeys.colors].filter((col) => !hayKeys.colors.has(col));
  if (missingColors.length > 0) {
    return false;
  }

  const trTokens = extractContentTokens(trClean);
  const hayTokens = new Set(extractContentTokens(hayClean));
  // Jika trait murni warna (mis. "oren" atau "oren, putih"), cukup semua warna kanonik cocok secara bilingual
  if (trKeys.nouns.size === 0 && trKeys.colors.size > 0 && trTokens.length <= trKeys.colors.size) {
    return true;
  }
  if (trTokens.length >= 2) {
    const shared = trTokens.filter((t) => hayTokens.has(t));
    if (shared.length / trTokens.length >= 0.65) return true;
  }

  for (const noun of trKeys.nouns) {
    if (hayKeys.nouns.has(noun)) {
      // Kalau benda aksesori/fitur sama (mis. kalung/collar, bulu/fur, mata/eyes) & SEMUA warna kunci sudah cocok (atau tanpa warna spesifik), anggap sudah tercakup
      const colorOverlap =
        trKeys.colors.size === 0 ||
        [...trKeys.colors].every((col) => hayKeys.colors.has(col));
      if (colorOverlap) return true;
    }
  }
  return false;
}

function stripLeadingOrDuplicateShotMention(subject: string, camera: string): string {
  const cleanSub = cleanPunctuationSpacing(subject);
  const cleanCam = cleanPunctuationSpacing(camera).replace(/[.]+$/, "").trim();
  if (!cleanSub || !cleanCam) return cleanSub;

  const camNorm = cleanCam.toLowerCase();
  const shotPatterns: string[] = [
    escapeRegExp(camNorm),
    // Tangkap variasi tanpa kata "shot" (mis. "medium close-up" vs "medium shot")
    escapeRegExp(camNorm.replace(/\s+shot$/i, "").trim()).length >= 5
      ? `${escapeRegExp(camNorm.replace(/\s+shot$/i, "").trim())}(?:\\s+shot)?`
      : "",
  ].filter(Boolean);

  let out = cleanSub;
  for (const pat of shotPatterns) {
    // 1. Awal kalimat: "Medium shot of Mochi..." / "Medium shot: Mochi..." / "Medium shot, Mochi..."
    out = out.replace(
      new RegExp(`^\\s*${pat}(?:\\s+(?:of|showing|on|featuring))?(?:\\s*[:,-]|\\s+)`, "i"),
      ""
    );
    // 2. Dalam kurung atau koma terpisah: "(medium shot)" / ", medium shot"
    out = out.replace(new RegExp(`\\s*\\(\\s*${pat}\\s*\\)`, "gi"), "");
    out = out.replace(new RegExp(`,\\s*${pat}\\b(?=\\s*[,.;]|$)`, "gi"), "");
  }
  return cleanPunctuationSpacing(out).replace(/^[\s,.;:-]+/, "");
}

function isDanglingConnectorStart(text: string): boolean {
  return /^(?:with|and|or|of|on|at|to|from|by|near|showing|featuring|including|dan|dengan|di|dalam|yang)\b/i.test(
    text.trim()
  );
}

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

function dedupeSentences(parts: string[]): string[] {
  const out: string[] = [];
  const seenNorm = new Set<string>();
  for (const raw of parts) {
    const cleaned = cleanPunctuationSpacing(raw);
    if (!cleaned) continue;
    const norm = cleaned.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
    if (!norm || seenNorm.has(norm)) continue;
    seenNorm.add(norm);
    out.push(cleaned);
  }
  return out;
}

export function shouldAllowPhotorealistic(params: {
  styleName?: string;
  styleSentence: string;
  contextTexts?: Array<string | undefined>;
}): boolean {
  const styleText = `${params.styleName ?? ""} ${params.styleSentence}`.trim();
  if (NON_REALISTIC_STYLE_HINT_REGEX.test(styleText)) {
    return false;
  }
  const subjectText = (params.contextTexts ?? [])
    .filter((t): t is string => Boolean(t && t.trim()))
    .join(" ");
  if (NON_REALISTIC_SUBJECT_HINT_REGEX.test(subjectText)) {
    return false;
  }
  return REALISTIC_STYLE_HINT_REGEX.test(styleText);
}

/**
 * Sesuaikan kalimat gaya agar mengikuti bentuk karakter (mis. stickman / 2D).
 * Jangan pernah mempertahankan "Cinematic realism movie frame, 35mm film grain, authentic textures"
 * ketika karakter atau konteksnya adalah stickman atau ilustrasi 2D.
 */
export function resolveEffectiveStyleSentence(params: {
  styleName?: string;
  styleSentence: string;
  contextTexts?: Array<string | undefined>;
}): string {
  const rawStyle = cleanPunctuationSpacing(params.styleSentence);
  if (!rawStyle) return "";

  const allowPhoto = shouldAllowPhotorealistic(params);
  const subjectText = (params.contextTexts ?? [])
    .filter((t): t is string => Boolean(t && t.trim()))
    .join(" ");
  const hasRealisticStyle =
    REALISTIC_STYLE_HINT_REGEX.test(rawStyle) ||
    REALISTIC_FILM_BOILERPLATE_REGEX.test(rawStyle);

  if (hasRealisticStyle && !allowPhoto) {
    const keepNoText = /\bno\s+(?:speech\s+bubbles|text|watermarks?)\b/i.test(rawStyle)
      ? "no text or watermarks"
      : "";
    if (STICKMAN_HINT_REGEX.test(subjectText)) {
      return finalizePromptPunctuation(
        [
          "2D stickman illustration",
          "clean black ink lines",
          "expressive poses",
          "cohesive color grading",
          keepNoText,
        ]
          .filter(Boolean)
          .join(", ")
      );
    }
    if (STYLIZED_3D_HINT_REGEX.test(subjectText)) {
      const hasRobot = /\b(robot|bot|mecha)\b/i.test(subjectText);
      return finalizePromptPunctuation(
        [
          hasRobot
            ? "stylized 3D animated character illustration"
            : "stylized 3D animated illustration",
          hasRobot
            ? "smooth matte and painted metallic surfaces"
            : "smooth matte surfaces",
          "expressive rounded shapes",
          "cohesive lighting",
          keepNoText,
        ]
          .filter(Boolean)
          .join(", ")
      );
    }
    if (/\bmanga\b/i.test(subjectText)) {
      const isBw = /\b(b&w|bw|black[- ]and[- ]white|monochrome|hitam[- ]putih)\b/i.test(
        subjectText
      );
      return finalizePromptPunctuation(
        (isBw
          ? [
              "black-and-white Japanese manga illustration",
              "crisp ink linework",
              "classic screentone shading",
              keepNoText,
            ]
          : [
              "full-color Japanese manga illustration",
              "crisp ink lines",
              "vibrant cel shading",
              keepNoText,
            ]
        )
          .filter(Boolean)
          .join(", ")
      );
    }
    if (/\bwebtoon\b/i.test(subjectText)) {
      return finalizePromptPunctuation(
        [
          "2D webtoon digital illustration",
          "crisp smooth line art",
          "soft cel shading",
          "cohesive color palette",
          keepNoText,
        ]
          .filter(Boolean)
          .join(", ")
      );
    }
    if (/\b(comic|komik)\b/i.test(subjectText)) {
      return finalizePromptPunctuation(
        [
          "2D comic book illustration",
          "bold ink contours",
          "expressive shading",
          "cohesive color palette",
          keepNoText,
        ]
          .filter(Boolean)
          .join(", ")
      );
    }
    if (/\banime\b/i.test(subjectText)) {
      return finalizePromptPunctuation(
        ["2D anime illustration", "clean line art", "cel shading", "cohesive color palette", keepNoText]
          .filter(Boolean)
          .join(", ")
      );
    }
    if (/\b(watercolor|gouache|cat\s+air)\b/i.test(subjectText)) {
      return finalizePromptPunctuation(
        [
          "hand-painted watercolor illustration",
          "soft pigment washes",
          "delicate line accents",
          "cohesive palette",
          keepNoText,
        ]
          .filter(Boolean)
          .join(", ")
      );
    }
    if (/\b(flat\s+(?:vector|illustration|2d)|gambar\s+datar)\b/i.test(subjectText)) {
      return finalizePromptPunctuation(
        ["2D flat illustration", "clean geometric shapes", "cohesive palette", keepNoText]
          .filter(Boolean)
          .join(", ")
      );
    }
    if (/\b(cartoon|kartun)\b/i.test(subjectText)) {
      return finalizePromptPunctuation(
        [
          "2D cartoon illustration",
          "clean bold ink outlines",
          "expressive shapes",
          "cohesive color palette",
          keepNoText,
        ]
          .filter(Boolean)
          .join(", ")
      );
    }
    return finalizePromptPunctuation(
      [
        "2D illustration",
        "clean black ink lines",
        "expressive shapes",
        "cohesive color grading",
        keepNoText,
      ]
        .filter(Boolean)
        .join(", ")
    );
  }

  return allowPhoto ? rawStyle : sanitizeNonRealisticPrompt(rawStyle);
}

function stripGenericLightingBoilerplate(text: string): string {
  if (!text.trim()) return "";
  return cleanPunctuationSpacing(text.replace(GENERIC_LIGHTING_BOILERPLATE_REGEX, ""))
    .replace(/\bwith\s+consistent\s+and\b/gi, "with")
    .replace(/\bkeep\s+screen\s+direction\s+and\s+consistent\b/gi, "keep screen direction consistent")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/,\s*\./g, ".")
    .trim();
}

function hasConcreteLightingMention(text: string): boolean {
  return CONCRETE_LIGHTING_REGEX.test(text);
}

function extractLocationPhraseAroundMatch(text: string, pattern: RegExp, fallback: string): string {
  const prepRx = new RegExp(
    `\\b(?:in|inside|at|into|across|from|outside|di|dalam)\\s+(?:the\\s+|a\\s+|an\\s+)?([a-zA-Z0-9' -]{0,28}${pattern.source}[a-zA-Z0-9' -]{0,24})`,
    "i"
  );
  const prepMatch = text.match(prepRx);
  if (prepMatch?.[1]) {
    const cleaned = cleanPunctuationSpacing(
      prepMatch[1].split(/[,.;]|(?:\s+(?:while|holding|looking|pouring|walking|running|sitting|standing|talking|smiling|with\s+(?:a\s+)?(?:smile|cup|mug|phone|book|bag))\b)/i)[0] || ""
    );
    if (cleaned.length >= 3 && cleaned.length <= 55) {
      return cleaned;
    }
  }
  return fallback;
}

/**
 * Deteksi lokasi spesifik milik satu adegan/frame dari teks prompt-nya.
 * Jika adegan menyebut lokasi berbeda dari lokasi utama proyek (mis. dapur vs kamar),
 * kembalikan lokasi adegan itu sendiri agar baris Setting tidak memakai lokasi proyek yang salah.
 */
export function detectSceneLocationFromText(
  sceneText: string,
  defaultProjectLocation?: string
): string | undefined {
  const cleanScene = sceneText.trim();
  if (!cleanScene) return undefined;
  const cleanDefault = (defaultProjectLocation || "").trim();

  const defaultMatches = new Set(
    LOCATION_KEYWORDS.filter((kw) => kw.pattern.test(cleanDefault)).map((kw) => kw.id)
  );
  const sceneMatches = LOCATION_KEYWORDS.filter((kw) => kw.pattern.test(cleanScene));

  if (sceneMatches.length === 0) return undefined;

  // Prioritaskan lokasi di teks adegan yang BERBEDA dari lokasi utama proyek
  const differentLoc = sceneMatches.find((kw) => !defaultMatches.has(kw.id));
  if (differentLoc) {
    return extractLocationPhraseAroundMatch(
      cleanScene,
      differentLoc.pattern,
      differentLoc.defaultLabel
    );
  }

  // Jika cocok dengan lokasi proyek, tetap biarkan undefined agar fallback normal memakai detail proyek
  return undefined;
}

export function stripPhotorealisticTerms(text: string): string {
  if (!text.trim()) return "";
  return cleanPunctuationSpacing(text.replace(PHOTOREALISTIC_SYNONYM_REGEX, ""));
}

export function stripGenericPromptFiller(text: string): string {
  if (!text.trim()) return "";
  return cleanPunctuationSpacing(text.replace(GENERIC_FILLER_REGEX, ""));
}

function sanitizeImageOnlySubject(text: string, stripComicNoText = false): string {
  if (!text.trim()) return "";
  let out = stripGenericPromptFiller(text)
    // Pisahkan agar arahan gerak kamera video & suara tidak bocor ke prompt gambar statis
    .replace(
      /\b(?:slow|gentle|quick|fast|smooth)\s+(?:pan|tilt|zoom(?:\s+in|\s+out)?|dolly|push[- ]in|pull[- ]out|tracking)\b[^,.]*[,.]?/gi,
      ""
    )
    .replace(/\bcamera\s+(?:slowly\s+|gently\s+|quickly\s+)?(?:pans?|tilts?|zooms?|tracks?|dollies|pushes)\b[^,.]*[,.]?/gi, "")
    .replace(/\bwhip\s+pan\b[^,.]*[,.]?/gi, "")
    .replace(
      /\b(?:tts|voiceover|speaking\s+rate|pitch\s*:|pause\s+\d+(?:\.\d+)?\s*s(?:ec)?|bgm|background\s+music|sound\s+effects?)\b[^,.]*[,.]?/gi,
      ""
    );
  if (stripComicNoText) {
    out = out
      .replace(/\b(?:comic\s+panel\s+artwork\s+)?without\s+any\s+text\b[^,.]*[,.]?/gi, "")
      .replace(/\bstrictly\s+no\s+speech\s+bubbles\b[^,.]*[,.]?/gi, "")
      .replace(/\bno\s+(?:speech\s+bubbles|text|captions|letters|watermarks|subtitles|sound\s+effects?)\b[^,.]*[,.]?/gi, "");
  }
  return cleanPunctuationSpacing(out);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractContentTokens(phrase: string): string[] {
  return phrase
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !PROMPT_STOPWORDS.has(w));
}

function isNoTextProhibitionCovered(haystackLower: string, clauseLower: string): boolean {
  const isProhibitionClause =
    /\b(?:strictly\s+)?no\s+(?:speech\s+bubbles?|text|captions?|letters?|watermarks?|subtitles?|labels?)\b/i.test(
      clauseLower
    ) ||
    /\bwithout\s+(?:any\s+)?(?:speech\s+bubbles?|text|captions?|letters?|watermarks?|subtitles?)\b/i.test(
      clauseLower
    );
  if (!isProhibitionClause) return false;
  if (
    !/\b(?:no|without)\s+(?:any\s+)?(?:speech\s+bubbles?|text|captions?|letters?|watermarks?|subtitles?)\b/i.test(
      haystackLower
    )
  ) {
    return false;
  }
  const tokens: Array<[string, RegExp]> = [
    ["text", /\b(?:no|without)\s+(?:any\s+)?(?:[^.,;]*\b)?text\b/i],
    ["watermarks", /\b(?:no|without)\s+(?:any\s+)?(?:[^.,;]*\b)?watermarks?\b/i],
    ["bubbles", /\b(?:no|without)\s+(?:any\s+)?(?:[^.,;]*\b)?speech\s+bubbles?\b/i],
    ["captions", /\b(?:no|without)\s+(?:any\s+)?(?:[^.,;]*\b)?captions?\b/i],
    ["letters", /\b(?:no|without)\s+(?:any\s+)?(?:[^.,;]*\b)?letters?\b/i],
    ["subtitles", /\b(?:no|without)\s+(?:any\s+)?(?:[^.,;]*\b)?subtitles?\b/i],
    ["labels", /\b(?:no|without)\s+(?:any\s+)?(?:[^.,;]*\b)?labels?\b/i],
  ];
  const required = tokens.filter(([, rx]) => rx.test(clauseLower));
  if (required.length === 0) return true;
  return required.every(([, rx]) => rx.test(haystackLower));
}

function isContentPhraseCovered(haystackText: string, candidateClause: string): boolean {
  const haystackClean = cleanPunctuationSpacing(haystackText).toLowerCase();
  const candClean = cleanPunctuationSpacing(candidateClause)
    .replace(/[.]+$/, "")
    .toLowerCase();
  if (!candClean || candClean.length < 3 || !haystackClean) return false;
  if (haystackClean.includes(candClean)) return true;
  if (isNoTextProhibitionCovered(haystackClean, candClean)) return true;

  const candTokens = extractContentTokens(candClean);
  if (candTokens.length === 0) return false;
  if (candTokens.length === 1) {
    return new RegExp(`\\b${escapeRegExp(candTokens[0])}\\b`, "i").test(haystackClean);
  }
  const candJoined = candTokens.join(" ");
  const haystackTokensJoined = extractContentTokens(haystackClean).join(" ");
  if (haystackTokensJoined.includes(candJoined)) return true;

  if (candTokens.length >= 2) {
    let matchedBigrams = 0;
    const totalBigrams = candTokens.length - 1;
    for (let i = 0; i < totalBigrams; i++) {
      const bigram = `${candTokens[i]} ${candTokens[i + 1]}`;
      if (haystackTokensJoined.includes(bigram)) {
        matchedBigrams++;
      }
    }
    if (matchedBigrams === totalBigrams) return true;
  }
  return false;
}

function isPhrasePresent(haystackLower: string, phrase: string): boolean {
  return isContentPhraseCovered(haystackLower, phrase);
}

/**
 * Hapus pengulangan sub-frasa/klausa latar/gaya/larangan di kandidat kalimat jika
 * elemen tersebut sudah ada di `existingText`, sekaligus cegah duplikasi internal.
 */
function filterRedundantClausesAndPhrases(existingText: string, candidate: string): string {
  const rawClean = cleanPunctuationSpacing(candidate).replace(/[.]+$/, "").trim();
  if (!rawClean) return "";

  const seenParts: string[] = [existingText];
  const commaClauses = rawClean
    .split(/\s*[,;]\s*/)
    .map((c) => c.trim())
    .filter(Boolean);

  const keptClauses: string[] = [];

  for (let clause of commaClauses) {
    clause = clause.replace(/^(?:and|or)\s+/i, "").trim();
    if (!clause) continue;

    const currentHaystack = seenParts.join(" ");
    if (isContentPhraseCovered(currentHaystack, clause)) {
      continue;
    }

    // Pecah frasa preposisi seperti "Cozy bedroom with a tall window" atau
    // "Soft moonlight through the tall window from the night sky"
    const prepSplit = clause.split(
      /\s+(?=(?:with|featuring|including|through|from|onto|into|beside|near|by|around|under|over|across|against|showing|overlooking)\s+)/i
    );
    if (prepSplit.length > 1) {
      const head = prepSplit[0].trim();
      const keptSegs: string[] = [];
      if (head && !isContentPhraseCovered(currentHaystack, head)) {
        keptSegs.push(head);
      }
      for (let i = 1; i < prepSplit.length; i++) {
        const seg = prepSplit[i].trim();
        const prepMatch = seg.match(
          /^((?:with|featuring|including|through|from|onto|into|beside|near|by|around|under|over|across|against|showing|overlooking)\s+)(.+)$/i
        );
        if (!prepMatch) {
          if (!isContentPhraseCovered(currentHaystack, seg)) keptSegs.push(seg);
          continue;
        }
        const [, prepPrefix, body] = prepMatch;
        const andItems = body
          .split(/\s+\band\b\s+/i)
          .map((x) => x.trim())
          .filter(Boolean);
        const keptBodyItems = andItems.filter(
          (item) => !isContentPhraseCovered(seenParts.concat(keptSegs).join(" "), item)
        );
        if (keptBodyItems.length > 0) {
          keptSegs.push(`${prepPrefix}${keptBodyItems.join(" and ")}`);
        }
      }
      clause = keptSegs
        .join(" ")
        .replace(
          /\s+(?:streaming|shining|glowing|casting|illuminating|passing|pouring|spilling)$/i,
          ""
        )
        .trim();
      if (!clause || isContentPhraseCovered(currentHaystack, clause)) {
        continue;
      }
    }

    keptClauses.push(clause);
    seenParts.push(clause);
  }

  return cleanPunctuationSpacing(keptClauses.join(", ")).replace(/[.,;:]+$/, "").trim();
}

function stripRedundantStyleBoilerplateFromSubject(
  subject: string,
  styleSentence: string
): string {
  if (!subject.trim()) return "";
  const styleClauses = styleSentence
    .split(/\s*[,;]\s*/)
    .map((c) => cleanPunctuationSpacing(c).replace(/[.]+$/, "").trim())
    .filter((c) => c.length >= 6);
  if (styleClauses.length === 0) return cleanPunctuationSpacing(subject);

  const clauses = subject
    .split(/\s*[,;]\s*/)
    .map((c) => c.trim())
    .filter(Boolean);
  const kept = clauses.filter((cl) => {
    const clNorm = cleanPunctuationSpacing(cl).replace(/[.]+$/, "");
    if (!clNorm) return false;
    return !styleClauses.some((sc) => {
      if (isNoTextProhibitionCovered(sc.toLowerCase(), clNorm.toLowerCase())) return true;
      const clTokens = extractContentTokens(clNorm);
      const scTokens = extractContentTokens(sc);
      return (
        clTokens.length >= 2 &&
        clTokens.length <= 5 &&
        scTokens.join(" ").includes(clTokens.join(" "))
      );
    });
  });

  const out = cleanPunctuationSpacing(kept.join(", "));
  return out || cleanPunctuationSpacing(subject);
}

// ============================================================================
// 2. PENJAGA KONSISTENSI — SHARED STORY BIBLE STORE & RELEVANT-ONLY GUARD
// ============================================================================

const SHARED_BIBLE_STORAGE_KEY = "motionku_shared_story_bible_v1";

export function loadSharedStoryBible(): SharedStoryBible | null {
  try {
    const raw = localStorage.getItem(SHARED_BIBLE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SharedStoryBible>;
    if (!parsed || typeof parsed !== "object") return null;
    const chars = Array.isArray(parsed.characters) ? parsed.characters : [];
    const locs = Array.isArray(parsed.locations) ? parsed.locations : [];
    const hasContent =
      Boolean(parsed.location?.trim()) ||
      chars.length > 0 ||
      locs.length > 0;
    if (!hasContent) return null;
    return {
      title: String(parsed.title || "Cerita Bersama"),
      location: String(parsed.location || ""),
      characters: chars.map((c, idx) => ({
        id: String(c?.id || `shared_ch_${idx + 1}`),
        name: String(c?.name || `Karakter ${idx + 1}`),
        face: String(c?.face || ""),
        hair: String(c?.hair || ""),
        age: String(c?.age || ""),
        outfit: String(c?.outfit || ""),
        signatureColors: String(c?.signatureColors || ""),
        voiceTraits: c?.voiceTraits ? String(c.voiceTraits) : undefined,
      })),
      locations: locs.map((l, idx) => ({
        id: String(l?.id || `shared_loc_${idx + 1}`),
        name: String(l?.name || `Lokasi ${idx + 1}`),
        visualDescription: String(l?.visualDescription || ""),
      })),
      sourceTool: parsed.sourceTool,
      updatedAt: Number(parsed.updatedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveSharedStoryBible(
  bible: SharedStoryBible | AgentStoryBible
): SharedStoryBible {
  // Buku bersama HANYA menyimpan karakter & lokasi tetap. Pencahayaan tidak pernah disimpan di sini.
  const clean: SharedStoryBible = {
    title: bible.title.trim() || "Cerita Bersama",
    location: bible.location.trim(),
    characters: bible.characters.map((c, idx) => ({
      id: c.id || `ch_${idx + 1}`,
      name: c.name.trim() || `Karakter ${idx + 1}`,
      face: c.face.trim(),
      hair: c.hair.trim(),
      age: c.age.trim(),
      outfit: c.outfit.trim(),
      signatureColors: c.signatureColors.trim(),
      voiceTraits: c.voiceTraits?.trim() || undefined,
    })),
    locations: bible.locations?.map((l, idx) => ({
      id: l.id || `loc_${idx + 1}`,
      name: l.name.trim() || `Lokasi ${idx + 1}`,
      visualDescription: l.visualDescription.trim(),
    })),
    sourceTool: bible.sourceTool,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(SHARED_BIBLE_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
  return clean;
}

export function clearSharedStoryBible(): void {
  try {
    localStorage.removeItem(SHARED_BIBLE_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function formatSharedBiblePromptContext(bible: SharedStoryBible | null): string {
  if (!bible) return "";
  const charLines = bible.characters
    .map(
      (c) =>
        `- ${c.name}: face=${c.face || "-"}, hair=${c.hair || "-"}, age=${
          c.age || "-"
        }, outfit=${c.outfit || "-"}, colors=${c.signatureColors || "-"}`
    )
    .join("\n");
  return `Buku Karakter & Lokasi Bersama (rujukan ciri tetap; pencahayaan ditentukan khusus proyek ini):
Judul: ${bible.title}
Lokasi tetap: ${bible.location || "-"}
Karakter:\n${charLines}`;
}

const GENERIC_CHAR_TOKENS = new Set([
  "karakter",
  "tokoh",
  "subjek",
  "subject",
  "main",
  "protagonist",
  "narrator",
  "visual",
  "character",
]);

const SUBJECT_SPECIES_SYNONYMS: RegExp[] = [
  /\b(kucing|cat|cats|kitten|kitty)\b/i,
  /\b(anjing|dog|dogs|puppy|pup)\b/i,
  /\b(kelinci|rabbit|bunny)\b/i,
  /\b(burung|bird)\b/i,
  /\b(rubah|fox)\b/i,
  /\b(beruang|bear)\b/i,
  /\b(singa|lion)\b/i,
  /\b(harimau|tiger)\b/i,
  /\b(kuda|horse|pony)\b/i,
  /\b(kambing|goat)\b/i,
  /\b(domba|sheep)\b/i,
  /\b(kura[- ]?kura|turtle|tortoise)\b/i,
  /\b(hamster)\b/i,
  /\b(tupai|squirrel)\b/i,
  /\b(monyet|monkey)\b/i,
  /\b(katak|frog)\b/i,
  /\b(bebek|duck)\b/i,
  /\b(panda)\b/i,
  /\b(koala)\b/i,
  /\b(serigala|wolf)\b/i,
  /\b(rusa|deer)\b/i,
  /\b(gajah|elephant)\b/i,
  /\b(jerapah|giraffe)\b/i,
  /\b(naga|dragon)\b/i,
  /\b(robot)\b/i,
  /\b(pemilik|owner)\b/i,
];

function characterMatchesSpecies(ch: AgentBibleCharacter, haystackLower: string): boolean {
  if (!haystackLower) return false;
  const charIdentity = `${ch.name} ${ch.face} ${ch.hair}`.toLowerCase();
  for (const rx of SUBJECT_SPECIES_SYNONYMS) {
    if (rx.test(charIdentity) && rx.test(haystackLower)) {
      return true;
    }
  }
  return false;
}

function characterMatchesText(ch: AgentBibleCharacter, haystackLower: string): boolean {
  const full = ch.name.trim().toLowerCase();
  if (!full || !haystackLower) return false;
  if (new RegExp(`\\b${escapeRegExp(full)}\\b`, "i").test(haystackLower)) {
    return true;
  }
  const firstWord = full.split(/\s+/)[0] || "";
  if (
    firstWord.length >= 3 &&
    !GENERIC_CHAR_TOKENS.has(firstWord) &&
    new RegExp(`\\b${escapeRegExp(firstWord)}\\b`, "i").test(haystackLower)
  ) {
    return true;
  }
  return characterMatchesSpecies(ch, haystackLower);
}

export const ConsistencyGuardAgent = {
  /**
   * Deteksi karakter yang muncul di teks adegan/dialog/fokus (nama, sinonim spesies mis. "kucing" -> Mochi,
   * atau karakter tunggal bila cerita hanya memiliki 1 tokoh utama).
   */
  detectRelevantCharacters(
    bible: Pick<SharedStoryBible, "characters">,
    texts: Array<string | undefined>,
    explicitFocusNames: string[] = []
  ): string[] {
    const haystackLower = texts
      .filter((t): t is string => Boolean(t && t.trim()))
      .join("\n")
      .toLowerCase();
    const explicitSet = new Set(
      explicitFocusNames.map((n) => n.trim().toLowerCase()).filter(Boolean)
    );
    const matched = bible.characters
      .filter(
        (c) =>
          explicitSet.has(c.name.trim().toLowerCase()) ||
          characterMatchesText(c, haystackLower)
      )
      .map((c) => c.name);
    if (matched.length === 0 && bible.characters.length === 1 && haystackLower.trim()) {
      return [bible.characters[0].name];
    }
    return matched;
  },

  /**
   * Pastikan prompt hanya membawa ciri karakter & lokasi yang RELEVAN dengan adegan itu,
   * ditambah pencahayaan khusus proyek (tanpa membuang seluruh buku karakter ke setiap prompt).
   */
  enforcePromptConsistency(params: {
    basePrompt: string;
    bible: AgentStoryBible;
    projectLighting?: string;
    focusCharacterNames?: string[];
    focusLocationName?: string;
    contextText?: string;
    skipCharacters?: boolean;
    skipLocation?: boolean;
    allowPhotorealistic?: boolean;
    alwaysIncludeCharacterBlock?: boolean;
  }): { prompt: string; injectedNotes: string[] } {
    let raw = cleanPunctuationSpacing(params.basePrompt);
    if (!raw) {
      return { prompt: "", injectedNotes: [] };
    }
    const allowPhoto = params.allowPhotorealistic !== false;
    if (!allowPhoto) {
      raw = stripNonRealisticConflicts(raw);
    }
    const lower = raw.toLowerCase();
    const contextHaystack = `${raw}\n${params.contextText ?? ""}`.toLowerCase();
    const injectedNotes: string[] = [];
    const additions: string[] = [];

    // 1. HANYA karakter yang relevan (disebut di prompt/konteks atau di-focusCharacterNames)
    if (!params.skipCharacters) {
      const normalizedFocus = new Set(
        (params.focusCharacterNames ?? [])
          .map((n) => n.trim().toLowerCase())
          .filter(Boolean)
      );

      let charsToCheck = params.bible.characters
        .filter(
          (c) =>
            normalizedFocus.has(c.name.trim().toLowerCase()) ||
            characterMatchesText(c, contextHaystack)
        )
        .slice(0, 3);
      if (charsToCheck.length === 0 && params.bible.characters.length === 1 && contextHaystack.trim()) {
        charsToCheck = [params.bible.characters[0]];
      }

      const missingCharClauses: string[] = [];
      const hasExistingCharBlock = /\bCharacters:/i.test(raw);
      for (const ch of charsToCheck) {
        const missingParts: string[] = [];
        const nameLower = ch.name.trim().toLowerCase();
        const nameMissing = Boolean(nameLower) && !lower.includes(nameLower);
        const includeFullBlock = Boolean(params.alwaysIncludeCharacterBlock && !hasExistingCharBlock);

        const traitEntries: Array<[string, string]> = [
          ["colors", ch.signatureColors],
          ["age", ch.age],
          ["face", ch.face],
          ["hair", ch.hair],
          ["outfit", ch.outfit],
        ];
        const accumulatedTraits: string[] = [];
        for (const [label, val] of traitEntries) {
          let cleanVal = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
          if (!allowPhoto) {
            cleanVal = stripNonRealisticConflicts(cleanVal).replace(/[.]+$/, "").trim();
          }
          if (!cleanVal) continue;
          const parts = cleanVal
            .split(/\s*[,;]\s*/)
            .map((p) => cleanPunctuationSpacing(p).replace(/[.]+$/, "").trim())
            .filter(Boolean);
          const keptParts = parts.filter((p) => {
            if (!includeFullBlock && isTraitAlreadyCovered(raw, p)) return false;
            if (isTraitAlreadyCovered(accumulatedTraits.join(", "), p)) return false;
            accumulatedTraits.push(p);
            return true;
          });
          if (keptParts.length > 0) {
            const merged = keptParts.join(", ");
            missingParts.push(label === "age" ? `age ${merged}` : `${label}: ${merged}`);
          }
        }

        if (includeFullBlock || nameMissing || missingParts.length > 0) {
          const clause =
            missingParts.length > 0
              ? `${ch.name.trim()} (${missingParts.join(", ")})`
              : ch.name.trim();
          missingCharClauses.push(clause);
          injectedNotes.push(`Ciri "${ch.name}"`);
        }
      }

      if (missingCharClauses.length > 0) {
        additions.push(endWithSinglePeriod(`Characters: ${missingCharClauses.join("; ")}`));
      }
    }

    const seenSoFar = () => `${raw} ${additions.join(" ")}`;

    // 2. HANYA lokasi adegan ini — UTUH, jangan pernah dipotong jadi fragmen seperti "with wooden cabinets."
    const matchedLoc = params.focusLocationName
      ? params.bible.locations?.find(
          (l) => l.name.toLowerCase() === params.focusLocationName!.toLowerCase()
        )
      : undefined;
    if (!params.skipLocation) {
      const detectedSceneLoc = detectSceneLocationFromText(raw, params.bible.location);
      const rawFocusLoc = cleanPunctuationSpacing(params.focusLocationName || "").replace(
        /[.]+$/,
        ""
      );
      const safeFocusLoc = rawFocusLoc && !isDanglingConnectorStart(rawFocusLoc) ? rawFocusLoc : "";
      const safeDetectedLoc =
        detectedSceneLoc && !isDanglingConnectorStart(detectedSceneLoc) ? detectedSceneLoc : "";
      const safeBibleLoc =
        params.bible.location && !isDanglingConnectorStart(params.bible.location)
          ? cleanPunctuationSpacing(params.bible.location).replace(/[.]+$/, "")
          : "";
      let locName = cleanPunctuationSpacing(
        matchedLoc?.name || safeFocusLoc || safeDetectedLoc || safeBibleLoc || ""
      ).replace(/[.]+$/, "");
      // Hanya pakai visualDescription milik matchedLoc bila benar-benar cocok dengan lokasi adegan
      let locDesc = cleanPunctuationSpacing(matchedLoc?.visualDescription || "").replace(
        /[.]+$/,
        ""
      );
      if (!allowPhoto) {
        locName = stripNonRealisticConflicts(locName);
        locDesc = stripNonRealisticConflicts(locDesc);
      }
      if (locName && !/\bLocation:|Background\s*&\s*setting:|Setting:/i.test(raw)) {
        const verbatimInBase = seenSoFar().toLowerCase().includes(locName.toLowerCase());
        const showDesc =
          Boolean(locDesc) &&
          !isDanglingConnectorStart(locDesc) &&
          !seenSoFar().toLowerCase().includes(locDesc.toLowerCase()) &&
          !locName.toLowerCase().includes(locDesc.toLowerCase());
        if (!verbatimInBase) {
          additions.push(
            endWithSinglePeriod(
              `Setting: ${locName}${showDesc ? ` (${locDesc})` : ""}`
            )
          );
          injectedNotes.push(`Lokasi "${locName}"`);
        } else if (showDesc) {
          additions.push(endWithSinglePeriod(`Setting: ${locName} (${locDesc})`));
          injectedNotes.push(`Lokasi "${locName}"`);
        }
      }
    }

    // 3. Pencahayaan khusus proyek — MAKSIMAL 1x & bebas kontradiksi waktu (pagi/siang vs malam)
    const consistentLight = resolveConsistentLighting({
      sceneText: raw,
      lighting: params.projectLighting ?? matchedLoc?.lighting ?? params.bible.lighting ?? "",
      allowPhotorealistic: allowPhoto,
    });
    if (consistentLight.lighting && !/\bLighting:/i.test(raw)) {
      const cleanedBase = stripGenericLightingBoilerplate(raw);
      raw = cleanedBase || raw;
      const dedupedLighting = filterRedundantClausesAndPhrases(
        seenSoFar(),
        consistentLight.lighting
      );
      if (dedupedLighting) {
        additions.push(endWithSinglePeriod(`Lighting: ${dedupedLighting}`));
        injectedNotes.push(
          consistentLight.hadContradiction
            ? "Pencahayaan diselaraskan dengan waktu adegan"
            : "Pencahayaan proyek"
        );
      }
    } else if (consistentLight.sceneHasOwnLighting || /\bLighting:/i.test(raw)) {
      // Hapus frasa pencahayaan generik ganda di luar sebutan cahaya utama
      raw = stripGenericLightingBoilerplate(raw);
    }

    if (additions.length === 0) {
      const finalRaw = allowPhoto ? raw : stripNonRealisticConflicts(raw);
      return { prompt: finalizePromptPunctuation(finalRaw), injectedNotes: [] };
    }

    let joined = finalizePromptPunctuation(`${endWithSinglePeriod(raw)} ${additions.join(" ")}`);
    if (!allowPhoto) {
      joined = finalizePromptPunctuation(stripNonRealisticConflicts(joined));
    }
    return { prompt: joined, injectedNotes };
  },
};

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

// ============================================================================
// 4. PENULIS CERITA — ARC, HOOK, DIALOGUE CAPS (<= 10 SERIES / <= 12 COMIC)
// ============================================================================

export const StoryWriterAgent = {
  splitTextByMaxWords(text: string, maxWords: number): string[] {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) return words.length ? [text.trim()] : [];
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += maxWords) {
      chunks.push(words.slice(i, i + maxWords).join(" "));
    }
    return chunks;
  },

  truncateToMaxWords(text: string, maxWords: number): { text: string; trimmed: boolean } {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) return { text: text.trim(), trimmed: false };
    return {
      text: words.slice(0, maxWords).join(" "),
      trimmed: true,
    };
  },

  countWords(text: string): number {
    return text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0;
  },
};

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

/**
 * Hapus kalimat dan klausa duplikat (persis atau pengulangan berlebih) dari output LLM
 * agar prompt gambar tetap padat tanpa kalimat yang diulang 2–3 kali.
 */
export function deduplicatePromptSentences(text: string): string {
  const cleanedInput = cleanPunctuationSpacing(text).trim();
  if (!cleanedInput) return "";

  const rawSentences = cleanedInput
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const normalizeKey = (val: string) =>
    val
      .toLowerCase()
      .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const dedupeInternalClauses = (sentence: string): string => {
    const endPunctMatch = sentence.match(/([.!?]+)$/);
    const endPunct = endPunctMatch ? endPunctMatch[1] : "";
    const body = endPunct ? sentence.slice(0, -endPunct.length).trim() : sentence;
    const clauses = body
      .split(/\s*([,;])\s*/)
      .map((c) => c.trim())
      .filter(Boolean);
    if (clauses.length <= 2) return sentence;

    const seenClauseKeys = new Set<string>();
    const rebuilt: string[] = [];
    let pendingDelim = "";
    for (const token of clauses) {
      if (token === "," || token === ";") {
        pendingDelim = token;
        continue;
      }
      const key = normalizeKey(token);
      const wordLen = key ? key.split(" ").length : 0;
      if (wordLen >= 4 && seenClauseKeys.has(key)) {
        pendingDelim = "";
        continue;
      }
      if (wordLen >= 4) seenClauseKeys.add(key);
      if (rebuilt.length > 0 && pendingDelim) {
        rebuilt[rebuilt.length - 1] = `${rebuilt[rebuilt.length - 1]}${pendingDelim}`;
      }
      rebuilt.push(token);
      pendingDelim = "";
    }
    const joined = rebuilt.join(" ").trim();
    return joined ? `${joined}${endPunct}` : "";
  };

  const kept: string[] = [];
  const seenKeys: string[] = [];

  for (const rawSentence of rawSentences) {
    const sentence = dedupeInternalClauses(rawSentence);
    if (!sentence) continue;
    const norm = normalizeKey(sentence);
    if (!norm) continue;

    const words = norm.split(" ").filter(Boolean);
    const isDuplicate = seenKeys.some((prev) => {
      if (prev === norm) return true;
      if (words.length >= 4 && prev.includes(norm)) return true;
      const prevWords = prev.split(" ").filter(Boolean);
      if (prevWords.length >= 4 && words.length >= 4 && norm.includes(prev)) {
        // Kalimat baru hanyalah kalimat lama + tambahan sangat pendek; pertahankan kalimat lebih lengkap atau skip duplikat persis.
        return prevWords.length / words.length >= 0.85;
      }
      return false;
    });

    if (isDuplicate) continue;
    seenKeys.push(norm);
    kept.push(sentence);
  }

  return cleanPunctuationSpacing(kept.join(" "));
}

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

export interface PrimarySceneAction {
  canonical: string;
  acceptedForms: string[];
  isDynamicMotion: boolean;
  dynamicPoseGuidance: string;
  conflictingActions: string[];
  conflictingPhrases: RegExp[];
  backgroundObjectRule: string;
  priority: number;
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

export function extractPrimarySceneAction(scenePrompt: string): PrimarySceneAction | null {
  const clean = scenePrompt.trim();
  if (!clean) return null;

  const matches: Array<{ entry: ActionCatalogEntry; pos: number; matchedWord: string }> = [];
  for (const entry of ACTION_CATALOG) {
    let bestPos = Number.POSITIVE_INFINITY;
    let bestWord = entry.canonical;
    for (const re of entry.triggers) {
      const m = clean.match(re);
      if (m && typeof m.index === "number" && m.index < bestPos) {
        bestPos = m.index;
        bestWord = m[0].toLowerCase();
      }
    }
    if (bestPos < Number.POSITIVE_INFINITY) {
      matches.push({ entry, pos: bestPos, matchedWord: bestWord });
    }
  }

  if (matches.length === 0) return null;

  matches.sort((a, b) => {
    if (b.entry.priority !== a.entry.priority) return b.entry.priority - a.entry.priority;
    return a.pos - b.pos;
  });

  const winner = matches[0].entry;
  const lowerScene = clean.toLowerCase();
  // Saat adegan adalah "bangun tidur ... menguap" (atau "bangun ... menguap"), jangan larang kata "tidur"
  // bila berasal dari frasa idiomatik "bangun tidur", tetapi tetap larang aksi berpindah/duduk/menatap.
  const hasBangunMenguap =
    (winner.canonical === "menguap" || winner.canonical === "bangun") &&
    /\bbangun\b/i.test(lowerScene);

  return {
    canonical: winner.canonical,
    acceptedForms: winner.acceptedForms,
    isDynamicMotion: winner.isDynamicMotion,
    dynamicPoseGuidance: winner.dynamicPoseGuidance,
    conflictingActions: hasBangunMenguap
      ? winner.conflictingActions.filter((w) => w !== "tidur" && w !== "tertidur")
      : winner.conflictingActions,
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

    const charLines = charsForPrompt.length
      ? charsForPrompt
          .map(
            (c) =>
              `- Nama: ${c.name} | Warna ciri khas (WAJIB PERSIS): ${c.signatureColors || "-"} | Usia: ${c.age || "-"} | Wajah: ${c.face || "-"} | Rambut/Bulu: ${c.hair || "-"} | Pakaian: ${c.outfit || "-"}`
          )
          .join("\n")
      : "- Tidak ada karakter khusus; fokus pada subjek & objek adegan.";

    const cleanSceneQuote = params.scenePrompt.trim();
    const primaryAction = extractPrimarySceneAction(cleanSceneQuote);
    const subjectLeadName = charsForPrompt[0]?.name?.trim() || "Subjek utama";
    const actionOpenerExample = primaryAction
      ? `${subjectLeadName} ${primaryAction.canonical}`
      : `${subjectLeadName} melakukan aksi utama adegan`;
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
- KATA KERJA AKSI UTAMA WAJIB DI PALING DEPAN: Kata pertama–kedua prompt HARUS langsung menyebut karakter/subjek diikuti kata kerja aksi utama adegan (contoh persis pembuka: "${actionOpenerExample} ..."). DILARANG keras membuka prompt dengan label "Frame ${params.frameIndex + 1}:", deskripsi lokasi terlebih dahulu ("${params.location}.", "Di ${params.location}..."), atau jenis shot kamera terlebih dahulu ("${params.cameraAngle}...", "Medium shot...", "Close-up...").
- SATU MOMEN SAJA (DILARANG AKSI KEDUA): Frame ini menggambarkan HANYA satu momen aksi utama "${primaryAction.canonical}". ${primaryAction.dynamicPoseGuidance}
- DILARANG KATA/POSE KONFLIK (TERMASUK DALAM KALIMAT NEGATIF): Jangan menulis kata kerja atau pose yang bertentangan dengan "${primaryAction.canonical}" seperti: ${forbiddenConflictPreview}, atau frasa "di depan mangkuk/piring/pintu". JANGAN tulis kata-kata terlarang itu meskipun dalam bentuk sangkalan seperti "bukan duduk" atau "tidak diam" (karena model gambar tetap menggambar kata yang tertulis!).
- OBJEK SEKUNDER HANYA DI LATAR JAUH: ${primaryAction.backgroundObjectRule}`
      : `ATURAN SATU MOMEN, SATU AKSI:
- Langsung buka kalimat pertama dengan nama karakter/subjek (${subjectLeadName}) melakukan aksi utama adegan tanpa awalan "Frame ${params.frameIndex + 1}:", nama lokasi dulu, atau jenis shot dulu.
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
1. Pembuka Aksi Utama, Karakter & Pose: WAJIB buka kalimat pertama langsung dengan "${actionOpenerExample} ..." (TANPA awalan "Frame X:", tanpa nama lokasi dulu, tanpa label kamera dulu!). Render pose & gerak tubuh/kaki/tangan/ekor persis seperti yang tertulis pada adegan detail (tanpa menambah aksi kedua), ekspresi wajah sesuai emosi frame ini, serta sebutkan NAMA dan KATA CIRI FISIK KARAKTER PERSIS seperti di Buku Karakter (contoh: jika ciri menyebut warna "oren", WAJIB tulis kata "oren" persis — DILARANG menggantinya dengan "jingga", "oranye", "cokelat", atau menghilangkannya!).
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
- PEMBUKA WAJIB KALIMAT PERTAMA: langsung mulai dengan "${actionOpenerExample} ..." (JANGAN mulai dengan "Frame ${params.frameIndex + 1}:", "${params.location}", atau "${params.cameraAngle}")!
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
        ...charsForPrompt.flatMap((c) => [c.name, c.signatureColors, c.face, c.hair]),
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
      let cleaned = sanitizeImageOnlySubject(rawText, false);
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

    const needsStrictRetry = !detailed || wordCount < 12 || (fidelityCheck !== null && !fidelityCheck.ok);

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
        for (const val of [ch.signatureColors, ch.hair, ch.face, ch.outfit, ch.age]) {
          let cleanVal = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
          if (!allowPhoto) {
            cleanVal = stripNonRealisticConflicts(cleanVal).replace(/[.]+$/, "").trim();
          }
          if (!cleanVal) continue;
          const traitParts = cleanVal
            .split(/\s*[,;]\s*/)
            .map((p) => cleanPunctuationSpacing(p).replace(/[.]+$/, "").trim())
            .filter(Boolean);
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

// ============================================================================
// 6. KRITIKUS / PENGECEK KUALITAS — KETAT TAPI TIDAK REWEL, MAKS 1X PERBAIKAN
// ============================================================================

export interface ExpectedCharacterTraitCheck {
  name: string;
  age?: string;
  face?: string;
  hair?: string;
  outfit?: string;
  signatureColors?: string;
}

export function pickExpectedCharacterTraits(
  bible: Pick<SharedStoryBible, "characters">,
  relevantNames: string[]
): ExpectedCharacterTraitCheck[] {
  const nameSet = new Set(relevantNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  return bible.characters
    .filter((c) => nameSet.has(c.name.trim().toLowerCase()))
    .map((c) => ({
      name: c.name,
      age: c.age,
      face: c.face,
      hair: c.hair,
      outfit: c.outfit,
      signatureColors: c.signatureColors,
    }));
}

const GENERIC_PLACEHOLDER_TRAIT_RE =
  /^(?:-|adult|consistent\s+(?:facial\s+features|color\s+palette|features)|neat\s+(?:consistent\s+)?hair(?:style)?|signature\s+outfit|characteristic\s+attire|distinctive\s+clear\s+expression|warm\s+natural\s+tones)$/i;

export interface LiveCriticItemInput {
  label: string;
  scenePrompt: string;
  imagePrompt: string;
  styleSentence: string;
  aspectRatio: string;
  requireNoTextRule?: boolean;
  ttsStylePrompt?: string;
  durationSec?: number;
  narration?: string;
  requireNarration?: boolean;
  expectedCharacterNames?: string[];
  expectedCharacterTraits?: ExpectedCharacterTraitCheck[];
  dialogs?: string[];
  maxDialogWords?: number;
}

export const QualityCriticAgent = {
  /**
   * Evaluasi rencana secara menyeluruh setiap kali rencana diedit dan sebelum generate.
   * Menolak prompt adegan kosong, durasi > 8 detik / < 2 detik, gaya/rasio hilang,
   * karakter relevan atau ciri/warna kuncinya hilang dari prompt, atau dialog melebihi batas kata.
   */
  evaluatePlan(params: {
    items: LiveCriticItemInput[];
    priorReport?: AgentCriticReport | null;
  }): AgentCriticReport {
    const issues: string[] = [];

    if (params.items.length === 0) {
      issues.push("Belum ada adegan/frame/panel/shot yang dapat digenerate.");
    }

    for (const item of params.items) {
      const baseEmpty = !item.scenePrompt.trim();
      const finalEmpty = !item.imagePrompt.trim();

      if (baseEmpty) {
        issues.push(`${item.label}: Prompt adegan kosong — isi dulu sebelum generate.`);
      } else if (finalEmpty) {
        issues.push(`${item.label}: Prompt gambar final kosong — isi dulu sebelum generate.`);
      } else {
        const lower = item.imagePrompt.toLowerCase();
        if (item.styleSentence) {
          const cleanStyle = stripPhotorealisticTerms(item.styleSentence).toLowerCase();
          const rawStyle = item.styleSentence.trim().toLowerCase();
          const hasStyle = [rawStyle, cleanStyle].some((cand) => {
            if (!cand) return false;
            const prefix = cand.slice(0, Math.min(12, cand.length));
            if (prefix.length >= 4 && lower.includes(prefix)) return true;
            const firstClause = cand.split(/[,.]/)[0]?.trim() || "";
            return firstClause.length >= 6 && lower.includes(firstClause);
          });
          if (!hasStyle) {
            issues.push(`${item.label}: Gaya visual terpilih belum tercantum di prompt.`);
          }
        }
        if (!lower.includes(item.aspectRatio.toLowerCase())) {
          issues.push(`${item.label}: Informasi rasio ${item.aspectRatio} belum tercantum di prompt.`);
        }
        if (
          item.requireNoTextRule &&
          !lower.includes("no text") &&
          !lower.includes("without any text") &&
          !lower.includes("no speech bubbles")
        ) {
          issues.push(`${item.label}: Aturan larangan teks di dalam panel komik belum aktif.`);
        }
        for (const charName of item.expectedCharacterNames ?? []) {
          const cleanName = charName.trim();
          if (cleanName && !lower.includes(cleanName.toLowerCase())) {
            issues.push(
              `${item.label}: Karakter "${cleanName}" muncul di adegan tetapi belum tercantum di prompt gambar.`
            );
          }
        }
        for (const traitSpec of item.expectedCharacterTraits ?? []) {
          const cleanName = traitSpec.name.trim();
          if (!cleanName) continue;
          if (!lower.includes(cleanName.toLowerCase())) {
            issues.push(
              `${item.label}: Karakter "${cleanName}" muncul di adegan tetapi belum tercantum di prompt gambar.`
            );
          }
          const missingTraits: string[] = [];
          const fields: Array<string | undefined> = [
            traitSpec.signatureColors,
            traitSpec.hair,
            traitSpec.face,
            traitSpec.outfit,
            traitSpec.age,
          ];
          for (const rawVal of fields) {
            const cleanVal = cleanPunctuationSpacing(rawVal ?? "").replace(/[.]+$/, "").trim();
            if (!cleanVal || GENERIC_PLACEHOLDER_TRAIT_RE.test(cleanVal)) continue;
            const parts = cleanVal
              .split(/\s*[,;]\s*/)
              .map((p) => cleanPunctuationSpacing(p).replace(/[.]+$/, "").trim())
              .filter((p) => Boolean(p) && !GENERIC_PLACEHOLDER_TRAIT_RE.test(p));
            for (const part of parts) {
              if (!isTraitAlreadyCovered(item.imagePrompt, part)) {
                missingTraits.push(part);
              }
            }
          }
          if (missingTraits.length > 0) {
            const preview = missingTraits.slice(0, 3).join(", ");
            const suffix = missingTraits.length > 3 ? ` (+${missingTraits.length - 3} lainnya)` : "";
            issues.push(
              `${item.label}: Ciri/warna kunci karakter "${cleanName}" (${preview}${suffix}) belum tercantum di prompt gambar.`
            );
          }
        }
      }

      if (item.requireNarration && !(item.narration ?? "").trim()) {
        issues.push(`${item.label}: Teks narasi kosong — isi narasi sebelum generate.`);
      }

      if (item.maxDialogWords && item.dialogs && item.dialogs.length > 0) {
        for (const dlg of item.dialogs) {
          const wc = StoryWriterAgent.countWords(dlg);
          if (wc > item.maxDialogWords) {
            issues.push(
              `${item.label}: Dialog (${wc} kata) melebihi batas maksimal ${item.maxDialogWords} kata.`
            );
            break;
          }
        }
      }

      if (item.durationSec !== undefined) {
        if (!Number.isFinite(item.durationSec) || item.durationSec <= 0) {
          issues.push(`${item.label}: Durasi tidak valid — isi antara 2–8 detik.`);
        } else if (item.durationSec > 8) {
          issues.push(
            `${item.label}: Durasi ${item.durationSec} detik melebihi 8 detik — ubah ke ≤ 8 detik atau jepit ke 8 detik.`
          );
        } else if (item.durationSec < 2) {
          issues.push(
            `${item.label}: Durasi ${item.durationSec} detik terlalu singkat — minimal 2 detik.`
          );
        }
      }

      if (item.ttsStylePrompt !== undefined && !item.ttsStylePrompt.trim()) {
        issues.push(`${item.label}: Arahan nada/tempo suara masih kosong.`);
      }
    }

    const repairReasons = params.priorReport?.repairReasons ?? [];
    const repairedOnce = Boolean(params.priorReport?.repairedOnce || repairReasons.length > 0);
    const passed = issues.length === 0;

    return {
      checkedAt: Date.now(),
      passed,
      repairedOnce,
      issues,
      repairReasons,
      summary: !passed
        ? `Ditolak Kritikus (${issues.length} masalah): perbaiki sebelum generate.`
        : repairedOnce
        ? `Lolos cek Kritikus setelah ${repairReasons.length} penyesuaian.`
        : `Lolos cek Kritikus: ${params.items.length} item lengkap, konsisten, dan siap generate.`,
    };
  },

  /**
   * Cek kelengkapan dan konsistensi prompt sebelum generate media dijalankan.
   */
  checkPromptsBeforeGeneration(items: Array<{
    label: string;
    scenePrompt?: string;
    imagePrompt: string;
    styleSentence: string;
    aspectRatio: string;
    requireNoTextRule?: boolean;
    ttsStylePrompt?: string;
    durationSec?: number;
    narration?: string;
    requireNarration?: boolean;
    expectedCharacterNames?: string[];
    expectedCharacterTraits?: ExpectedCharacterTraitCheck[];
    dialogs?: string[];
    maxDialogWords?: number;
  }>): AgentPromptCheckResult {
    const report = QualityCriticAgent.evaluatePlan({
      items: items.map((it) => ({
        label: it.label,
        scenePrompt: it.scenePrompt ?? it.imagePrompt,
        imagePrompt: it.imagePrompt,
        styleSentence: it.styleSentence,
        aspectRatio: it.aspectRatio,
        requireNoTextRule: it.requireNoTextRule,
        ttsStylePrompt: it.ttsStylePrompt,
        durationSec: it.durationSec,
        narration: it.narration,
        requireNarration: it.requireNarration,
        expectedCharacterNames: it.expectedCharacterNames,
        expectedCharacterTraits: it.expectedCharacterTraits,
        dialogs: it.dialogs,
        maxDialogWords: it.maxDialogWords,
      })),
    });
    return {
      passed: report.passed,
      warnings: report.issues,
      checkedItems: items.length,
    };
  },
};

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

// ============================================================================
// UNIFIED PLANNING PIPELINES (7 AGENTS WORKING TOGETHER PER TAB)
// ============================================================================

export interface PlannedNarratedScene {
  narration: string;
  imagePrompt: string;
  cameraAngle: string;
  cameraMotion: string;
  tempo: AgentTempo;
  transitionNote: string;
  voiceDirection: AgentVoiceDirection;
  estimatedSec: number;
}

export interface NarratedAgentPlanResult {
  title: string;
  bible: AgentStoryBible;
  scenes: PlannedNarratedScene[];
  criticReport: AgentCriticReport;
  costSummary: AgentCostSummary;
}

export async function runNarratedAgentsPlan(params: {
  mode: "topic" | "script";
  topicOrScript: string;
  narrationStyle: string;
  narrationToneHint: string;
  styleName: string;
  styleSentence: string;
  durationSec: number;
  suggestedScenes: number;
  orientation: "16:9" | "9:16";
  language: string;
  visualDirection?: string;
  sharedBible?: SharedStoryBible | null;
  onFallbackModelUsed?: (info: { modelUsed: string }) => void;
}): Promise<NarratedAgentPlanResult> {
  const targetWords = Math.round((params.durationSec / 60) * 150);
  const activeLang = normalizeLanguageOption(params.language);
  const languageInstruction =
    activeLang === "Auto-detect"
      ? "Deteksi bahasa dari topik/masukan pengguna secara otomatis dan tulis seluruh narasi serta judul dalam bahasa yang sama."
      : `Tulis narasi serta judul dalam bahasa: ${activeLang}.`;
  const sharedBibleContext = formatSharedBiblePromptContext(params.sharedBible ?? null);

  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      location: { type: "STRING" },
      lighting: { type: "STRING" },
      characters: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            face: { type: "STRING" },
            hair: { type: "STRING" },
            age: { type: "STRING" },
            outfit: { type: "STRING" },
            signatureColors: { type: "STRING" },
          },
          required: ["name", "face", "hair", "age", "outfit", "signatureColors"],
        },
      },
      scenes: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            narration: { type: "STRING" },
            imagePrompt: { type: "STRING" },
            cameraAngle: { type: "STRING" },
            cameraMotion: { type: "STRING" },
            tempo: { type: "STRING" },
            transitionNote: { type: "STRING" },
            voiceEmotion: { type: "STRING" },
            voicePace: { type: "STRING" },
            voicePauseCue: { type: "STRING" },
            estimatedSec: { type: "NUMBER" },
          },
          required: [
            "narration",
            "imagePrompt",
            "cameraAngle",
            "cameraMotion",
            "tempo",
            "transitionNote",
            "voiceEmotion",
            "voicePace",
            "voicePauseCue",
            "estimatedSec",
          ],
        },
      },
    },
    required: ["title", "location", "lighting", "characters", "scenes"],
  };

  const planAllowPhoto = shouldAllowPhotorealistic({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.topicOrScript,
      params.visualDirection,
      ...(params.sharedBible?.characters ?? []).map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ],
  });
  const activeStyleSentence = planAllowPhoto
    ? params.styleSentence
    : stripPhotorealisticTerms(params.styleSentence);

  const systemInstruction =
    params.mode === "topic"
      ? `Kamu adalah mesin 5 agen kreatif terpadu (Penulis Cerita, Penjaga Konsistensi, Sutradara, Pengarah Suara, Prompt Engineer) untuk video penjelas.
${languageInstruction}
Nada gaya narasi: ${params.narrationStyle} (${params.narrationToneHint}).
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN KERJA 5 AGEN:
1. Penulis Cerita: susun cerita padat berstruktur (hook pembuka kuat langsung di adegan 1 tanpa basa-basi bertele-tele, isi runtut, penutup mengena). Target total ~${targetWords} kata dibagi ~${params.suggestedScenes} adegan (12-22 kata/adegan). DILARANG mengarang fakta baru, angka palsu, atau karakter tambahan yang tidak diminta topik pengguna.
2. Penjaga Konsistensi: isi "characters" hanya untuk tokoh/subjek inti yang relevan (face, hair, age, outfit, signatureColors dalam Bahasa Inggris), "location" (nama tempat & elemen inti tanpa diulang di lighting/prompt), dan "lighting" (HANYA sumber, arah, dan nuansa cahaya — jangan ulang daftar furnitur/properti di lighting).
3. Sutradara: variasikan "cameraAngle" antar adegan (Wide establishing shot, Medium shot, Medium close-up, Close-up shot, Low-angle) sesuai momen — jangan mengulang sudut yang sama berturut-turut. Isi "cameraMotion", "tempo" ("lambat" untuk suasana, "sedang", "cepat" untuk aksi), "transitionNote" HANYA saat benar-benar pindah lokasi/waktu (kosongkan "" jika adegan berlanjut di tempat yang sama), dan "estimatedSec" <= 8 detik.
4. Pengarah Suara: variasikan "voiceEmotion", "voicePace" ("lambat"/"normal"/"cepat"), dan "voicePauseCue" dengan durasi detik jelas (mis. "jeda 0.35 detik setelah hook") agar antar adegan tidak datar.
5. Prompt Engineer: tulis "imagePrompt" visual statis Bahasa Inggris yang padat (subjek, aksi, komposisi) selaras gaya "${params.styleName}"${
          params.visualDirection?.trim() ? ` dan visual direction "${params.visualDirection.trim()}"` : ""
        }. Hindari kata pengisi generik (no masterpiece/8k/ultra-detailed), jangan salin tag gaya/larangan ("no text", dll.), dan jangan campurkan arahan gerak kamera atau suara ke imagePrompt.${
          planAllowPhoto
            ? ""
            : ' Karena gaya/karakter ini bergaya ilustrasi/datar/stickman, DILARANG menulis kata "photorealistic", "photorealism", atau "realistic photo".'
        }`
      : `Kamu adalah mesin 5 agen terpadu (Sutradara, Penjaga Konsistensi, Pengarah Suara, Prompt Engineer).
${activeLang === "Auto-detect" ? "Gunakan bahasa judul selaras naskah." : `Gunakan bahasa ${activeLang} untuk judul.`}
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN KERAS:
1. JANGAN mengubah, menambah, mengurangi, atau memparafrase satu kata pun dari naskah pengguna. Kolom "narration" tiap adegan harus potongan PERSIS kata demi kata secara berurutan (12-22 kata per adegan).
2. Penjaga Konsistensi: isi "characters" hanya untuk tokoh/subjek utama dari naskah (Bahasa Inggris), "location" ringkas, dan "lighting" khusus sumber/nuansa cahaya (tanpa mengulang furnitur).
3. Sutradara: variasikan "cameraAngle" (Wide/Medium/Medium close-up/Close-up) sesuai momen, "cameraMotion", "tempo" ("lambat"/"sedang"/"cepat") sesuai isi, "transitionNote" HANYA saat pindah lokasi/waktu (kosongkan "" jika sama), dan "estimatedSec" <= 8 detik.
4. Pengarah Suara: variasikan "voiceEmotion", "voicePace", dan "voicePauseCue" (sebut detik jeda) per adegan.
5. Prompt Engineer: tulis "imagePrompt" visual statis Bahasa Inggris yang padat sesuai gaya "${params.styleName}", tanpa kata pengisi generik, tanpa menyalin tag gaya/larangan, dan tanpa instruksi suara/gerak kamera.${
          planAllowPhoto
            ? ""
            : ' DILARANG menulis kata "photorealistic", "photorealism", atau "realistic photo".'
        }`;

  const userPrompt =
    params.mode === "topic"
      ? `Topik video (${params.orientation}): ${params.topicOrScript.trim()}`
      : `Naskah persis pengguna (${params.orientation}):\n\n${params.topicOrScript.trim()}`;

  type RawNarratedJson = {
    title?: string;
    location?: string;
    lighting?: string;
    characters?: Array<Partial<AgentBibleCharacter>>;
    scenes?: Array<{
      narration?: string;
      imagePrompt?: string;
      cameraAngle?: string;
      cameraMotion?: string;
      tempo?: string;
      transitionNote?: string;
      voiceEmotion?: string;
      voicePace?: string;
      voicePauseCue?: string;
      estimatedSec?: number;
    }>;
  };

  let rawResult = await generateJsonText<RawNarratedJson>({
    prompt: userPrompt,
    systemInstruction,
    responseSchema: schema,
    requiredKeys: ["scenes"],
    agentId: "penulis_cerita",
    onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
  });

  // Kritikus check 1: maks 1x perbaikan AI bila rencana awal kosong total
  const structuralIssues: string[] = [];
  if (!rawResult.scenes || rawResult.scenes.length === 0) {
    structuralIssues.push("Daftar adegan kosong");
  }
  if (!rawResult.characters || rawResult.characters.length === 0) {
    structuralIssues.push("Buku karakter kosong pada rencana awal");
  }
  if (!rawResult.location?.trim() || !rawResult.lighting?.trim()) {
    structuralIssues.push("Lokasi atau pencahayaan belum diisi");
  }

  let repairedOnce = false;
  const repairReasons: string[] = [];

  if (!rawResult.scenes || rawResult.scenes.length === 0) {
    repairedOnce = true;
    repairReasons.push(`Kritikus mengulang 1x penyusunan JSON karena: ${structuralIssues.join("; ")}`);
    rawResult = await generateJsonText<RawNarratedJson>({
      prompt: `${userPrompt}\n\nPERBAIKAN WAJIB KRITIKUS: Pastikan "characters" minimal 1 subjek/karakter relevan, "location", "lighting", dan "scenes" terisi lengkap.`,
      systemInstruction,
      responseSchema: schema,
      requiredKeys: ["characters", "scenes"],
      agentId: "kritikus",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    });
  }

  // Deterministic Critic + Consistency + Director + VoiceDirector enforcement
  const rawChars = rawResult.characters ?? [];
  const rawCharsTexts = rawChars.map(
    (c) => `${c?.name ?? ""} ${c?.face ?? ""} ${c?.hair ?? ""} ${c?.outfit ?? ""} ${c?.signatureColors ?? ""}`
  );
  const finalAllowPhoto =
    planAllowPhoto &&
    shouldAllowPhotorealistic({
      styleName: params.styleName,
      styleSentence: activeStyleSentence,
      contextTexts: [params.topicOrScript, params.visualDirection, ...rawCharsTexts],
    });
  const scrubField = (val: string) => {
    const cleaned = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
    return finalAllowPhoto ? cleaned : stripPhotorealisticTerms(cleaned);
  };

  const characters: AgentBibleCharacter[] =
    rawChars.length > 0
      ? rawChars.map((c, idx) => ({
          id: `ch_${crypto.randomUUID()}`,
          name: c?.name?.trim() || `Subjek ${idx + 1}`,
          face: scrubField(c?.face || "Expressive clear features"),
          hair: scrubField(c?.hair || "Neat styled hair"),
          age: c?.age?.trim() || "Adult",
          outfit: scrubField(c?.outfit || "Clean casual attire"),
          signatureColors: scrubField(c?.signatureColors || "Warm navy and cream"),
        }))
      : params.sharedBible?.characters.length
      ? params.sharedBible.characters.map((c) => ({ ...c, id: `ch_${crypto.randomUUID()}` }))
      : [
          {
            id: `ch_${crypto.randomUUID()}`,
            name: "Visual Narrator Subject",
            face: "Clear friendly expression",
            hair: "Neat dark hair",
            age: "Young adult",
            outfit: "Simple clean jacket",
            signatureColors: "Slate blue and warm ivory",
          },
        ];

  if (rawChars.length === 0) {
    repairedOnce = true;
    repairReasons.push(
      "Penjaga Konsistensi & Kritikus melengkapi Buku Karakter secara otomatis agar adegan Narrated video memiliki acuan tokoh konsisten."
    );
  }

  const location = scrubField(
    rawResult.location?.trim() ||
      params.sharedBible?.location ||
      "Clean well-lit thematic storytelling setting"
  );
  // Pencahayaan HANYA milik proyek ini (tidak pernah diambil dari atau menimpa Buku Bersama).
  const lighting = scrubField(
    rawResult.lighting?.trim() ||
      params.visualDirection?.trim() ||
      "Soft balanced cinematic studio lighting"
  );

  if (!rawResult.location?.trim() || !rawResult.lighting?.trim()) {
    repairedOnce = true;
    repairReasons.push(
      "Kritikus menambahkan lokasi atau pencahayaan proyek ini karena sebelumnya kosong."
    );
  }

  const savedShared = saveSharedStoryBible({
    title: rawResult.title?.trim() || "Video Penjelas",
    location,
    characters,
    sourceTool: "narrated-video",
    updatedAt: Date.now(),
  });
  const bible: AgentStoryBible = {
    ...savedShared,
    locations: savedShared.locations?.map((l) => ({ ...l, lighting })),
    lighting,
  };

  let clampedDurCount = 0;
  let injectedPromptCount = 0;
  let filledDirectorCount = 0;
  let prevAngle = "";
  let prevEmotion = "";
  let prevSceneText = "";

  const scenes: PlannedNarratedScene[] = (rawResult.scenes ?? []).map((sc, idx) => {
    const rawDur = Number(sc?.estimatedSec);
    if (!Number.isFinite(rawDur) || rawDur > 8 || rawDur < 2) {
      clampedDurCount++;
    }
    const narrationText = sc?.narration?.trim() || "";
    const sanitizedPrompt = sanitizeImageOnlySubject(sc?.imagePrompt || "", false);
    const cleanImgPrompt = finalAllowPhoto
      ? sanitizedPrompt
      : stripPhotorealisticTerms(sanitizedPrompt);
    const combinedText = `${narrationText} ${cleanImgPrompt}`.trim();

    const tempo = DirectorAgent.inferTempo(combinedText, sc?.tempo);
    const cameraAngle = DirectorAgent.pickVariedCameraAngle({
      raw: sc?.cameraAngle,
      sceneText: combinedText,
      index: idx,
      prevAngle,
    });
    const cameraMotion = DirectorAgent.normalizeCameraMotion(sc?.cameraMotion, tempo);
    const transitionNote = DirectorAgent.normalizeTransitionNote(sc?.transitionNote, idx, {
      prevSceneText,
      currentSceneText: combinedText,
    });
    if (!sc?.cameraMotion?.trim() || !sc?.cameraAngle?.trim()) {
      filledDirectorCount++;
    }
    const voiceDirection = VoiceDirectorAgent.normalizeDirection(
      {
        emotion: sc?.voiceEmotion,
        pace: sc?.voicePace as AgentVoiceDirection["pace"],
        pauseCue: sc?.voicePauseCue,
      },
      tempo,
      { sceneIndex: idx, prevEmotion, text: narrationText }
    );

    prevAngle = cameraAngle;
    prevEmotion = voiceDirection.emotion;
    prevSceneText = combinedText;

    const relevantNames = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
      cleanImgPrompt,
      narrationText,
    ]);
    const checked = cleanImgPrompt
      ? ConsistencyGuardAgent.enforcePromptConsistency({
          basePrompt: cleanImgPrompt,
          bible,
          projectLighting: lighting,
          focusCharacterNames: relevantNames,
          contextText: narrationText,
          allowPhotorealistic: finalAllowPhoto,
        })
      : { prompt: "", injectedNotes: [] };
    if (checked.injectedNotes.length > 0) {
      injectedPromptCount++;
    }

    return {
      narration: narrationText,
      imagePrompt: cleanImgPrompt,
      cameraAngle,
      cameraMotion,
      tempo,
      transitionNote,
      voiceDirection,
      estimatedSec: DirectorAgent.clampShotDuration(rawDur, 6),
    };
  });

  if (clampedDurCount > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Sutradara & Kritikus: ${clampedDurCount} adegan durasi melebihi 8 detik — dijepit ke 8 detik.`
    );
  }
  if (filledDirectorCount > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Sutradara melengkapi sudut/gerak kamera pada ${filledDirectorCount} adegan.`
    );
  }
  if (injectedPromptCount > 0) {
    repairReasons.push(
      `Penjaga Konsistensi memastikan ciri karakter relevan, lokasi, & cahaya proyek masuk ke ${injectedPromptCount} prompt gambar.`
    );
  }

  const effectiveStyleForCritic = finalAllowPhoto
    ? params.styleSentence
    : stripPhotorealisticTerms(params.styleSentence);

  const liveReport = QualityCriticAgent.evaluatePlan({
    items: scenes.map((sc, idx) => {
      const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
        sc.imagePrompt,
        sc.narration,
      ]);
      const bundle = PromptEngineerAgent.buildBundle({
        mode: "image",
        subjectAndAction: sc.imagePrompt,
        compositionOrCamera: sc.cameraAngle,
        cameraMotion: sc.cameraMotion,
        tempo: sc.tempo,
        transitionNote: sc.transitionNote,
        styleSentence: effectiveStyleForCritic,
        aspectRatio: params.orientation,
        visualDirection: params.visualDirection,
        bible,
        projectLighting: lighting,
        focusCharacterNames: relevantChars,
        dialogueForVideo: sc.narration,
        voiceDirection: sc.voiceDirection,
        language: params.language,
      });
      return {
        label: `Adegan ${idx + 1}`,
        scenePrompt: sc.imagePrompt,
        imagePrompt: bundle.imagePrompt,
        styleSentence: effectiveStyleForCritic,
        aspectRatio: params.orientation,
        ttsStylePrompt: bundle.ttsStylePrompt,
        narration: sc.narration,
        requireNarration: true,
        expectedCharacterNames: relevantChars,
        expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
      };
    }),
    priorReport: {
      checkedAt: Date.now(),
      passed: true,
      repairedOnce,
      issues: [],
      repairReasons,
      summary: "",
    },
  });

  const combinedIssues = [
    ...structuralIssues.filter(
      (s) => !s.includes("karakter") && !s.includes("Lokasi") && !s.includes("adegan")
    ),
    ...liveReport.issues,
  ];
  const criticReport: AgentCriticReport = {
    checkedAt: Date.now(),
    passed: combinedIssues.length === 0,
    repairedOnce,
    issues: combinedIssues,
    repairReasons,
    summary:
      combinedIssues.length > 0
        ? `Ditolak Kritikus (${combinedIssues.length} masalah): perbaiki sebelum generate.`
        : repairedOnce
        ? `Kritikus memeriksa ${scenes.length} adegan dan melakukan penyesuaian (${repairReasons.length} catatan).`
        : `Lolos cek Kritikus: ${scenes.length} adegan lengkap, konsisten, dan siap generate.`,
  };

  return {
    title: bible.title,
    bible,
    scenes,
    criticReport,
    costSummary: CostGuardAgent.summarizePlanCost({
      images: scenes.length,
      tts: scenes.length,
    }),
  };
}

// ---------- STORYBOARD PIPELINE ----------

export interface PlannedStoryboardFrame {
  prompt: string;
  engineeredPrompt?: string;
  engineeredForScenePrompt?: string;
  finalPrompt?: string;
  narration?: string;
  location?: string;
  cameraAngle: string;
  cameraMotion: string;
  tempo: AgentTempo;
  continuityNote: string;
  voiceDirection: AgentVoiceDirection;
  durationSec: number;
}

export interface StoryboardAgentPlanResult {
  title: string;
  detailedStory?: string;
  bible: AgentStoryBible;
  frames: PlannedStoryboardFrame[];
  criticReport: AgentCriticReport;
  costSummary: AgentCostSummary;
  textCallsUsed: number;
}

export async function runStoryboardAgentsPlan(params: {
  tab: "auto" | "manual";
  storyDescription: string;
  manualScenes: string[];
  frameCount: number;
  defaultDurationSec?: number;
  styleName: string;
  styleSentence: string;
  presetName: string;
  presetDescription: string;
  presetRule: string;
  format: string;
  language: string;
  visualDirection?: string;
  sharedBible?: SharedStoryBible | null;
  onFallbackModelUsed?: (info: { modelUsed: string }) => void;
}): Promise<StoryboardAgentPlanResult> {
  const targetDefaultDuration = Number.isFinite(Number(params.defaultDurationSec))
    ? Math.min(8, Math.max(5, Number(params.defaultDurationSec)))
    : DEFAULT_FRAME_DURATION;
  const activeLang = normalizeLanguageOption(params.language);
  const langNote =
    activeLang === "Auto-detect"
      ? `deteksi otomatis bahasa dari cerita pengguna dan tulis "title", "continuityNote" (catatan narasi/transisi), serta "prompt" setiap adegan dalam bahasa tersebut`
      : `tulis "title", "continuityNote" (catatan narasi/transisi), serta "prompt" setiap adegan dalam bahasa ${activeLang}`;
  const langLabel =
    activeLang === "Auto-detect"
      ? "Auto-detect (ikuti bahasa cerita pengguna)"
      : activeLang;
  const sharedBibleContext = formatSharedBiblePromptContext(params.sharedBible ?? null);

  const planAllowPhoto = shouldAllowPhotorealistic({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.storyDescription,
      ...params.manualScenes,
      params.visualDirection,
      ...(params.sharedBible?.characters ?? []).map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ],
  });
  const activeStyleSentence = resolveEffectiveStyleSentence({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.storyDescription,
      ...params.manualScenes,
      params.visualDirection,
      ...(params.sharedBible?.characters ?? []).map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ],
  });

  // TAHAP 1A: CERITA DETAIL DULU, BARU FRAME (Penulis Cerita)
  // Mengembangkan premis/input pengguna menjadi cerita detail utuh + daftar adegan detail
  // per momen (siapa, berbuat apa, bagaimana geraknya, di mana) sebelum frame dibentuk.
  const detailedStorySchema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      detailedStory: { type: "STRING" },
      detailedScenes: {
        type: "ARRAY",
        items: { type: "STRING" },
      },
    },
    required: ["title", "detailedStory", "detailedScenes"],
  };

  const writerSystemInstruction = `Kamu adalah Penulis Cerita AI untuk Storyboard.
TUGAS UTAMA (TAHAP 1 — CERITA DETAIL DULU, BARU FRAME):
1. Kembangkan masukan pengguna menjadi "detailedStory" (cerita detail yang utuh dan runtut) TERLEBIH DAHULU sebelum adegan frame disusun.
2. Baru pecah cerita detail tersebut menjadi tepat ${params.frameCount} elemen "detailedScenes[]" yang akan menjadi SATU-SATUNYA SUMBER ADEGAN bagi frame.
3. Setiap elemen "detailedScenes[i]" WAJIB ditulis lengkap dengan aksi eksplisit (SIAPA pelakunya dengan warna/ciri fisik persis dari input pengguna bila ada, BERBUAT APA sebagai SATU aksi utama tunggal di awal kalimat, BAGAIMANA gerakan tubuh/kaki/tangan/ekor/ekspresinya secara konkret, DI MANA lokasinya, serta objek/suasana sekitar). DILARANG menulis judul atau ringkasan 1 kalimat pendek seperti "Kucing berjalan ke dapur" — tulis lengkap misalnya: "Mochi berjalan dengan empat kaki melangkah pelan menyusuri lantai menuju dapur, ekor terangkat seimbang, sementara mangkuk putih kosong terlihat di kejauhan lantai dapur."
4. ATURAN SATU MOMEN, SATU AKSI PER ADEGAN: Setiap elemen "detailedScenes[i]" harus fokus pada SATU momen aksi tunggal saja (JANGAN menggabungkan dua pose bertentangan seperti berjalan sambil duduk atau diam menatap mangkuk).
5. SETIA PADA MASUKAN PENGGUNA (DILARANG MENGARANG FAKTA BARU): Kembangkan kejelasan aksi, gerak tubuh, dan latar dari cerita pengguna apa adanya; bila pengguna sudah menulis cerita detail, pertahankan seluruh tokoh, warna ciri khas (mis. kata "oren" persis), lokasi, objek, dan urutan peristiwanya. DILARANG mengarang tokoh baru, plot baru, atau fakta cerita yang bertentangan dengan input pengguna.${
    planAllowPhoto
      ? ""
      : ' DILARANG menulis kata "photorealistic", "photorealism", "realistic photo", "cinematic realism", "35mm film grain", atau "authentic textures".'
  }
Bahasa cerita dan seluruh adegan detail: ${langLabel}.
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}`;

  const writerUserPrompt =
    params.tab === "auto"
      ? `Masukan cerita pengguna (kembangkan menjadi cerita detail terlebih dahulu lalu pecah menjadi tepat ${params.frameCount} adegan detail):\n${params.storyDescription.trim()}\n\n${
          params.visualDirection?.trim() ? `Catatan nuansa visual: ${params.visualDirection.trim()}\n\n` : ""
        }Balas HANYA JSON {"title": "...", "detailedStory": "...", "detailedScenes": [${params.frameCount} adegan detail lengkap]}.`
      : `Masukan adegan manual pengguna (pertahankan urutan & isi tiap frame persis, lengkapi gerak tubuh, siapa, bagaimana, di mana tanpa menambah kejadian baru di luar daftar):\n${params.manualScenes
          .slice(0, params.frameCount)
          .map((s, i) => `Frame ${i + 1}: ${s.trim() || "(lanjutan aksi alami)"}`)
          .join("\n")}\n\nBalas HANYA JSON {"title": "...", "detailedStory": "...", "detailedScenes": [${params.frameCount} adegan detail lengkap]}.`;

  type RawDetailedStoryJson = {
    title?: string;
    detailedStory?: string;
    detailedScenes?: string[];
  };

  let textCallsUsed = 1;
  const writerRaw = await generateJsonText<RawDetailedStoryJson>({
    prompt: writerUserPrompt,
    systemInstruction: writerSystemInstruction,
    responseSchema: detailedStorySchema,
    requiredKeys: ["detailedStory", "detailedScenes"],
    agentId: "penulis_cerita",
    onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
  });

  const detailedStoryText = cleanPunctuationSpacing(writerRaw.detailedStory || "").trim();
  const detailedScenes: string[] = Array.from({ length: params.frameCount }, (_, i) => {
    const candidate = cleanPunctuationSpacing(writerRaw.detailedScenes?.[i] || "").trim();
    if (candidate) return candidate;
    if (params.tab === "manual") {
      return cleanPunctuationSpacing(params.manualScenes[i] || "").trim();
    }
    return "";
  });

  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      location: { type: "STRING" },
      lighting: { type: "STRING" },
      characters: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            face: { type: "STRING" },
            hair: { type: "STRING" },
            age: { type: "STRING" },
            outfit: { type: "STRING" },
            signatureColors: { type: "STRING" },
          },
          required: ["name", "face", "hair", "age", "outfit", "signatureColors"],
        },
      },
      frames: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            prompt: { type: "STRING" },
            narration: { type: "STRING" },
            location: { type: "STRING" },
            cameraAngle: { type: "STRING" },
            cameraMotion: { type: "STRING" },
            tempo: { type: "STRING" },
            continuityNote: { type: "STRING" },
            voiceEmotion: { type: "STRING" },
            voicePace: { type: "STRING" },
            voicePauseCue: { type: "STRING" },
            durationSec: { type: "NUMBER" },
          },
          required: [
            "prompt",
            "narration",
            "location",
            "cameraAngle",
            "cameraMotion",
            "tempo",
            "continuityNote",
            "voiceEmotion",
            "voicePace",
            "durationSec",
          ],
        },
      },
    },
    required: ["title", "location", "lighting", "characters", "frames"],
  };

  const presetRuleLine =
    params.tab === "auto"
      ? `Preset gaya (mode Auto): ${params.presetName} (${params.presetDescription}). ${params.presetRule}`
      : `Preset gaya (${params.presetName} — ${params.presetDescription}): ${params.presetRule} Mode Manual: urutan adegan dan isi cerita WAJIB mengikuti daftar adegan pengguna persis untuk masing-masing frame.`;

  const systemInstruction = `Kamu adalah mesin agen kreatif terpadu (Penjaga Konsistensi, Sutradara, Pengarah Suara, Kritikus) untuk Storyboard.
Buat "Buku karakter" detail (HANYA tokoh/objek yang benar-benar ada di cerita detail di bawah — DILARANG mengarang fakta atau karakter baru) dan tepat ${params.frameCount} frame berkesinambungan dari ADEGAN DETAIL yang sudah ditulis Penulis Cerita.
Gaya visual: ${params.styleName} (${activeStyleSentence}). Rasio: ${params.format}.
Bahasa proyek: ${langLabel}.
${presetRuleLine}
${params.visualDirection?.trim() ? `Visual direction: ${params.visualDirection.trim()}` : ""}
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN:
1. Sumber Tunggal Adegan Frame: Adegan detail hasil Penulis Cerita adalah SATU-SATUNYA sumber isi cerita tiap frame. Di setiap "frames[i].prompt", pertahankan adegan detail Frame ke-(i+1) secara utuh lengkap (siapa, aksi utama, bagaimana geraknya, di mana) tanpa memendekkannya menjadi kalimat ringkas dan tanpa menambah fakta/aksi baru di luar cerita detail.
2. Penjaga Konsistensi:
   - Di Buku karakter ("characters[]"), salin PERSIS setiap warna dan ciri fisik dari cerita (contoh: jika cerita menyebut kucing "oren", tulis "oren" persis di "signatureColors" dan "hair" — DILARANG menggantinya dengan warna generik lain seperti "coklat" atau menghilangkannya!).
   - WAJIB ulangi nama dan ciri kunci karakter dari Buku karakter di SETIAP "frames[].prompt" bila relevan.
   - Tulis lokasi utama proyek ("location" ringkas), lokasi SPESIFIK tiap frame di "frames[].location" (WAJIB sesuai adegan frame itu sendiri — mis. jika Frame 2 di dapur, tulis dapur, JANGAN salin kamar dari Frame 1!), pencahayaan ("lighting" HANYA sumber/arah/nuansa cahaya — JANGAN ulang furnitur/properti ruangan di lighting), dan "frames[].prompt" tanpa kata pengisi generik (no masterpiece/8k/ultra-detailed), tanpa tag gaya/larangan ("35mm film grain", "authentic textures", "no text or watermarks"), serta tanpa arahan gerak kamera. Wajib ${langNote}.${
    planAllowPhoto
      ? ""
      : ' PENTING: karena gaya/karakter ini adalah ilustrasi/gambar datar/stickman, DILARANG menulis kata "photorealistic", "photorealism", "realistic photo", "cinematic realism", "35mm film grain", atau "authentic textures" di mana pun.'
  }
3. Sutradara & Pengarah Suara: variasikan "cameraAngle" antar frame (Wide establishing shot, Medium shot, Medium close-up, Close-up shot, Low-angle) sesuai momen — jangan mengulang kamera yang sama terus-menerus. Isi "cameraMotion", "tempo" ("lambat" untuk suasana, "sedang", "cepat" untuk aksi), "continuityNote" HANYA saat pindah adegan/lokasi/waktu (kosongkan "" jika adegan berlanjut), "durationSec" target ${targetDefaultDuration} detik (rentang 5–8 detik, maks 8 detik), serta "narration" (1 kalimat narasi singkat siap dibacakan dalam bahasa ${langLabel} sesuai isi adegan), "voiceEmotion" (emosi vokal spesifik sesuai adegan), "voicePace" ("lambat"/"normal"/"cepat"), dan "voicePauseCue" (mis. "jeda 0.5 detik").
4. Jika cerita hanya berfokus pada objek/produk tanpa manusia, buat 1 entri karakter yang mendeskripsikan objek/produk utama secara detail.`;

  const detailedSceneListBlock = detailedScenes
    .map((sc, idx) => `Frame ${idx + 1}: ${sc || "(kembangkan dari cerita detail di atas)"}`)
    .join("\n");

  const userPrompt = `Bahasa keluaran (judul, narasi/catatan transisi, dan prompt adegan): ${langLabel}

Judul awal: ${writerRaw.title?.trim() || "Storyboard"}

CERITA DETAIL UTUH (hasil Penulis Cerita — setia pada masukan pengguna):
${detailedStoryText || params.storyDescription.trim()}

ADEGAN DETAIL PER FRAME (SATU-SATUNYA SUMBER ADEGAN FRAME — tepat ${params.frameCount} frame):
${detailedSceneListBlock}

Susun Buku karakter dan tepat ${params.frameCount} frame yang mempertahankan adegan detail masing-masing frame di atas secara utuh (siapa, aksi, bagaimana, di mana), lengkap dengan narasi dan arahan suara per frame.`;

  type RawStoryboardJson = {
    title?: string;
    location?: string;
    lighting?: string;
    characters?: Array<Partial<AgentBibleCharacter>>;
    frames?: Array<{
      prompt?: string;
      narration?: string;
      location?: string;
      cameraAngle?: string;
      cameraMotion?: string;
      tempo?: string;
      continuityNote?: string;
      voiceEmotion?: string;
      voicePace?: string;
      voicePauseCue?: string;
      durationSec?: number;
    }>;
  };

  textCallsUsed += 1;
  let raw = await generateJsonText<RawStoryboardJson>({
    prompt: userPrompt,
    systemInstruction,
    responseSchema: schema,
    requiredKeys: ["characters", "frames"],
    agentId: "penulis_cerita",
    onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
  });

  const structuralIssues: string[] = [];
  if (!raw.frames || raw.frames.length !== params.frameCount) {
    structuralIssues.push(
      `Jumlah frame (${raw.frames?.length ?? 0}) tidak sama dengan permintaan (${params.frameCount})`
    );
  }
  if (!raw.characters || raw.characters.length === 0) {
    structuralIssues.push("Buku karakter belum terisi");
  }

  let repairedOnce = false;
  const repairReasons: string[] = [];

  if (!raw.frames || raw.frames.length === 0) {
    repairedOnce = true;
    textCallsUsed += 1;
    repairReasons.push(`Kritikus mengulang 1x penyusunan JSON karena: ${structuralIssues.join("; ")}`);
    raw = await generateJsonText<RawStoryboardJson>({
      prompt: `${userPrompt}\n\nPERBAIKAN WAJIB KRITIKUS: Hasilkan tepat ${params.frameCount} frame (pertahankan adegan detailnya) dan minimal 1 karakter/objek konsisten.`,
      systemInstruction,
      responseSchema: schema,
      requiredKeys: ["characters", "frames"],
      agentId: "kritikus",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    });
  }

  const rawCharsTexts = (raw.characters ?? []).map(
    (c) => `${c?.name ?? ""} ${c?.face ?? ""} ${c?.hair ?? ""} ${c?.outfit ?? ""} ${c?.signatureColors ?? ""}`
  );
  const finalAllowPhoto =
    planAllowPhoto &&
    shouldAllowPhotorealistic({
      styleName: params.styleName,
      styleSentence: activeStyleSentence,
      contextTexts: [
        params.storyDescription,
        ...params.manualScenes,
        params.visualDirection,
        ...rawCharsTexts,
      ],
    });
  const scrubField = (val: string) => {
    const cleaned = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
    return finalAllowPhoto ? cleaned : stripPhotorealisticTerms(cleaned);
  };

  const characters: AgentBibleCharacter[] =
    (raw.characters ?? []).length > 0
      ? (raw.characters ?? []).map((c, idx) => ({
          id: `ch_${crypto.randomUUID()}`,
          name: c?.name?.trim() || `Karakter ${idx + 1}`,
          face: scrubField(c?.face || "Consistent facial features"),
          hair: scrubField(c?.hair || "Neat consistent hair"),
          age: c?.age?.trim() || "Adult",
          outfit: scrubField(c?.outfit || "Signature outfit"),
          signatureColors: scrubField(c?.signatureColors || "Consistent color palette"),
        }))
      : [
          {
            id: `ch_${crypto.randomUUID()}`,
            name: "Main Subject",
            face: "Distinctive clear expression",
            hair: "Neat hairstyle",
            age: "Adult",
            outfit: "Characteristic attire",
            signatureColors: "Warm natural tones",
          },
        ];

  const location = scrubField(raw.location?.trim() || params.sharedBible?.location || "Story main setting");
  // Pencahayaan khusus proyek ini saja; tidak membaca atau menimpa Buku Bersama.
  const lighting = scrubField(
    raw.lighting?.trim() ||
      params.visualDirection?.trim() ||
      "Natural atmospheric lighting"
  );

  const savedShared = saveSharedStoryBible({
    title: raw.title?.trim() || "Storyboard",
    location,
    characters,
    sourceTool: "storyboard",
    updatedAt: Date.now(),
  });
  const bible: AgentStoryBible = {
    ...savedShared,
    locations: savedShared.locations?.map((l) => ({ ...l, lighting })),
    lighting,
  };

  const rawFrames = raw.frames ?? [];
  let clampedDur = 0;
  let adjustedFrameCount = false;
  let prevAngle = "";
  let prevEmotion = "";
  let prevPromptText = "";

  let prevFrameLocation = "";
  const frames: PlannedStoryboardFrame[] = [];
  for (let i = 0; i < params.frameCount; i++) {
    const f = rawFrames[i];
    if (!f) adjustedFrameCount = true;
    const rawFramePromptCandidate = f?.prompt?.trim() || "";
    const detailSourceCandidate = detailedScenes[i]?.trim() || "";
    const rawFrameWordCount = rawFramePromptCandidate.split(/\s+/).filter(Boolean).length;
    const detailWordCount = detailSourceCandidate.split(/\s+/).filter(Boolean).length;
    // Pastikan adegan detail dari Penulis Cerita tetap menjadi sumber tunggal (tidak menyusut jadi 1 kalimat pendek).
    const chosenSceneSource =
      detailSourceCandidate &&
      (!rawFramePromptCandidate ||
        (detailWordCount >= 8 && rawFrameWordCount < Math.max(8, Math.floor(detailWordCount * 0.6))))
        ? detailSourceCandidate
        : rawFramePromptCandidate || detailSourceCandidate || params.manualScenes[i]?.trim() || "";

    const sanitizedPrompt = sanitizeImageOnlySubject(chosenSceneSource, false);
    const rawPromptText = finalAllowPhoto
      ? sanitizedPrompt
      : stripPhotorealisticTerms(sanitizedPrompt);
    const tempo = DirectorAgent.inferTempo(rawPromptText, f?.tempo);
    const rawDur = Number(f?.durationSec);
    if (rawDur > 8 || (f && (!Number.isFinite(rawDur) || rawDur < 2))) clampedDur++;
    const cameraAngle = DirectorAgent.pickVariedCameraAngle({
      raw: f?.cameraAngle,
      sceneText: rawPromptText,
      index: i,
      prevAngle,
    });
    const continuityNote = DirectorAgent.normalizeTransitionNote(f?.continuityNote, i, {
      prevSceneText: prevPromptText,
      currentSceneText: rawPromptText,
    });
    const voiceDirection = VoiceDirectorAgent.normalizeDirection(
      {
        emotion: f?.voiceEmotion,
        pace: f?.voicePace as AgentVoiceDirection["pace"],
        pauseCue: f?.voicePauseCue,
      },
      tempo,
      { sceneIndex: i, prevEmotion, text: f?.narration || rawPromptText }
    );

    prevAngle = cameraAngle;
    prevEmotion = voiceDirection.emotion;
    prevPromptText = rawPromptText;

    const detectedLoc = detectSceneLocationFromText(rawPromptText, location);
    const rawModelLoc = scrubField(f?.location || "");
    const frameLocation =
      detectedLoc ||
      (rawModelLoc && rawModelLoc.toLowerCase() !== location.toLowerCase()
        ? rawModelLoc
        : prevFrameLocation || rawModelLoc || location);
    prevFrameLocation = frameLocation;

    frames.push({
      prompt: rawPromptText,
      narration: scrubField(f?.narration || ""),
      location: frameLocation,
      cameraAngle,
      cameraMotion: DirectorAgent.normalizeCameraMotion(f?.cameraMotion, tempo),
      tempo,
      continuityNote,
      voiceDirection,
      durationSec: DirectorAgent.clampShotDuration(
        Number.isFinite(rawDur) && rawDur >= 2 ? rawDur : targetDefaultDuration,
        targetDefaultDuration
      ),
    });
  }

  if (adjustedFrameCount) {
    repairedOnce = true;
    repairReasons.push(
      `Kritikus menyesuaikan daftar frame agar tepat ${params.frameCount} frame sesuai pilihan Anda.`
    );
  }
  if (clampedDur > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Sutradara & Kritikus: ${clampedDur} frame durasi melebihi 8 detik — dijepit ke 8 detik.`
    );
  }

  const effectiveStyleForCritic = resolveEffectiveStyleSentence({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.storyDescription,
      ...params.manualScenes,
      params.visualDirection,
      ...rawCharsTexts,
    ],
  });

  // Agen AI ke-2: Prompt Engineer mendapat 1 panggilan LLM per frame untuk menyusun
  // prompt gambar final yang detail khusus adegan frame itu sendiri (tanpa bocor aksi frame lain).
  for (let i = 0; i < frames.length; i++) {
    const fr = frames[i];
    if (!fr.prompt.trim()) continue;
    const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
      fr.prompt,
      fr.narration,
    ]);
    const peRes = await PromptEngineerAgent.composeDetailedImagePrompt({
      frameIndex: i,
      totalFrames: frames.length,
      scenePrompt: fr.prompt,
      narration: fr.narration,
      location: fr.location || location,
      lighting,
      cameraAngle: fr.cameraAngle,
      tempo: fr.tempo,
      continuityNote: fr.continuityNote,
      styleName: params.styleName,
      styleSentence: effectiveStyleForCritic,
      presetName: params.presetName,
      presetDescription: params.presetDescription,
      presetRule: params.presetRule,
      aspectRatio: params.format,
      visualDirection: params.visualDirection,
      bible,
      relevantCharacterNames: relevantChars,
      otherFrameScenes: frames.filter((_, idx) => idx !== i).map((other) => other.prompt),
      language: activeLang,
      allowPhotorealistic: finalAllowPhoto,
      onFallbackModelUsed: params.onFallbackModelUsed,
    });
    textCallsUsed += peRes.callsUsed;
    fr.engineeredPrompt = peRes.imagePrompt;
    fr.engineeredForScenePrompt = fr.prompt;
  }

  const liveReport = QualityCriticAgent.evaluatePlan({
    items: frames.map((fr, idx) => {
      const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
        fr.prompt,
        fr.narration,
      ]);
      const bundle = PromptEngineerAgent.buildBundle({
        mode: "image",
        subjectAndAction: fr.prompt,
        engineeredImagePrompt: fr.engineeredPrompt,
        compositionOrCamera: fr.cameraAngle,
        cameraMotion: fr.cameraMotion,
        tempo: fr.tempo,
        transitionNote: fr.continuityNote,
        styleName: params.styleName,
        styleSentence: effectiveStyleForCritic,
        aspectRatio: params.format,
        visualDirection: params.visualDirection,
        bible,
        projectLighting: lighting,
        focusCharacterNames: relevantChars,
        focusLocationName: fr.location,
        voiceDirection: fr.voiceDirection,
        language: activeLang,
      });
      fr.finalPrompt = bundle.imagePrompt;
      return {
        label: `Frame ${idx + 1}`,
        scenePrompt: fr.prompt,
        imagePrompt: bundle.imagePrompt,
        styleSentence: bundle.effectiveStyleSentence || effectiveStyleForCritic,
        aspectRatio: params.format,
        durationSec: fr.durationSec,
        expectedCharacterNames: relevantChars,
        expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
      };
    }),
    priorReport: {
      checkedAt: Date.now(),
      passed: true,
      repairedOnce,
      issues: [],
      repairReasons,
      summary: "",
    },
  });

  return {
    title: bible.title || writerRaw.title?.trim() || "Storyboard",
    detailedStory: detailedStoryText || undefined,
    bible,
    frames,
    criticReport: liveReport,
    textCallsUsed,
    costSummary: CostGuardAgent.summarizePlanCost({
      textCalls: textCallsUsed,
      images: characters.length + frames.length,
    }),
  };
}

// ---------- COMIC PIPELINE ----------

export interface PlannedComicPanel {
  imagePrompt: string;
  cameraAngle: string;
  tempo: AgentTempo;
  poseAndExpression: string;
  dialogs: Array<{ speaker: string; text: string; type: "speech" | "thought" | "narration" }>;
  sfxText: string;
}

export interface PlannedComicPage {
  layoutId: string;
  panels: PlannedComicPanel[];
}

export interface ComicAgentPlanResult {
  title: string;
  bible: AgentStoryBible;
  pages: PlannedComicPage[];
  criticReport: AgentCriticReport;
  costSummary: AgentCostSummary;
}

export async function runComicAgentsPlan(params: {
  tab: "idea" | "script";
  ideaOrScript: string;
  pageCount: number;
  styleName: string;
  styleSentence: string;
  format: string;
  language: string;
  visualDirection?: string;
  layoutDescriptions: string;
  layoutCounts: Record<string, number>;
  fallbackLayoutId: string;
  sharedBible?: SharedStoryBible | null;
  onFallbackModelUsed?: (info: { modelUsed: string }) => void;
}): Promise<ComicAgentPlanResult> {
  const activeLang = normalizeLanguageOption(params.language);
  const langLine =
    activeLang === "Auto-detect"
      ? "Deteksi otomatis bahasa dari ide/naskah pengguna dan gunakan bahasa tersebut untuk dialog, narasi, serta judul bab."
      : `Bahasa dialog, narasi, dan judul bab: ${activeLang}.`;
  const dialogLangNote =
    activeLang === "Auto-detect" ? "bahasa sesuai naskah pengguna" : activeLang;
  const sharedBibleContext = formatSharedBiblePromptContext(params.sharedBible ?? null);

  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      location: { type: "STRING" },
      lighting: { type: "STRING" },
      characters: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            face: { type: "STRING" },
            hair: { type: "STRING" },
            age: { type: "STRING" },
            outfit: { type: "STRING" },
            signatureColors: { type: "STRING" },
          },
          required: ["name", "face", "hair", "age", "outfit", "signatureColors"],
        },
      },
      pages: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            layoutId: { type: "STRING" },
            panels: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  imagePrompt: { type: "STRING" },
                  cameraAngle: { type: "STRING" },
                  tempo: { type: "STRING" },
                  poseAndExpression: { type: "STRING" },
                  dialogs: {
                    type: "ARRAY",
                    items: {
                      type: "OBJECT",
                      properties: {
                        speaker: { type: "STRING" },
                        text: { type: "STRING" },
                        type: { type: "STRING" },
                      },
                      required: ["speaker", "text", "type"],
                    },
                  },
                  sfxText: { type: "STRING" },
                },
                required: [
                  "imagePrompt",
                  "cameraAngle",
                  "poseAndExpression",
                  "dialogs",
                ],
              },
            },
          },
          required: ["layoutId", "panels"],
        },
      },
    },
    required: ["title", "location", "lighting", "characters", "pages"],
  };

  const activeComicStyleSentence = stripPhotorealisticTerms(params.styleSentence);

  const systemInstruction = `Kamu adalah mesin agen terpadu (Penulis Cerita, Penjaga Konsistensi, Sutradara, Prompt Engineer Komik) untuk Komik & Webtoon.
Buat rencana bab komik tepat ${params.pageCount} halaman dengan gaya "${params.styleName}" (${activeComicStyleSentence}), format ${params.format}.
${langLine}
${params.visualDirection?.trim() ? `Visual direction: ${params.visualDirection.trim()}` : ""}
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN WAJIB:
1. Penulis Cerita: Panel 1 langsung buka dengan hook visual/konflik kuat tanpa kalimat bertele-tele. DILARANG mengarang fakta baru atau menambah karakter yang tidak ada di ide/naskah pengguna.
2. Penjaga Konsistensi: buat "characters" hanya untuk tokoh dari masukan pengguna (wajah, rambut, usia, pakaian, warna ciri dalam Bahasa Inggris), "location" ringkas, dan "lighting" khusus sumber/nuansa cahaya (tanpa mengulang furnitur).
3. Untuk setiap halaman, pilih "layoutId" persis dari: ${params.layoutDescriptions}, dan jumlah "panels" WAJIB persis sama dengan layoutId.
4. Untuk setiap panel:
   - "imagePrompt": visual Bahasa Inggris yang padat (aksi, latar), tanpa kata pengisi generik (no masterpiece/8k), tanpa kata "photorealistic", dan tanpa balon kata/teks.
   - "poseAndExpression": pose tubuh dan ekspresi wajah karakter dalam Bahasa Inggris.
   - "cameraAngle": variasikan sudut kamera antar panel berurutan (Wide establishing shot, Medium shot, Close-up shot, Over-the-shoulder, Low-angle) sesuai momen.
   - "tempo": "lambat" (suasana), "sedang", atau "cepat" (aksi).
   - "dialogs": 0-3 dialog ringkas (WAJIB <= 12 kata per dialog) dengan "speaker", "text" (dalam ${dialogLangNote}), dan "type" ("speech" | "thought" | "narration").
   - "sfxText": opsional efek suara singkat.`;

  const userPrompt =
    params.tab === "idea"
      ? `Ide cerita komik (${params.pageCount} halaman):\n${params.ideaOrScript.trim()}`
      : `Naskah cerita komik (${params.pageCount} halaman):\n${params.ideaOrScript.trim()}`;

  type RawComicJson = {
    title?: string;
    location?: string;
    lighting?: string;
    characters?: Array<Partial<AgentBibleCharacter>>;
    pages?: Array<{
      layoutId?: string;
      panels?: Array<{
        imagePrompt?: string;
        cameraAngle?: string;
        tempo?: string;
        poseAndExpression?: string;
        dialogs?: Array<{ speaker?: string; text?: string; type?: string }>;
        sfxText?: string;
      }>;
    }>;
  };

  let raw = await generateJsonText<RawComicJson>({
    prompt: userPrompt,
    systemInstruction,
    responseSchema: schema,
    requiredKeys: ["characters", "pages"],
    agentId: "penulis_cerita",
    onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
  });

  let repairedOnce = false;
  const repairReasons: string[] = [];

  if (!raw.pages || raw.pages.length === 0) {
    repairedOnce = true;
    repairReasons.push("Kritikus mengulang 1x penyusunan bab komik karena daftar halaman kosong.");
    raw = await generateJsonText<RawComicJson>({
      prompt: `${userPrompt}\n\nPERBAIKAN WAJIB KRITIKUS: Hasilkan ${params.pageCount} halaman komik lengkap beserta karakter.`,
      systemInstruction,
      responseSchema: schema,
      requiredKeys: ["characters", "pages"],
      agentId: "kritikus",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    });
  }

  const scrubComic = (val: string) =>
    stripPhotorealisticTerms(cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim());

  const characters: AgentBibleCharacter[] =
    (raw.characters ?? []).length > 0
      ? (raw.characters ?? []).map((c, idx) => ({
          id: `ch_${crypto.randomUUID()}`,
          name: c?.name?.trim() || `Tokoh ${idx + 1}`,
          face: scrubComic(c?.face || "Expressive comic face"),
          hair: scrubComic(c?.hair || "Distinctive hair"),
          age: c?.age?.trim() || "Young adult",
          outfit: scrubComic(c?.outfit || "Distinctive comic outfit"),
          signatureColors: scrubComic(c?.signatureColors || "Vivid signature palette"),
        }))
      : [
          {
            id: `ch_${crypto.randomUUID()}`,
            name: "Protagonist",
            face: "Expressive face",
            hair: "Neat hairstyle",
            age: "Young adult",
            outfit: "Signature casual outfit",
            signatureColors: "Cobalt blue and amber",
          },
        ];

  const comicLighting = scrubComic(
    raw.lighting?.trim() ||
      params.visualDirection?.trim() ||
      "Balanced dramatic lighting"
  );

  const savedShared = saveSharedStoryBible({
    title: raw.title?.trim() || "Bab 1 Komik",
    location: scrubComic(raw.location?.trim() || params.sharedBible?.location || "Comic story setting"),
    characters,
    sourceTool: "comic",
    updatedAt: Date.now(),
  });
  const bible: AgentStoryBible = {
    ...savedShared,
    locations: savedShared.locations?.map((l) => ({
      ...l,
      lighting: comicLighting,
    })),
    lighting: comicLighting,
  };

  let trimmedDialogCount = 0;
  let scrubbedNoTextCount = 0;
  let prevAngle = "";
  let panelGlobalIdx = 0;

  const pages: PlannedComicPage[] = (raw.pages ?? []).map((pg) => {
    const chosenLayoutId =
      pg?.layoutId && params.layoutCounts[pg.layoutId]
        ? pg.layoutId
        : params.fallbackLayoutId;
    const panelCount = params.layoutCounts[chosenLayoutId] ?? 4;
    const panels: PlannedComicPanel[] = Array.from({ length: panelCount }).map((_, pIdx) => {
      const rp = pg?.panels?.[pIdx];
      const rawPrompt = (rp?.imagePrompt || "").trim();
      if (rawPrompt && /\bwith\s+speech\s+bubbles\b|\badd\s+text\b/i.test(rawPrompt)) {
        scrubbedNoTextCount++;
      }
      const promptClean = stripPhotorealisticTerms(
        sanitizeImageOnlySubject(
          rawPrompt
            .replace(/\bwith\s+speech\s+bubbles\b/gi, "")
            .replace(/\badd\s+text\b/gi, ""),
          true
        )
      );

      const dialogs = (rp?.dialogs ?? []).slice(0, 3).map((dlg) => {
        const normType: "speech" | "thought" | "narration" =
          dlg?.type === "thought" || dlg?.type === "pikiran"
            ? "thought"
            : dlg?.type === "narration" || dlg?.type === "narasi"
            ? "narration"
            : "speech";
        const capped = StoryWriterAgent.truncateToMaxWords(dlg?.text || "", 12);
        if (capped.trimmed) trimmedDialogCount++;
        return {
          speaker: dlg?.speaker?.trim() || "",
          text: capped.text,
          type: normType,
        };
      });

      const poseClean = stripGenericPromptFiller(
        rp?.poseAndExpression?.trim() || "Expressive posture and clear facial emotion"
      );
      const momentText = `${promptClean} ${poseClean} ${dialogs.map((d) => d.text).join(" ")}`;
      const cameraAngle = DirectorAgent.pickVariedCameraAngle({
        raw: rp?.cameraAngle,
        sceneText: momentText,
        index: panelGlobalIdx++,
        prevAngle,
      });
      prevAngle = cameraAngle;

      return {
        imagePrompt: promptClean,
        cameraAngle,
        tempo: DirectorAgent.inferTempo(momentText, rp?.tempo),
        poseAndExpression: poseClean,
        dialogs,
        sfxText: (rp?.sfxText || "").trim(),
      };
    });

    return { layoutId: chosenLayoutId, panels };
  });

  if (trimmedDialogCount > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Penulis Cerita & Kritikus meringkas ${trimmedDialogCount} balon dialog agar memenuhi batas ≤ 12 kata.`
    );
  }
  if (scrubbedNoTextCount > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Prompt Engineer & Kritikus membersihkan instruksi teks terlarang pada ${scrubbedNoTextCount} panel komik.`
    );
  }

  const totalPanels = pages.reduce((acc, pg) => acc + pg.panels.length, 0);
  const liveReport = QualityCriticAgent.evaluatePlan({
    items: pages.flatMap((pg, pgIdx) =>
      pg.panels.map((pn, pIdx) => {
        const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
          pn.imagePrompt,
          pn.poseAndExpression,
          ...pn.dialogs.map((d) => `${d.speaker} ${d.text}`),
        ]);
        const bundle = PromptEngineerAgent.buildBundle({
          mode: "comic-panel",
          subjectAndAction: pn.imagePrompt,
          compositionOrCamera: pn.cameraAngle,
          tempo: pn.tempo,
          poseAndExpression: pn.poseAndExpression,
          styleSentence: params.styleSentence,
          aspectRatio: params.format,
          visualDirection: params.visualDirection,
          bible,
          projectLighting: comicLighting,
          focusCharacterNames: relevantChars,
          dialogueForVideo: pn.dialogs.map((d) => d.text).join(" "),
          language: params.language,
        });
        return {
          label: `Hal ${pgIdx + 1} · Panel ${pIdx + 1}`,
          scenePrompt: pn.imagePrompt,
          imagePrompt: bundle.imagePrompt,
          styleSentence: params.styleSentence,
          aspectRatio: params.format,
          requireNoTextRule: true,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
          dialogs: pn.dialogs.map((d) => d.text),
          maxDialogWords: 12,
        };
      })
    ),
    priorReport: {
      checkedAt: Date.now(),
      passed: true,
      repairedOnce,
      issues: [],
      repairReasons,
      summary: "",
    },
  });

  return {
    title: bible.title,
    bible,
    pages,
    criticReport: liveReport,
    costSummary: CostGuardAgent.summarizePlanCost({
      images: characters.length + totalPanels,
    }),
  };
}

// ---------- SERIES PIPELINE ----------

export interface PlannedSeriesCharacter extends AgentBibleCharacter {
  voiceTraits: string;
  suggestedVoice: string;
}

export interface PlannedSeriesShot {
  sceneTitle: string;
  locationName: string;
  visualDescription: string;
  cameraAngle: string;
  cameraMotion: string;
  tempo: AgentTempo;
  transitionNote: string;
  voiceDirection: AgentVoiceDirection;
  speaker: string;
  dialogue: string;
  durationSec: number;
}

export interface PlannedSeriesEpisode {
  title: string;
  summary: string;
  shots: PlannedSeriesShot[];
}

export interface SeriesAgentPlanResult {
  title: string;
  bible: AgentStoryBible;
  characters: PlannedSeriesCharacter[];
  locations: AgentBibleLocation[];
  episodes: PlannedSeriesEpisode[];
  criticReport: AgentCriticReport;
  costSummary: AgentCostSummary;
}

export async function runSeriesAgentsPlan(params: {
  scriptText: string;
  styleName: string;
  styleSentence: string;
  format: "9:16" | "16:9";
  language: string;
  visualDirection?: string;
  validVoices: string[];
  sharedBible?: SharedStoryBible | null;
  onFallbackModelUsed?: (info: { modelUsed: string }) => void;
}): Promise<SeriesAgentPlanResult> {
  const activeLang = normalizeLanguageOption(params.language);
  const langDesc =
    activeLang === "Auto-detect"
      ? "Deteksi otomatis bahasa dari naskah pengguna"
      : activeLang;
  const langTarget =
    activeLang === "Auto-detect"
      ? "bahasa asli yang terdeteksi dari naskah pengguna"
      : activeLang;
  const sharedBibleContext = formatSharedBiblePromptContext(params.sharedBible ?? null);

  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      characters: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            age: { type: "STRING" },
            face: { type: "STRING" },
            hair: { type: "STRING" },
            outfit: { type: "STRING" },
            signatureColors: { type: "STRING" },
            voiceTraits: { type: "STRING" },
            suggestedVoice: { type: "STRING" },
          },
          required: [
            "name",
            "age",
            "face",
            "hair",
            "outfit",
            "signatureColors",
            "voiceTraits",
            "suggestedVoice",
          ],
        },
      },
      locations: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            visualDescription: { type: "STRING" },
            lighting: { type: "STRING" },
          },
          required: ["name", "visualDescription", "lighting"],
        },
      },
      episodes: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING" },
            summary: { type: "STRING" },
            scenes: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  sceneTitle: { type: "STRING" },
                  locationName: { type: "STRING" },
                  shots: {
                    type: "ARRAY",
                    items: {
                      type: "OBJECT",
                      properties: {
                        visualDescription: { type: "STRING" },
                        cameraAngle: { type: "STRING" },
                        cameraMotion: { type: "STRING" },
                        tempo: { type: "STRING" },
                        transitionNote: { type: "STRING" },
                        voiceEmotion: { type: "STRING" },
                        voicePace: { type: "STRING" },
                        voicePauseCue: { type: "STRING" },
                        speaker: { type: "STRING" },
                        dialogue: { type: "STRING" },
                        durationSec: { type: "NUMBER" },
                      },
                      required: [
                        "visualDescription",
                        "cameraAngle",
                        "cameraMotion",
                        "tempo",
                        "speaker",
                        "dialogue",
                        "durationSec",
                      ],
                    },
                  },
                },
                required: ["sceneTitle", "locationName", "shots"],
              },
            },
          },
          required: ["title", "summary", "scenes"],
        },
      },
    },
    required: ["title", "characters", "locations", "episodes"],
  };

  const planAllowPhoto = shouldAllowPhotorealistic({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.scriptText,
      params.visualDirection,
      ...(params.sharedBible?.characters ?? []).map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ],
  });

  const systemInstruction = `Anda adalah mesin agen terpadu (Penulis Cerita, Penjaga Konsistensi, Sutradara, Pengarah Suara, Prompt Engineer) untuk Serial berepisode.
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN WAJIB:
1. Penjaga Konsistensi: buat buku karakter detail HANYA untuk tokoh yang benar-benar ada di naskah pengguna (age, face, hair, outfit, signatureColors, voiceTraits, suggestedVoice) dan daftar lokasi utama (visualDescription Bahasa Inggris ringkas + lighting khusus sumber/nuansa cahaya tanpa mengulang properti ruangan). DILARANG mengarang fakta atau karakter baru di luar naskah.
2. Sutradara: pecah naskah menjadi episode -> adegan -> shot berdurasi <= 8 detik. Variasikan "cameraAngle" antar shot berurutan (Wide establishing shot, Medium shot, Medium close-up, Close-up shot, Over-the-shoulder, Low-angle) sesuai momen. Isi "cameraMotion", "tempo" ("lambat" untuk suasana, "sedang", "cepat" untuk aksi), dan "transitionNote" HANYA saat benar-benar pindah adegan/lokasi/waktu (kosongkan "" dalam adegan yang sama).
3. Penulis Cerita: JANGAN MENGUBAH ISI DIALOG PENGGUNA. Mulai dengan hook kuat. Maksimal 10 kata per shot untuk dialog. Jika > 10 kata, pecah ke beberapa shot berurutan dengan speaker yang sama.
4. Pengarah Suara: variasikan "voiceEmotion", "voicePace" ("lambat"/"normal"/"cepat"), dan "voicePauseCue" (sebut detik jeda) per shot agar tidak monoton.
5. Prompt Engineer: tulis "visualDescription" visual statis Bahasa Inggris yang padat sesuai gaya "${params.styleName}"${
    params.visualDirection?.trim() ? ` dan visual direction "${params.visualDirection.trim()}"` : ""
  }, tanpa kata pengisi generik (no masterpiece/8k), tanpa menyalin tag gaya/larangan, dan tanpa arahan suara atau gerak kamera di visualDescription.${
    planAllowPhoto ? "" : ' DILARANG menulis kata "photorealistic", "photorealism", atau "realistic photo".'
  }`;

  const prompt = `Analisis naskah serial berikut (${params.format}, bahasa dialog ${langDesc}, target teks judul/dialog ${langTarget}):\n\nNASKAH:\n${params.scriptText.slice(0, 28000)}`;

  type RawSeriesJson = {
    title?: string;
    characters?: Array<Partial<PlannedSeriesCharacter>>;
    locations?: Array<{ name?: string; visualDescription?: string; lighting?: string }>;
    episodes?: Array<{
      title?: string;
      summary?: string;
      scenes?: Array<{
        sceneTitle?: string;
        locationName?: string;
        shots?: Array<{
          visualDescription?: string;
          cameraAngle?: string;
          cameraMotion?: string;
          tempo?: string;
          transitionNote?: string;
          voiceEmotion?: string;
          voicePace?: string;
          voicePauseCue?: string;
          speaker?: string;
          dialogue?: string;
          durationSec?: number;
        }>;
      }>;
    }>;
  };

  let raw = await generateJsonText<RawSeriesJson>({
    prompt,
    systemInstruction,
    responseSchema: schema,
    requiredKeys: ["characters", "episodes"],
    agentId: "penulis_cerita",
    onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
  });

  let repairedOnce = false;
  const repairReasons: string[] = [];

  if (!raw.episodes || raw.episodes.length === 0) {
    repairedOnce = true;
    repairReasons.push("Kritikus mengulang 1x analisis naskah karena daftar episode kosong.");
    raw = await generateJsonText<RawSeriesJson>({
      prompt: `${prompt}\n\nPERBAIKAN WAJIB KRITIKUS: Hasilkan minimal 1 episode lengkap dengan karakter, lokasi, dan shot.`,
      systemInstruction,
      responseSchema: schema,
      requiredKeys: ["characters", "locations", "episodes"],
      agentId: "kritikus",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    });
  }

  const validVoiceSet = new Set(params.validVoices);
  const finalAllowPhoto =
    planAllowPhoto &&
    shouldAllowPhotorealistic({
      styleName: params.styleName,
      styleSentence: params.styleSentence,
      contextTexts: [
        params.scriptText,
        params.visualDirection,
        ...(raw.characters ?? []).map(
          (c) => `${c?.name ?? ""} ${c?.face ?? ""} ${c?.hair ?? ""} ${c?.outfit ?? ""} ${c?.signatureColors ?? ""}`
        ),
      ],
    });
  const scrubSeries = (val: string) => {
    const cleaned = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
    return finalAllowPhoto ? cleaned : stripPhotorealisticTerms(cleaned);
  };

  const characters: PlannedSeriesCharacter[] = (raw.characters ?? []).map((c, idx) => ({
    id: `char_${crypto.randomUUID()}`,
    name: c?.name?.trim() || `Karakter ${idx + 1}`,
    age: c?.age?.trim() || "Adult",
    face: scrubSeries(c?.face || "Expressive face"),
    hair: scrubSeries(c?.hair || "Neat hairstyle"),
    outfit: scrubSeries(c?.outfit || "Signature attire"),
    signatureColors: scrubSeries(c?.signatureColors || "Balanced palette"),
    voiceTraits: c?.voiceTraits?.trim() || "Natural clear tone",
    suggestedVoice:
      c?.suggestedVoice && validVoiceSet.has(c.suggestedVoice)
        ? c.suggestedVoice
        : params.validVoices[idx % params.validVoices.length] || "Kore",
  }));

  const seriesLightingDefault = scrubSeries(
    params.visualDirection?.trim() || "Consistent atmospheric lighting"
  );
  const locations: AgentBibleLocation[] =
    (raw.locations ?? []).length > 0
      ? (raw.locations ?? []).map((l, idx) => ({
          id: `loc_${crypto.randomUUID()}`,
          name: l?.name?.trim() || `Lokasi ${idx + 1}`,
          visualDescription: scrubSeries(l?.visualDescription || "Detailed thematic location"),
          lighting: scrubSeries(l?.lighting || seriesLightingDefault),
        }))
      : [
          {
            id: `loc_${crypto.randomUUID()}`,
            name: "Lokasi Utama",
            visualDescription: "Main story interior or exterior scene",
            lighting: seriesLightingDefault,
          },
        ];

  const savedShared = saveSharedStoryBible({
    title: raw.title?.trim() || "Serial Baru",
    location: locations[0]?.name || "Lokasi Utama",
    characters,
    locations: locations.map(({ id, name, visualDescription }) => ({
      id,
      name,
      visualDescription,
    })),
    sourceTool: "series",
    updatedAt: Date.now(),
  });
  const bible: AgentStoryBible = {
    ...savedShared,
    lighting: locations[0]?.lighting || seriesLightingDefault,
    locations,
  };

  let splitLongDialogs = 0;
  let clampedShots = 0;

  const episodes: PlannedSeriesEpisode[] = (raw.episodes ?? []).map((ep, epIdx) => {
    const shots: PlannedSeriesShot[] = [];
    let prevAngle = "";
    let prevEmotion = "";
    let prevSceneTitle = "";
    let prevLocation = "";

    for (const sc of ep?.scenes ?? []) {
      const currentSceneTitle = sc?.sceneTitle?.trim() || "Adegan";
      const currentLocation = sc?.locationName?.trim() || locations[0]?.name || "";

      for (const rs of sc?.shots ?? []) {
        const dlg = (rs?.dialogue || "").trim();
        const chunks = dlg ? StoryWriterAgent.splitTextByMaxWords(dlg, 10) : [""];
        if (chunks.length > 1) splitLongDialogs++;
        const rawDur = Number(rs?.durationSec);
        if (rawDur > 8 || (rs && (!Number.isFinite(rawDur) || rawDur < 2))) clampedShots++;

        const sanitizedVis = sanitizeImageOnlySubject(rs?.visualDescription || "", true);
        const baseVis = finalAllowPhoto ? sanitizedVis : stripPhotorealisticTerms(sanitizedVis);
        const momentText = `${baseVis} ${dlg}`.trim();
        const tempo = DirectorAgent.inferTempo(momentText, rs?.tempo);

        for (let ci = 0; ci < chunks.length; ci++) {
          const shotIdx = shots.length;
          const cameraAngle = DirectorAgent.pickVariedCameraAngle({
            raw: ci === 0 ? rs?.cameraAngle : undefined,
            sceneText: `${baseVis} ${chunks[ci]}`,
            index: shotIdx,
            prevAngle,
          });
          const transitionNote =
            ci === 0
              ? DirectorAgent.normalizeTransitionNote(rs?.transitionNote, shotIdx, {
                  prevSceneTitle,
                  currentSceneTitle,
                  prevLocation,
                  currentLocation,
                })
              : "";
          const voiceDir = VoiceDirectorAgent.normalizeDirection(
            {
              emotion: rs?.voiceEmotion,
              pace: rs?.voicePace as AgentVoiceDirection["pace"],
              pauseCue: rs?.voicePauseCue,
            },
            tempo,
            { sceneIndex: shotIdx, prevEmotion, text: chunks[ci] }
          );

          prevAngle = cameraAngle;
          prevEmotion = voiceDir.emotion;
          prevSceneTitle = currentSceneTitle;
          prevLocation = currentLocation;

          shots.push({
            sceneTitle: currentSceneTitle,
            locationName: currentLocation,
            visualDescription:
              !baseVis
                ? ""
                : ci === 0
                ? baseVis
                : `${baseVis.replace(/[.]+$/, "")}, continuing dialogue expression`,
            cameraAngle,
            cameraMotion: DirectorAgent.normalizeCameraMotion(rs?.cameraMotion, tempo),
            tempo,
            transitionNote,
            voiceDirection: voiceDir,
            speaker: rs?.speaker?.trim() || "",
            dialogue: chunks[ci],
            durationSec: DirectorAgent.clampShotDuration(rawDur, 4),
          });
        }
      }
    }
    return {
      title: ep?.title?.trim() || `Episode ${epIdx + 1}`,
      summary: ep?.summary?.trim() || "",
      shots,
    };
  });

  if (splitLongDialogs > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Penulis Cerita & Kritikus memecah ${splitLongDialogs} dialog > 10 kata menjadi beberapa shot berurutan.`
    );
  }
  if (clampedShots > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Sutradara & Kritikus: ${clampedShots} shot durasi melebihi 8 detik — dijepit ke 8 detik.`
    );
  }

  const firstEpShots = episodes[0]?.shots ?? [];
  const ttsCount = firstEpShots.filter((s) => s.dialogue.trim()).length;
  const effectiveStyleForCritic = finalAllowPhoto
    ? params.styleSentence
    : stripPhotorealisticTerms(params.styleSentence);

  const liveReport = QualityCriticAgent.evaluatePlan({
    items: firstEpShots.map((sh, i) => {
      const matchedLoc = locations.find(
        (l) => l.name.toLowerCase() === sh.locationName.toLowerCase()
      );
      const activeLocLighting = matchedLoc?.lighting || bible.lighting;
      const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
        sh.visualDescription,
        sh.speaker,
        sh.dialogue,
      ]);
      const speakerChar = characters.find(
        (c) => c.name.toLowerCase() === sh.speaker.toLowerCase()
      );
      const subjectWithScene = sh.visualDescription.trim()
        ? sh.sceneTitle.trim() &&
          !sh.visualDescription.toLowerCase().includes(sh.sceneTitle.trim().toLowerCase())
          ? `${sh.visualDescription.trim().replace(/[.]+$/, "")}. Scene: ${sh.sceneTitle.trim()}`
          : sh.visualDescription.trim()
        : "";
      const bundle = PromptEngineerAgent.buildBundle({
        mode: "image",
        subjectAndAction: subjectWithScene,
        compositionOrCamera: sh.cameraAngle,
        cameraMotion: sh.cameraMotion,
        tempo: sh.tempo,
        transitionNote: sh.transitionNote,
        styleSentence: effectiveStyleForCritic,
        aspectRatio: params.format,
        visualDirection: params.visualDirection,
        bible,
        projectLighting: activeLocLighting,
        focusCharacterNames: relevantChars,
        focusLocationName: matchedLoc?.name || sh.locationName,
        dialogueForVideo: sh.dialogue,
        voiceBaseHint: speakerChar?.voiceTraits,
        voiceDirection: sh.voiceDirection,
        language: params.language,
      });
      return {
        label: `Shot ${i + 1}`,
        scenePrompt: sh.visualDescription,
        imagePrompt: bundle.imagePrompt,
        styleSentence: params.styleSentence,
        aspectRatio: params.format,
        durationSec: sh.durationSec,
        ttsStylePrompt: sh.dialogue.trim() ? bundle.ttsStylePrompt : undefined,
        expectedCharacterNames: relevantChars,
        expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
        dialogs: sh.dialogue.trim() ? [sh.dialogue] : undefined,
        maxDialogWords: 10,
      };
    }),
    priorReport: {
      checkedAt: Date.now(),
      passed: true,
      repairedOnce,
      issues: [],
      repairReasons,
      summary: "",
    },
  });

  return {
    title: bible.title,
    bible,
    characters,
    locations,
    episodes,
    criticReport: liveReport,
    costSummary: CostGuardAgent.summarizePlanCost({
      images: characters.length + locations.length + firstEpShots.length,
      tts: ttsCount,
    }),
  };
}
