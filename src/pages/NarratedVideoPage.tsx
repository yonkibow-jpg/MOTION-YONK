import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Film,
  Loader2,
  Music,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Volume2,
} from "lucide-react";
import { StepHeader } from "../components/shared/StepHeader";
import { ScriptUploadButton } from "../components/shared/ScriptUploadButton";
import { StylePicker } from "../components/shared/StylePicker";
import { SceneCard } from "../components/shared/SceneCard";
import { ProgressList } from "../components/shared/ProgressList";
import { ConfirmCost } from "../components/shared/ConfirmCost";
import { VideoResultPanel } from "../components/shared/VideoResultPanel";
import { AgentPlanSummaryCard } from "../components/shared/AgentInspector";
import {
  NARRATION_STYLES,
  NARRATED_STYLES,
  normalizeNarrationCategoryId,
  normalizeNarratedStyleId,
} from "../config/styles";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguageOption,
  SUPPORTED_LANGUAGES,
} from "../config/languages";
import {
  NARRATED_VOICE_PRESETS,
  NarratedVoiceTier,
  resolveNarratedVoicePreset,
} from "../config/models";
import {
  BuiltInMusicPresetId,
  NARRATED_MUSIC_PRESETS,
  normalizeMusicPresetId,
  synthesizeMusicPresetWav,
} from "../lib/musicSynth";
import { generateImage, generateTts, getErrorAgentId, getErrorDetail, isDeepInfraError } from "../lib/ai";
import { AgentId } from "../config/agentModels";
import { DEEPINFRA_MISSING_KEY_MESSAGE } from "../config/deepinfra";
import { useImageProviderStatus } from "../lib/imageProvider";
import { DeepInfraMissingKeyNotice } from "../components/shared/DeepInfraFallbackBanner";
import {
  AgentBibleCharacter,
  AgentCriticReport,
  AgentStoryBible,
  AgentTempo,
  AgentVoiceDirection,
  ConsistencyGuardAgent,
  CostGuardAgent,
  DirectorAgent,
  loadSharedStoryBible,
  pickExpectedCharacterTraits,
  PromptEngineerAgent,
  QualityCriticAgent,
  runNarratedAgentsPlan,
  saveSharedStoryBible,
  VoiceDirectorAgent,
} from "../lib/agents";
import {
  checkSessionCostLimit,
  CostEstimate,
  estimateNarratedProductionCost,
  estimateTextPlanCost,
  SessionCostLimitCheck,
} from "../lib/cost";
import { calculateCostScore, formatCostScore } from "../lib/usage";
import { QueueItemState, QueueTask, runQueue } from "../lib/queue";
import {
  pickRandomMotion,
  renderVideo,
  RenderProgress,
  TimelineClip,
} from "../lib/assembler";
import {
  addToLibrary,
  getAsset,
  getLatestProjectByTool,
  saveAssetBlob,
  saveProject,
} from "../lib/store";
import { BridgeMediaPayload } from "../lib/mediaStudioUtils";

type InputTab = "topic" | "script";
type DurationOption = 30 | 60 | 120 | 180 | 300 | 420 | 600;
type OrientationOption = "16:9" | "9:16";
type MusicSelection = BuiltInMusicPresetId | "custom";

const NARRATED_LENGTH_OPTIONS: Array<{ val: DurationOption; label: string }> = [
  { val: 30, label: "30 sec" },
  { val: 60, label: "1 min" },
  { val: 120, label: "2 min" },
  { val: 180, label: "3 min" },
  { val: 300, label: "5 min" },
  { val: 420, label: "7 min" },
  { val: 600, label: "10 min" },
];

function normalizeDurationOption(raw: unknown): DurationOption {
  const num = Number(raw);
  const found = NARRATED_LENGTH_OPTIONS.find((d) => d.val === num);
  return found ? found.val : 60;
}

function estimateSceneCountForDuration(durationSec: DurationOption): number {
  const targetWords = Math.round((durationSec / 60) * 150);
  return Math.max(3, Math.min(40, Math.round(targetWords / 25)));
}

interface NarratedScene {
  id: string;
  narration: string;
  imagePrompt: string;
  cameraAngle?: string;
  cameraMotion?: string;
  tempo?: AgentTempo;
  transitionNote?: string;
  voiceDirection?: AgentVoiceDirection;
  customImagePrompt?: string;
  estimatedSec: number;
  actualAudioSec?: number;
  imageAssetId?: string;
  audioAssetId?: string;
  renderedPrompt?: string;
  renderedNarration?: string;
  renderedVoice?: string;
  motion?: "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "pan-up";
}

interface NarratedProjectState {
  id: string;
  step: 1 | 2;
  tab: InputTab;
  narrationStyle: string;
  topicOrScript: string;
  styleId: string;
  durationSec: DurationOption;
  orientation: OrientationOption;
  language: string;
  visualDirection?: string;
  voiceTier: NarratedVoiceTier;
  voicePresetId: string;
  voiceId?: string;
  musicPreset: MusicSelection;
  bgMusicEnabled: boolean;
  bgMusicAssetId?: string;
  bgMusicName?: string;
  bgMusicVolume: number;
  captionsEnabled: boolean;
  title: string;
  location?: string;
  lighting?: string;
  characters?: AgentBibleCharacter[];
  criticReport?: AgentCriticReport | null;
  scenes: NarratedScene[];
  finalVideoAssetId?: string;
  finalVideoExt?: "mp4" | "webm";
  finalVideoDurationSec?: number;
  savedVideoAssetId?: string;
}

function createDefaultState(): NarratedProjectState {
  return {
    id: `nv_${crypto.randomUUID()}`,
    step: 1,
    tab: "topic",
    narrationStyle: NARRATION_STYLES[0].id,
    topicOrScript: "",
    styleId: NARRATED_STYLES[0].id,
    durationSec: 60,
    orientation: "16:9",
    language: DEFAULT_LANGUAGE,
    visualDirection: "",
    voiceTier: "standard",
    voicePresetId: NARRATED_VOICE_PRESETS[0].id,
    musicPreset: "soft-piano",
    bgMusicEnabled: true,
    bgMusicVolume: 0.22,
    captionsEnabled: true,
    title: "Cerita Tanpa Judul",
    location: "",
    lighting: "",
    characters: [],
    criticReport: null,
    scenes: [],
  };
}

interface NarratedVideoPageProps {
  onBackToHub?: () => void;
  onSendToMediaStudio?: (payload: BridgeMediaPayload) => Promise<void>;
}

