import { generateJsonText } from "../../ai";
import { normalizeLanguageOption } from "../../../config/languages";
import type {
  AgentBibleCharacter,
  AgentCriticReport,
  AgentStoryBible,
  AgentVoiceDirection,
  NarratedAgentPlanResult,
  PlannedNarratedScene,
  SharedStoryBible,
} from "../types";
import { cleanPunctuationSpacing, sanitizeImageOnlySubject } from "../text";
import { shouldAllowPhotorealistic, stripPhotorealisticTerms } from "../visual";
import { formatSharedBiblePromptContext, saveSharedStoryBible } from "../storyBible";
import { ConsistencyGuardAgent } from "../roles/consistencyGuard";
import { DirectorAgent } from "../roles/director";
import { VoiceDirectorAgent } from "../roles/voiceDirector";
import { PromptEngineerAgent } from "../roles/promptEngineer";
import { pickExpectedCharacterTraits, QualityCriticAgent } from "../roles/qualityCritic";
import { CostGuardAgent } from "../roles/costGuard";

export async function runNarratedAgentsPlan(params: {
  mode: "topic" | "script";
  topicOrScript: string;
  narrationStyle: string;
  narrationToneHint: string;
  styleName: string;
  styleSentence: string;
  durationSec: number;
  suggestedScenes: number;
  orientation: "16:9" | "9:16";
  language: string;
  visualDirection?: string;
  sharedBible?: SharedStoryBible | null;
  onFallbackModelUsed?: (info: { modelUsed: string }) => void;
}): Promise<NarratedAgentPlanResult> {
  const targetWords = Math.round((params.durationSec / 60) * 150);
  const activeLang = normalizeLanguageOption(params.language);
  const languageInstruction =
    activeLang === "Auto-detect"
      ? "Deteksi bahasa dari topik/masukan pengguna secara otomatis dan tulis seluruh narasi serta judul dalam bahasa yang sama."
      : `Tulis narasi serta judul dalam bahasa: ${activeLang}.`;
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
      scenes: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            narration: { type: "STRING" },
            imagePrompt: { type: "STRING" },
            cameraAngle: { type: "STRING" },
            cameraMotion: { type: "STRING" },
            tempo: { type: "STRING" },
            transitionNote: { type: "STRING" },
            voiceEmotion: { type: "STRING" },
            voicePace: { type: "STRING" },
            voicePauseCue: { type: "STRING" },
            estimatedSec: { type: "NUMBER" },
          },
          required: [
            "narration",
            "imagePrompt",
            "cameraAngle",
            "cameraMotion",
            "tempo",
            "transitionNote",
            "voiceEmotion",
            "voicePace",
            "voicePauseCue",
            "estimatedSec",
          ],
        },
      },
    },
    required: ["title", "location", "lighting", "characters", "scenes"],
  };

  const planAllowPhoto = shouldAllowPhotorealistic({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.topicOrScript,
      params.visualDirection,
      ...(params.sharedBible?.characters ?? []).map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ],
  });
  const activeStyleSentence = planAllowPhoto
    ? params.styleSentence
    : stripPhotorealisticTerms(params.styleSentence);

  const systemInstruction =
    params.mode === "topic"
      ? `Kamu adalah mesin 5 agen kreatif terpadu (Penulis Cerita, Penjaga Konsistensi, Sutradara, Pengarah Suara, Prompt Engineer) untuk video penjelas.
${languageInstruction}
Nada gaya narasi: ${params.narrationStyle} (${params.narrationToneHint}).
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN KERJA 5 AGEN:
1. Penulis Cerita: susun cerita padat berstruktur (hook pembuka kuat langsung di adegan 1 tanpa basa-basi bertele-tele, isi runtut, penutup mengena). Target total ~${targetWords} kata dibagi ~${params.suggestedScenes} adegan (12-22 kata/adegan). DILARANG mengarang fakta baru, angka palsu, atau karakter tambahan yang tidak diminta topik pengguna.
2. Penjaga Konsistensi: isi "characters" hanya untuk tokoh/subjek inti yang relevan (face, hair, age, outfit, signatureColors dalam Bahasa Inggris), "location" (nama tempat & elemen inti tanpa diulang di lighting/prompt), dan "lighting" (HANYA sumber, arah, dan nuansa cahaya — jangan ulang daftar furnitur/properti di lighting).
3. Sutradara: variasikan "cameraAngle" antar adegan (Wide establishing shot, Medium shot, Medium close-up, Close-up shot, Low-angle) sesuai momen — jangan mengulang sudut yang sama berturut-turut. Isi "cameraMotion", "tempo" ("lambat" untuk suasana, "sedang", "cepat" untuk aksi), "transitionNote" HANYA saat benar-benar pindah lokasi/waktu (kosongkan "" jika adegan berlanjut di tempat yang sama), dan "estimatedSec" <= 8 detik.
4. Pengarah Suara: variasikan "voiceEmotion", "voicePace" ("lambat"/"normal"/"cepat"), dan "voicePauseCue" dengan durasi detik jelas (mis. "jeda 0.35 detik setelah hook") agar antar adegan tidak datar.
5. Prompt Engineer: tulis "imagePrompt" visual statis Bahasa Inggris yang padat (subjek, aksi, komposisi) selaras gaya "${params.styleName}"${
          params.visualDirection?.trim() ? ` dan visual direction "${params.visualDirection.trim()}"` : ""
        }. Hindari kata pengisi generik (no masterpiece/8k/ultra-detailed), jangan salin tag gaya/larangan ("no text", dll.), dan jangan campurkan arahan gerak kamera atau suara ke imagePrompt.${
          planAllowPhoto
            ? ""
            : ' Karena gaya/karakter ini bergaya ilustrasi/datar/stickman, DILARANG menulis kata "photorealistic", "photorealism", atau "realistic photo".'
        }`
      : `Kamu adalah mesin 5 agen terpadu (Sutradara, Penjaga Konsistensi, Pengarah Suara, Prompt Engineer).
${activeLang === "Auto-detect" ? "Gunakan bahasa judul selaras naskah." : `Gunakan bahasa ${activeLang} untuk judul.`}
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN KERAS:
1. JANGAN mengubah, menambah, mengurangi, atau memparafrase satu kata pun dari naskah pengguna. Kolom "narration" tiap adegan harus potongan PERSIS kata demi kata secara berurutan (12-22 kata per adegan).
2. Penjaga Konsistensi: isi "characters" hanya untuk tokoh/subjek utama dari naskah (Bahasa Inggris), "location" ringkas, dan "lighting" khusus sumber/nuansa cahaya (tanpa mengulang furnitur).
3. Sutradara: variasikan "cameraAngle" (Wide/Medium/Medium close-up/Close-up) sesuai momen, "cameraMotion", "tempo" ("lambat"/"sedang"/"cepat") sesuai isi, "transitionNote" HANYA saat pindah lokasi/waktu (kosongkan "" jika sama), dan "estimatedSec" <= 8 detik.
4. Pengarah Suara: variasikan "voiceEmotion", "voicePace", dan "voicePauseCue" (sebut detik jeda) per adegan.
5. Prompt Engineer: tulis "imagePrompt" visual statis Bahasa Inggris yang padat sesuai gaya "${params.styleName}", tanpa kata pengisi generik, tanpa menyalin tag gaya/larangan, dan tanpa instruksi suara/gerak kamera.${
          planAllowPhoto
            ? ""
            : ' DILARANG menulis kata "photorealistic", "photorealism", atau "realistic photo".'
        }`;

  const userPrompt =
    params.mode === "topic"
      ? `Topik video (${params.orientation}): ${params.topicOrScript.trim()}`
      : `Naskah persis pengguna (${params.orientation}):\n\n${params.topicOrScript.trim()}`;

  type RawNarratedJson = {
    title?: string;
    location?: string;
    lighting?: string;
    characters?: Array<Partial<AgentBibleCharacter>>;
    scenes?: Array<{
      narration?: string;
      imagePrompt?: string;
      cameraAngle?: string;
      cameraMotion?: string;
      tempo?: string;
      transitionNote?: string;
      voiceEmotion?: string;
      voicePace?: string;
      voicePauseCue?: string;
      estimatedSec?: number;
    }>;
  };

  let rawResult = await generateJsonText<RawNarratedJson>({
    prompt: userPrompt,
    systemInstruction,
    responseSchema: schema,
    requiredKeys: ["scenes"],
    agentId: "penulis_cerita",
    onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
  });

  // Kritikus check 1: maks 1x perbaikan AI bila rencana awal kosong total
  const structuralIssues: string[] = [];
  if (!rawResult.scenes || rawResult.scenes.length === 0) {
    structuralIssues.push("Daftar adegan kosong");
  }
  if (!rawResult.characters || rawResult.characters.length === 0) {
    structuralIssues.push("Buku karakter kosong pada rencana awal");
  }
  if (!rawResult.location?.trim() || !rawResult.lighting?.trim()) {
    structuralIssues.push("Lokasi atau pencahayaan belum diisi");
  }

  let repairedOnce = false;
  const repairReasons: string[] = [];

  if (!rawResult.scenes || rawResult.scenes.length === 0) {
    repairedOnce = true;
    repairReasons.push(`Kritikus mengulang 1x penyusunan JSON karena: ${structuralIssues.join("; ")}`);
    rawResult = await generateJsonText<RawNarratedJson>({
      prompt: `${userPrompt}\n\nPERBAIKAN WAJIB KRITIKUS: Pastikan "characters" minimal 1 subjek/karakter relevan, "location", "lighting", dan "scenes" terisi lengkap.`,
      systemInstruction,
      responseSchema: schema,
      requiredKeys: ["characters", "scenes"],
      agentId: "kritikus",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    });
  }

  // Deterministic Critic + Consistency + Director + VoiceDirector enforcement
  const rawChars = rawResult.characters ?? [];
  const rawCharsTexts = rawChars.map(
    (c) => `${c?.name ?? ""} ${c?.face ?? ""} ${c?.hair ?? ""} ${c?.outfit ?? ""} ${c?.signatureColors ?? ""}`
  );
  const finalAllowPhoto =
    planAllowPhoto &&
    shouldAllowPhotorealistic({
      styleName: params.styleName,
      styleSentence: activeStyleSentence,
      contextTexts: [params.topicOrScript, params.visualDirection, ...rawCharsTexts],
    });
  const scrubField = (val: string) => {
    const cleaned = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
    return finalAllowPhoto ? cleaned : stripPhotorealisticTerms(cleaned);
  };

  const characters: AgentBibleCharacter[] =
    rawChars.length > 0
      ? rawChars.map((c, idx) => ({
          id: `ch_${crypto.randomUUID()}`,
          name: c?.name?.trim() || `Subjek ${idx + 1}`,
          face: scrubField(c?.face || "Expressive clear features"),
          hair: scrubField(c?.hair || "Neat styled hair"),
          age: c?.age?.trim() || "Adult",
          outfit: scrubField(c?.outfit || "Clean casual attire"),
          signatureColors: scrubField(c?.signatureColors || "Warm navy and cream"),
        }))
      : params.sharedBible?.characters.length
      ? params.sharedBible.characters.map((c) => ({ ...c, id: `ch_${crypto.randomUUID()}` }))
      : [
          {
            id: `ch_${crypto.randomUUID()}`,
            name: "Visual Narrator Subject",
            face: "Clear friendly expression",
            hair: "Neat dark hair",
            age: "Young adult",
            outfit: "Simple clean jacket",
            signatureColors: "Slate blue and warm ivory",
          },
        ];

  if (rawChars.length === 0) {
    repairedOnce = true;
    repairReasons.push(
      "Penjaga Konsistensi & Kritikus melengkapi Buku Karakter secara otomatis agar adegan Narrated video memiliki acuan tokoh konsisten."
    );
  }

  const location = scrubField(
    rawResult.location?.trim() ||
      params.sharedBible?.location ||
      "Clean well-lit thematic storytelling setting"
  );
  // Pencahayaan HANYA milik proyek ini (tidak pernah diambil dari atau menimpa Buku Bersama).
  const lighting = scrubField(
    rawResult.lighting?.trim() ||
      params.visualDirection?.trim() ||
      "Soft balanced cinematic studio lighting"
  );

  if (!rawResult.location?.trim() || !rawResult.lighting?.trim()) {
    repairedOnce = true;
    repairReasons.push(
      "Kritikus menambahkan lokasi atau pencahayaan proyek ini karena sebelumnya kosong."
    );
  }

  const savedShared = saveSharedStoryBible({
    title: rawResult.title?.trim() || "Video Penjelas",
    location,
    characters,
    sourceTool: "narrated-video",
    updatedAt: Date.now(),
  });
  const bible: AgentStoryBible = {
    ...savedShared,
    locations: savedShared.locations?.map((l) => ({ ...l, lighting })),
    lighting,
  };

  let clampedDurCount = 0;
  let injectedPromptCount = 0;
  let filledDirectorCount = 0;
  let prevAngle = "";
  let prevEmotion = "";
  let prevSceneText = "";

  const scenes: PlannedNarratedScene[] = (rawResult.scenes ?? []).map((sc, idx) => {
    const rawDur = Number(sc?.estimatedSec);
    if (!Number.isFinite(rawDur) || rawDur > 8 || rawDur < 2) {
      clampedDurCount++;
    }
    const narrationText = sc?.narration?.trim() || "";
    const sanitizedPrompt = sanitizeImageOnlySubject(sc?.imagePrompt || "", false);
    const cleanImgPrompt = finalAllowPhoto
      ? sanitizedPrompt
      : stripPhotorealisticTerms(sanitizedPrompt);
    const combinedText = `${narrationText} ${cleanImgPrompt}`.trim();

    const tempo = DirectorAgent.inferTempo(combinedText, sc?.tempo);
    const cameraAngle = DirectorAgent.pickVariedCameraAngle({
      raw: sc?.cameraAngle,
      sceneText: combinedText,
      index: idx,
      prevAngle,
    });
    const cameraMotion = DirectorAgent.normalizeCameraMotion(sc?.cameraMotion, tempo);
    const transitionNote = DirectorAgent.normalizeTransitionNote(sc?.transitionNote, idx, {
      prevSceneText,
      currentSceneText: combinedText,
    });
    if (!sc?.cameraMotion?.trim() || !sc?.cameraAngle?.trim()) {
      filledDirectorCount++;
    }
    const voiceDirection = VoiceDirectorAgent.normalizeDirection(
      {
        emotion: sc?.voiceEmotion,
        pace: sc?.voicePace as AgentVoiceDirection["pace"],
        pauseCue: sc?.voicePauseCue,
      },
      tempo,
      { sceneIndex: idx, prevEmotion, text: narrationText }
    );

    prevAngle = cameraAngle;
    prevEmotion = voiceDirection.emotion;
    prevSceneText = combinedText;

    const relevantNames = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
      cleanImgPrompt,
      narrationText,
    ]);
    const checked = cleanImgPrompt
      ? ConsistencyGuardAgent.enforcePromptConsistency({
          basePrompt: cleanImgPrompt,
          bible,
          projectLighting: lighting,
          focusCharacterNames: relevantNames,
          contextText: narrationText,
          allowPhotorealistic: finalAllowPhoto,
        })
      : { prompt: "", injectedNotes: [] };
    if (checked.injectedNotes.length > 0) {
      injectedPromptCount++;
    }

    return {
      narration: narrationText,
      imagePrompt: cleanImgPrompt,
      cameraAngle,
      cameraMotion,
      tempo,
      transitionNote,
      voiceDirection,
      estimatedSec: DirectorAgent.clampShotDuration(rawDur, 6),
    };
  });

  if (clampedDurCount > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Sutradara & Kritikus: ${clampedDurCount} adegan durasi melebihi 8 detik — dijepit ke 8 detik.`
    );
  }
  if (filledDirectorCount > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Sutradara melengkapi sudut/gerak kamera pada ${filledDirectorCount} adegan.`
    );
  }
  if (injectedPromptCount > 0) {
    repairReasons.push(
      `Penjaga Konsistensi memastikan ciri karakter relevan, lokasi, & cahaya proyek masuk ke ${injectedPromptCount} prompt gambar.`
    );
  }

  const effectiveStyleForCritic = finalAllowPhoto
    ? params.styleSentence
    : stripPhotorealisticTerms(params.styleSentence);

  const liveReport = QualityCriticAgent.evaluatePlan({
    items: scenes.map((sc, idx) => {
      const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
        sc.imagePrompt,
        sc.narration,
      ]);
      const bundle = PromptEngineerAgent.buildBundle({
        mode: "image",
        subjectAndAction: sc.imagePrompt,
        compositionOrCamera: sc.cameraAngle,
        cameraMotion: sc.cameraMotion,
        tempo: sc.tempo,
        transitionNote: sc.transitionNote,
        styleSentence: effectiveStyleForCritic,
        aspectRatio: params.orientation,
        visualDirection: params.visualDirection,
        bible,
        projectLighting: lighting,
        focusCharacterNames: relevantChars,
        dialogueForVideo: sc.narration,
        voiceDirection: sc.voiceDirection,
        language: params.language,
      });
      return {
        label: `Adegan ${idx + 1}`,
        scenePrompt: sc.imagePrompt,
        imagePrompt: bundle.imagePrompt,
        styleSentence: effectiveStyleForCritic,
        aspectRatio: params.orientation,
        ttsStylePrompt: bundle.ttsStylePrompt,
        narration: sc.narration,
        requireNarration: true,
        expectedCharacterNames: relevantChars,
        expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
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

  const combinedIssues = [
    ...structuralIssues.filter(
      (s) => !s.includes("karakter") && !s.includes("Lokasi") && !s.includes("adegan")
    ),
    ...liveReport.issues,
  ];
  const criticReport: AgentCriticReport = {
    checkedAt: Date.now(),
    passed: combinedIssues.length === 0,
    repairedOnce,
    issues: combinedIssues,
    repairReasons,
    summary:
      combinedIssues.length > 0
        ? `Ditolak Kritikus (${combinedIssues.length} masalah): perbaiki sebelum generate.`
        : repairedOnce
        ? `Kritikus memeriksa ${scenes.length} adegan dan melakukan penyesuaian (${repairReasons.length} catatan).`
        : `Lolos cek Kritikus: ${scenes.length} adegan lengkap, konsisten, dan siap generate.`,
  };

  return {
    title: bible.title,
    bible,
    scenes,
    criticReport,
    costSummary: CostGuardAgent.summarizePlanCost({
      images: scenes.length,
      tts: scenes.length,
    }),
  };
}
