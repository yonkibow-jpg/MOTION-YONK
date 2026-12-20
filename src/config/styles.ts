export interface VisualStyleOption {
  id: string;
  name: string;
  description: string;
  styleSentence: string;
}

export const NARRATED_STYLES: VisualStyleOption[] = [
  {
    id: "stickman",
    name: "Stickman",
    description: "Ilustrasi garis ekspresif minimalis di latar bersih untuk penjelas cepat.",
    styleSentence:
      "Minimalist clean 2D stickman explainer illustration, crisp black ink lines on soft off-white textured paper background, subtle warm accent highlights, expressive poses, no text.",
  },
  {
    id: "chalkboard",
    name: "Chalkboard",
    description: "Gambar kapur putih dan warna pastel di papan tulis hitam bertekstur.",
    styleSentence:
      "Hand-drawn white and pastel chalk illustration on dark matte slate chalkboard, textured chalk dust shading, clean educational diagram aesthetic, no text or labels.",
  },
  {
    id: "flat-illustration",
    name: "Flat illustration",
    description: "Ilustrasi vektor datar modern dengan warna terkurasi dan siluet rapi.",
    styleSentence:
      "Modern editorial flat vector illustration, clean geometric shapes, harmonious curated color palette, subtle grain shading, crisp composition, no text.",
  },
  {
    id: "watercolor",
    name: "Watercolor",
    description: "Sapuan kuas cat air lembut dengan gradasi warna organik dan hangat.",
    styleSentence:
      "Hand-painted editorial watercolor illustration on cold-press paper, soft organic pigment washes, delicate ink line accents, luminous atmospheric mood, no text.",
  },
  {
    id: "cinematic",
    name: "Cinematic",
    description: "Visual layar lebar beresolusi tinggi dengan pencahayaan dramatis.",
    styleSentence:
      "Cinematic photorealistic still frame, 35mm anamorphic lens, natural volumetric lighting, rich filmic color grading, shallow depth of field, no text.",
  },
  {
    id: "anime",
    name: "Anime",
    description: "Gaya animasi Jepang modern dengan pencahayaan atmosferik.",
    styleSentence:
      "High-craft Japanese anime feature film still, clean cel shading, lush painted background scenery, dramatic rim lighting, expressive composition, no text.",
  },
  {
    id: "retro-cartoon",
    name: "Retro cartoon",
    description: "Kartun klasik bergaya vintage dengan garis tinta tebal dan palet hangat.",
    styleSentence:
      "Vintage retro hand-drawn cartoon illustration, bold clean ink outlines, warm nostalgic halftone color palette, expressive character silhouettes, no text.",
  },
  {
    id: "paper-cutout",
    name: "Paper cutout",
    description: "Lapisan potongan kertas bertekstur dengan bayangan kedalaman diorama.",
    styleSentence:
      "Layered paper cut-out diorama art style, tactile cardstock paper textures, soft realistic drop shadows between depth layers, balanced studio lighting, no text.",
  },
];

export const STORYBOARD_FORMATS = ["16:9", "9:16", "1:1", "4:5"] as const;
export type StoryboardFormat = (typeof STORYBOARD_FORMATS)[number];
export const DEFAULT_STORYBOARD_FORMAT: StoryboardFormat = "16:9";

export function normalizeStoryboardFormat(raw?: string): StoryboardFormat {
  const clean = (raw ?? "").trim();
  return (STORYBOARD_FORMATS as readonly string[]).includes(clean)
    ? (clean as StoryboardFormat)
    : DEFAULT_STORYBOARD_FORMAT;
}