export function NarratedVideoPage({
  onBackToHub,
  onSendToMediaStudio,
}: NarratedVideoPageProps) {
  const [state, setState] = useState<NarratedProjectState>(createDefaultState);
  const [hydrated, setHydrated] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const [uploadError, setUploadError] = useState("");
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState("");
  const [planErrorDetail, setPlanErrorDetail] = useState("");
  const [planErrorAgentId, setPlanErrorAgentId] = useState<AgentId | null>(null);
  const [fallbackModelNotice, setFallbackModelNotice] = useState("");

  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const [voicePreviewError, setVoicePreviewError] = useState("");
  const [previewingMusic, setPreviewingMusic] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewMusicRef = useRef<HTMLAudioElement | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<CostEstimate | null>(null);
  const [pendingLimitCheck, setPendingLimitCheck] = useState<SessionCostLimitCheck | null>(null);

  const imageProviderStatus = useImageProviderStatus();
  const [queueItems, setQueueItems] = useState<QueueItemState[]>([]);
  const [isProducing, setIsProducing] = useState(false);
  const [productionError, setProductionError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const [renderProgress, setRenderProgress] = useState<RenderProgress | null>(null);
  const [isAssembling, setIsAssembling] = useState(false);
  const [finalVideoBlob, setFinalVideoBlob] = useState<Blob | null>(null);
  const [tabInterrupted, setTabInterrupted] = useState(false);
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(null);
  const [renderingAudioSceneId, setRenderingAudioSceneId] = useState<string | null>(null);
  const [sharedSyncedNotice, setSharedSyncedNotice] = useState("");
  const [sharedBibleRev, setSharedBibleRev] = useState(0);
  const [useSharedBibleHint, setUseSharedBibleHint] = useState(true);

  // Hydrate latest project from IndexedDB
  useEffect(() => {
    let active = true;
    async function load() {
      const saved = await getLatestProjectByTool<NarratedProjectState>("narrated-video");
      if (!active) return;
      if (saved?.data) {
        const resolvedVoice = resolveNarratedVoicePreset(
          saved.data.voicePresetId,
          saved.data.voiceId
        );
        const rawMusic = saved.data.musicPreset;
        const resolvedMusic: MusicSelection = rawMusic
          ? normalizeMusicPresetId(rawMusic)
          : saved.data.bgMusicAssetId
          ? "custom"
          : "soft-piano";

        setState({
          ...saved.data,
          narrationStyle: normalizeNarrationCategoryId(saved.data.narrationStyle),
          styleId: normalizeNarratedStyleId(saved.data.styleId),
          durationSec: normalizeDurationOption(saved.data.durationSec),
          language: normalizeLanguageOption(saved.data.language),
          visualDirection: saved.data.visualDirection ?? "",
          location: saved.data.location ?? "",
          lighting: saved.data.lighting ?? "",
          characters: Array.isArray(saved.data.characters) ? saved.data.characters : [],
          criticReport: saved.data.criticReport ?? null,
          voiceTier: saved.data.voiceTier === "premium" ? "premium" : resolvedVoice.tier,
          voicePresetId: resolvedVoice.id,
          musicPreset: resolvedMusic,
          bgMusicEnabled: resolvedMusic !== "none",
          bgMusicVolume:
            typeof saved.data.bgMusicVolume === "number"
              ? saved.data.bgMusicVolume
              : 0.22,
          captionsEnabled:
            typeof saved.data.captionsEnabled === "boolean"
              ? saved.data.captionsEnabled
              : true,
        });
        if (saved.data.finalVideoAssetId) {
          const asset = await getAsset(saved.data.finalVideoAssetId);
          if (active && asset?.blob) {
            setFinalVideoBlob(asset.blob);
          }
        }
      }
      setHydrated(true);
    }
    load();
    return () => {
      active = false;
      previewAudioRef.current?.pause();
      previewMusicRef.current?.pause();
    };
  }, []);

  // Auto-save project state to IndexedDB
  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => {
      saveProject({
        id: state.id,
        tool: "narrated-video",
        title: state.title || "Narrated video",
        updatedAt: Date.now(),
        data: state,
      }).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [state, hydrated]);

  const selectedStyle =
    NARRATED_STYLES.find((s) => s.id === state.styleId) ?? NARRATED_STYLES[0];
  const selectedNarrationTone =
    NARRATION_STYLES.find((n) => n.id === state.narrationStyle) ?? NARRATION_STYLES[0];
  const selectedVoicePreset = resolveNarratedVoicePreset(
    state.voicePresetId,
    state.voiceId
  );

  const handleResetProject = async () => {
    abortRef.current?.abort();
    previewAudioRef.current?.pause();
    previewMusicRef.current?.pause();
    const fresh = createDefaultState();
    setFinalVideoBlob(null);
    setQueueItems([]);
    setProductionError("");
    setPlanError("");
    setPlanErrorDetail("");
    setPlanErrorAgentId(null);
    setUploadError("");
    setFallbackModelNotice("");
    setRenderProgress(null);
    setState(fresh);
    await saveProject({
      id: fresh.id,
      tool: "narrated-video",
      title: fresh.title,
      updatedAt: Date.now(),
      data: fresh,
    }).catch(() => {});
  };

  const handleUploadMusic = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const assetId = await saveAssetBlob(file, "audio");
    setState((prev) => ({
      ...prev,
      musicPreset: "custom",
      bgMusicEnabled: true,
      bgMusicAssetId: assetId,
      bgMusicName: file.name,
    }));
    e.target.value = "";
  };

  const handlePreviewMusic = async (presetId: BuiltInMusicPresetId) => {
    if (previewingMusic === presetId) {
      previewMusicRef.current?.pause();
      setPreviewingMusic(null);
      return;
    }
    previewMusicRef.current?.pause();
    if (presetId === "none") {
      setPreviewingMusic(null);
      return;
    }
    setPreviewingMusic(presetId);
    try {
      const wavBlob = await synthesizeMusicPresetWav(presetId);
      if (!wavBlob) {
        setPreviewingMusic(null);
        return;
      }
      const url = URL.createObjectURL(wavBlob);
      const audio = new Audio(url);
      audio.volume = 0.5;
      previewMusicRef.current = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setPreviewingMusic(null);
      };
      await audio.play();
    } catch {
      setPreviewingMusic(null);
    }
  };

  const handlePreviewVoice = async (presetId: string) => {
    setVoicePreviewError("");
    setPreviewingVoice(presetId);
    try {
      previewAudioRef.current?.pause();
      const voice = resolveNarratedVoicePreset(presetId);
      const activeLang = normalizeLanguageOption(state.language);
      const langNote =
        activeLang === "Auto-detect"
          ? "clear natural intonation"
          : `clear natural ${activeLang} intonation`;
      const { wavBlob } = await generateTts({
        text: voice.sampleText,
        voiceName: voice.engineVoiceId,
        stylePrompt: `${voice.styleHint}, ${selectedNarrationTone.toneHint}, ${langNote}`,
      });
      const url = URL.createObjectURL(wavBlob);
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err) {
      setVoicePreviewError(
        err instanceof Error ? err.message : "Gagal memutar contoh suara."
      );
    } finally {
      setPreviewingVoice(null);
    }
  };

  const handleWriteNarration = async () => {
    if (!state.topicOrScript.trim()) {
      setPlanError(
        state.tab === "topic"
          ? "Masukkan topik video terlebih dahulu."
          : "Tempel atau unggah naskah terlebih dahulu."
      );
      return;
    }

    setPlanError("");
    setPlanErrorDetail("");
    setPlanErrorAgentId(null);
    setFallbackModelNotice("");
    setSharedSyncedNotice("");
    setPlanning(true);

    try {
      const suggestedScenes = estimateSceneCountForDuration(state.durationSec);
      const sharedBible = useSharedBibleHint ? loadSharedStoryBible() : null;

      const plan = await runNarratedAgentsPlan({
        mode: state.tab,
        topicOrScript: state.topicOrScript,
        narrationStyle: state.narrationStyle,
        narrationToneHint: selectedNarrationTone.toneHint,
        styleName: selectedStyle.name,
        styleSentence: selectedStyle.styleSentence,
        durationSec: state.durationSec,
        suggestedScenes,
        orientation: state.orientation,
        language: state.language,
        visualDirection: state.visualDirection,
        sharedBible,
        onFallbackModelUsed: ({ modelUsed }) => {
          setFallbackModelNotice(`Memakai model cadangan: ${modelUsed}`);
        },
      });

      const scenes: NarratedScene[] = plan.scenes.map((sc, idx) => ({
        id: `sc_${crypto.randomUUID()}`,
        narration: sc.narration,
        imagePrompt: sc.imagePrompt,
        cameraAngle: sc.cameraAngle,
        cameraMotion: sc.cameraMotion,
        tempo: sc.tempo,
        transitionNote: sc.transitionNote,
        voiceDirection: sc.voiceDirection,
        estimatedSec: sc.estimatedSec,
        motion: pickRandomMotion(idx),
      }));

      if (!scenes.length) {
        throw new Error("AI tidak menghasilkan adegan. Coba perjelas topik Anda.");
      }

      setFinalVideoBlob(null);
      setQueueItems([]);
      setState((prev) => ({
        ...prev,
        step: 2,
        title: plan.title,
        location: plan.bible.location,
        lighting: plan.bible.lighting,
        characters: plan.bible.characters,
        criticReport: plan.criticReport,
        scenes,
        finalVideoAssetId: undefined,
      }));
    } catch (err) {
      setPlanError(
        err instanceof Error
          ? err.message
          : "Gagal menulis rencana narasi. Silakan coba lagi."
      );
      setPlanErrorDetail(getErrorDetail(err));
      setPlanErrorAgentId(isDeepInfraError(err) ? getErrorAgentId(err) ?? "penulis_cerita" : null);
    } finally {
      setPlanning(false);
    }
  };

  const activeBible: AgentStoryBible = {
    title: state.title || "Video Penjelas",
    location: state.location ?? "",
    lighting: state.lighting ?? "",
    characters: state.characters ?? [],
    sourceTool: "narrated-video",
    updatedAt: Date.now(),
  };

  const buildScenePromptBundle = (
    sc: NarratedScene,
    index: number,
    options?: { forceRebuild?: boolean }
  ) => {
    const tempo = sc.tempo ?? "sedang";
    const voiceDir =
      sc.voiceDirection ??
      VoiceDirectorAgent.normalizeDirection(undefined, tempo, { sceneIndex: index });
    const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(activeBible, [
      sc.imagePrompt,
      sc.narration,
    ]);
    return PromptEngineerAgent.buildBundle({
      mode: "image",
      subjectAndAction: sc.imagePrompt,
      compositionOrCamera:
        sc.cameraAngle || (index === 0 ? "Wide establishing shot" : "Medium shot"),
      cameraMotion: sc.cameraMotion,
      tempo,
      transitionNote: sc.transitionNote,
      styleSentence: selectedStyle.styleSentence,
      aspectRatio: state.orientation,
      visualDirection: state.visualDirection,
      bible: activeBible,
      projectLighting: state.lighting ?? "",
      focusCharacterNames: relevantChars,
      dialogueForVideo: sc.narration,
      voiceBaseHint: selectedVoicePreset.styleHint,
      voiceToneHint: selectedNarrationTone.toneHint,
      voiceDirection: voiceDir,
      language: state.language,
      customImagePrompt: options?.forceRebuild ? undefined : sc.customImagePrompt,
    });
  };

  const evaluateNarratedCritic = () =>
    QualityCriticAgent.evaluatePlan({
      items: state.scenes.map((sc, idx) => {
        const bundle = buildScenePromptBundle(sc, idx);
        const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(activeBible, [
          sc.imagePrompt,
          sc.narration,
        ]);
        return {
          label: `Adegan ${idx + 1}`,
          scenePrompt: sc.imagePrompt,
          imagePrompt: bundle.imagePrompt,
          styleSentence: selectedStyle.styleSentence,
          aspectRatio: state.orientation,
          ttsStylePrompt: bundle.ttsStylePrompt,
          narration: sc.narration,
          requireNarration: true,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(activeBible, relevantChars),
        };
      }),
      priorReport: state.criticReport,
    });

  const liveCriticReport = evaluateNarratedCritic();

  const updateScene = (id: string, patch: Partial<NarratedScene>) => {
    setState((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const moveScene = (index: number, delta: number) => {
    setState((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.scenes.length) return prev;
      const next = [...prev.scenes];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, scenes: next };
    });
  };

  const addSceneBelow = (index: number) => {
    setState((prev) => {
      const next = [...prev.scenes];
      next.splice(index + 1, 0, {
        id: `sc_${crypto.randomUUID()}`,
        narration: "",
        imagePrompt: "",
        cameraAngle: DirectorAgent.pickVariedCameraAngle({
          index: index + 1,
          prevAngle: prev.scenes[index]?.cameraAngle,
        }),
        cameraMotion: DirectorAgent.normalizeCameraMotion(undefined, "sedang"),
        tempo: "sedang",
        transitionNote: "",
        voiceDirection: VoiceDirectorAgent.normalizeDirection(undefined, "sedang", {
          sceneIndex: index + 1,
          prevEmotion: prev.scenes[index]?.voiceDirection?.emotion,
        }),
        estimatedSec: 5,
        motion: pickRandomMotion(index + 1),
      });
      return { ...prev, scenes: next };
    });
  };

  const deleteScene = (id: string) => {
    setState((prev) => ({
      ...prev,
      scenes: prev.scenes.filter((s) => s.id !== id),
    }));
  };

  const countNeededCalls = () => {
    let imgCount = 0;
    let ttsCount = 0;
    for (let i = 0; i < state.scenes.length; i++) {
      const sc = state.scenes[i];
      const fullPrompt = buildScenePromptBundle(sc, i).imagePrompt;
      if (!sc.imageAssetId || sc.renderedPrompt !== fullPrompt) {
        imgCount++;
      }
      if (
        !sc.audioAssetId ||
        sc.renderedNarration !== sc.narration.trim() ||
        sc.renderedVoice !== selectedVoicePreset.id
      ) {
        ttsCount++;
      }
    }
    return { imgCount, ttsCount, total: imgCount + ttsCount };
  };

  const handleRequestRender = async () => {
    const preCheck = evaluateNarratedCritic();
    if (countNeededCalls().imgCount > 0 && imageProviderStatus.missingDeepInfraKey) {
      setProductionError(DEEPINFRA_MISSING_KEY_MESSAGE);
      return;
    }
    if (!preCheck.passed) {
      setProductionError(
        preCheck.issues[0] ||
          "Rencana ditolak Kritikus. Lengkapi prompt adegan dan narasi sebelum render."
      );
      return;
    }
    const { imgCount, ttsCount } = countNeededCalls();
    const score = calculateCostScore({ image: imgCount, tts: ttsCount });
    const est: CostEstimate =
      imgCount + ttsCount === 0
        ? {
            totalCalls: 0,
            score: 0,
            label: "Rakit ulang video (0 panggilan AI · skor biaya 0)",
            detail: "Semua gambar dan suara sudah tersedia, hanya merakit video lokal.",
            requiresConfirmation: false,
          }
        : {
            ...estimateNarratedProductionCost(state.scenes.length, true),
            totalCalls: imgCount + ttsCount,
            score,
            label: `Render ${imgCount} gambar + ${ttsCount} suara (~${
              imgCount + ttsCount
            } panggilan · skor biaya ${formatCostScore(score)})`,
            requiresConfirmation: imgCount + ttsCount > 10,
          };

    const limitCheck = await checkSessionCostLimit(est.score);
    if (est.requiresConfirmation || limitCheck.exceeded) {
      setPendingEstimate(est);
      setPendingLimitCheck(limitCheck);
      setConfirmOpen(true);
    } else {
      executeProduction();
    }
  };

  const assembleTimelineFromState = async (
    scenesSnapshot: NarratedScene[],
    signal: AbortSignal
  ) => {
    setIsAssembling(true);
    setTabInterrupted(false);
    setRenderProgress({
      progress: 0,
      elapsedSec: 0,
      totalSec: 0,
      stage: "Menyiapkan aset video...",
    });

    try {
      const clips: TimelineClip[] = [];
      for (let i = 0; i < scenesSnapshot.length; i++) {
        const sc = scenesSnapshot[i];
        if (!sc.imageAssetId || !sc.audioAssetId) {
          throw new Error(`Aset adegan ${i + 1} belum lengkap.`);
        }
        const imgAsset = await getAsset(sc.imageAssetId);
        const audioAsset = await getAsset(sc.audioAssetId);
        if (!imgAsset?.blob || !audioAsset?.blob) {
          throw new Error(`Berkas gambar/suara adegan ${i + 1} tidak ditemukan di penyimpanan.`);
        }
        const audioDur = sc.actualAudioSec ?? sc.estimatedSec;
        clips.push({
          id: sc.id,
          kind: "image",
          blob: imgAsset.blob,
          durationSec: audioDur + 0.3,
          motion: sc.motion ?? pickRandomMotion(i),
          audioBlob: audioAsset.blob,
          audioDurationSec: audioDur,
          captionText: sc.narration,
        });
      }

      let backgroundMusic: { blob: Blob; volume: number } | undefined;
      if (state.musicPreset !== "none") {
        if (state.musicPreset === "custom" && state.bgMusicAssetId) {
          const bgAsset = await getAsset(state.bgMusicAssetId);
          if (bgAsset?.blob) {
            backgroundMusic = {
              blob: bgAsset.blob,
              volume: state.bgMusicVolume,
            };
          }
        } else if (state.musicPreset !== "custom") {
          const synthBlob = await synthesizeMusicPresetWav(state.musicPreset);
          if (synthBlob) {
            backgroundMusic = {
              blob: synthBlob,
              volume: state.bgMusicVolume,
            };
          }
        }
      }

      const output = await renderVideo(
        {
          clips,
          aspectRatio: state.orientation,
          crossfadeSec: 0.4,
          captionsEnabled: state.captionsEnabled,
          captionWordByWord: true,
          backgroundMusic,
        },
        (prog) => setRenderProgress(prog),
        signal
      );

      const videoAssetId = await saveAssetBlob(output.blob, "video");
      let autoSavedAssetId: string | undefined;
      try {
        await addToLibrary({
          title: state.title || "Narrated Video",
          tool: "narrated-video",
          kind: "video",
          assetId: videoAssetId,
          durationSec: output.durationSec,
          aspectRatio: state.orientation,
        });
        autoSavedAssetId = videoAssetId;
      } catch {
        // Auto-save failure should not block previewing rendered video
      }
      setFinalVideoBlob(output.blob);
      setTabInterrupted(Boolean(output.tabInterrupted));
      setState((prev) => ({
        ...prev,
        scenes: scenesSnapshot,
        finalVideoAssetId: videoAssetId,
        finalVideoExt: output.extension,
        finalVideoDurationSec: output.durationSec,
        savedVideoAssetId: autoSavedAssetId ?? prev.savedVideoAssetId,
      }));
    } finally {
      setIsAssembling(false);
    }
  };

  const executeProduction = async (onlyTaskIds?: Set<string>) => {
    setConfirmOpen(false);
    setProductionError("");
    const controller = new AbortController();
    abortRef.current = controller;
    setIsProducing(true);

    const updatedScenes = state.scenes.map((s) => ({ ...s }));
    const tasks: QueueTask<void>[] = [];

    for (let i = 0; i < updatedScenes.length; i++) {
      const sc = updatedScenes[i];
      const bundle = buildScenePromptBundle(sc, i, { forceRebuild: true });
      const fullPrompt = bundle.imagePrompt;

      const imgTaskId = `img:${sc.id}`;
      const needsImg =
        onlyTaskIds?.has(imgTaskId) ||
        !sc.imageAssetId ||
        sc.renderedPrompt !== fullPrompt;

      if (needsImg) {
        tasks.push({
          id: imgTaskId,
          label: `Gambar Adegan ${i + 1}`,
          taskKind: "image",
          noRetryOn429: true,
          run: async (sig) => {
            const { blob } = await generateImage({
              prompt: fullPrompt,
              aspectRatio: state.orientation,
              signal: sig,
            });
            const assetId = await saveAssetBlob(blob, "image");
            await addToLibrary({
              title: `${state.title.trim() || "Narrated Video"} — Adegan ${i + 1}`,
              tool: "narrated-video",
              kind: "image",
              assetId,
              aspectRatio: state.orientation,
            }).catch(() => {});
            sc.imageAssetId = assetId;
            sc.renderedPrompt = fullPrompt;
            setState((prev) => ({
              ...prev,
              scenes: prev.scenes.map((item) =>
                item.id === sc.id
                  ? { ...item, imageAssetId: assetId, renderedPrompt: fullPrompt }
                  : item
              ),
            }));
          },
        });
      }

      const ttsTaskId = `tts:${sc.id}`;
      const needsTts =
        onlyTaskIds?.has(ttsTaskId) ||
        !sc.audioAssetId ||
        sc.renderedNarration !== sc.narration.trim() ||
        sc.renderedVoice !== selectedVoicePreset.id;

      if (needsTts) {
        tasks.push({
          id: ttsTaskId,
          label: `Suara Narasi Adegan ${i + 1}`,
          taskKind: "tts",
          noRetryOn429: true,
          run: async (sig) => {
            const { wavBlob, durationSec } = await generateTts({
              text: sc.narration.trim(),
              voiceName: selectedVoicePreset.engineVoiceId,
              stylePrompt: bundle.ttsStylePrompt,
              signal: sig,
            });
            const assetId = await saveAssetBlob(wavBlob, "audio");
            await addToLibrary({
              title: `${state.title.trim() || "Narrated Video"} — Suara Adegan ${i + 1}`,
              tool: "narrated-video",
              kind: "audio",
              assetId,
              durationSec,
            }).catch(() => {});
            sc.audioAssetId = assetId;
            sc.actualAudioSec = durationSec;
            sc.renderedNarration = sc.narration.trim();
            sc.renderedVoice = selectedVoicePreset.id;
            setState((prev) => ({
              ...prev,
              scenes: prev.scenes.map((item) =>
                item.id === sc.id
                  ? {
                      ...item,
                      audioAssetId: assetId,
                      actualAudioSec: durationSec,
                      renderedNarration: sc.renderedNarration,
                      renderedVoice: selectedVoicePreset.id,
                    }
                  : item
              ),
            }));
          },
        });
      }
    }

    try {
      if (tasks.length > 0) {
        const res = await runQueue(tasks, {
          concurrency: 2,
          maxRetries: 3,
          stopOnQuota: true,
          signal: controller.signal,
          onStateChange: (items) => setQueueItems(items),
        });

        if (res.cancelled) {
          setProductionError("Proses dibatalkan oleh pengguna.");
          return;
        }
        if (res.quotaStopped) {
          setProductionError(
            res.quotaMessage || CostGuardAgent.friendlyQuotaStopMessage("image")
          );
          return;
        }
        if (res.errors.size > 0) {
          setProductionError(
            `${res.errors.size} item gagal diproses. Gunakan tombol "Coba lagi" untuk melanjutkan tanpa mengulang semua.`
          );
          return;
        }
      }

      await assembleTimelineFromState(updatedScenes, controller.signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setProductionError("Perakitan video dibatalkan.");
      } else {
        setProductionError(
          err instanceof Error ? err.message : "Gagal memproduksi video."
        );
      }
    } finally {
      setIsProducing(false);
    }
  };

  const handleRegenerateSingleImage = async (sceneId: string) => {
    const idx = state.scenes.findIndex((s) => s.id === sceneId);
    if (idx < 0) return;
    const sc = state.scenes[idx];
    const bundle = buildScenePromptBundle(sc, idx, { forceRebuild: true });
    const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(activeBible, [
      sc.imagePrompt,
      sc.narration,
    ]);
    const singleCheck = QualityCriticAgent.evaluatePlan({
      items: [
        {
          label: `Adegan ${idx + 1}`,
          scenePrompt: sc.imagePrompt,
          imagePrompt: bundle.imagePrompt,
          styleSentence: selectedStyle.styleSentence,
          aspectRatio: state.orientation,
          ttsStylePrompt: bundle.ttsStylePrompt,
          narration: sc.narration,
          requireNarration: true,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(activeBible, relevantChars),
        },
      ],
    });
    if (!singleCheck.passed) {
      setProductionError(singleCheck.issues[0] || singleCheck.summary);
      return;
    }
    const fullPrompt = bundle.imagePrompt;

    setRegeneratingSceneId(sceneId);
    setProductionError("");
    try {
      const { blob } = await generateImage({
        prompt: fullPrompt,
        aspectRatio: state.orientation,
      });
      const assetId = await saveAssetBlob(blob, "image");
      await addToLibrary({
        title: `${state.title.trim() || "Narrated Video"} — Adegan ${idx + 1}`,
        tool: "narrated-video",
        kind: "image",
        assetId,
        aspectRatio: state.orientation,
      }).catch(() => {});
      const nextScenes = state.scenes.map((item) =>
        item.id === sceneId
          ? { ...item, imageAssetId: assetId, renderedPrompt: fullPrompt }
          : item
      );
      setState((prev) => ({ ...prev, scenes: nextScenes }));

      // If all scenes already have audio & image, re-assemble automatically
      const allReady = nextScenes.every((s) => s.imageAssetId && s.audioAssetId);
      if (allReady) {
        const controller = new AbortController();
        abortRef.current = controller;
        await assembleTimelineFromState(nextScenes, controller.signal);
      }
    } catch (err) {
      if (CostGuardAgent.isQuotaExhaustedError(err)) {
        setProductionError(CostGuardAgent.friendlyQuotaStopMessage("image"));
      } else {
        setProductionError(
          err instanceof Error ? err.message : "Gagal membuat ulang gambar adegan."
        );
      }
    } finally {
      setRegeneratingSceneId(null);
    }
  };

  const handleRenderSingleAudio = async (sceneId: string) => {
    const idx = state.scenes.findIndex((s) => s.id === sceneId);
    if (idx < 0) return;
    const sc = state.scenes[idx];
    const narrationText = sc.narration.trim();
    if (!narrationText) {
      setProductionError(
        `Adegan ${idx + 1}: Teks narasi kosong — isi narasi sebelum render suara.`
      );
      return;
    }

    const bundle = buildScenePromptBundle(sc, idx);
    setRenderingAudioSceneId(sceneId);
    setProductionError("");
    try {
      const { wavBlob, durationSec } = await generateTts({
        text: narrationText,
        voiceName: selectedVoicePreset.engineVoiceId,
        stylePrompt: bundle.ttsStylePrompt,
      });
      const assetId = await saveAssetBlob(wavBlob, "audio");
      await addToLibrary({
        title: `${state.title.trim() || "Narrated Video"} — Suara Adegan ${idx + 1}`,
        tool: "narrated-video",
        kind: "audio",
        assetId,
        durationSec,
      }).catch(() => {});
      setState((prev) => ({
        ...prev,
        scenes: prev.scenes.map((item) =>
          item.id === sceneId
            ? {
                ...item,
                audioAssetId: assetId,
                actualAudioSec: durationSec,
                renderedNarration: narrationText,
                renderedVoice: selectedVoicePreset.id,
              }
            : item
        ),
      }));
    } catch (err) {
      if (CostGuardAgent.isQuotaExhaustedError(err)) {
        setProductionError(CostGuardAgent.friendlyQuotaStopMessage("tts"));
      } else {
        setProductionError(
          err instanceof Error ? err.message : "Gagal merender suara adegan."
        );
      }
    } finally {
      setRenderingAudioSceneId(null);
    }
  };

  const handleReassembleOnly = async () => {
    setProductionError("");
    const controller = new AbortController();
    abortRef.current = controller;
    setIsProducing(true);
    try {
      await assembleTimelineFromState(state.scenes, controller.signal);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setProductionError(
          err instanceof Error ? err.message : "Gagal merakit ulang video."
        );
      }
    } finally {
      setIsProducing(false);
    }
  };

  const handleSaveToLibrary = async (blob: Blob, ext: "mp4" | "webm") => {
    const assetId = state.finalVideoAssetId ?? (await saveAssetBlob(blob, "video"));
    await addToLibrary({
      title: state.title.trim() || "Narrated Video",
      tool: "narrated-video",
      kind: "video",
      assetId,
      durationSec: state.finalVideoDurationSec,
      aspectRatio: state.orientation,
    });
    setState((prev) => ({
      ...prev,
      finalVideoAssetId: assetId,
      finalVideoExt: ext,
      savedVideoAssetId: assetId,
    }));
  };

  const productionCostPreview = (() => {
    const { imgCount, ttsCount } = countNeededCalls();
    const total = imgCount + ttsCount;
    if (total === 0 && state.scenes.length > 0) {
      return "Rakit ulang video (0 panggilan AI · skor biaya 0)";
    }
    const score = calculateCostScore({ image: imgCount, tts: ttsCount });
    const diSuffix =
      imgCount > 0 && imageProviderStatus.isDeepInfra
        ? ` ${imageProviderStatus.costSuffix(imgCount)}`
        : "";
    return `Render ${imgCount} gambar + ${ttsCount} suara (~${total} panggilan · skor biaya ${formatCostScore(score)})${diSuffix}`;
  })();

  const allScenesReady =
    state.scenes.length > 0 &&
    state.scenes.every((s) => Boolean(s.imageAssetId && s.audioAssetId));

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      <StepHeader
        title="Narrated video"
        subtitle="Buat video penjelas multi-adegan dengan narasi suara AI, caption otomatis, dan musik latar."
        steps={[
          { number: 1, label: "Topic" },
          { number: 2, label: "Scenes" },
        ]}
        currentStep={state.step}
        maxReachableStep={state.scenes.length > 0 ? 2 : 1}
        onStepClick={(num) => setState((p) => ({ ...p, step: num as 1 | 2 }))}
        onBack={onBackToHub}
        backLabel="← Story Studio"
      />

      {state.step === 1 && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#11141B] border border-white/8 p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="inline-flex p-1 rounded-xl bg-[#090B0F] border border-white/8">
                <button
                  type="button"
                  onClick={() => setState((p) => ({ ...p, tab: "topic" }))}
                  className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    state.tab === "topic"
                      ? "bg-blue-600 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Topic
                </button>
                <button
                  type="button"
                  onClick={() => setState((p) => ({ ...p, tab: "script" }))}
                  className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    state.tab === "script"
                      ? "bg-blue-600 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Script
                </button>
              </div>

              <div className="flex flex-wrap items-start gap-2">
                <ScriptUploadButton
                  onExtracted={(text) => {
                    setUploadError("");
                    setPlanError("");
                    setState((prev) => ({
                      ...prev,
                      topicOrScript: text,
                      tab: "script",
                    }));
                  }}
                  onError={setUploadError}
                />
                {state.scenes.length > 0 && (
                  <button
                    type="button"
                    onClick={handleResetProject}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-200 hover:bg-white/6 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Proyek baru</span>
                  </button>
                )}
              </div>
            </div>

            {uploadError && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
                {uploadError}
              </p>
            )}

            {state.tab === "topic" && (
              <div className="space-y-2">
                <span className="block text-xs font-medium text-zinc-400">
                  Kategori ide
                </span>
                <div className="flex flex-wrap gap-2">
                  {NARRATION_STYLES.map((ns) => {
                    const active = state.narrationStyle === ns.id;
                    return (
                      <button
                        key={ns.id}
                        type="button"
                        onClick={() =>
                          setState((p) => ({ ...p, narrationStyle: ns.id }))
                        }
                        className={`px-3.5 py-1.5 rounded-lg text-sm font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                            : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                        }`}
                      >
                        {ns.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span>Contoh siap pakai:</span>
                  <button
                    type="button"
                    onClick={() =>
                      setState((p) => ({
                        ...p,
                        topicOrScript: selectedNarrationTone.sampleIdea,
                      }))
                    }
                    className="text-left text-blue-300 hover:text-blue-200 underline underline-offset-2"
                  >
                    &ldquo;{selectedNarrationTone.sampleIdea}&rdquo;
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                {state.tab === "topic"
                  ? "Ide atau topik video"
                  : "Naskah penuh (dinarasikan persis & diberi caption kata per kata)"}
              </label>
              <textarea
                rows={5}
                value={state.topicOrScript}
                onChange={(e) =>
                  setState((p) => ({ ...p, topicOrScript: e.target.value }))
                }
                placeholder={
                  state.tab === "topic"
                    ? "Video ini tentang apa? mis. Kenapa kita bermimpi?"
                    : "Tempel narasi penuh di sini. AI membagi menjadi adegan tanpa mengubah kata apa pun, lalu dinarasikan dan diberi caption kata per kata."
                }
                className="w-full rounded-xl bg-[#090B0F] border border-white/10 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 leading-relaxed"
              />
            </div>

            <StylePicker
              label="Style"
              options={NARRATED_STYLES}
              selectedId={state.styleId}
              onChange={(styleId) => setState((p) => ({ ...p, styleId }))}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
              {state.tab === "topic" && (
                <div className="lg:col-span-8">
                  <label className="block text-sm font-medium text-zinc-200 mb-2">
                    Length
                  </label>
                  <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                    {NARRATED_LENGTH_OPTIONS.map((d) => (
                      <button
                        key={d.val}
                        type="button"
                        onClick={() =>
                          setState((p) => ({ ...p, durationSec: d.val }))
                        }
                        className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          state.durationSec === d.val
                            ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                            : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className={state.tab === "topic" ? "lg:col-span-4" : "lg:col-span-6"}>
                <label className="block text-sm font-medium text-zinc-200 mb-2">
                  Format
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { val: "16:9", label: "16:9 (Default)" },
                      { val: "9:16", label: "9:16" },
                    ] as Array<{ val: OrientationOption; label: string }>
                  ).map((o) => (
                    <button
                      key={o.val}
                      type="button"
                      onClick={() =>
                        setState((p) => ({ ...p, orientation: o.val }))
                      }
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        state.orientation === o.val
                          ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                          : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Voice tier & presets, Music, Captions */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-white/8">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-zinc-200">
                    Voice
                  </span>
                  <div className="inline-flex p-0.5 rounded-lg bg-[#090B0F] border border-white/8">
                    {(
                      [
                        { id: "standard", label: "Standard" },
                        { id: "premium", label: "Premium" },
                      ] as Array<{ id: NarratedVoiceTier; label: string }>
                    ).map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        onClick={() => {
                          const firstInTier = NARRATED_VOICE_PRESETS.find(
                            (v) => v.tier === tier.id
                          );
                          setState((p) => ({
                            ...p,
                            voiceTier: tier.id,
                            voicePresetId:
                              firstInTier && selectedVoicePreset.tier !== tier.id
                                ? firstInTier.id
                                : p.voicePresetId,
                          }));
                        }}
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          state.voiceTier === tier.id
                            ? "bg-blue-600 text-white"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {tier.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  {NARRATED_VOICE_PRESETS.filter(
                    (v) => v.tier === state.voiceTier
                  ).map((voice) => {
                    const active = selectedVoicePreset.id === voice.id;
                    return (
                      <div
                        key={voice.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors ${
                          active
                            ? "bg-blue-600/15 border-blue-500/50"
                            : "bg-[#090B0F] border-white/8"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setState((p) => ({
                              ...p,
                              voiceTier: voice.tier,
                              voicePresetId: voice.id,
                            }))
                          }
                          className="text-left flex-1 min-w-0"
                        >
                          <div className="text-sm font-medium text-zinc-100">
                            {voice.name}
                          </div>
                          <div className="text-xs text-zinc-400 truncate">
                            {voice.description}
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={previewingVoice !== null}
                          onClick={() => handlePreviewVoice(voice.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                        >
                          {previewingVoice === voice.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                          <span>Contoh</span>
                        </button>
                      </div>
                    );
                  })}
                </div>

                <p className="text-[11px] text-zinc-400 bg-[#090B0F] border border-white/8 rounded-lg px-3 py-2 leading-relaxed">
                  Catatan jujur: Pilihan suara <strong>Standard</strong> dan{" "}
                  <strong>Premium</strong> saat ini memakai model TTS DeepInfra yang sama; setiap nama membedakan karakter vokal lewat kombinasi profil suara dasar dan arahan gaya baca, bukan mesin suara berbayar terpisah.
                </p>

                {voicePreviewError && (
                  <p className="text-xs text-rose-400">{voicePreviewError}</p>
                )}
              </div>

              <div className="space-y-4">
                {/* Music */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-zinc-200">
                      Music
                    </span>
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 border border-white/10 hover:bg-white/10 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                      <Music className="w-3.5 h-3.5" />
                      <span>
                        {state.musicPreset === "custom" && state.bgMusicName
                          ? `Kustom: ${state.bgMusicName}`
                          : "Unggah audio sendiri"}
                      </span>
                      <input
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={handleUploadMusic}
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    {NARRATED_MUSIC_PRESETS.map((preset) => {
                      const active = state.musicPreset === preset.id;
                      const isPlayingThis = previewingMusic === preset.id;
                      return (
                        <div
                          key={preset.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors ${
                            active
                              ? "bg-blue-600/15 border-blue-500/50"
                              : "bg-[#090B0F] border-white/8"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setState((p) => ({
                                ...p,
                                musicPreset: preset.id,
                                bgMusicEnabled: preset.id !== "none",
                              }))
                            }
                            className="text-left flex-1 min-w-0"
                          >
                            <div className="text-sm font-medium text-zinc-100">
                              {preset.name}
                            </div>
                            <div className="text-xs text-zinc-400 truncate">
                              {preset.description}
                            </div>
                          </button>
                          {preset.id !== "none" && (
                            <button
                              type="button"
                              onClick={() => handlePreviewMusic(preset.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 transition-colors whitespace-nowrap shrink-0"
                            >
                              <Play className="w-3 h-3" />
                              <span>{isPlayingThis ? "Stop" : "Dengar"}</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {state.musicPreset !== "none" && (
                    <div>
                      <div className="flex items-center justify-between text-xs text-zinc-400 mb-1">
                        <span>Volume musik latar</span>
                        <span className="font-mono tabular-nums">
                          {Math.round(state.bgMusicVolume * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={50}
                        value={Math.round(state.bgMusicVolume * 100)}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            bgMusicVolume: Number(e.target.value) / 100,
                          }))
                        }
                        className="w-full accent-blue-500"
                      />
                    </div>
                  )}
                </div>

                {/* Captions */}
                <div className="space-y-2 pt-2 border-t border-white/8">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="block text-sm font-medium text-zinc-200">
                        Captions
                      </span>
                      <span className="text-xs text-zinc-400">
                        Menampilkan caption kata per kata saat video dirakit.
                      </span>
                    </div>
                    <div className="inline-flex p-0.5 rounded-lg bg-[#090B0F] border border-white/8">
                      <button
                        type="button"
                        onClick={() =>
                          setState((p) => ({ ...p, captionsEnabled: true }))
                        }
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          state.captionsEnabled
                            ? "bg-blue-600 text-white"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        On
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setState((p) => ({ ...p, captionsEnabled: false }))
                        }
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          !state.captionsEnabled
                            ? "bg-blue-600 text-white"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        Off
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-white/8 pt-4">
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                className="inline-flex items-center gap-2 text-sm font-medium text-zinc-200 hover:text-white transition-colors"
              >
                {moreOpen ? (
                  <ChevronUp className="w-4 h-4 text-zinc-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-zinc-400" />
                )}
                <span>Lainnya (Language & Visual direction)</span>
              </button>

              {moreOpen && (
                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Language / Bahasa
                    </label>
                    <select
                      value={normalizeLanguageOption(state.language)}
                      onChange={(e) =>
                        setState((p) => ({ ...p, language: e.target.value }))
                      }
                      className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-blue-500"
                    >
                      {SUPPORTED_LANGUAGES.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Visual direction (opsional)
                    </label>
                    <input
                      type="text"
                      value={state.visualDirection ?? ""}
                      onChange={(e) =>
                        setState((p) => ({ ...p, visualDirection: e.target.value }))
                      }
                      placeholder="cahaya sore hangat, komposisi bersih, fokus objek"
                      className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <label className="md:col-span-2 inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useSharedBibleHint}
                      onChange={(e) => setUseSharedBibleHint(e.target.checked)}
                      className="rounded border-white/20 bg-[#090B0F] text-blue-600"
                    />
                    <span>
                      Ikuti Buku Karakter &amp; Lokasi Bersama lintas tab (Penjaga Konsistensi) jika tersedia
                    </span>
                  </label>
                </div>
              )}
            </div>

            {fallbackModelNotice && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200">
                {fallbackModelNotice}
              </div>
            )}

            {planError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm text-rose-300">{planError}</p>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={planning}
                      onClick={handleWriteNarration}
                      className="px-3 py-1 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {planning ? "Mencoba..." : "Coba lagi"}
                    </button>
                  </div>
                </div>
                {planErrorDetail && (
                  <details className="text-xs text-rose-200/80">
                    <summary className="cursor-pointer select-none">Detail teknis</summary>
                    <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                      {planErrorDetail}
                    </pre>
                  </details>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <p className="text-xs text-zinc-400">
                {(() => {
                  if (state.tab === "script") {
                    return "Langkah 1 memakai 1 panggilan teks (skor biaya 0,2) untuk memecah naskah menjadi adegan.";
                  }
                  const estScenes = estimateSceneCountForDuration(state.durationSec);
                  const stage2Score = calculateCostScore({
                    image: estScenes,
                    tts: estScenes,
                  });
                  return `Langkah 1 memakai 1 panggilan teks (skor biaya 0,2). Perkiraan tahap 2 (${state.durationSec} dtk ≈ ${estScenes} adegan): skor biaya ${formatCostScore(stage2Score)}.`;
                })()}
              </p>
              <button
                type="button"
                disabled={planning}
                onClick={handleWriteNarration}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {planning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>
                  {planning
                    ? "Menyusun narasi..."
                    : estimateTextPlanCost("Tulis narasi").label}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {state.step === 2 && (
        <div className="space-y-6">
          <div className="rounded-xl bg-[#11141B] border border-white/8 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1 min-w-[240px]">
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Judul proyek
              </label>
              <input
                type="text"
                value={state.title}
                onChange={(e) =>
                  setState((p) => ({ ...p, title: e.target.value }))
                }
                className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-sm font-medium text-zinc-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, step: 1 }))}
                className="px-3.5 py-2 rounded-lg text-sm font-medium bg-white/6 text-zinc-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                Ubah pengaturan
              </button>
              {allScenesReady && !isProducing && (
                <button
                  type="button"
                  onClick={handleReassembleOnly}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium bg-white/8 text-zinc-100 hover:bg-white/14 transition-colors whitespace-nowrap shrink-0"
                >
                  <Film className="w-4 h-4" />
                  <span>Rakit ulang video (0 panggilan AI)</span>
                </button>
              )}
              <button
                type="button"
                disabled={
                  isProducing ||
                  state.scenes.length === 0 ||
                  !liveCriticReport.passed ||
                  (countNeededCalls().imgCount > 0 && imageProviderStatus.missingDeepInfraKey)
                }
                onClick={handleRequestRender}
                title={
                  countNeededCalls().imgCount > 0 && imageProviderStatus.missingDeepInfraKey
                    ? DEEPINFRA_MISSING_KEY_MESSAGE
                    : !liveCriticReport.passed
                    ? liveCriticReport.issues[0] || "Perbaiki masalah Kritikus terlebih dahulu"
                    : undefined
                }
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                {isProducing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                <span>{isProducing ? "Memproduksi..." : productionCostPreview}</span>
              </button>
            </div>
          </div>

          <DeepInfraMissingKeyNotice
            missingKey={countNeededCalls().imgCount > 0 && imageProviderStatus.missingDeepInfraKey}
          />

          {!liveCriticReport.passed && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
              <strong className="text-rose-300">Ditahan Kritikus:</strong>{" "}
              {liveCriticReport.issues[0]}
            </div>
          )}

          <p className="text-xs text-zinc-400">
            Style: <span className="text-zinc-200 font-medium">{selectedStyle.name}</span> · Voice:{" "}
            <span className="text-zinc-200 font-medium">
              {selectedVoicePreset.name} ({selectedVoicePreset.tier})
            </span>{" "}
            · Music:{" "}
            <span className="text-zinc-200 font-medium">
              {state.musicPreset === "custom"
                ? state.bgMusicName || "Kustom"
                : NARRATED_MUSIC_PRESETS.find((m) => m.id === state.musicPreset)?.name ?? "Soft piano"}
            </span>{" "}
            · Captions:{" "}
            <span className="text-zinc-200 font-medium">
              {state.captionsEnabled ? "On (kata per kata)" : "Off"}
            </span>{" "}
            · Rasio: <span className="text-zinc-200 font-mono">{state.orientation}</span> ·{" "}
            <span className="text-amber-300 font-medium">Biarkan tab ini terlihat sampai render selesai.</span>
          </p>

          {(() => {
            const { imgCount, ttsCount } = countNeededCalls();
            void sharedBibleRev;
            const sharedBible = loadSharedStoryBible();
            return (
              <AgentPlanSummaryCard
                toolLabel="Narrated video"
                bible={activeBible}
                sharedBible={sharedBible}
                projectLighting={state.lighting ?? ""}
                criticReport={liveCriticReport}
                preGenCheck={{
                  passed: liveCriticReport.passed,
                  warnings: liveCriticReport.issues,
                  checkedItems: state.scenes.length,
                }}
                costSummary={CostGuardAgent.summarizePlanCost({
                  images: imgCount,
                  tts: ttsCount,
                })}
                sharedSyncedNotice={sharedSyncedNotice}
                onSyncSharedBible={() => {
                  saveSharedStoryBible(activeBible);
                  setSharedBibleRev((r) => r + 1);
                  setSharedSyncedNotice("Tersinkron ke Buku Bersama");
                  setTimeout(() => setSharedSyncedNotice(""), 2500);
                }}
              />
            );
          })()}

          {/* Buku Karakter & Lokasi (Penjaga Konsistensi Narrated video) */}
          <details className="rounded-xl bg-[#11141B] border border-white/8 p-4">
            <summary className="cursor-pointer text-sm font-semibold text-zinc-100 select-none">
              Buku Karakter &amp; Lokasi ({(state.characters ?? []).length} karakter) — Penjaga Konsistensi
            </summary>
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-zinc-400 mb-1">Lokasi utama</label>
                  <input
                    type="text"
                    value={state.location ?? ""}
                    onChange={(e) =>
                      setState((p) => ({ ...p, location: e.target.value }))
                    }
                    className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-zinc-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Pencahayaan &amp; suasana</label>
                  <input
                    type="text"
                    value={state.lighting ?? ""}
                    onChange={(e) =>
                      setState((p) => ({ ...p, lighting: e.target.value }))
                    }
                    className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-zinc-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(state.characters ?? []).map((ch) => (
                  <div
                    key={ch.id}
                    className="rounded-lg bg-[#090B0F] border border-white/8 p-3 space-y-2 text-xs"
                  >
                    <input
                      type="text"
                      value={ch.name}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          characters: (p.characters ?? []).map((item) =>
                            item.id === ch.id ? { ...item, name: e.target.value } : item
                          ),
                        }))
                      }
                      className="font-semibold text-zinc-100 bg-transparent border-b border-white/10 pb-0.5 w-full focus:outline-none focus:border-blue-500"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={ch.face}
                        placeholder="Wajah"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: (p.characters ?? []).map((item) =>
                              item.id === ch.id ? { ...item, face: e.target.value } : item
                            ),
                          }))
                        }
                        className="rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200"
                      />
                      <input
                        type="text"
                        value={ch.hair}
                        placeholder="Rambut"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: (p.characters ?? []).map((item) =>
                              item.id === ch.id ? { ...item, hair: e.target.value } : item
                            ),
                          }))
                        }
                        className="rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200"
                      />
                      <input
                        type="text"
                        value={ch.outfit}
                        placeholder="Pakaian"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: (p.characters ?? []).map((item) =>
                              item.id === ch.id ? { ...item, outfit: e.target.value } : item
                            ),
                          }))
                        }
                        className="rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200"
                      />
                      <input
                        type="text"
                        value={ch.signatureColors}
                        placeholder="Warna ciri"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: (p.characters ?? []).map((item) =>
                              item.id === ch.id
                                ? { ...item, signatureColors: e.target.value }
                                : item
                            ),
                          }))
                        }
                        className="rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </details>

          {fallbackModelNotice && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200">
              {fallbackModelNotice}
            </div>
          )}

          {queueItems.length > 0 && (
            <ProgressList
              title="Progres pembuatan gambar & suara"
              items={queueItems}
              running={isProducing}
              onCancel={() => abortRef.current?.abort()}
              onRetryItem={(taskId) => executeProduction(new Set([taskId]))}
              onRetryAllFailed={() => {
                const failedIds = new Set(
                  queueItems.filter((i) => i.status === "error").map((i) => i.id)
                );
                if (failedIds.size > 0) executeProduction(failedIds);
              }}
            />
          )}

          {isAssembling && renderProgress && (
            <div className="rounded-xl bg-[#11141B] border border-blue-500/30 p-4 space-y-2.5">
              {renderProgress.tabInterrupted && (
                <div className="rounded-lg bg-amber-500/15 border border-amber-500/35 px-3 py-2 text-xs font-medium text-amber-200">
                  Render sempat terhenti karena tab disembunyikan. Biarkan tab ini terlihat agar perakitan selesai mulus.
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
                  <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
                  <span>{renderProgress.stage}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono tabular-nums text-zinc-300">
                    {Math.round(renderProgress.progress * 100)}%
                    {renderProgress.totalSec > 0
                      ? ` · ${renderProgress.elapsedSec.toFixed(1)} / ${renderProgress.totalSec.toFixed(1)} dtk`
                      : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                  >
                    Batal
                  </button>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/8 overflow-hidden">
                <div
                  className="h-full bg-blue-500 transition-all duration-150"
                  style={{ width: `${Math.round(renderProgress.progress * 100)}%` }}
                />
              </div>
              <p className="text-xs text-zinc-400">
                Biarkan tab ini terlihat sampai render selesai (perakitan berjalan sekitar real-time di browser).
              </p>
            </div>
          )}

          {productionError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-rose-300">{productionError}</p>
              <div className="flex items-center gap-2">
                {!isProducing && (
                  <button
                    type="button"
                    onClick={handleRequestRender}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                  >
                    Coba lagi
                  </button>
                )}
              </div>
            </div>
          )}

          {finalVideoBlob && (
            <VideoResultPanel
              title={state.title}
              videoBlob={finalVideoBlob}
              extension={state.finalVideoExt ?? "webm"}
              durationSec={state.finalVideoDurationSec ?? 0}
              aspectRatio={state.orientation}
              tabInterrupted={tabInterrupted}
              alreadySaved={Boolean(
                state.finalVideoAssetId && state.savedVideoAssetId === state.finalVideoAssetId
              )}
              onSaveToLibrary={handleSaveToLibrary}
              onConvertedMp4={async (mp4Blob) => {
                const assetId = await saveAssetBlob(mp4Blob, "video");
                setFinalVideoBlob(mp4Blob);
                setState((prev) => ({
                  ...prev,
                  finalVideoAssetId: assetId,
                  finalVideoExt: "mp4",
                }));
              }}
              onSendToMediaStudio={
                onSendToMediaStudio
                  ? async () => {
                      const bridgeClips: BridgeMediaPayload["clips"] = [];
                      for (let i = 0; i < state.scenes.length; i++) {
                        const sc = state.scenes[i];
                        const dur = sc.actualAudioSec ? sc.actualAudioSec + 0.3 : sc.estimatedSec;
                        if (sc.imageAssetId) {
                          const imgAsset = await getAsset(sc.imageAssetId);
                          if (imgAsset?.blob) {
                            bridgeClips.push({
                              kind: "image",
                              blob: imgAsset.blob,
                              durationSec: dur,
                              name: `Adegan-${i + 1}.png`,
                              track: "VID",
                            });
                          }
                        }
                        if (sc.audioAssetId) {
                          const audAsset = await getAsset(sc.audioAssetId);
                          if (audAsset?.blob) {
                            bridgeClips.push({
                              kind: "audio",
                              blob: audAsset.blob,
                              durationSec: sc.actualAudioSec || dur,
                              name: `VO-Adegan-${i + 1}.wav`,
                              track: "VOI",
                            });
                          }
                        }
                      }
                      if (state.musicPreset === "custom" && state.bgMusicAssetId) {
                        const bgAsset = await getAsset(state.bgMusicAssetId);
                        if (bgAsset?.blob) {
                          bridgeClips.push({
                            kind: "audio",
                            blob: bgAsset.blob,
                            durationSec: state.finalVideoDurationSec || 10,
                            name: state.bgMusicName || "Musik-Latar.mp3",
                            track: "MUS",
                          });
                        }
                      } else if (state.musicPreset !== "none" && state.musicPreset !== "custom") {
                        const synthBlob = await synthesizeMusicPresetWav(state.musicPreset);
                        if (synthBlob) {
                          bridgeClips.push({
                            kind: "audio",
                            blob: synthBlob,
                            durationSec: state.finalVideoDurationSec || 10,
                            name: `Musik-${state.musicPreset}.wav`,
                            track: "MUS",
                          });
                        }
                      }
                      if (bridgeClips.length === 0 && finalVideoBlob) {
                        bridgeClips.push({
                          kind: "video",
                          blob: finalVideoBlob,
                          durationSec: state.finalVideoDurationSec || 10,
                          name: `${state.title || "Narrated"}.${state.finalVideoExt ?? "webm"}`,
                          track: "VID",
                        });
                      }
                      await onSendToMediaStudio({
                        title: state.title || "Narrated Video",
                        aspectRatio: state.orientation,
                        transcriptionLanguage: normalizeLanguageOption(state.language),
                        clips: bridgeClips,
                      });
                    }
                  : undefined
              }
            />
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-100">
                Daftar adegan ({state.scenes.length})
              </h2>
              <button
                type="button"
                onClick={() => addSceneBelow(state.scenes.length - 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah adegan</span>
              </button>
            </div>

            {state.scenes.map((scene, index) => {
              const bundle = buildScenePromptBundle(scene, index);
              const sceneIssue = liveCriticReport.issues.find((msg) =>
                msg.startsWith(`Adegan ${index + 1}:`)
              );
              return (
                <SceneCard
                  key={scene.id}
                  index={index}
                  total={state.scenes.length}
                  narration={scene.narration}
                  imagePrompt={scene.imagePrompt}
                  cameraAngle={scene.cameraAngle}
                  cameraMotion={scene.cameraMotion}
                  tempo={scene.tempo}
                  transitionNote={scene.transitionNote}
                  voiceDirection={
                    scene.voiceDirection ??
                    VoiceDirectorAgent.normalizeDirection(undefined, scene.tempo ?? "sedang", {
                      sceneIndex: index,
                    })
                  }
                  assembledPrompt={bundle.imagePrompt}
                  customPrompt={scene.customImagePrompt}
                  videoPrompt={bundle.videoPrompt}
                  ttsStylePrompt={bundle.ttsStylePrompt}
                  consistencyInjected={bundle.consistencyInjected}
                  durationSec={
                    scene.actualAudioSec
                      ? scene.actualAudioSec + 0.3
                      : scene.estimatedSec
                  }
                  imageAssetId={scene.imageAssetId}
                  audioAssetId={scene.audioAssetId}
                  narrationReadOnly={state.tab === "script"}
                  criticError={sceneIssue}
                  isRegeneratingImage={regeneratingSceneId === scene.id}
                  isRenderingAudio={renderingAudioSceneId === scene.id || isProducing}
                  onChangeNarration={(val) =>
                    updateScene(scene.id, { narration: val })
                  }
                  onChangePrompt={(val) =>
                    updateScene(scene.id, { imagePrompt: val })
                  }
                  onChangeCustomPrompt={(val) =>
                    updateScene(scene.id, { customImagePrompt: val })
                  }
                  onChangeDirector={(patch) => updateScene(scene.id, patch)}
                  onChangeVoiceDirection={(dir) =>
                    updateScene(scene.id, { voiceDirection: dir })
                  }
                  onMoveUp={() => moveScene(index, -1)}
                  onMoveDown={() => moveScene(index, 1)}
                  onAddBelow={() => addSceneBelow(index)}
                  onDelete={() => deleteScene(scene.id)}
                  onRegenerateImage={
                    scene.imageAssetId
                      ? () => handleRegenerateSingleImage(scene.id)
                      : undefined
                  }
                  onRenderAudioOnly={() => handleRenderSingleAudio(scene.id)}
                />
              );
            })}
          </div>
        </div>
      )}

      <ConfirmCost
        open={confirmOpen}
        estimate={pendingEstimate}
        limitCheck={pendingLimitCheck}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => executeProduction()}
      />
    </div>
  );
}
