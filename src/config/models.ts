export const GEMINI_MODELS = {
  text: "gemini-4-hydrogen",
  textComplex: "gemini-4-neon",
  image: "gemini-3.1-flash-lite-image",
  imageHighQuality: "gemini-nano-banana-3",
  tts: "gemini-3.8-flash-lite-tts",
  video: "gemini-omni-1.2-flash",
  transcribe: "gemini-3.5-transcribe",
} as const;

export interface ModelChoiceOption {
  id: string;
  label: string;
  note: string;
}

export const MODEL_CHOICES: {
  text: ModelChoiceOption[];
  image: ModelChoiceOption[];
  tts: ModelChoiceOption[];
  video: ModelChoiceOption[];
} = {
  text: [
    {
      id: "gemini-4-hydrogen",
      label: "Gemini 4 Hydrogen (Default)",
      note: "Cepat & hemat untuk perencanaan naskah dan JSON.",
    },
    {
      id: "gemini-3.1-flash-lite",
      label: "Gemini 3.1 Flash Lite",
      note: "Ringan dan sangat hemat kuota.",
    },
    {
      id: "gemini-4-neon",
      label: "Gemini 4 Neon",
      note: "Penalaran mendalam untuk naskah panjang.",
    },
    {
      id: "gemini-4-carbon",
      label: "Gemini 4 Carbon",
      note: "Analisis naskah kompleks berkapasitas tinggi.",
    },
  ],
  image: [
    {
      id: "gemini-3.1-flash-lite-image",
      label: "Gemini 3.1 Flash Lite Image (Default)",
      note: "Cepat, konsisten, dan paling hemat.",
    },
    {
      id: "gemini-nano-banana-3",
      label: "Gemini Nano Banana 3",
      note: "Detail tinggi & referensi kompleks (berbayar).",
    },
    {
      id: "gemini-3-pro-image",
      label: "Gemini 3 Pro Image",
      note: "Kualitas ilustrasi studio pro (berbayar).",
    },
  ],
  tts: [
    {
      id: "gemini-3.8-flash-lite-tts",
      label: "Gemini 3.8 Flash Lite TTS (Default)",
      note: "Cepat dan jelas untuk narasi serta dialog.",
    },
    {
      id: "gemini-3.8-flash-tts",
      label: "Gemini 3.8 Flash TTS",
      note: "Ekspresif untuk dialog naskah dramatis.",
    },
  ],
  video: [
    {
      id: "gemini-omni-1.2-flash",
      label: "Gemini Omni 1.2 Flash (Default)",
      note: "Generasi video dari gambar dan dialog.",
    },
  ],
};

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