export const STORYBOARD_STYLES: VisualStyleOption[] = [
  {
    id: "cinematic",
    name: "Cinematic",
    description: "Bidik layar lebar layaknya film bioskop dengan pencahayaan alami.",
    styleSentence:
      "Cinematic realism movie frame, 35mm film grain, natural motivated lighting, consistent color grading, authentic textures, photorealistic, no text or watermarks.",
  },
  {
    id: "anime",
    name: "Anime",
    description: "Visual animasi Jepang sinematik dengan garis tegas dan cahaya kaya.",
    styleSentence:
      "Cinematic anime storyboard frame, crisp line art, expressive character acting, rich painted backgrounds, atmospheric lighting, no text.",
  },
  {
    id: "pixar-3d",
    name: "Pixar 3D",
    description: "Animasi 3D bergaya studio modern dengan karakter ekspresif dan cahaya hangat.",
    styleSentence:
      "Stylized 3D animated cinema storyboard frame, expressive rounded character proportions, warm global illumination, soft tactile materials, charming lighting, no text or watermarks.",
  },
  {
    id: "noir",
    name: "Noir",
    description: "Kontras bayangan hitam-putih tajam bergaya film neo-noir penuh atmosfer.",
    styleSentence:
      "Neo-noir monochrome storyboard frame, stark chiaroscuro shadows, dramatic high-contrast lighting, moody atmospheric haze, no text or watermarks.",
  },
  {
    id: "watercolor",
    name: "Watercolor",
    description: "Lukisan cat air lembut dengan tekstur kertas dan pencahayaan puitis.",
    styleSentence:
      "Hand-painted watercolor storyboard illustration on textured paper, soft organic washes, expressive brush contours, cohesive atmospheric light, no text.",
  },
  {
    id: "vintage",
    name: "Vintage",
    description: "Nuansa klasik hangat bernostalgia dengan warna pudar bergaya retro.",
    styleSentence:
      "Vintage retro storyboard frame, warm nostalgic sepia-tinted color grading, soft faded highlights, classic timeless editorial framing, no text or watermarks.",
  },
  {
    id: "flat-illustration",
    name: "Flat illustration",
    description: "Ilustrasi vektor datar modern dengan bentuk grafis bersih.",
    styleSentence:
      "Modern flat vector illustration storyboard frame, clean geometric silhouettes, cohesive curated palette, balanced visual storytelling, no text.",
  },
  {
    id: "bw-manga",
    name: "B&W manga",
    description: "Tinta hitam pekat, screentone klasik, dan kontras monokrom tajam.",
    styleSentence:
      "Authentic black-and-white Japanese manga storyboard frame, crisp ink linework, classic screentone dot shading, high contrast monochrome, no speech bubbles and no text.",
  },
  {
    id: "color-manga",
    name: "Color manga",
    description: "Garis manga ekspresif dengan pewarnaan cel shading dinamis.",
    styleSentence:
      "Full-color Japanese manga storyboard artwork, crisp G-pen ink lines, vibrant cel shading, atmospheric speed gradients, no speech bubbles and no text.",
  },
  {
    id: "western-comic",
    name: "Western comic",
    description: "Tinta tebal bergaya novel grafis Barat dengan bayangan kontras.",
    styleSentence:
      "Modern Western graphic novel comic book artwork, bold ink contours, dramatic crosshatching shadows, rich cinematic colors, no speech bubbles and no text.",
  },
  {
    id: "webtoon",
    name: "Webtoon",
    description: "Ilustrasi digital bersih beresolusi tinggi bergaya serial webtoon.",
    styleSentence:
      "Clean modern Korean webtoon digital illustration, crisp smooth line art, luminous soft shading, expressive character acting, no speech bubbles and no text.",
  },
];

export const COMIC_STYLES: VisualStyleOption[] = [
  {
    id: "manga-bw",
    name: "B&W manga",
    description: "Tinta hitam pekat, screentone klasik, garis kecepatan dinamis.",
    styleSentence:
      "Authentic black-and-white Japanese manga panel artwork, crisp G-pen ink line art, screentone dot shading, high contrast monochrome, expressive framing, strictly NO speech bubbles and NO text or letters.",
  },
  {
    id: "manga-color",
    name: "Color manga",
    description: "Garis manga ekspresif dengan pewarnaan cel shading cerah.",
    styleSentence:
      "Full-color Japanese manga artwork, clean ink linework, vibrant cel shading and soft atmospheric gradients, dynamic composition, strictly NO speech bubbles and NO text or letters.",
  },
  {
    id: "western-comic",
    name: "Western comic",
    description: "Tinta tebal dramatis, bayangan kontras, dan warna grafis klasik.",
    styleSentence:
      "Modern Western graphic novel comic book panel art, bold ink contours, dramatic crosshatching shadows, rich cinematic colors, strictly NO speech bubbles and NO text or letters.",
  },
  {
    id: "webtoon",
    name: "Webtoon",
    description: "Ilustrasi digital bersih beresolusi tinggi dengan nuansa modern.",
    styleSentence:
      "Clean modern Korean webtoon digital illustration, crisp smooth line art, luminous soft shading, expressive character acting, strictly NO speech bubbles and NO text or letters.",
  },
];

