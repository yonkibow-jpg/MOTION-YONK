import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveConsistentLighting,
  sanitizeNonRealisticPrompt,
  buildNegativePromptForVideoModel,
  shouldAllowPhotorealistic,
  resolveEffectiveStyleSentence,
  detectSceneLocationFromText,
  stripPhotorealisticTerms,
  stripGenericPromptFiller,
  formatSharedBiblePromptContext,
  ConsistencyGuardAgent,
  DirectorAgent,
  StoryWriterAgent,
  VoiceDirectorAgent,
  formatVoiceDirectionLabel,
  deduplicatePromptSentences,
  extractDetailedImagePromptFromLlmResponse,
  extractPrimarySceneAction,
  extractDistinctiveSceneKeywords,
  validateSceneFidelity,
  PromptEngineerAgent,
  pickExpectedCharacterTraits,
  QualityCriticAgent,
  CostGuardAgent,
  type AgentStoryBible,
  type SharedStoryBible,
} from "../src/lib/agents";

// Fail hard if any tested function unexpectedly attempts a network/API call.
globalThis.fetch = (async () => {
  throw new Error("API/network call is forbidden in agents snapshot test.");
}) as typeof fetch;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SNAPSHOT_PATH = path.join(__dirname, "agents-snapshot.json");

function jsonReplacer(_key: string, value: unknown): unknown {
  if (value instanceof RegExp) {
    return { __regex: value.source, flags: value.flags };
  }
  return value;
}

function normalizeCriticReport<T extends { checkedAt: number }>(report: T) {
  if (typeof report.checkedAt !== "number" || !Number.isFinite(report.checkedAt)) {
    throw new Error(`Expected numeric checkedAt, got: ${typeof report.checkedAt}`);
  }
  return { ...report, checkedAt: "<timestamp>" };
}

