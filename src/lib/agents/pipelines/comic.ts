import { generateJsonText } from "../../ai";
import { normalizeLanguageOption } from "../../../config/languages";
import type {
  AgentBibleCharacter,
  AgentStoryBible,
  ComicAgentPlanResult,
  PlannedComicPage,
  PlannedComicPanel,
  SharedStoryBible,
} from "../types";
import {
  cleanPunctuationSpacing,
  sanitizeImageOnlySubject,
  stripGenericPromptFiller,
} from "../text";
import { stripPhotorealisticTerms } from "../visual";
import { formatSharedBiblePromptContext, saveSharedStoryBible } from "../storyBible";
import { ConsistencyGuardAgent } from "../roles/consistencyGuard";
import { DirectorAgent } from "../roles/director";
import { StoryWriterAgent } from "../roles/storyWriter";
import { PromptEngineerAgent } from "../roles/promptEngineer";
import { pickExpectedCharacterTraits, QualityCriticAgent } from "../roles/qualityCritic";
import { CostGuardAgent } from "../roles/costGuard";

// ---------- COMIC PIPELINE ----------

export async function runComicAgentsPlan(params: {
  tab: "idea" | "script";
  ideaOrScript: string;
  pageCount: number;
  styleName: string;
  styleSentence: string;
  format: string;
  language: string;
  visualDirection?: string;
  layoutDescriptions: string;
  layoutCounts: Record<string, number>;
  fallbackLayoutId: string;
  sharedBible?: SharedStoryBible | null;
  onFallbackModelUsed?: (info: { modelUsed: string }) => void;
}): Promise<ComicAgentPlanResult> {
  const activeLang = normalizeLanguageOption(params.language);
  const langLine =
    activeLang === "Auto-detect"
      ? "Deteksi otomatis bahasa dari ide/naskah pengguna dan gunakan bahasa tersebut untuk dialog, narasi, serta judul bab."
      : `Bahasa dialog, narasi, dan judul bab: ${activeLang}.`;
  const dialogLangNote =
    activeLang === "Auto-detect" ? "bahasa sesuai naskah pengguna" : activeLang;
  const sharedBibleContext = formatSharedBiblePromptContext(params.sharedBible ?? null);

  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      location: { type: "STRING" },
      lighting: { type: "STRING" },
      characters: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            face: { type: "STRING" },
            hair: { type: "STRING" },
            age: { type: "STRING" },
            outfit: { type: "STRING" },
            signatureColors: { type: "STRING" },
          },
          required: ["name", "face", "hair", "age", "outfit", "signatureColors"],
        },
      },
      pages: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            layoutId: { type: "STRING" },
            panels: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  imagePrompt: { type: "STRING" },
                  cameraAngle: { type: "STRING" },
                  tempo: { type: "STRING" },
                  poseAndExpression: { type: "STRING" },
                  dialogs: {
                    type: "ARRAY",
                    items: {
                      type: "OBJECT",
                      properties: {
                        speaker: { type: "STRING" },
                        text: { type: "STRING" },
                        type: { type: "STRING" },
                      },
                      required: ["speaker", "text", "type"],
                    },
                  },
                  sfxText: { type: "STRING" },
                },
                required: [
                  "imagePrompt",
                  "cameraAngle",
                  "poseAndExpression",
                  "dialogs",
                ],
              },
            },
          },
          required: ["layoutId", "panels"],
        },
      },
    },
    required: ["title", "location", "lighting", "characters", "pages"],
  };

  const activeComicStyleSentence = stripPhotorealisticTerms(params.styleSentence);

  const systemInstruction = `Kamu adalah mesin agen terpadu (Penulis Cerita, Penjaga Konsistensi, Sutradara, Prompt Engineer Komik) untuk Komik & Webtoon.
Buat rencana bab komik tepat ${params.pageCount} halaman dengan gaya "${params.styleName}" (${activeComicStyleSentence}), format ${params.format}.
${langLine}
${params.visualDirection?.trim() ? `Visual direction: ${params.visualDirection.trim()}` : ""}
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN WAJIB:
1. Penulis Cerita: Panel 1 langsung buka dengan hook visual/konflik kuat tanpa kalimat bertele-tele. DILARANG mengarang fakta baru atau menambah karakter yang tidak ada di ide/naskah pengguna.
2. Penjaga Konsistensi: buat "characters" hanya untuk tokoh dari masukan pengguna (wajah, rambut, usia, pakaian, warna ciri dalam Bahasa Inggris), "location" ringkas, dan "lighting" khusus sumber/nuansa cahaya (tanpa mengulang furnitur).
3. Untuk setiap halaman, pilih "layoutId" persis dari: ${params.layoutDescriptions}, dan jumlah "panels" WAJIB persis sama dengan layoutId.
4. Untuk setiap panel:
   - "imagePrompt": visual Bahasa Inggris yang padat (aksi, latar), tanpa kata pengisi generik (no masterpiece/8k), tanpa kata "photorealistic", dan tanpa balon kata/teks.
   - "poseAndExpression": pose tubuh dan ekspresi wajah karakter dalam Bahasa Inggris.
   - "cameraAngle": variasikan sudut kamera antar panel berurutan (Wide establishing shot, Medium shot, Close-up shot, Over-the-shoulder, Low-angle) sesuai momen.
   - "tempo": "lambat" (suasana), "sedang", atau "cepat" (aksi).
   - "dialogs": 0-3 dialog ringkas (WAJIB <= 12 kata per dialog) dengan "speaker", "text" (dalam ${dialogLangNote}), dan "type" ("speech" | "thought" | "narration").
   - "sfxText": opsional efek suara singkat.`;

  const userPrompt =
    params.tab === "idea"
      ? `Ide cerita komik (${params.pageCount} halaman):\n${params.ideaOrScript.trim()}`
      : `Naskah cerita komik (${params.pageCount} halaman):\n${params.ideaOrScript.trim()}`;

  type RawComicJson = {
    title?: string;
    location?: string;
    lighting?: string;
    characters?: Array<Partial<AgentBibleCharacter>>;
    pages?: Array<{
      layoutId?: string;
      panels?: Array<{
        imagePrompt?: string;
        cameraAngle?: string;
        tempo?: string;
        poseAndExpression?: string;
        dialogs?: Array<{ speaker?: string; text?: string; type?: string }>;
        sfxText?: string;
      }>;
    }>;
  };

  let raw = await generateJsonText<RawComicJson>({
    prompt: userPrompt,
    systemInstruction,
    responseSchema: schema,
    requiredKeys: ["characters", "pages"],
    agentId: "penulis_cerita",
    onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
  });

  let repairedOnce = false;
  const repairReasons: string[] = [];

  if (!raw.pages || raw.pages.length === 0) {
    repairedOnce = true;
    repairReasons.push("Kritikus mengulang 1x penyusunan bab komik karena daftar halaman kosong.");
    raw = await generateJsonText<RawComicJson>({
      prompt: `${userPrompt}\n\nPERBAIKAN WAJIB KRITIKUS: Hasilkan ${params.pageCount} halaman komik lengkap beserta karakter.`,
      systemInstruction,
      responseSchema: schema,
      requiredKeys: ["characters", "pages"],
      agentId: "kritikus",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    });
  }

  const scrubComic = (val: string) =>
    stripPhotorealisticTerms(cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim());

  const characters: AgentBibleCharacter[] =
    (raw.characters ?? []).length > 0
      ? (raw.characters ?? []).map((c, idx) => ({
          id: `ch_${crypto.randomUUID()}`,
          name: c?.name?.trim() || `Tokoh ${idx + 1}`,
          face: scrubComic(c?.face || "Expressive comic face"),
          hair: scrubComic(c?.hair || "Distinctive hair"),
          age: c?.age?.trim() || "Young adult",
          outfit: scrubComic(c?.outfit || "Distinctive comic outfit"),
          signatureColors: scrubComic(c?.signatureColors || "Vivid signature palette"),
        }))
      : [
          {
            id: `ch_${crypto.randomUUID()}`,
            name: "Protagonist",
            face: "Expressive face",
            hair: "Neat hairstyle",
            age: "Young adult",
            outfit: "Signature casual outfit",
            signatureColors: "Cobalt blue and amber",
          },
        ];

  const comicLighting = scrubComic(
    raw.lighting?.trim() ||
      params.visualDirection?.trim() ||
      "Balanced dramatic lighting"
  );

  const savedShared = saveSharedStoryBible({
    title: raw.title?.trim() || "Bab 1 Komik",
    location: scrubComic(raw.location?.trim() || params.sharedBible?.location || "Comic story setting"),
    characters,
    sourceTool: "comic",
    updatedAt: Date.now(),
  });
  const bible: AgentStoryBible = {
    ...savedShared,
    locations: savedShared.locations?.map((l) => ({
      ...l,
      lighting: comicLighting,
    })),
    lighting: comicLighting,
  };

  let trimmedDialogCount = 0;
  let scrubbedNoTextCount = 0;
  let prevAngle = "";
  let panelGlobalIdx = 0;

  const pages: PlannedComicPage[] = (raw.pages ?? []).map((pg) => {
    const chosenLayoutId =
      pg?.layoutId && params.layoutCounts[pg.layoutId]
        ? pg.layoutId
        : params.fallbackLayoutId;
    const panelCount = params.layoutCounts[chosenLayoutId] ?? 4;
    const panels: PlannedComicPanel[] = Array.from({ length: panelCount }).map((_, pIdx) => {
      const rp = pg?.panels?.[pIdx];
      const rawPrompt = (rp?.imagePrompt || "").trim();
      if (rawPrompt && /\bwith\s+speech\s+bubbles\b|\badd\s+text\b/i.test(rawPrompt)) {
        scrubbedNoTextCount++;
      }
      const promptClean = stripPhotorealisticTerms(
        sanitizeImageOnlySubject(
          rawPrompt
            .replace(/\bwith\s+speech\s+bubbles\b/gi, "")
            .replace(/\badd\s+text\b/gi, ""),
          true
        )
      );

      const dialogs = (rp?.dialogs ?? []).slice(0, 3).map((dlg) => {
        const normType: "speech" | "thought" | "narration" =
          dlg?.type === "thought" || dlg?.type === "pikiran"
            ? "thought"
            : dlg?.type === "narration" || dlg?.type === "narasi"
            ? "narration"
            : "speech";
        const capped = StoryWriterAgent.truncateToMaxWords(dlg?.text || "", 12);
        if (capped.trimmed) trimmedDialogCount++;
        return {
          speaker: dlg?.speaker?.trim() || "",
          text: capped.text,
          type: normType,
        };
      });

      const poseClean = stripGenericPromptFiller(
        rp?.poseAndExpression?.trim() || "Expressive posture and clear facial emotion"
      );
      const momentText = `${promptClean} ${poseClean} ${dialogs.map((d) => d.text).join(" ")}`;
      const cameraAngle = DirectorAgent.pickVariedCameraAngle({
        raw: rp?.cameraAngle,
        sceneText: momentText,
        index: panelGlobalIdx++,
        prevAngle,
      });
      prevAngle = cameraAngle;

      return {
        imagePrompt: promptClean,
        cameraAngle,
        tempo: DirectorAgent.inferTempo(momentText, rp?.tempo),
        poseAndExpression: poseClean,
        dialogs,
        sfxText: (rp?.sfxText || "").trim(),
      };
    });

    return { layoutId: chosenLayoutId, panels };
  });

  if (trimmedDialogCount > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Penulis Cerita & Kritikus meringkas ${trimmedDialogCount} balon dialog agar memenuhi batas ≤ 12 kata.`
    );
  }
  if (scrubbedNoTextCount > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Prompt Engineer & Kritikus membersihkan instruksi teks terlarang pada ${scrubbedNoTextCount} panel komik.`
    );
  }

  const totalPanels = pages.reduce((acc, pg) => acc + pg.panels.length, 0);
  const liveReport = QualityCriticAgent.evaluatePlan({
    items: pages.flatMap((pg, pgIdx) =>
      pg.panels.map((pn, pIdx) => {
        const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
          pn.imagePrompt,
          pn.poseAndExpression,
          ...pn.dialogs.map((d) => `${d.speaker} ${d.text}`),
        ]);
        const bundle = PromptEngineerAgent.buildBundle({
          mode: "comic-panel",
          subjectAndAction: pn.imagePrompt,
          compositionOrCamera: pn.cameraAngle,
          tempo: pn.tempo,
          poseAndExpression: pn.poseAndExpression,
          styleSentence: params.styleSentence,
          aspectRatio: params.format,
          visualDirection: params.visualDirection,
          bible,
          projectLighting: comicLighting,
          focusCharacterNames: relevantChars,
          dialogueForVideo: pn.dialogs.map((d) => d.text).join(" "),
          language: params.language,
        });
        return {
          label: `Hal ${pgIdx + 1} · Panel ${pIdx + 1}`,
          scenePrompt: pn.imagePrompt,
          imagePrompt: bundle.imagePrompt,
          styleSentence: params.styleSentence,
          aspectRatio: params.format,
          requireNoTextRule: true,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
          dialogs: pn.dialogs.map((d) => d.text),
          maxDialogWords: 12,
        };
      })
    ),
    priorReport: {
      checkedAt: Date.now(),
      passed: true,
      repairedOnce,
      issues: [],
      repairReasons,
      summary: "",
    },
  });

  return {
    title: bible.title,
    bible,
    pages,
    criticReport: liveReport,
    costSummary: CostGuardAgent.summarizePlanCost({
      images: characters.length + totalPanels,
    }),
  };
}