export const DIRECTOR_STYLES: VisualStyleOption[] = [
  {
    id: "symmetrical-pastel",
    name: "Simetris pastel",
    description: "Komposisi simetris presisi dengan warna pastel lembut terkurasi.",
    styleSentence:
      "Precision symmetrical framing, curated pastel color palette, soft even theatrical lighting, clean architectural geometry, whimsical cinema aesthetic, no text.",
  },
  {
    id: "grainy-indie",
    name: "Film indie berbutir",
    description: "16mm film grain organik, cahaya natural, dan nuansa intim.",
    styleSentence:
      "16mm indie arthouse film still, organic film grain, natural available window light, muted warm tones, handheld intimacy, no text.",
  },
  {
    id: "hand-painted-anim",
    name: "Animasi lukis tangan",
    description: "Tekstur sapuan kuas artistik dengan kehangatan lukisan manual.",
    styleSentence:
      "Hand-painted animation frame, visible gouache brush textures, warm organic palette, expressive light and shadow, artisanal craft, no text.",
  },
  {
    id: "clean-product",
    name: "Film produk bersih",
    description: "Pencahayaan studio komersial tajam dengan latar minimalis elegan.",
    styleSentence:
      "High-end commercial studio product cinematography, crisp specular rim lighting, minimalist clean surface, razor-sharp focus, luxury finish, no text.",
  },
  {
    id: "ugc-phone",
    name: "UGC kamera ponsel",
    description: "Gaya rekaman kamera ponsel autentik, spontan, dan dekat.",
    styleSentence:
      "Authentic smartphone UGC lifestyle footage aesthetic, natural indoor daylight, casual eye-level framing, crisp realistic textures, candid energy, no text.",
  },
  {
    id: "noir-director",
    name: "Noir",
    description: "Bayangan dramatis kontras tinggi dan atmosfer penuh misteri.",
    styleSentence:
      "Neo-noir cinematography, stark chiaroscuro shadows, rain-slicked reflections, cool slate contrast, moody atmospheric haze, no text.",
  },
  {
    id: "neon-cyberpunk",
    name: "Neon cyberpunk",
    description: "Cahaya kota malam futuristik dengan pantulan hujan dan kontras tajam.",
    styleSentence:
      "Futuristic night metropolis cinematography, vibrant electric street signage reflections on wet asphalt, dramatic atmospheric fog, anamorphic bokeh, no text.",
  },
  {
    id: "documentary",
    name: "Dokumenter",
    description: "Realisme observasional dengan warna netral dan detail nyata.",
    styleSentence:
      "Observational documentary cinema still, natural unforced lighting, authentic real-world textures, neutral true-to-life color grade, 35mm lens, no text.",
  },
  {
    id: "vhs-retro",
    name: "VHS retro",
    description: "Nuansa kaset video akhir 80-an/90-an dengan warna hangat nostalgia.",
    styleSentence:
      "Authentic late-1980s retro VHS camcorder aesthetic, warm analog color bleed, subtle tape grain, nostalgic lighting, candid framing, no text.",
  },
  {
    id: "soft-3d",
    name: "3D animasi lembut",
    description: "Render 3D halus dengan cahaya global hangat dan material taktil.",
    styleSentence:
      "Soft stylized 3D animated cinema render, warm global illumination, tactile matte surfaces, gentle depth of field, charming aesthetic, no text.",
  },
];

