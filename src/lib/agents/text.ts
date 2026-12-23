const GENERIC_FILLER_REGEX =
  /\b(ultra[- ]detailed|hyper[- ]detailed|highest\s+quality|high\s+quality|best\s+quality|cinematic\s+masterpiece|photorealistic\s+masterpiece|masterpiece|8k\s+resolution|4k\s+resolution|8k|4k|uhd|visually\s+stunning|stunning\s+visuals?|breathtaking|award[- ]winning|amazing\s+detail|insane\s+detail|intricate\s+details|dynamic\s+character\s+scene|expressive\s+character\s+scene)\b/gi;

const PROMPT_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "with", "without", "in", "on", "at", "by", "of",
  "to", "from", "for", "into", "onto", "through", "beside", "near", "around",
  "over", "under", "against", "across", "showing", "overlooking", "illuminating",
  "casting", "streaming", "shining", "glowing", "featuring", "inside", "outside",
  "between", "next", "is", "are", "was", "were", "be", "has", "have", "its",
  "their", "his", "her", "this", "that", "very", "clean", "clear", "simple",
]);

export function toText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => toText(item))
      .filter((s) => s.trim().length > 0)
      .join(", ");
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>)
      .map((v) => toText(v))
      .filter((s) => s.trim().length > 0)
      .join(", ");
  }
  return "";
}

export function cleanPunctuationSpacing(text: string): string {
  return text
    .replace(/\(\s*\)/g, "")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/([,;:])\s*\./g, ".")
    .replace(/\.(\s*\.+)+/g, ".")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,.;:]+|[\s,;]+$/g, "")
    .trim();
}

export function endWithSinglePeriod(text: string): string {
  const cleaned = cleanPunctuationSpacing(text).replace(/[.,;:]+$/, "").trim();
  return cleaned ? `${cleaned}.` : "";
}

export function finalizePromptPunctuation(text: string): string {
  if (!text.trim()) return "";
  const cleaned = cleanPunctuationSpacing(text)
    .replace(/\s+([.,;!?])/g, "$1")
    .replace(/\.(\s*\.+)+/g, ".")
    .replace(/([,;:])\s*\./g, ".")
    .trim();
  if (!cleaned) return "";
  return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

export function stripLeadingOrDuplicateShotMention(subject: string, camera: string): string {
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

export function isDanglingConnectorStart(text: string): boolean {
  return /^(?:with|and|or|of|on|at|to|from|by|near|showing|featuring|including|dan|dengan|di|dalam|yang)\b/i.test(
    text.trim()
  );
}

export function dedupeSentences(parts: string[]): string[] {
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

export function stripGenericPromptFiller(text: string): string {
  if (!text.trim()) return "";
  return cleanPunctuationSpacing(text.replace(GENERIC_FILLER_REGEX, ""));
}

export function sanitizeImageOnlySubject(text: string, stripComicNoText = false): string {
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

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractContentTokens(phrase: string): string[] {
  return phrase
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !PROMPT_STOPWORDS.has(w));
}

export function isNoTextProhibitionCovered(haystackLower: string, clauseLower: string): boolean {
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

export function isContentPhraseCovered(haystackText: string, candidateClause: string): boolean {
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
export function filterRedundantClausesAndPhrases(existingText: string, candidate: string): string {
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
