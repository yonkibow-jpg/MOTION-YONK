import { generateJsonText } from "../../ai";
import { normalizeLanguageOption } from "../../../config/languages";
import type {
  AgentBibleLocation,
  AgentStoryBible,
  AgentVoiceDirection,
  PlannedSeriesCharacter,
  PlannedSeriesEpisode,
  PlannedSeriesShot,
  SeriesAgentPlanResult,
  SharedStoryBible,
} from "../types";
import { cleanPunctuationSpacing, sanitizeImageOnlySubject } from "../text";
import { shouldAllowPhotorealistic, stripPhotorealisticTerms } from "../visual";
import { formatSharedBiblePromptContext, saveSharedStoryBible } from "../storyBible";
import { ConsistencyGuardAgent } from "../roles/consistencyGuard";
import { DirectorAgent } from "../roles/director";
import { StoryWriterAgent } from "../roles/storyWriter";
import { VoiceDirectorAgent } from "../roles/voiceDirector";
import { PromptEngineerAgent } from "../roles/promptEngineer";
import { pickExpectedCharacterTraits, QualityCriticAgent } from "../roles/qualityCritic";
import { CostGuardAgent } from "../roles/costGuard";

// ---------- SERIES PIPELINE ----------

export async function runSeriesAgentsPlan(params: {
  scriptText: string;
  styleName: string;
  styleSentence: string;
  format: "9:16" | "16:9";
  language: string;
  visualDirection?: string;
  validVoices: string[];
  sharedBible?: SharedStoryBible | null;
  onFallbackModelUsed?: (info: { modelUsed: string }) => void;
}): Promise<SeriesAgentPlanResult> {
  const activeLang = normalizeLanguageOption(params.language);
  const langDesc =
    activeLang === "Auto-detect"
      ? "Deteksi otomatis bahasa dari naskah pengguna"
      : activeLang;
  const langTarget =
    activeLang === "Auto-detect"
      ? "bahasa asli yang terdeteksi dari naskah pengguna"
      : activeLang;
  const sharedBibleContext = formatSharedBiblePromptContext(params.sharedBible ?? null);

  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      characters: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            age: { type: "STRING" },
            face: { type: "STRING" },
            hair: { type: "STRING" },
            outfit: { type: "STRING" },
            signatureColors: { type: "STRING" },
            voiceTraits: { type: "STRING" },
            suggestedVoice: { type: "STRING" },
          },
          required: [
            "name",
            "age",
            "face",
            "hair",
            "outfit",
            "signatureColors",
            "voiceTraits",
            "suggestedVoice",
          ],
        },
      },
      locations: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            visualDescription: { type: "STRING" },
            lighting: { type: "STRING" },
          },
          required: ["name", "visualDescription", "lighting"],
        },
      },
      episodes: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING" },
            summary: { type: "STRING" },
            scenes: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  sceneTitle: { type: "STRING" },
                  locationName: { type: "STRING" },
                  shots: {
                    type: "ARRAY",
                    items: {
                      type: "OBJECT",
                      properties: {
                        visualDescription: { type: "STRING" },
                        cameraAngle: { type: "STRING" },
                        cameraMotion: { type: "STRING" },
                        tempo: { type: "STRING" },
                        transitionNote: { type: "STRING" },
                        voiceEmotion: { type: "STRING" },
                        voicePace: { type: "STRING" },
                        voicePauseCue: { type: "STRING" },
                        speaker: { type: "STRING" },
                        dialogue: { type: "STRING" },
                        durationSec: { type: "NUMBER" },
                      },
                      required: [
                        "visualDescription",
                        "cameraAngle",
                        "cameraMotion",
                        "tempo",
                        "speaker",
                        "dialogue",
                        "durationSec",
                      ],
                    },
                  },
                },
                required: ["sceneTitle", "locationName", "shots"],
              },
            },
          },
          required: ["title", "summary", "scenes"],
        },
      },
    },
    required: ["title", "characters", "locations", "episodes"],
  };

  const planAllowPhoto = shouldAllowPhotorealistic({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.scriptText,
      params.visualDirection,
      ...(params.sharedBible?.characters ?? []).map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ],
  });

  const systemInstruction = `Anda adalah mesin agen terpadu (Penulis Cerita, Penjaga Konsistensi, Sutradara, Pengarah Suara, Prompt Engineer) untuk Serial berepisode.
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN WAJIB:
1. Penjaga Konsistensi: buat buku karakter detail HANYA untuk tokoh yang benar-benar ada di naskah pengguna (age, face, hair, outfit, signatureColors, voiceTraits, suggestedVoice) dan daftar lokasi utama (visualDescription Bahasa Inggris ringkas + lighting khusus sumber/nuansa cahaya tanpa mengulang properti ruangan). DILARANG mengarang fakta atau karakter baru di luar naskah.
2. Sutradara: pecah naskah menjadi episode -> adegan -> shot berdurasi <= 8 detik. Variasikan "cameraAngle" antar shot berurutan (Wide establishing shot, Medium shot, Medium close-up, Close-up shot, Over-the-shoulder, Low-angle) sesuai momen. Isi "cameraMotion", "tempo" ("lambat" untuk suasana, "sedang", "cepat" untuk aksi), dan "transitionNote" HANYA saat benar-benar pindah adegan/lokasi/waktu (kosongkan "" dalam adegan yang sama).
3. Penulis Cerita: JANGAN MENGUBAH ISI DIALOG PENGGUNA. Mulai dengan hook kuat. Maksimal 10 kata per shot untuk dialog. Jika > 10 kata, pecah ke beberapa shot berurutan dengan speaker yang sama.
4. Pengarah Suara: variasikan "voiceEmotion", "voicePace" ("lambat"/"normal"/"cepat"), dan "voicePauseCue" (sebut detik jeda) per shot agar tidak monoton.
5. Prompt Engineer: tulis "visualDescription" visual statis Bahasa Inggris yang padat sesuai gaya "${params.styleName}"${
    params.visualDirection?.trim() ? ` dan visual direction "${params.visualDirection.trim()}"` : ""
  }, tanpa kata pengisi generik (no masterpiece/8k), tanpa menyalin tag gaya/larangan, dan tanpa arahan suara atau gerak kamera di visualDescription.${
    planAllowPhoto ? "" : ' DILARANG menulis kata "photorealistic", "photorealism", atau "realistic photo".'
  }`;

  const prompt = `Analisis naskah serial berikut (${params.format}, bahasa dialog ${langDesc}, target teks judul/dialog ${langTarget}):\n\nNASKAH:\n${params.scriptText.slice(0, 28000)}`;

  type RawSeriesJson = {
    title?: string;
    characters?: Array<Partial<PlannedSeriesCharacter>>;
    locations?: Array<{ name?: string; visualDescription?: string; lighting?: string }>;
    episodes?: Array<{
      title?: string;
      summary?: string;
      scenes?: Array<{
        sceneTitle?: string;
        locationName?: string;
        shots?: Array<{
          visualDescription?: string;
          cameraAngle?: string;
          cameraMotion?: string;
          tempo?: string;
          transitionNote?: string;
          voiceEmotion?: string;
          voicePace?: string;
          voicePauseCue?: string;
          speaker?: string;
          dialogue?: string;
          durationSec?: number;
        }>;
      }>;
    }>;
  };

  let raw = await generateJsonText<RawSeriesJson>({
    prompt,
    systemInstruction,
    responseSchema: schema,
    requiredKeys: ["characters", "episodes"],
    agentId: "penulis_cerita",
    onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
  });

  let repairedOnce = false;
  const repairReasons: string[] = [];

  if (!raw.episodes || raw.episodes.length === 0) {
    repairedOnce = true;
    repairReasons.push("Kritikus mengulang 1x analisis naskah karena daftar episode kosong.");
    raw = await generateJsonText<RawSeriesJson>({
      prompt: `${prompt}\n\nPERBAIKAN WAJIB KRITIKUS: Hasilkan minimal 1 episode lengkap dengan karakter, lokasi, dan shot.`,
      systemInstruction,
      responseSchema: schema,
      requiredKeys: ["characters", "locations", "episodes"],
      agentId: "kritikus",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    });
  }

  const validVoiceSet = new Set(params.validVoices);
  const finalAllowPhoto =
    planAllowPhoto &&
    shouldAllowPhotorealistic({
      styleName: params.styleName,
      styleSentence: params.styleSentence,
      contextTexts: [
        params.scriptText,
        params.visualDirection,
        ...(raw.characters ?? []).map(
          (c) => `${c?.name ?? ""} ${c?.face ?? ""} ${c?.hair ?? ""} ${c?.outfit ?? ""} ${c?.signatureColors ?? ""}`
        ),
      ],
    });
  const scrubSeries = (val: string) => {
    const cleaned = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
    return finalAllowPhoto ? cleaned : stripPhotorealisticTerms(cleaned);
  };

  const characters: PlannedSeriesCharacter[] = (raw.characters ?? []).map((c, idx) => ({
    id: `char_${crypto.randomUUID()}`,
    name: c?.name?.trim() || `Karakter ${idx + 1}`,
    age: c?.age?.trim() || "Adult",
    face: scrubSeries(c?.face || "Expressive face"),
    hair: scrubSeries(c?.hair || "Neat hairstyle"),
    outfit: scrubSeries(c?.outfit || "Signature attire"),
    signatureColors: scrubSeries(c?.signatureColors || "Balanced palette"),
    voiceTraits: c?.voiceTraits?.trim() || "Natural clear tone",
    suggestedVoice:
      c?.suggestedVoice && validVoiceSet.has(c.suggestedVoice)
        ? c.suggestedVoice
        : params.validVoices[idx % params.validVoices.length] || "Kore",
  }));

  const seriesLightingDefault = scrubSeries(
    params.visualDirection?.trim() || "Consistent atmospheric lighting"
  );
  const locations: AgentBibleLocation[] =
    (raw.locations ?? []).length > 0
      ? (raw.locations ?? []).map((l, idx) => ({
          id: `loc_${crypto.randomUUID()}`,
          name: l?.name?.trim() || `Lokasi ${idx + 1}`,
          visualDescription: scrubSeries(l?.visualDescription || "Detailed thematic location"),
          lighting: scrubSeries(l?.lighting || seriesLightingDefault),
        }))
      : [
          {
            id: `loc_${crypto.randomUUID()}`,
            name: "Lokasi Utama",
            visualDescription: "Main story interior or exterior scene",
            lighting: seriesLightingDefault,
          },
        ];

  const savedShared = saveSharedStoryBible({
    title: raw.title?.trim() || "Serial Baru",
    location: locations[0]?.name || "Lokasi Utama",
    characters,
    locations: locations.map(({ id, name, visualDescription }) => ({
      id,
      name,
      visualDescription,
    })),
    sourceTool: "series",
    updatedAt: Date.now(),
  });
  const bible: AgentStoryBible = {
    ...savedShared,
    lighting: locations[0]?.lighting || seriesLightingDefault,
    locations,
  };

  let splitLongDialogs = 0;
  let clampedShots = 0;

  const episodes: PlannedSeriesEpisode[] = (raw.episodes ?? []).map((ep, epIdx) => {
    const shots: PlannedSeriesShot[] = [];
    let prevAngle = "";
    let prevEmotion = "";
    let prevSceneTitle = "";
    let prevLocation = "";

    for (const sc of ep?.scenes ?? []) {
      const currentSceneTitle = sc?.sceneTitle?.trim() || "Adegan";
      const currentLocation = sc?.locationName?.trim() || locations[0]?.name || "";

      for (const rs of sc?.shots ?? []) {
        const dlg = (rs?.dialogue || "").trim();
        const chunks = dlg ? StoryWriterAgent.splitTextByMaxWords(dlg, 10) : [""];
        if (chunks.length > 1) splitLongDialogs++;
        const rawDur = Number(rs?.durationSec);
        if (rawDur > 8 || (rs && (!Number.isFinite(rawDur) || rawDur < 2))) clampedShots++;

        const sanitizedVis = sanitizeImageOnlySubject(rs?.visualDescription || "", true);
        const baseVis = finalAllowPhoto ? sanitizedVis : stripPhotorealisticTerms(sanitizedVis);
        const momentText = `${baseVis} ${dlg}`.trim();
        const tempo = DirectorAgent.inferTempo(momentText, rs?.tempo);

        for (let ci = 0; ci < chunks.length; ci++) {
          const shotIdx = shots.length;
          const cameraAngle = DirectorAgent.pickVariedCameraAngle({
            raw: ci === 0 ? rs?.cameraAngle : undefined,
            sceneText: `${baseVis} ${chunks[ci]}`,
            index: shotIdx,
            prevAngle,
          });
          const transitionNote =
            ci === 0
              ? DirectorAgent.normalizeTransitionNote(rs?.transitionNote, shotIdx, {
                  prevSceneTitle,
                  currentSceneTitle,
                  prevLocation,
                  currentLocation,
                })
              : "";
          const voiceDir = VoiceDirectorAgent.normalizeDirection(
            {
              emotion: rs?.voiceEmotion,
              pace: rs?.voicePace as AgentVoiceDirection["pace"],
              pauseCue: rs?.voicePauseCue,
            },
            tempo,
            { sceneIndex: shotIdx, prevEmotion, text: chunks[ci] }
          );

          prevAngle = cameraAngle;
          prevEmotion = voiceDir.emotion;
          prevSceneTitle = currentSceneTitle;
          prevLocation = currentLocation;

          shots.push({
            sceneTitle: currentSceneTitle,
            locationName: currentLocation,
            visualDescription:
              !baseVis
                ? ""
                : ci === 0
                ? baseVis
                : `${baseVis.replace(/[.]+$/, "")}, continuing dialogue expression`,
            cameraAngle,
            cameraMotion: DirectorAgent.normalizeCameraMotion(rs?.cameraMotion, tempo),
            tempo,
            transitionNote,
            voiceDirection: voiceDir,
            speaker: rs?.speaker?.trim() || "",
            dialogue: chunks[ci],
            durationSec: DirectorAgent.clampShotDuration(rawDur, 4),
          });
        }
      }
    }
    return {
      title: ep?.title?.trim() || `Episode ${epIdx + 1}`,
      summary: ep?.summary?.trim() || "",
      shots,
    };
  });

  if (splitLongDialogs > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Penulis Cerita & Kritikus memecah ${splitLongDialogs} dialog > 10 kata menjadi beberapa shot berurutan.`
    );
  }
  if (clampedShots > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Sutradara & Kritikus: ${clampedShots} shot durasi melebihi 8 detik — dijepit ke 8 detik.`
    );
  }

  const firstEpShots = episodes[0]?.shots ?? [];
  const ttsCount = firstEpShots.filter((s) => s.dialogue.trim()).length;
  const effectiveStyleForCritic = finalAllowPhoto
    ? params.styleSentence
    : stripPhotorealisticTerms(params.styleSentence);

  const liveReport = QualityCriticAgent.evaluatePlan({
    items: firstEpShots.map((sh, i) => {
      const matchedLoc = locations.find(
        (l) => l.name.toLowerCase() === sh.locationName.toLowerCase()
      );
      const activeLocLighting = matchedLoc?.lighting || bible.lighting;
      const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
        sh.visualDescription,
        sh.speaker,
        sh.dialogue,
      ]);
      const speakerChar = characters.find(
        (c) => c.name.toLowerCase() === sh.speaker.toLowerCase()
      );
      const subjectWithScene = sh.visualDescription.trim()
        ? sh.sceneTitle.trim() &&
          !sh.visualDescription.toLowerCase().includes(sh.sceneTitle.trim().toLowerCase())
          ? `${sh.visualDescription.trim().replace(/[.]+$/, "")}. Scene: ${sh.sceneTitle.trim()}`
          : sh.visualDescription.trim()
        : "";
      const bundle = PromptEngineerAgent.buildBundle({
        mode: "image",
        subjectAndAction: subjectWithScene,
        compositionOrCamera: sh.cameraAngle,
        cameraMotion: sh.cameraMotion,
        tempo: sh.tempo,
        transitionNote: sh.transitionNote,
        styleSentence: effectiveStyleForCritic,
        aspectRatio: params.format,
        visualDirection: params.visualDirection,
        bible,
        projectLighting: activeLocLighting,
        focusCharacterNames: relevantChars,
        focusLocationName: matchedLoc?.name || sh.locationName,
        dialogueForVideo: sh.dialogue,
        voiceBaseHint: speakerChar?.voiceTraits,
        voiceDirection: sh.voiceDirection,
        language: params.language,
      });
      return {
        label: `Shot ${i + 1}`,
        scenePrompt: sh.visualDescription,
        imagePrompt: bundle.imagePrompt,
        styleSentence: params.styleSentence,
        aspectRatio: params.format,
        durationSec: sh.durationSec,
        ttsStylePrompt: sh.dialogue.trim() ? bundle.ttsStylePrompt : undefined,
        expectedCharacterNames: relevantChars,
        expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
        dialogs: sh.dialogue.trim() ? [sh.dialogue] : undefined,
        maxDialogWords: 10,
      };
    }),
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
    characters,
    locations,
    episodes,
    criticReport: liveReport,
    costSummary: CostGuardAgent.summarizePlanCost({
      images: characters.length + locations.length + firstEpShots.length,
      tts: ttsCount,
    }),
  };
}