export const STORYBOARD_PRESETS = [
  {
    id: "film",
    name: "Film",
    description: "Komposisi sinematik dengan variasi sudut kamera naratif (wide, over-the-shoulder, close-up).",
    promptRule:
      "Use classic narrative cinema shot progression: establish geography with wide/medium shots, move closer for character emotion, keep screen direction and motivated lighting consistent.",
  },
  {
    id: "ad",
    name: "Ad",
    description: "Fokus produk atau pesan komersial tajam, pencahayaan studio bersih, dan visual hook kuat.",
    promptRule:
      "Use high-impact commercial advertising pacing: open with a sharp visual problem or hook, spotlight the hero subject/product cleanly with crisp lighting, and end on an aspirational payoff frame.",
  },
  {
    id: "music-video",
    name: "Music video",
    description: "Visual ritmis, pencahayaan panggung atmosferik, dan transisi emosional ekspresif.",
    promptRule:
      "Use expressive music video visual storytelling: bold silhouettes, moody rim/stage lighting, rhythmic dynamic angles, and atmospheric emotional contrast between frames.",
  },
  {
    id: "social-clip",
    name: "Social clip",
    description: "Framing padat fokus ke subjek utama agar langsung memikat sejak detik pertama.",
    promptRule:
      "Use fast-grabbing social short-form framing: bold center-weighted subjects, tight expressive medium/close-up compositions, clear readable action, and strong opening hook.",
  },
  {
    id: "kids",
    name: "Anak",
    description: "Visual ramah anak, ekspresif, cerah, dan mudah diikuti di setiap frame.",
    promptRule:
      "Use warm kid-friendly storytelling composition: clear readable silhouettes, welcoming gentle angles, expressive joyful reactions, and simple clutter-free framing.",
  },
  {
    id: "bedtime-story",
    name: "Cerita Malam",
    description: "Alur tenang dan hangat untuk kisah pengantar tidur dengan ritme lembut.",
    promptRule:
      "Use soothing bedtime-story visual pacing: calm unhurried framing, cozy intimate angles, gentle emotional warmth, and soft restful transitions between frames.",
  },
  {
    id: "classic-fable",
    name: "Dongeng Klasik",
    description: "Komposisi bercerita klasik ala buku dongeng dengan fokus pesan moral dan ekspresi.",
    promptRule:
      "Use timeless classic fable staging: storybook tableau compositions, clear hero-and-setting balance, expressive character gestures, and strong narrative progression from setup to moral payoff.",
  },
  {
    id: "adventure",
    name: "Petualangan",
    description: "Framing dinamis yang menonjolkan skala perjalanan, rasa ingin tahu, dan aksi.",
    promptRule:
      "Use lively adventure shot progression: sweeping wide frames to establish the journey, energetic tracking angles for discovery and movement, and close-ups for wonder and courage.",
  },
  {
    id: "animal-storybook",
    name: "Buku Cerita Hewan",
    description: "Sorotan karakter hewan yang menggemaskan, ekspresif, dan akrab seperti buku cerita.",
    promptRule:
      "Use charming animal-storybook framing: eye-level angles with animal characters, expressive body language and facial cues, cozy detailed habitats, and heartwarming scene-to-scene continuity.",
  },
  {
    id: "light-humor",
    name: "Humor Ringan",
    description: "Komedi visual ringan dengan timing ekspresi jelas, reaksi lucu, dan situasi hangat.",
    promptRule:
      "Use playful lighthearted comedy staging: clear setup-and-payoff framing, exaggerated readable facial reactions, well-timed visual beats, and bright upbeat visual energy.",
  },
] as const;

export const NARRATION_STYLES = [
  {
    id: "Education",
    label: "Education",
    toneHint: "informatif, jernih, mudah dicerna, dan terstruktur",
    sampleIdea: "Bagaimana cara kerja otak saat kita tidur dan bermimpi?",
  },
  {
    id: "History",
    label: "History",
    toneHint: "kronologis, mendalam, reflektif, dan penuh konteks",
    sampleIdea: "Bagaimana jalur rempah Nusantara mengubah peta perdagangan dunia?",
  },
  {
    id: "Kids",
    label: "Kids",
    toneHint: "ramah, imajinatif, sederhana, dan penuh rasa ingin tahu",
    sampleIdea: "Kenapa langit berwarna biru di siang hari dan jingga saat senja?",
  },
  {
    id: "Storytelling",
    label: "Storytelling",
    toneHint: "mengalir, emosional, membangun ketegangan, dan memikat",
    sampleIdea: "Kisah seorang penjaga mercusuar tua yang menemukan botol pesan misterius",
  },
] as const;

export const SERIES_STYLES: VisualStyleOption[] = [
  {
    id: "anime",
    name: "Anime",
    description: "Animasi Jepang sinematik dengan karakter ekspresif dan latar detail.",
    styleSentence:
      "High-craft Japanese anime episodic series still, crisp cel shading, expressive character acting, richly painted background scenery, cinematic rim lighting, no text or subtitles.",
  },
  {
    id: "3d-animation",
    name: "3D animation",
    description: "Animasi 3D modern bertekstur halus dengan pencahayaan studio lembut.",
    styleSentence:
      "Modern 3D animated streaming series frame, physically based tactile materials, soft volumetric studio lighting, charming stylized proportions, depth of field, no text or subtitles.",
  },
  {
    id: "cartoon",
    name: "Cartoon",
    description: "Kartun 2D modern bergaris tegas dengan palet warna cerah dan ekspresif.",
    styleSentence:
      "Stylized modern 2D cartoon TV series frame, bold clean outlines, vibrant cohesive color palette, expressive silhouettes, painted background art, no text or subtitles.",
  },
  {
    id: "cinematic",
    name: "Cinematic",
    description: "Gaya film live-action sinematik dengan pencahayaan alami dan lensa 35mm.",
    styleSentence:
      "Cinematic live-action television drama frame, 35mm film grain, motivated natural lighting, rich filmic color grading, shallow depth of field, no text or subtitles.",
  },
];

