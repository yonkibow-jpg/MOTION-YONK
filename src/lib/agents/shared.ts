import type { AgentBibleCharacter } from "./types";
import {
  cleanPunctuationSpacing,
  escapeRegExp,
  extractContentTokens,
  isContentPhraseCovered,
} from "./text";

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

export function isTraitAlreadyCovered(haystack: string, trait: string): boolean {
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

export function characterMatchesText(ch: AgentBibleCharacter, haystackLower: string): boolean {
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

/**
 * Find the earliest index in `haystackLower` where a character is mentioned
 * (by full name, non-generic first name word, or matching species synonym).
 */
export function findCharacterFirstMatchIndex(
  ch: AgentBibleCharacter,
  haystackLower: string
): number {
  const full = ch.name.trim().toLowerCase();
  if (!full || !haystackLower) return Number.POSITIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  const fullMatch = haystackLower.match(new RegExp(`\\b${escapeRegExp(full)}\\b`, "i"));
  if (fullMatch && typeof fullMatch.index === "number" && fullMatch.index < best) {
    best = fullMatch.index;
  }
  const firstWord = full.split(/\s+/)[0] || "";
  if (firstWord.length >= 3 && !GENERIC_CHAR_TOKENS.has(firstWord)) {
    const firstMatch = haystackLower.match(new RegExp(`\\b${escapeRegExp(firstWord)}\\b`, "i"));
    if (firstMatch && typeof firstMatch.index === "number" && firstMatch.index < best) {
      best = firstMatch.index;
    }
  }
  const charIdentity = `${ch.name} ${ch.face} ${ch.hair}`.toLowerCase();
  for (const rx of SUBJECT_SPECIES_SYNONYMS) {
    if (rx.test(charIdentity)) {
      const m = haystackLower.match(rx);
      if (m && typeof m.index === "number" && m.index < best) {
        best = m.index;
      }
    }
  }
  return best;
}

/**
 * Returns true if a `face` trait value describes a momentary expression rather
 * than a permanent facial feature (e.g. "ekspresi prihatin", "expression: sad").
 */
export function isExpressionOnlyFaceTrait(value: string): boolean {
  return /^\s*(?:ekspresi|expression)\b/i.test(value);
}
