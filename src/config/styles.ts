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
    id: "paper-cut",
    name: "Potongan kertas",
    description: "Lapisan kertas bertekstur dengan bayangan kedalaman ala diorama.",
    styleSentence:
      "Layered paper cut-out diorama art style, tactile cardstock paper textures, soft realistic drop shadows between depth layers, balanced studio lighting, no text.",
  },
  {
    id: "watercolor",
    name: "Cat air",
    description: "Sapuan kuas lembut dengan gradasi warna organik dan hangat.",
    styleSentence:
      "Hand-painted editorial watercolor illustration on cold-press paper, soft organic pigment washes, delicate ink line accents, luminous atmospheric mood, no text.",
  },
  {
    id: "flat-vector",
    name: "Vektor datar",
    description: "Bentuk geometris modern dengan palet warna kontras yang rapi.",
    styleSentence:
      "Modern editorial flat vector illustration, clean geometric shapes, harmonious curated color palette, subtle grain shading, crisp composition, no text.",
  },
  {
    id: "cinematic-realistic",
    name: "Sinematik realistis",
    description: "Fotografi film beresolusi tinggi dengan pencahayaan dramatis.",
    styleSentence:
      "Cinematic photorealistic still frame, 35mm anamorphic lens, natural volumetric lighting, rich filmic color grading, shallow depth of field, no text.",
  },
  {
    id: "anime",
    name: "Anime",
    description: "Gaya animasi Jepang modern dengan detail latar atmosferik.",
    styleSentence:
      "High-craft Japanese anime feature film still, clean cel shading, lush painted background scenery, dramatic rim lighting, expressive composition, no text.",
  },
  {
    id: "3d-animation",
    name: "3D animasi",
    description: "Render 3D halus bergaya film animasi modern dengan cahaya lembut.",
    styleSentence:
      "Stylized 3D animated feature film render, soft global illumination, tactile subsurface materials, charming proportions, studio depth of field, no text.",
  },
  {
    id: "claymation",
    name: "Claymation",
    description: "Miniatur tanah liat buatan tangan dengan efek stop-motion.",
    styleSentence:
      "Handcrafted stop-motion claymation miniature scene, visible soft clay fingerprints and sculpted textures, warm tabletop studio lighting, shallow focus, no text.",
  },
];

export const STORYBOARD_STYLES: VisualStyleOption[] = [
  {
    id: "cinematic-realism",
    name: "Cinematic realism",
    description: "Bidik layar lebar layaknya film bioskop dengan pencahayaan alami.",
    styleSentence:
      "Cinematic realism movie frame, 35mm film grain, natural motivated lighting, consistent color grading, authentic textures, photorealistic, no text or watermarks.",
  },
  {
    id: "soft-drama",
    name: "Soft drama",
    description: "Cahaya lembut, palet warna hangat, dan kedalaman fokus emosional.",
    styleSentence:
      "Intimate soft drama cinematography, diffused golden window light, gentle pastel film palette, shallow depth of field, emotional atmosphere, no text.",
  },
  {
    id: "noir",
    name: "Noir",
    description: "Kontras bayangan tajam monokrom atau gelap penuh ketegangan.",
    styleSentence:
      "Classic neo-noir film still, high-contrast chiaroscuro shadows, dramatic Venetian blind light streaks, atmospheric mist, moody monochrome-slate tone, no text.",
  },
  {
    id: "retro-90s",
    name: "Retro 90s",
    description: "Nuansa film analog 90-an dengan warna hangat dan sedikit halasi.",
    styleSentence:
      "1990s analog 35mm film photography aesthetic, Kodak Portra warmth, subtle halation and organic film grain, authentic period details, no text.",
  },
  {
    id: "anime",
    name: "Anime",
    description: "Visual animasi Jepang sinematik dengan garis tegas dan cahaya kaya.",
    styleSentence:
      "Cinematic anime storyboard frame, crisp line art, expressive character acting, rich painted backgrounds, atmospheric lighting, no text.",
  },
  {
    id: "3d-animated",
    name: "3D animated",
    description: "Gaya film animasi 3D modern dengan pencahayaan studio presisi.",
    styleSentence:
      "Modern 3D animated cinema frame, physically based materials, soft volumetric studio lighting, expressive character geometry, no text.",
  },
  {
    id: "2d-cartoon",
    name: "2D cartoon",
    description: "Kartun 2D ekspresif dengan siluet jelas dan warna hidup.",
    styleSentence:
      "Stylized 2D hand-drawn animation frame, bold expressive silhouettes, clean cel shading, cohesive background art, no text.",
  },
  {
    id: "claymation",
    name: "Claymation",
    description: "Set miniatur tanah liat stop-motion dengan pencahayaan hangat.",
    styleSentence:
      "Tactile stop-motion claymation film frame, sculpted clay characters and miniature props, realistic soft studio spotlight, no text.",
  },
];

