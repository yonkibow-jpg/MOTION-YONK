import type { AgentStoryBible, SharedStoryBible } from "../types";
import {
  cleanPunctuationSpacing,
  endWithSinglePeriod,
  filterRedundantClausesAndPhrases,
  finalizePromptPunctuation,
  isDanglingConnectorStart,
} from "../text";
import {
  detectSceneLocationFromText,
  resolveConsistentLighting,
  stripGenericLightingBoilerplate,
  stripNonRealisticConflicts,
} from "../visual";
import {
  characterMatchesText,
  isExpressionOnlyFaceTrait,
  isTraitAlreadyCovered,
} from "../shared";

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
          if (label === "face" && isExpressionOnlyFaceTrait(cleanVal)) continue;
          const parts = cleanVal
            .split(/\s*[,;]\s*/)
            .map((p) => cleanPunctuationSpacing(p).replace(/[.]+$/, "").trim())
            .filter(Boolean)
            .filter((p) => !(label === "face" && isExpressionOnlyFaceTrait(p)));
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