// Safe normalization helpers for legacy saved IDs from earlier versions
export function normalizeNarratedStyleId(raw?: string): string {
  const map: Record<string, string> = {
    "paper-cut": "paper-cutout",
    "flat-vector": "flat-illustration",
    "cinematic-realistic": "cinematic",
    "3d-animation": "anime",
    claymation: "paper-cutout",
  };
  const candidate = (raw && map[raw]) || raw || NARRATED_STYLES[0].id;
  return NARRATED_STYLES.some((s) => s.id === candidate)
    ? candidate
    : NARRATED_STYLES[0].id;
}

export function normalizeNarrationCategoryId(raw?: string): string {
  const map: Record<string, string> = {
    Edukasi: "Education",
    Sejarah: "History",
    Anak: "Kids",
    Storytelling: "Storytelling",
  };
  const candidate = (raw && map[raw]) || raw || NARRATION_STYLES[0].id;
  return NARRATION_STYLES.some((n) => n.id === candidate)
    ? candidate
    : NARRATION_STYLES[0].id;
}

export function normalizeStoryboardStyleId(raw?: string): string {
  const map: Record<string, string> = {
    cinematic: "cinematic",
    "cinematic-realism": "cinematic",
    "soft-drama": "cinematic",
    anime: "anime",
    "color-manga": "color-manga",
    "color manga": "color-manga",
    webtoon: "webtoon",
    "pixar-3d": "pixar-3d",
    "pixar 3d": "pixar-3d",
    "3d-animated": "pixar-3d",
    noir: "noir",
    watercolor: "watercolor",
    claymation: "watercolor",
    vintage: "vintage",
    "retro-90s": "vintage",
    "flat-illustration": "flat-illustration",
    "flat illustration": "flat-illustration",
    "western-comic": "western-comic",
    "western comic": "western-comic",
    "2d-cartoon": "western-comic",
    "bw-manga": "bw-manga",
    "b&w manga": "bw-manga",
  };
  const key = (raw ?? "").trim().toLowerCase();
  const candidate = (key && map[key]) || (raw ?? "").trim() || STORYBOARD_STYLES[0].id;
  return STORYBOARD_STYLES.some((s) => s.id === candidate)
    ? candidate
    : STORYBOARD_STYLES[0].id;
}

export function normalizeStoryboardPresetId(raw?: string): string {
  const map: Record<string, string> = {
    product: "ad",
    comic: "social-clip",
    film: "film",
    ad: "ad",
    "music video": "music-video",
    "music-video": "music-video",
    "social clip": "social-clip",
    "social-clip": "social-clip",
    anak: "kids",
    kids: "kids",
    "cerita malam": "bedtime-story",
    "cerita-malam": "bedtime-story",
    bedtime: "bedtime-story",
    "bedtime-story": "bedtime-story",
    "dongeng klasik": "classic-fable",
    "dongeng-klasik": "classic-fable",
    fable: "classic-fable",
    "classic-fable": "classic-fable",
    petualangan: "adventure",
    adventure: "adventure",
    "buku cerita hewan": "animal-storybook",
    "buku-cerita-hewan": "animal-storybook",
    "animal-storybook": "animal-storybook",
    "humor ringan": "light-humor",
    "humor-ringan": "light-humor",
    humor: "light-humor",
    "light-humor": "light-humor",
  };
  const key = raw?.trim().toLowerCase() ?? "";
  const candidate = (key && map[key]) || raw?.trim() || STORYBOARD_PRESETS[0].id;
  return STORYBOARD_PRESETS.some((p) => p.id === candidate)
    ? candidate
    : STORYBOARD_PRESETS[0].id;
}

export function normalizeSeriesStyleId(raw?: string): string {
  const map: Record<string, string> = {
    "3d-animated": "3d-animation",
    "2d-cartoon": "cartoon",
    "cinematic-realism": "cinematic",
    claymation: "3d-animation",
    noir: "cinematic",
  };
  const candidate = (raw && map[raw]) || raw || SERIES_STYLES[0].id;
  return SERIES_STYLES.some((s) => s.id === candidate)
    ? candidate
    : SERIES_STYLES[0].id;
}
