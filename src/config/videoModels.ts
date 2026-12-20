export type TargetVideoModelId =
  | "Omni 1.2 Flash"
  | "Veo 3.1"
  | "Seedance"
  | "Kling"
  | "Runway Gen-4"
  | "Luma Dream Machine"
  | "Pika"
  | "Hailuo (MiniMax)"
  | "Wan"
  | "Sora";

export const DEFAULT_TARGET_VIDEO_MODEL: TargetVideoModelId =
  "Omni 1.2 Flash";

export interface TargetVideoModelSpec {
  id: TargetVideoModelId;
  label: string;
  formulaLabel: string;
  formulaSummary: string;
  supportsNegativePrompt: boolean;
  negativePromptNote: string;
  durationRatioNote: string;
  costNote: string;
}

export const HONEST_VIDEO_COST_NOTE =
  "Biaya generate video berbeda-beda per model dan dihitung saat generate nanti (belum ada angka biaya per model di aplikasi karena tidak ada sumber harga resmi yang diverifikasi).";

export const TARGET_VIDEO_MODELS: TargetVideoModelSpec[] = [
  {
    id: "Omni 1.2 Flash",
    label: "Omni 1.2 Flash",
    formulaLabel: "Instruksi natural seimbang",
    formulaSummary:
      "Menjaga kesinambungan dari gambar pertama dengan aksi subjek, gerak kamera, tempo, dan cahaya sekali tulis.",
    supportsNegativePrompt: false,
    negativePromptNote:
      "Model ini tidak memakai kolom negative prompt terpisah (dikosongkan).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Jalur MotionKu saat ini memakai 5–8 dtk, rasio 16:9 atau 9:16; batas resmi terbaru model cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Veo 3.1",
    label: "Veo 3.1",
    formulaLabel: "Paragraf sinematik panjang",
    formulaSummary:
      "Prosa sinematik detail mencakup subjek, aksi berlanjut, latar, cahaya, koreografi kamera, dan atmosfer.",
    supportsNegativePrompt: false,
    negativePromptNote:
      "Model ini tidak memakai kolom negative prompt terpisah di format prompt ini (dikosongkan).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Veo 3.1: belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Seedance",
    label: "Seedance",
    formulaLabel: "Blok terstruktur + penekanan first frame",
    formulaSummary:
      "Format blok Subjek / Adegan / Gerak kamera / Cahaya / Suasana dan menegaskan gambar pertama sebagai acuan utama.",
    supportsNegativePrompt: true,
    negativePromptNote:
      "Mendukung kolom yang tidak boleh muncul (negative prompt).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Seedance: belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Kling",
    label: "Kling",
    formulaLabel: "Pendek: subjek + aksi + kamera eksplisit",
    formulaSummary:
      "Ringkas dan langsung ke inti: subjek melakukan aksi, diikuti instruksi kamera eksplisit.",
    supportsNegativePrompt: true,
    negativePromptNote:
      "Mendukung kolom yang tidak boleh muncul (negative prompt).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Kling: belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Runway Gen-4",
    label: "Runway Gen-4",
    formulaLabel: "Arahan gerak berbasis frame awal",
    formulaSummary:
      "Fokus pada gerak kamera dan perubahan aksi relatif terhadap gambar pertama tanpa mengulang deskripsi statis.",
    supportsNegativePrompt: false,
    negativePromptNote:
      "Model ini tidak memakai kolom negative prompt terpisah (dikosongkan).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Runway Gen-4: belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Luma Dream Machine",
    label: "Luma Dream Machine",
    formulaLabel: "Alur kamera mulus & fisika alami",
    formulaSummary:
      "Kalimat mengalir dengan penekanan pada lintasan kamera kontinu, gerak halus, dan transisi cahaya natural.",
    supportsNegativePrompt: false,
    negativePromptNote:
      "Model ini tidak memakai kolom negative prompt terpisah (dikosongkan).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Luma Dream Machine: belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Pika",
    label: "Pika",
    formulaLabel: "Aksi cepat di depan + tag kamera",
    formulaSummary:
      "Padat dengan kata kerja aksi di awal kalimat dan instruksi kamera ringkas agar gerak mudah dikendalikan.",
    supportsNegativePrompt: true,
    negativePromptNote:
      "Mendukung kolom yang tidak boleh muncul (negative prompt).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Pika: belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Hailuo (MiniMax)",
    label: "Hailuo (MiniMax)",
    formulaLabel: "Narasi gerak ekspresif",
    formulaSummary:
      "Menekankan ekspresi/gestur subjek dari frame pembuka, pelacakan kamera, dan suasana adegan.",
    supportsNegativePrompt: false,
    negativePromptNote:
      "Model ini tidak memakai kolom negative prompt terpisah (dikosongkan).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Hailuo (MiniMax): belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Wan",
    label: "Wan",
    formulaLabel: "Deskriptif konsisten image-to-video",
    formulaSummary:
      "Menggabungkan konsistensi frame awal, aksi subjek, gerak kamera, latar adegan, dan cahaya sekali tulis.",
    supportsNegativePrompt: true,
    negativePromptNote:
      "Mendukung kolom yang tidak boleh muncul (negative prompt).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Wan: belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
  {
    id: "Sora",
    label: "Sora",
    formulaLabel: "Shot list sinematik naratif",
    formulaSummary:
      "Deskripsi shot ala storyboard lengkap dengan kedalaman ruang, koreografi subjek, kamera, cahaya, dan ritme.",
    supportsNegativePrompt: false,
    negativePromptNote:
      "Model ini tidak memakai kolom negative prompt terpisah (dikosongkan).",
    durationRatioNote:
      "Batas aplikasi: maks 8 dtk/frame. Batas durasi & rasio Sora: belum diverifikasi / cek di layanan model saat generate nanti.",
    costNote: HONEST_VIDEO_COST_NOTE,
  },
];

export function normalizeTargetVideoModel(raw?: string): TargetVideoModelId {
  if (!raw) return DEFAULT_TARGET_VIDEO_MODEL;
  const found = TARGET_VIDEO_MODELS.find((m) => m.id === raw);
  return found ? found.id : DEFAULT_TARGET_VIDEO_MODEL;
}

export function getTargetVideoModelSpec(
  id?: string
): TargetVideoModelSpec {
  const normalized = normalizeTargetVideoModel(id);
  return (
    TARGET_VIDEO_MODELS.find((m) => m.id === normalized) ??
    TARGET_VIDEO_MODELS[0]
  );
}