export const COMIC_STYLES: VisualStyleOption[] = [
  {
    id: "manga-bw",
    name: "Manga hitam-putih",
    description: "Tinta hitam pekat, screentone klasik, garis kecepatan dinamis.",
    styleSentence:
      "Authentic black-and-white Japanese manga panel artwork, crisp G-pen ink line art, screentone dot shading, high contrast monochrome, expressive framing, strictly NO speech bubbles and NO text or letters.",
  },
  {
    id: "manga-color",
    name: "Manga berwarna",
    description: "Garis manga ekspresif dengan pewarnaan cel shading cerah.",
    styleSentence:
      "Full-color Japanese manga artwork, clean ink linework, vibrant cel shading and soft atmospheric gradients, dynamic composition, strictly NO speech bubbles and NO text or letters.",
  },
  {
    id: "western-comic",
    name: "Komik barat",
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
  { id: "film", name: "Adegan film", description: "Komposisi sinematik dengan variasi sudut kamera naratif." },
  { id: "comic", name: "Panel komik", description: "Framing dinamis dengan aksi dan ekspresi kuat." },
  { id: "product", name: "Foto produk", description: "Fokus detail objek, pencahayaan komersial, dan latar bersih." },
  { id: "music-video", name: "Video musik", description: "Visual ritmis, pencahayaan panggung atmosferik, dan transisi emosional." },
] as const;

export const NARRATION_STYLES = [
  { id: "Edukasi", label: "Edukasi", toneHint: "informatif, jernih, mudah dicerna, dan terstruktur" },
  { id: "Sejarah", label: "Sejarah", toneHint: "kronologis, mendalam, reflektif, dan penuh konteks" },
  { id: "Anak", label: "Anak", toneHint: "ramah, imajinatif, sederhana, dan penuh rasa ingin tahu" },
  { id: "Storytelling", label: "Storytelling", toneHint: "mengalir, emosional, membangun ketegangan, dan memikat" },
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
    id: "3d-animated",
    name: "3D animated",
    description: "Animasi 3D modern bertekstur halus dengan pencahayaan studio lembut.",
    styleSentence:
      "Modern 3D animated streaming series frame, physically based tactile materials, soft volumetric studio lighting, charming stylized proportions, depth of field, no text or subtitles.",
  },
  {
    id: "2d-cartoon",
    name: "2D cartoon",
    description: "Kartun 2D modern bergaris tegas dengan palet warna cerah dan ekspresif.",
    styleSentence:
      "Stylized modern 2D cartoon TV series frame, bold clean outlines, vibrant cohesive color palette, expressive silhouettes, painted background art, no text or subtitles.",
  },
  {
    id: "claymation",
    name: "Claymation",
    description: "Animasi miniatur tanah liat stop-motion buatan tangan yang unik.",
    styleSentence:
      "Handcrafted stop-motion claymation series frame, visible sculpted clay textures and miniature set details, warm tabletop spotlighting, shallow focus, no text or subtitles.",
  },
  {
    id: "cinematic-realism",
    name: "Cinematic realism",
    description: "Gaya film live-action sinematik dengan pencahayaan alami dan lensa 35mm.",
    styleSentence:
      "Cinematic live-action television drama frame, 35mm film grain, motivated natural lighting, rich filmic color grading, shallow depth of field, no text or subtitles.",
  },
  {
    id: "noir",
    name: "Noir",
    description: "Kontras cahaya-bayangan tajam penuh misteri dan ketegangan.",
    styleSentence:
      "Neo-noir dramatic television series frame, stark chiaroscuro shadows, rain-slicked reflections, moody slate monochrome-teal lighting, atmospheric mist, no text or subtitles.",
  },
];

