export const SUPPORTED_LANGUAGES = [
  "Auto-detect",
  "English",
  "Spanish",
  "Portuguese",
  "French",
  "German",
  "Italian",
  "Dutch",
  "Polish",
  "Russian",
  "Ukrainian",
  "Turkish",
  "Arabic",
  "Hebrew",
  "Hindi",
  "Indonesian",
  "Malay",
  "Vietnamese",
  "Thai",
  "Filipino",
  "Japanese",
  "Korean",
  "Simplified Chinese",
  "Traditional Chinese",
] as const;

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_LANGUAGE: SupportedLanguage = "Indonesian";

const LEGACY_LANGUAGE_MAP: Record<string, SupportedLanguage> = {
  "bahasa indonesia": "Indonesian",
  indonesia: "Indonesian",
  indonesian: "Indonesian",
  english: "English",
  español: "Spanish",
  espanol: "Spanish",
  spanish: "Spanish",
  portuguese: "Portuguese",
  french: "French",
  german: "German",
  italian: "Italian",
  dutch: "Dutch",
  polish: "Polish",
  russian: "Russian",
  ukrainian: "Ukrainian",
  turkish: "Turkish",
  arabic: "Arabic",
  hebrew: "Hebrew",
  hindi: "Hindi",
  malay: "Malay",
  vietnamese: "Vietnamese",
  thai: "Thai",
  filipino: "Filipino",
  japanese: "Japanese",
  "日本語 (jepang)": "Japanese",
  korean: "Korean",
  "한국어 (korea)": "Korean",
  "simplified chinese": "Simplified Chinese",
  "traditional chinese": "Traditional Chinese",
  "auto-detect": "Auto-detect",
};

export function normalizeLanguageOption(lang?: string): SupportedLanguage {
  const raw = (lang ?? "").trim();
  if (!raw) return DEFAULT_LANGUAGE;
  if ((SUPPORTED_LANGUAGES as readonly string[]).includes(raw)) {
    return raw as SupportedLanguage;
  }
  const mapped = LEGACY_LANGUAGE_MAP[raw.toLowerCase()];
  if (mapped) return mapped;
  return DEFAULT_LANGUAGE;
}
