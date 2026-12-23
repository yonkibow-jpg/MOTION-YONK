import type {
  AgentCriticReport,
  AgentPromptCheckResult,
  ExpectedCharacterTraitCheck,
  LiveCriticItemInput,
  SharedStoryBible,
} from "../types";
import { cleanPunctuationSpacing } from "../text";
import { stripPhotorealisticTerms } from "../visual";
import { isTraitAlreadyCovered } from "../shared";
import { StoryWriterAgent } from "./storyWriter";

// ============================================================================
// 6. KRITIKUS / PENGECEK KUALITAS — KETAT TAPI TIDAK REWEL, MAKS 1X PERBAIKAN
// ============================================================================

export function pickExpectedCharacterTraits(
  bible: Pick<SharedStoryBible, "characters">,
  relevantNames: string[]
): ExpectedCharacterTraitCheck[] {
  const nameSet = new Set(relevantNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  return bible.characters
    .filter((c) => nameSet.has(c.name.trim().toLowerCase()))
    .map((c) => ({
      name: c.name,
      age: c.age,
      face: c.face,
      hair: c.hair,
      outfit: c.outfit,
      signatureColors: c.signatureColors,
    }));
}

const GENERIC_PLACEHOLDER_TRAIT_RE =
  /^(?:-|adult|consistent\s+(?:facial\s+features|color\s+palette|features)|neat\s+(?:consistent\s+)?hair(?:style)?|signature\s+outfit|characteristic\s+attire|distinctive\s+clear\s+expression|warm\s+natural\s+tones)$/i;

export const QualityCriticAgent = {
  /**
   * Evaluasi rencana secara menyeluruh setiap kali rencana diedit dan sebelum generate.
   * Menolak prompt adegan kosong, durasi > 8 detik / < 2 detik, gaya/rasio hilang,
   * karakter relevan atau ciri/warna kuncinya hilang dari prompt, atau dialog melebihi batas kata.
   */
  evaluatePlan(params: {
    items: LiveCriticItemInput[];
    priorReport?: AgentCriticReport | null;
  }): AgentCriticReport {
    const issues: string[] = [];

    if (params.items.length === 0) {
      issues.push("Belum ada adegan/frame/panel/shot yang dapat digenerate.");
    }

    for (const item of params.items) {
      const baseEmpty = !item.scenePrompt.trim();
      const finalEmpty = !item.imagePrompt.trim();

      if (baseEmpty) {
        issues.push(`${item.label}: Prompt adegan kosong — isi dulu sebelum generate.`);
      } else if (finalEmpty) {
        issues.push(`${item.label}: Prompt gambar final kosong — isi dulu sebelum generate.`);
      } else {
        const lower = item.imagePrompt.toLowerCase();
        if (item.styleSentence) {
          const cleanStyle = stripPhotorealisticTerms(item.styleSentence).toLowerCase();
          const rawStyle = item.styleSentence.trim().toLowerCase();
          const hasStyle = [rawStyle, cleanStyle].some((cand) => {
            if (!cand) return false;
            const prefix = cand.slice(0, Math.min(12, cand.length));
            if (prefix.length >= 4 && lower.includes(prefix)) return true;
            const firstClause = cand.split(/[,.]/)[0]?.trim() || "";
            return firstClause.length >= 6 && lower.includes(firstClause);
          });
          if (!hasStyle) {
            issues.push(`${item.label}: Gaya visual terpilih belum tercantum di prompt.`);
          }
        }
        if (!lower.includes(item.aspectRatio.toLowerCase())) {
          issues.push(`${item.label}: Informasi rasio ${item.aspectRatio} belum tercantum di prompt.`);
        }
        if (
          item.requireNoTextRule &&
          !lower.includes("no text") &&
          !lower.includes("without any text") &&
          !lower.includes("no speech bubbles")
        ) {
          issues.push(`${item.label}: Aturan larangan teks di dalam panel komik belum aktif.`);
        }
        for (const charName of item.expectedCharacterNames ?? []) {
          const cleanName = charName.trim();
          if (cleanName && !lower.includes(cleanName.toLowerCase())) {
            issues.push(
              `${item.label}: Karakter "${cleanName}" muncul di adegan tetapi belum tercantum di prompt gambar.`
            );
          }
        }
        for (const traitSpec of item.expectedCharacterTraits ?? []) {
          const cleanName = traitSpec.name.trim();
          if (!cleanName) continue;
          if (!lower.includes(cleanName.toLowerCase())) {
            issues.push(
              `${item.label}: Karakter "${cleanName}" muncul di adegan tetapi belum tercantum di prompt gambar.`
            );
          }
          const missingTraits: string[] = [];
          const fields: Array<string | undefined> = [
            traitSpec.signatureColors,
            traitSpec.hair,
            traitSpec.face,
            traitSpec.outfit,
            traitSpec.age,
          ];
          for (const rawVal of fields) {
            const cleanVal = cleanPunctuationSpacing(rawVal ?? "").replace(/[.]+$/, "").trim();
            if (!cleanVal || GENERIC_PLACEHOLDER_TRAIT_RE.test(cleanVal)) continue;
            const parts = cleanVal
              .split(/\s*[,;]\s*/)
              .map((p) => cleanPunctuationSpacing(p).replace(/[.]+$/, "").trim())
              .filter((p) => Boolean(p) && !GENERIC_PLACEHOLDER_TRAIT_RE.test(p));
            for (const part of parts) {
              if (!isTraitAlreadyCovered(item.imagePrompt, part)) {
                missingTraits.push(part);
              }
            }
          }
          if (missingTraits.length > 0) {
            const preview = missingTraits.slice(0, 3).join(", ");
            const suffix = missingTraits.length > 3 ? ` (+${missingTraits.length - 3} lainnya)` : "";
            issues.push(
              `${item.label}: Ciri/warna kunci karakter "${cleanName}" (${preview}${suffix}) belum tercantum di prompt gambar.`
            );
          }
        }
      }

      if (item.requireNarration && !(item.narration ?? "").trim()) {
        issues.push(`${item.label}: Teks narasi kosong — isi narasi sebelum generate.`);
      }

      if (item.maxDialogWords && item.dialogs && item.dialogs.length > 0) {
        for (const dlg of item.dialogs) {
          const wc = StoryWriterAgent.countWords(dlg);
          if (wc > item.maxDialogWords) {
            issues.push(
              `${item.label}: Dialog (${wc} kata) melebihi batas maksimal ${item.maxDialogWords} kata.`
            );
            break;
          }
        }
      }

      if (item.durationSec !== undefined) {
        if (!Number.isFinite(item.durationSec) || item.durationSec <= 0) {
          issues.push(`${item.label}: Durasi tidak valid — isi antara 2–8 detik.`);
        } else if (item.durationSec > 8) {
          issues.push(
            `${item.label}: Durasi ${item.durationSec} detik melebihi 8 detik — ubah ke ≤ 8 detik atau jepit ke 8 detik.`
          );
        } else if (item.durationSec < 2) {
          issues.push(
            `${item.label}: Durasi ${item.durationSec} detik terlalu singkat — minimal 2 detik.`
          );
        }
      }

      if (item.ttsStylePrompt !== undefined && !item.ttsStylePrompt.trim()) {
        issues.push(`${item.label}: Arahan nada/tempo suara masih kosong.`);
      }
    }

    const repairReasons = params.priorReport?.repairReasons ?? [];
    const repairedOnce = Boolean(params.priorReport?.repairedOnce || repairReasons.length > 0);
    const passed = issues.length === 0;

    return {
      checkedAt: Date.now(),
      passed,
      repairedOnce,
      issues,
      repairReasons,
      summary: !passed
        ? `Ditolak Kritikus (${issues.length} masalah): perbaiki sebelum generate.`
        : repairedOnce
        ? `Lolos cek Kritikus setelah ${repairReasons.length} penyesuaian.`
        : `Lolos cek Kritikus: ${params.items.length} item lengkap, konsisten, dan siap generate.`,
    };
  },

  /**
   * Cek kelengkapan dan konsistensi prompt sebelum generate media dijalankan.
   */
  checkPromptsBeforeGeneration(items: Array<{
    label: string;
    scenePrompt?: string;
    imagePrompt: string;
    styleSentence: string;
    aspectRatio: string;
    requireNoTextRule?: boolean;
    ttsStylePrompt?: string;
    durationSec?: number;
    narration?: string;
    requireNarration?: boolean;
    expectedCharacterNames?: string[];
    expectedCharacterTraits?: ExpectedCharacterTraitCheck[];
    dialogs?: string[];
    maxDialogWords?: number;
  }>): AgentPromptCheckResult {
    const report = QualityCriticAgent.evaluatePlan({
      items: items.map((it) => ({
        label: it.label,
        scenePrompt: it.scenePrompt ?? it.imagePrompt,
        imagePrompt: it.imagePrompt,
        styleSentence: it.styleSentence,
        aspectRatio: it.aspectRatio,
        requireNoTextRule: it.requireNoTextRule,
        ttsStylePrompt: it.ttsStylePrompt,
        durationSec: it.durationSec,
        narration: it.narration,
        requireNarration: it.requireNarration,
        expectedCharacterNames: it.expectedCharacterNames,
        expectedCharacterTraits: it.expectedCharacterTraits,
        dialogs: it.dialogs,
        maxDialogWords: it.maxDialogWords,
      })),
    });
    return {
      passed: report.passed,
      warnings: report.issues,
      checkedItems: items.length,
    };
  },
};