function buildFirstDiff(expected: unknown, actual: unknown, currentPath = "$"): string | null {
  if (Object.is(expected, actual)) return null;
  if (
    typeof expected !== "object" ||
    expected === null ||
    typeof actual !== "object" ||
    actual === null
  ) {
    return `${currentPath}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
  }
  if (Array.isArray(expected) !== Array.isArray(actual)) {
    return `${currentPath}: type mismatch (expected ${Array.isArray(expected) ? "array" : "object"}, got ${Array.isArray(actual) ? "array" : "object"})`;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) {
      return `${currentPath}.length: expected ${expected.length}, got ${actual.length}`;
    }
    for (let i = 0; i < expected.length; i++) {
      const diff = buildFirstDiff(expected[i], actual[i], `${currentPath}[${i}]`);
      if (diff) return diff;
    }
    return null;
  }

  const expRec = expected as Record<string, unknown>;
  const actRec = actual as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(expRec), ...Object.keys(actRec)])).sort();
  for (const key of keys) {
    if (!(key in expRec)) {
      return `${currentPath}.${key}: unexpected key with value ${JSON.stringify(actRec[key])}`;
    }
    if (!(key in actRec)) {
      return `${currentPath}.${key}: missing key (expected ${JSON.stringify(expRec[key])})`;
    }
    const diff = buildFirstDiff(expRec[key], actRec[key], `${currentPath}.${key}`);
    if (diff) return diff;
  }
  return null;
}

function computeSnapshot() {
  const fixedSharedBible: SharedStoryBible = {
    title: "Mochi Bangun",
    location: "Rumah kayu hangat",
    characters: [
      {
        id: "ch_mochi",
        name: "Mochi",
        face: "Wajah kucing oren bermata bulat besar",
        hair: "Bulu oren pendek halus dengan bercak putih",
        age: "Kucing muda",
        outfit: "Kalung merah kecil tanpa pakaian",
        signatureColors: "Oren, putih, coklat muda",
        voiceTraits: "Ceria dan manja",
      },
      {
        id: "ch_rina",
        name: "Rina",
        face: "Wajah ramah tersenyum",
        hair: "Rambut hitam sebahu",
        age: "Dewasa muda",
        outfit: "Sweter krem santai",
        signatureColors: "Krem, hitam",
      },
    ],
    locations: [
      {
        id: "loc_kamar",
        name: "Kamar tidur",
        visualDescription: "Kasur lembut berseprai krem di samping jendela kayu",
      },
      {
        id: "loc_dapur",
        name: "Dapur",
        visualDescription: "Lantai ubin hangat dengan meja kayu dan mangkuk keramik putih",
      },
    ],
    sourceTool: "storyboard",
    updatedAt: 1700000000000,
  };

  const fixedBible: AgentStoryBible = {
    ...fixedSharedBible,
    locations: fixedSharedBible.locations?.map((l) => ({
      ...l,
      lighting: "Cahaya matahari pagi lembut dari jendela",
    })),
    lighting: "Cahaya matahari pagi lembut dari jendela",
  };

  const stickmanBible: AgentStoryBible = {
    title: "Stickman Run",
    location: "Taman kota",
    lighting: "Siang cerah bersih",
    characters: [
      {
        id: "ch_budi",
        name: "Budi",
        face: "Garis senyum sederhana",
        hair: "Tanpa rambut",
        age: "Remaja",
        outfit: "Stickman hitam sederhana dengan syal merah",
        signatureColors: "Hitam, merah",
      },
    ],
    sourceTool: "storyboard",
    updatedAt: 1700000000000,
  };

  const voiceDirNormal = VoiceDirectorAgent.normalizeDirection(
    { emotion: "penasaran hangat", pace: "normal", pauseCue: "jeda 0.4 detik" },
    "sedang",
    { sceneIndex: 0, text: "Di mana sarapanku ya?" }
  );
  const voiceDirDedupe = VoiceDirectorAgent.normalizeDirection(
    { emotion: "penasaran hangat", pace: "cepat", pauseCue: "jeda singkat" },
    "cepat",
    { sceneIndex: 1, prevEmotion: "penasaran hangat", text: "Wah, ikan segar!" }
  );

  const frame1Scene = "Mochi menguap lebar saat baru bangun tidur di kasur lembut kamar";
  const frame2Scene =
    "Mochi berjalan ke dapur dengan empat kaki melangkah pelan, menatap mangkuk makanannya yang kosong";
  const frame3Scene = "Rina datang membawa ikan segar di piring, Mochi senang melompat ke udara";

  const frame2GoodPrompt =
    "Mochi berjalan melangkah pelan melintasi ubin lantai dapur dengan satu kaki depan terangkat di tengah langkah dan ekor terangkat seimbang, tubuh kucing oren bergerak maju aktif, sementara mangkuk kosong terlihat di lantai dapur di kejauhan dengan komposisi medium close-up hangat.";
  const frame2Bundle = PromptEngineerAgent.buildBundle({
    mode: "image",
    subjectAndAction: frame2Scene,
    engineeredImagePrompt: frame2GoodPrompt,
    compositionOrCamera: "Medium close-up",
    cameraMotion: "Gentle tracking",
    tempo: "sedang",
    transitionNote: "Pindah lokasi ke dapur",
    styleName: "Cinematic Realism",
    styleSentence: "Cinematic realism movie frame, 35mm film grain, no text or watermarks",
    aspectRatio: "16:9",
    visualDirection: "Hangat dan alami",
    bible: fixedBible,
    projectLighting: fixedBible.lighting,
    focusCharacterNames: ["Mochi"],
    focusLocationName: "Dapur",
    voiceDirection: voiceDirNormal,
    language: "Indonesian",
    targetVideoModel: "Veo 3.1",
    durationSec: 5,
  });

  const stickmanBundle = PromptEngineerAgent.buildBundle({
    mode: "comic-panel",
    subjectAndAction: "Budi stickman berlari cepat di taman siang hari",
    compositionOrCamera: "Wide establishing shot",
    tempo: "cepat",
    styleName: "Cinematic Realism",
    styleSentence: "Cinematic realism movie frame, 35mm film grain, authentic textures, no text or watermarks",
    aspectRatio: "4:3",
    bible: stickmanBible,
    projectLighting: "Siang cerah bersih",
    focusCharacterNames: ["Budi"],
    poseAndExpression: "Berlari gembira sambil melambaikan tangan",
    language: "Indonesian",
    targetVideoModel: "Kling",
    durationSec: 4,
  });

  const expectedTraitsMochi = pickExpectedCharacterTraits(fixedBible, ["Mochi"]);
  const criticPassReport = QualityCriticAgent.evaluatePlan({
    items: [
      {
        label: "Frame 2",
        scenePrompt: frame2Scene,
        imagePrompt: frame2Bundle.imagePrompt,
        styleSentence: frame2Bundle.effectiveStyleSentence || "",
        aspectRatio: "16:9",
        durationSec: 5,
        ttsStylePrompt: frame2Bundle.ttsStylePrompt,
        expectedCharacterNames: ["Mochi"],
        expectedCharacterTraits: expectedTraitsMochi,
      },
    ],
  });
  const criticFailReport = QualityCriticAgent.evaluatePlan({
    items: [
      {
        label: "Frame 9",
        scenePrompt: "Mochi melompat",
        imagePrompt: "Kucing di ruangan tanpa detail",
        styleSentence: "Watercolor illustration",
        aspectRatio: "16:9",
        durationSec: 12,
        ttsStylePrompt: "",
        requireNarration: true,
        narration: "",
        expectedCharacterNames: ["Mochi"],
        expectedCharacterTraits: expectedTraitsMochi,
        dialogs: ["Satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas dua belas tiga belas"],
        maxDialogWords: 10,
      },
    ],
    priorReport: {
      checkedAt: 1700000000000,
      passed: false,
      repairedOnce: true,
      issues: ["Sebelumnya kurang lengkap"],
      repairReasons: ["Uji alasan perbaikan"],
      summary: "Ringkasan awal",
    },
  });

  const rawSnapshot = {
    resolveConsistentLighting: {
      contradictionNightVsMorning: resolveConsistentLighting({
        sceneText: "Mochi berjalan di halaman malam hari di bawah bintang",
        lighting: "Warm morning sunlight",
        allowPhotorealistic: true,
      }),
      sceneHasOwnLighting: resolveConsistentLighting({
        sceneText: "Mochi menguap terkena cahaya matahari pagi dari jendela",
        lighting: "Dark neon moonlight",
        allowPhotorealistic: true,
      }),
      defaultProjectLight: resolveConsistentLighting({
        sceneText: "Mochi berjalan menuju dapur",
        lighting: "Cahaya lampu hangat lembut",
        allowPhotorealistic: false,
      }),
    },
    sanitizeNonRealisticPrompt: {
      singleLine: sanitizeNonRealisticPrompt(
        "Mochi berjalan. Style: photorealistic, 35mm film grain, authentic textures."
      ),
      multiLine: sanitizeNonRealisticPrompt(
        "SHOT: Stickman berlari.\nLOOK: photorealistic, 35mm film grain, warm flat colors."
      ),
    },
    buildNegativePromptForVideoModel: {
      veoRealistic: buildNegativePromptForVideoModel("Veo 3.1", true),
      klingNonRealistic: buildNegativePromptForVideoModel("Kling", false),
      sora: buildNegativePromptForVideoModel("Sora", false),
    },
    shouldAllowPhotorealistic: {
      cinematic: shouldAllowPhotorealistic({
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, 35mm film grain",
        contextTexts: ["Mochi kucing oren di dapur"],
      }),
      stickmanOverride: shouldAllowPhotorealistic({
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, 35mm film grain",
        contextTexts: ["Karakter stickman lucu berlari"],
      }),
      animeStyle: shouldAllowPhotorealistic({
        styleName: "Anime 2D",
        styleSentence: "Clean cel-shaded anime illustration",
      }),
    },
    resolveEffectiveStyleSentence: {
      realistic: resolveEffectiveStyleSentence({
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, 35mm film grain, no text or watermarks",
        contextTexts: ["Mochi berjalan di dapur"],
      }),
      stickman: resolveEffectiveStyleSentence({
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, 35mm film grain, no text or watermarks",
        contextTexts: ["Budi stickman berlari di taman"],
      }),
    },
    detectSceneLocationFromText: {
      differentLocation: detectSceneLocationFromText(
        "Mochi berjalan cepat menuju dapur menuju mangkuk kosong",
        "Kamar tidur"
      ),
      sameLocation: detectSceneLocationFromText(
        "Mochi menguap di kasur kamar tidur",
        "Kamar tidur"
      ),
      noLocation: detectSceneLocationFromText("Mochi tersenyum senang", "Kamar tidur"),
    },
    stripPhotorealisticTerms: stripPhotorealisticTerms(
      "Mochi kucing oren photorealistic 35mm film grain berjalan di dapur"
    ),
    stripGenericPromptFiller: stripGenericPromptFiller(
      "Mochi berjalan di dapur, masterpiece, 8k, ultra-detailed, best quality"
    ),
    formatSharedBiblePromptContext: {
      present: formatSharedBiblePromptContext(fixedSharedBible),
      empty: formatSharedBiblePromptContext(null),
    },
    ConsistencyGuardAgent: {
      detectRelevantCharacters: {
        mochiOnly: ConsistencyGuardAgent.detectRelevantCharacters(fixedBible, [
          "Kucing oren berjalan ke dapur",
        ]),
        both: ConsistencyGuardAgent.detectRelevantCharacters(
          fixedBible,
          ["Rina membawa ikan segar untuk Mochi"],
          ["Rina"]
        ),
      },
      enforcePromptConsistency: ConsistencyGuardAgent.enforcePromptConsistency({
        basePrompt: "Mochi berjalan melangkah di dapur.",
        bible: fixedBible,
        projectLighting: fixedBible.lighting,
        focusCharacterNames: ["Mochi"],
        focusLocationName: "Dapur",
        allowPhotorealistic: true,
        alwaysIncludeCharacterBlock: true,
      }),
    },
    DirectorAgent: {
      clampShotDuration: {
        tooHigh: DirectorAgent.clampShotDuration(15),
        tooLow: DirectorAgent.clampShotDuration(0.5),
        invalid: DirectorAgent.clampShotDuration(NaN),
        valid: DirectorAgent.clampShotDuration(6.24),
      },
      normalizeTempo: {
        slow: DirectorAgent.normalizeTempo("Slow calm"),
        fast: DirectorAgent.normalizeTempo("Cepat tegang"),
        default: DirectorAgent.normalizeTempo("biasa"),
      },
      inferTempo: {
        fastAction: DirectorAgent.inferTempo("Mochi berlari cepat mengejar bola"),
        slowAtmosphere: DirectorAgent.inferTempo("Malam hening dan tenang di rumah"),
        fallback: DirectorAgent.inferTempo("Mochi berjalan ke dapur", "sedang"),
      },
      pickVariedCameraAngle: {
        first: DirectorAgent.pickVariedCameraAngle({
          sceneText: "Mochi bangun di kamar",
          index: 0,
        }),
        repeatAvoided: DirectorAgent.pickVariedCameraAngle({
          raw: "Wide establishing shot",
          sceneText: "Mochi berjalan menuju dapur",
          index: 1,
          prevAngle: "Wide establishing shot",
        }),
        emotionCloseUp: DirectorAgent.pickVariedCameraAngle({
          sceneText: "Close-up ekspresi mata Mochi berbinar",
          index: 2,
          prevAngle: "Medium shot",
        }),
      },
      normalizeCameraMotion: {
        explicit: DirectorAgent.normalizeCameraMotion("Smooth dolly in", "sedang"),
        slow: DirectorAgent.normalizeCameraMotion("", "lambat"),
        medium: DirectorAgent.normalizeCameraMotion("", "sedang"),
        fast: DirectorAgent.normalizeCameraMotion("", "cepat"),
      },
      normalizeTransitionNote: {
        firstFrame: DirectorAgent.normalizeTransitionNote("Pindah lokasi", 0),
        sameLocationSuppressed: DirectorAgent.normalizeTransitionNote(
          "Sambungan mulus",
          1,
          { prevLocation: "Dapur", currentLocation: "Dapur" }
        ),
        locationChanged: DirectorAgent.normalizeTransitionNote("", 1, {
          prevLocation: "Kamar tidur",
          currentLocation: "Dapur",
        }),
        timeShiftHint: DirectorAgent.normalizeTransitionNote("", 2, {
          prevSceneText: "Mochi tidur di kamar",
          currentSceneText: "Keesokan pagi Mochi bangun di kasur",
        }),
      },
    },
    StoryWriterAgent: {
      splitTextByMaxWords: StoryWriterAgent.splitTextByMaxWords(
        "Mochi kucing oren bangun tidur lalu berjalan pelan menuju dapur pagi ini",
        5
      ),
      truncateToMaxWords: {
        trimmed: StoryWriterAgent.truncateToMaxWords(
          "Satu dua tiga empat lima enam tujuh",
          4
        ),
        unchanged: StoryWriterAgent.truncateToMaxWords("Satu dua tiga", 5),
      },
      countWords: {
        sentence: StoryWriterAgent.countWords("Mochi berjalan ke dapur"),
        empty: StoryWriterAgent.countWords("   "),
      },
    },
    VoiceDirectorAgent: {
      normalizeDirection: {
        normal: voiceDirNormal,
        dedupedFast: voiceDirDedupe,
      },
      buildTtsStylePrompt: VoiceDirectorAgent.buildTtsStylePrompt({
        baseVoiceHint: "suara narator hangat",
        toneHint: "ramah",
        language: "Indonesian",
        direction: voiceDirNormal,
      }),
    },
    formatVoiceDirectionLabel: formatVoiceDirectionLabel(voiceDirNormal),
    deduplicatePromptSentences: deduplicatePromptSentences(
      "Mochi berjalan di dapur. Mochi berjalan di dapur. Ekornya terangkat seimbang. Cahaya pagi terasa hangat."
    ),
    extractDetailedImagePromptFromLlmResponse: {
      fencedJson: extractDetailedImagePromptFromLlmResponse({
        rawText:
          '```json\n{"image_prompt": "Mochi berjalan melangkah pelan menyusuri lantai dapur menuju mangkuk putih kosong di kejauhan."}\n```',
        sceneKeywords: ["mochi", "berjalan", "dapur"],
      }),
      parsedObject: extractDetailedImagePromptFromLlmResponse({
        rawText: "",
        parsed: {
          result: {
            finalPrompt:
              "Mochi melompat gembira di dapur dengan kaki terangkat penuh energi.",
          },
        },
        sceneKeywords: ["mochi", "melompat"],
      }),
      descriptiveFallback: extractDetailedImagePromptFromLlmResponse({
        rawText:
          "Berikut prompt gambar final: Mochi berjalan pelan dengan satu kaki terangkat di lantai ubin dapur hangat sementara mangkuk putih kosong tampak di kejauhan.",
        sceneKeywords: ["mochi", "berjalan", "dapur"],
      }),
      refusalRejected: extractDetailedImagePromptFromLlmResponse({
        rawText: "Maaf, saya tidak dapat membantu membuat prompt tersebut.",
        sceneKeywords: ["mochi"],
      }),
    },
    extractPrimarySceneAction: {
      frame1: extractPrimarySceneAction(frame1Scene),
      frame2: extractPrimarySceneAction(frame2Scene),
      frame3: extractPrimarySceneAction(frame3Scene),
      staticDuduk: extractPrimarySceneAction("Mochi duduk santai di kursi kayu"),
      noVerb: extractPrimarySceneAction("Langit sore berwarna jingga hangat"),
    },
    extractDistinctiveSceneKeywords: {
      frame1: extractDistinctiveSceneKeywords({
        scenePrompt: frame1Scene,
        bible: fixedBible,
      }),
      frame2: extractDistinctiveSceneKeywords({
        scenePrompt: frame2Scene,
        bible: fixedBible,
      }),
      frame3: extractDistinctiveSceneKeywords({
        scenePrompt: frame3Scene,
        bible: fixedBible,
      }),
    },
    validateSceneFidelity: {
      goodFrame2: validateSceneFidelity({
        generatedPrompt: frame2GoodPrompt,
        scenePrompt: frame2Scene,
        narration: "Lapar nih...",
        location: "Dapur",
        bible: fixedBible,
        otherFrameScenes: [frame1Scene, frame3Scene],
      }),
      badHeaderOpener: validateSceneFidelity({
        generatedPrompt:
          "Frame 2: Dapur. Medium close-up Mochi berjalan melintasi lantai dapur menuju mangkuk kosong.",
        scenePrompt: frame2Scene,
        location: "Dapur",
        bible: fixedBible,
      }),
      badConflictingStatic: validateSceneFidelity({
        generatedPrompt:
          "Mochi berjalan pelan lalu duduk manis sambil menatap mangkuk kosong di depan mangkuk.",
        scenePrompt: frame2Scene,
        location: "Dapur",
        bible: fixedBible,
      }),
      badBleedFromFrame1: validateSceneFidelity({
        generatedPrompt:
          "Mochi berjalan cepat melintasi ubin dapur sambil membawa bantal dan sprei menuju mangkuk kosong.",
        scenePrompt: frame2Scene,
        location: "Dapur",
        bible: fixedBible,
        otherFrameScenes: [frame1Scene, frame3Scene],
      }),
    },
    PromptEngineerAgent: {
      buildBundleImage: frame2Bundle,
      buildBundleComicStickman: stickmanBundle,
      buildVideoPrompt: PromptEngineerAgent.buildVideoPrompt({
        subjectAndAction: "Mochi berjalan melangkah pelan di dapur",
        camera: "Medium close-up",
        cameraMotion: "Gentle pan",
        tempo: "sedang",
        lighting: "Cahaya pagi lembut",
        styleSentence: "Cinematic movie frame, 35mm film grain",
        visualDirection: "Hangat alami",
        dialogue: "Waktunya sarapan!",
        language: "Indonesian",
        allowPhotorealistic: true,
      }),
      formatMotionPromptForModel: {
        veo: PromptEngineerAgent.formatMotionPromptForModel({
          model: "Veo 3.1",
          subjectAndAction: "Mochi berjalan di lantai dapur",
          characters: fixedBible.characters,
          focusCharacterNames: ["Mochi"],
          camera: "Medium close-up",
          cameraMotion: "Gentle tracking",
          tempo: "sedang",
          durationSec: 5,
          location: "Dapur",
          lighting: fixedBible.lighting,
          styleName: "Cinematic Realism",
          styleSentence: "Cinematic realism movie frame",
          language: "Indonesian",
          allowPhotorealistic: true,
        }),
        seedance: PromptEngineerAgent.formatMotionPromptForModel({
          model: "Seedance",
          subjectAndAction: "Mochi berjalan di lantai dapur",
          characters: fixedBible.characters,
          focusCharacterNames: ["Mochi"],
          camera: "Medium close-up",
          tempo: "sedang",
          durationSec: 5,
          location: "Dapur",
          lighting: fixedBible.lighting,
          styleName: "Cinematic Realism",
          styleSentence: "Cinematic realism movie frame",
          language: "Indonesian",
          allowPhotorealistic: true,
        }),
        kling: PromptEngineerAgent.formatMotionPromptForModel({
          model: "Kling",
          subjectAndAction: "Budi stickman berlari cepat",
          characters: stickmanBible.characters,
          focusCharacterNames: ["Budi"],
          camera: "Wide shot",
          tempo: "cepat",
          durationSec: 4,
          location: "Taman kota",
          lighting: "Siang cerah",
          styleName: "2D Stickman",
          styleSentence: "2D stickman illustration",
          language: "Indonesian",
          allowPhotorealistic: false,
        }),
      },
    },
    pickExpectedCharacterTraits: expectedTraitsMochi,
    QualityCriticAgent: {
      evaluatePlanPass: normalizeCriticReport(criticPassReport),
      evaluatePlanFail: normalizeCriticReport(criticFailReport),
      checkPromptsBeforeGeneration: QualityCriticAgent.checkPromptsBeforeGeneration([
        {
          label: "Frame 2",
          scenePrompt: frame2Scene,
          imagePrompt: frame2Bundle.imagePrompt,
          styleSentence: frame2Bundle.effectiveStyleSentence || "",
          aspectRatio: "16:9",
          durationSec: 5,
          expectedCharacterNames: ["Mochi"],
          expectedCharacterTraits: expectedTraitsMochi,
        },
      ]),
    },
    CostGuardAgent: {
      isQuotaExhaustedError: {
        quota429: CostGuardAgent.isQuotaExhaustedError(new Error("429 quota exceeded")),
        generic: CostGuardAgent.isQuotaExhaustedError(new Error("Invalid JSON")),
      },
      friendlyQuotaStopMessage: {
        image: CostGuardAgent.friendlyQuotaStopMessage("image"),
        video: CostGuardAgent.friendlyQuotaStopMessage("video"),
        tts: CostGuardAgent.friendlyQuotaStopMessage("tts"),
      },
      summarizePlanCost: CostGuardAgent.summarizePlanCost({
        images: 4,
        tts: 3,
        videos: 1,
        textCalls: 5,
      }),
    },
  };

  return JSON.parse(JSON.stringify(rawSnapshot, jsonReplacer, 2));
}

function main() {
  const shouldUpdate = process.argv.includes("--update");
  const actual = computeSnapshot();
  const actualJson = `${JSON.stringify(actual, null, 2)}\n`;
  const relPath = path.relative(process.cwd(), SNAPSHOT_PATH);

  if (shouldUpdate) {
    const existed = fs.existsSync(SNAPSHOT_PATH);
    fs.writeFileSync(SNAPSHOT_PATH, actualJson, "utf8");
    console.log(`${existed ? "SNAPSHOT_UPDATED" : "SNAPSHOT_CREATED"}: ${relPath}`);
    return;
  }

  if (!fs.existsSync(SNAPSHOT_PATH)) {
    console.error(`SNAPSHOT_MISSING: ${relPath} (run with --update to create it)`);
    process.exitCode = 1;
    return;
  }

  const expectedRaw = fs.readFileSync(SNAPSHOT_PATH, "utf8");
  const expected = JSON.parse(expectedRaw) as unknown;
  const diff = buildFirstDiff(expected, actual);

  if (diff) {
    console.error(`SNAPSHOT_MISMATCH: ${diff}`);
    process.exitCode = 1;
    return;
  }

  console.log(`SNAPSHOT_MATCHED: ${relPath}`);
}

main();
