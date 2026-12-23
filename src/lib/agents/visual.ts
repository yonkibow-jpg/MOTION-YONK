import {
  cleanPunctuationSpacing,
  extractContentTokens,
  finalizePromptPunctuation,
  isNoTextProhibitionCovered,
} from "./text";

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

export function stripNonRealisticConflicts(text: string): string {
  return sanitizeNonRealisticPrompt(text);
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

export function stripGenericLightingBoilerplate(text: string): string {
  if (!text.trim()) return "";
  return cleanPunctuationSpacing(text.replace(GENERIC_LIGHTING_BOILERPLATE_REGEX, ""))
    .replace(/\bwith\s+consistent\s+and\b/gi, "with")
    .replace(/\bkeep\s+screen\s+direction\s+and\s+consistent\b/gi, "keep screen direction consistent")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/,\s*\./g, ".")
    .trim();
}

export function hasConcreteLightingMention(text: string): boolean {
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

export function stripRedundantStyleBoilerplateFromSubject(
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
