export type TtsVoiceId = "Kore" | "Puck" | "Charon" | "Fenrir" | "Zephyr";

export interface TtsVoiceOption {
  id: TtsVoiceId;
  name: string;
  description: string;
  sampleText: string;
}

export const TTS_VOICES: TtsVoiceOption[] = [
  {
    id: "Kore",
    name: "Kore",
    description: "Jernih, netral, cocok untuk narasi edukasi dan dokumenter.",
    sampleText: "Halo, ini contoh suara Kore untuk narasi cerita MotionKu.",
  },
  {
    id: "Puck",
    name: "Puck",
    description: "Ceria, dinamis, pas untuk cerita ringan dan penjelasan cepat.",
    sampleText: "Hai! Mari kita jelajahi ide menarik bersama MotionKu hari ini.",
  },
  {
    id: "Charon",
    name: "Charon",
    description: "Berat, tenang, berwibawa untuk sejarah dan misteri.",
    sampleText: "Di balik bayangan waktu, tersimpan kisah yang jarang terdengar.",
  },
  {
    id: "Fenrir",
    name: "Fenrir",
    description: "Tegas dan ekspresif untuk cerita dramatis dan aksi.",
    sampleText: "Saat langkah pertama dimulai, tidak ada jalan untuk kembali.",
  },
  {
    id: "Zephyr",
    name: "Zephyr",
    description: "Hangat, lembut, menenangkan untuk dongeng dan storytelling.",
    sampleText: "Malam turun perlahan, membawa kisah baru dari sudut kota.",
  },
];

export type NarratedVoiceTier = "standard" | "premium";

export interface NarratedVoicePreset {
  id: string;
  name: string;
  tier: NarratedVoiceTier;
  engineVoiceId: TtsVoiceId;
  styleHint: string;
  description: string;
  sampleText: string;
}

export const NARRATED_VOICE_PRESETS: NarratedVoicePreset[] = [
  // Standard (6)
  {
    id: "warm-narrator",
    name: "Warm narrator",
    tier: "standard",
    engineVoiceId: "Zephyr",
    styleHint: "warm, gentle, welcoming storytelling tone, steady moderate pace",
    description: "Hangat dan akrab untuk kisah dan dokumenter ringan.",
    sampleText: "Halo, selamat datang. Mari simak kisah menarik ini bersama.",
  },
  {
    id: "bright-explainer",
    name: "Bright explainer",
    tier: "standard",
    engineVoiceId: "Puck",
    styleHint: "bright, upbeat, curious explainer tone, crisp articulation",
    description: "Cerah dan jelas untuk menjelaskan konsep dengan cepat.",
    sampleText: "Tahukah kamu kenapa hal sederhana ini bekerja sangat cepat?",
  },
  {
    id: "deep-storyteller",
    name: "Deep storyteller",
    tier: "standard",
    engineVoiceId: "Charon",
    styleHint: "deep, resonant, dramatic baritone storyteller, measured pacing",
    description: "Berat dan berwibawa untuk sejarah, misteri, dan epik.",
    sampleText: "Di balik kabut waktu, tersimpan rahasia yang mengubah segalanya.",
  },
  {
    id: "friendly-host",
    name: "Friendly host",
    tier: "standard",
    engineVoiceId: "Kore",
    styleHint: "friendly conversational host voice, approachable, natural warmth",
    description: "Ramah seperti pembawa acara santai dan mudah diikuti.",
    sampleText: "Hai semuanya! Hari ini kita bakal bahas topik yang seru banget.",
  },
  {
    id: "calm-teacher",
    name: "Calm teacher",
    tier: "standard",
    engineVoiceId: "Kore",
    styleHint: "calm, patient educator voice, soothing cadence with clear pauses",
    description: "Tenang, sabar, dan teratur untuk materi belajar.",
    sampleText: "Mari kita pelajari langkah demi langkah agar mudah dipahami.",
  },
  {
    id: "energetic-creator",
    name: "Energetic creator",
    tier: "standard",
    engineVoiceId: "Puck",
    styleHint: "high-energy dynamic creator voice, lively inflection, brisk pace",
    description: "Bersemangat dan bertenaga untuk video singkat berkecepatan tinggi.",
    sampleText: "Tunggu dulu! Tiga fakta ini bakal bikin kamu kaget hari ini.",
  },
  // Premium (6)
  {
    id: "aria",
    name: "Aria",
    tier: "premium",
    engineVoiceId: "Zephyr",
    styleHint: "polished studio documentary narrator, poised, expressive nuanced phrasing",
    description: "Halus, ekspresif, berintonasi dokumenter studio.",
    sampleText: "Setiap detail kecil menyimpan cerita besar di baliknya.",
  },
  {
    id: "marcus",
    name: "Marcus",
    tier: "premium",
    engineVoiceId: "Fenrir",
    styleHint: "authoritative cinematic male voice, confident bass weight, crisp diction",
    description: "Tegas, sinematik, dengan artikulasi vokal berkarakter.",
    sampleText: "Ketika keputusan dibuat, seluruh arah sejarah mulai berubah.",
  },
  {
    id: "sofia",
    name: "Sofia",
    tier: "premium",
    engineVoiceId: "Kore",
    styleHint: "eloquent expressive narrator, warm midrange, cinematic cadence",
    description: "Fasih, jernih, dengan ritme penceritaan sinematik.",
    sampleText: "Bayangkan dunia yang bergerak tenang sebelum fajar menyingsing.",
  },
  {
    id: "kenji",
    name: "Kenji",
    tier: "premium",
    engineVoiceId: "Charon",
    styleHint: "focused calm analytical voice, precise pacing, subtle dramatic tension",
    description: "Tenang, analitis, dengan penekanan kata yang presisi.",
    sampleText: "Perhatikan polanya. Dari sinilah seluruh sistem mulai bekerja.",
  },
  {
    id: "priya",
    name: "Priya",
    tier: "premium",
    engineVoiceId: "Zephyr",
    styleHint: "bright articulate studio host, melodic warmth, engaging emphasis",
    description: "Artikulatif, melodi suara hangat, dan menarik perhatian.",
    sampleText: "Ada satu alasan utama mengapa ide ini bertahan hingga kini.",
  },
  {
    id: "leo",
    name: "Leo",
    tier: "premium",
    engineVoiceId: "Fenrir",
    styleHint: "charismatic bold presenter, punchy rhythm, high clarity",
    description: "Karismatik dan mantap dengan ritme penyajian tajam.",
    sampleText: "Siap? Mari kita bongkar inti ceritanya dalam satu menit.",
  },
];

export function resolveNarratedVoicePreset(
  presetId?: string,
  legacyVoiceId?: string
): NarratedVoicePreset {
  const byId = NARRATED_VOICE_PRESETS.find((v) => v.id === presetId);
  if (byId) return byId;
  if (legacyVoiceId) {
    const legacyMatch = NARRATED_VOICE_PRESETS.find(
      (v) => v.engineVoiceId === legacyVoiceId
    );
    if (legacyMatch) return legacyMatch;
  }
  return NARRATED_VOICE_PRESETS[0];
}
