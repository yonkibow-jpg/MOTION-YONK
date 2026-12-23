import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Lock,
  Maximize2,
  Music,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { StepHeader } from "../components/shared/StepHeader";
import { ScriptUploadButton } from "../components/shared/ScriptUploadButton";
import { StylePicker } from "../components/shared/StylePicker";
import { ProgressList } from "../components/shared/ProgressList";
import { ConfirmCost } from "../components/shared/ConfirmCost";
import { BlobAudio, BlobImage } from "../components/shared/BlobMedia";
import { VideoResultPanel } from "../components/shared/VideoResultPanel";
import {
  AgentPlanSummaryCard,
  PromptPreviewPanel,
} from "../components/shared/AgentInspector";
import {
  DEFAULT_STORYBOARD_FORMAT,
  normalizeStoryboardFormat,
  normalizeStoryboardPresetId,
  normalizeStoryboardStyleId,
  STORYBOARD_FORMATS,
  STORYBOARD_PRESETS,
  STORYBOARD_STYLES,
  type StoryboardFormat,
} from "../config/styles";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguageOption,
  SUPPORTED_LANGUAGES,
} from "../config/languages";
import {
  DEFAULT_TARGET_VIDEO_MODEL,
  getTargetVideoModelSpec,
  HONEST_VIDEO_COST_NOTE,
  normalizeTargetVideoModel,
  TARGET_VIDEO_MODELS,
  TargetVideoModelId,
} from "../config/videoModels";
import {
  AI_VIDEO_DISABLED_MESSAGE,
  AI_VIDEO_ENABLED,
  AiApiError,
  generateImage,
  generateTts,
  generateVideoFromImage,
  getErrorAgentId,
  getErrorDetail,
  isDeepInfraError,
  ReferenceImageInput,
} from "../lib/ai";
import { AgentId } from "../config/agentModels";
import {
  DEEPINFRA_MISSING_KEY_MESSAGE,
  formatDeepInfraEstimateUsd,
} from "../config/deepinfra";
import { useImageProviderStatus } from "../lib/imageProvider";
import { DeepInfraMissingKeyNotice } from "../components/shared/DeepInfraFallbackBanner";
import { resolveNarratedVoicePreset } from "../config/models";
import {
  AgentCriticReport,
  AgentStoryBible,
  AgentTempo,
  AgentVoiceDirection,
  ConsistencyGuardAgent,
  CostGuardAgent,
  DEFAULT_FRAME_DURATION,
  detectSceneLocationFromText,
  DirectorAgent,
  PromptEngineerAgent,
  QualityCriticAgent,
  loadSharedStoryBible,
  pickExpectedCharacterTraits,
  resolveEffectiveStyleSentence,
  runStoryboardAgentsPlan,
  saveSharedStoryBible,
  shouldAllowPhotorealistic,
  VoiceDirectorAgent,
} from "../lib/agents";
import { pickFrameReferenceCharacters } from "../lib/agents/frameReferences";
import {
  checkSessionCostLimit,
  CostEstimate,
  estimateStoryboardFramesCost,
  estimateStoryboardVideoCost,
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

type StoryTab = "auto" | "manual";
type AspectFormat = StoryboardFormat;
type VideoMode = "motion" | "ai";

function resizeManualScenes(existing: string[], count: number): string[] {
  const safeCount = Math.min(8, Math.max(1, count));
  return Array.from({ length: safeCount }, (_, i) => existing[i] ?? "");
}

interface CharacterEntry {
  id: string;
  name: string;
  face: string;
  hair: string;
  age: string;
  outfit: string;
  signatureColors: string;
  sheetAssetId?: string;
}

async function appendSilenceToWavBlob(
  wavBlob: Blob,
  pauseSec: number
): Promise<{ wavBlob: Blob; durationSec: number }> {
  const safePause = Number.isFinite(pauseSec) ? Math.min(2, Math.max(0, pauseSec)) : 0;
  const buf = await wavBlob.arrayBuffer();
  if (buf.byteLength <= 44 || safePause <= 0) {
    const view = buf.byteLength >= 44 ? new DataView(buf) : null;
    const byteRate = view ? view.getUint32(28, true) || 48000 : 48000;
    const dataSize = view ? view.getUint32(40, true) : Math.max(0, buf.byteLength - 44);
    return { wavBlob, durationSec: Number((dataSize / byteRate).toFixed(2)) };
  }
  const view = new DataView(buf);
  const sampleRate = view.getUint32(24, true) || 24000;
  const channels = view.getUint16(22, true) || 1;
  const bitsPerSample = view.getUint16(34, true) || 16;
  const bytesPerSample = Math.max(1, bitsPerSample / 8);
  const byteRate = sampleRate * channels * bytesPerSample;
  const origDataSize = view.getUint32(40, true);
  const silenceBytes = Math.round(sampleRate * safePause) * channels * bytesPerSample;
  const nextDataSize = origDataSize + silenceBytes;
  const out = new Uint8Array(44 + nextDataSize);
  out.set(new Uint8Array(buf, 0, Math.min(44 + origDataSize, buf.byteLength)), 0);
  const outView = new DataView(out.buffer);
  outView.setUint32(4, 36 + nextDataSize, true);
  outView.setUint32(40, nextDataSize, true);
  return {
    wavBlob: new Blob([out], { type: "audio/wav" }),
    durationSec: Number((nextDataSize / byteRate).toFixed(2)),
  };
}

interface StoryFrame {
  id: string;
  prompt: string;
  engineeredPrompt?: string;
  engineeredForScenePrompt?: string;
  finalPrompt?: string;
  narration?: string;
  location?: string;
  cameraAngle: string;
  cameraMotion?: string;
  tempo?: AgentTempo;
  continuityNote: string;
  voiceDirection?: AgentVoiceDirection;
  durationSec: number;
  customImagePrompt?: string;
  imageAssetId?: string;
  aiVideoAssetId?: string;
  audioAssetId?: string;
  actualAudioSec?: number;
  renderedNarration?: string;
  voiceApplied?: boolean;
  stylePromptApplied?: boolean;
  renderedVoiceName?: string;
  renderedStylePrompt?: string;
}

interface UserReference {
  id: string;
  name: string;
  assetId: string;
}

interface StoryboardProjectState {
  id: string;
  step: 1 | 2 | 3;
  tab: StoryTab;
  storyDescription: string;
  manualScenes: string[];
  userReferences: UserReference[];
  styleId: string;
  presetId: string;
  format: AspectFormat;
  frameCount: number;
  defaultFrameDurationSec: number;
  language: string;
  visualDirection?: string;
  useSharedBible?: boolean;
  title: string;
  location: string;
  lighting: string;
  characters: CharacterEntry[];
  frames: StoryFrame[];
  criticReport?: AgentCriticReport | null;
  lastPlanTextCalls?: number;
  videoMode: VideoMode;
  targetVideoModel: TargetVideoModelId;
  aiClipDurationSec: number;
  bgMusicAssetId?: string;
  bgMusicName?: string;
  bgMusicVolume: number;
  finalVideoAssetId?: string;
  finalVideoExt?: "mp4" | "webm";
  finalVideoDurationSec?: number;
  savedVideoAssetId?: string;
}

function createDefaultStoryboard(): StoryboardProjectState {
  return {
    id: `sb_${crypto.randomUUID()}`,
    step: 1,
    tab: "auto",
    storyDescription: "",
    manualScenes: ["", "", "", "", "", ""],
    userReferences: [],
    styleId: STORYBOARD_STYLES[0].id,
    presetId: STORYBOARD_PRESETS[0].id,
    format: DEFAULT_STORYBOARD_FORMAT,
    frameCount: 6,
    defaultFrameDurationSec: DEFAULT_FRAME_DURATION,
    language: DEFAULT_LANGUAGE,
    visualDirection: "",
    useSharedBible: true,
    title: "Storyboard Baru",
    location: "",
    lighting: "",
    characters: [],
    frames: [],
    criticReport: null,
    videoMode: "motion",
    targetVideoModel: DEFAULT_TARGET_VIDEO_MODEL,
    aiClipDurationSec: DEFAULT_FRAME_DURATION,
    bgMusicVolume: 0.2,
  };
}

interface StoryboardPageProps {
  onBackToHub?: () => void;
  onSendToMediaStudio?: (payload: BridgeMediaPayload) => Promise<void>;
}

export function StoryboardPage({
  onBackToHub,
  onSendToMediaStudio,
}: StoryboardPageProps) {
  const imageProviderStatus = useImageProviderStatus();
  const [state, setState] = useState<StoryboardProjectState>(createDefaultStoryboard);
  const [hydrated, setHydrated] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [referenceError, setReferenceError] = useState("");

  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState("");
  const [planErrorDetail, setPlanErrorDetail] = useState("");
  const [planErrorAgentId, setPlanErrorAgentId] = useState<AgentId | null>(null);
  const [fallbackModelNotice, setFallbackModelNotice] = useState("");

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<CostEstimate | null>(null);
  const [pendingLimitCheck, setPendingLimitCheck] = useState<SessionCostLimitCheck | null>(null);
  const [pendingAction, setPendingAction] = useState<"frames" | "video" | null>(null);
  const [pendingFramesOnlyMissing, setPendingFramesOnlyMissing] = useState(true);

  const [queueItems, setQueueItems] = useState<QueueItemState[]>([]);
  const [isGeneratingFrames, setIsGeneratingFrames] = useState(false);
  const [frameError, setFrameError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const [regeneratingCharId, setRegeneratingCharId] = useState<string | null>(null);
  const [regeneratingFrameId, setRegeneratingFrameId] = useState<string | null>(null);
  const [rewritingFrameId, setRewritingFrameId] = useState<string | null>(null);
  const [framePromptErrors, setFramePromptErrors] = useState<Record<string, string>>({});
  const [renderingAudioFrameId, setRenderingAudioFrameId] = useState<string | null>(null);
  const [frameAudioErrors, setFrameAudioErrors] = useState<Record<string, string>>({});
  const [lightboxFrame, setLightboxFrame] = useState<{
    index: number;
    assetId: string;
    prompt: string;
  } | null>(null);
  const [zipping, setZipping] = useState(false);

  const [videoQueueItems, setVideoQueueItems] = useState<QueueItemState[]>([]);
  const [isBuildingVideo, setIsBuildingVideo] = useState(false);
  const [videoError, setVideoError] = useState("");
  const [aiVideoUnavailableMsg, setAiVideoUnavailableMsg] = useState("");
  const [renderProgress, setRenderProgress] = useState<RenderProgress | null>(null);
  const [finalVideoBlob, setFinalVideoBlob] = useState<Blob | null>(null);
  const [tabInterrupted, setTabInterrupted] = useState(false);
  const [sharedSyncedNotice, setSharedSyncedNotice] = useState("");
  const [sharedBibleRev, setSharedBibleRev] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      const saved = await getLatestProjectByTool<StoryboardProjectState>("storyboard");
      if (!active) return;
      if (saved?.data) {
        const clampedFrameCount = Math.min(8, Math.max(1, Number(saved.data.frameCount) || 6));
        const validFmt: AspectFormat = normalizeStoryboardFormat(saved.data.format);
        const loadedChars: CharacterEntry[] = Array.isArray(saved.data.characters)
          ? saved.data.characters
          : [];
        const loadedBible: AgentStoryBible = {
          title: (saved.data.title || "Storyboard").trim(),
          location: (saved.data.location || "").trim(),
          lighting: (saved.data.lighting || "").trim(),
          characters: loadedChars.map((c) => ({
            id: c.id,
            name: c.name,
            face: c.face,
            hair: c.hair,
            age: c.age,
            outfit: c.outfit,
            signatureColors: c.signatureColors,
          })),
          sourceTool: "storyboard",
          updatedAt: Date.now(),
        };
        const loadedStyle =
          STORYBOARD_STYLES.find((s) => s.id === normalizeStoryboardStyleId(saved.data.styleId)) ??
          STORYBOARD_STYLES[0];
        const loadedFrames: StoryFrame[] = (Array.isArray(saved.data.frames) ? saved.data.frames : []).map(
          (fr) => {
            if (!fr.customImagePrompt) return fr;
            const rel = ConsistencyGuardAgent.detectRelevantCharacters(loadedBible, [
              fr.prompt,
              fr.narration,
            ]);
            const check = QualityCriticAgent.evaluatePlan({
              items: [
                {
                  label: "Frame",
                  scenePrompt: fr.prompt,
                  imagePrompt: fr.customImagePrompt,
                  styleSentence: loadedStyle.styleSentence,
                  aspectRatio: validFmt,
                  durationSec: fr.durationSec,
                  expectedCharacterNames: rel,
                  expectedCharacterTraits: pickExpectedCharacterTraits(loadedBible, rel),
                },
              ],
            });
            // Jika prompt tersimpan lama sudah basi (hilang nama/ciri/warna karakter), bersihkan agar otomatis dibangun ulang dari adegan + buku karakter terkini
            return check.passed ? fr : { ...fr, customImagePrompt: undefined };
          }
        );
        const rawDefaultDur = Number(saved.data.defaultFrameDurationSec);
        const validDefaultDur = Number.isFinite(rawDefaultDur)
          ? Math.min(8, Math.max(5, rawDefaultDur))
          : DEFAULT_FRAME_DURATION;
        setState({
          ...saved.data,
          frames: loadedFrames,
          step: !AI_VIDEO_ENABLED && saved.data.step === 3 ? 2 : saved.data.step,
          videoMode:
            !AI_VIDEO_ENABLED && saved.data.videoMode === "ai"
              ? "motion"
              : saved.data.videoMode,
          format: validFmt,
          styleId: normalizeStoryboardStyleId(saved.data.styleId),
          presetId: normalizeStoryboardPresetId(saved.data.presetId),
          frameCount: clampedFrameCount,
          defaultFrameDurationSec: validDefaultDur,
          manualScenes: resizeManualScenes(
            Array.isArray(saved.data.manualScenes) ? saved.data.manualScenes : [],
            clampedFrameCount
          ),
          userReferences: Array.isArray(saved.data.userReferences)
            ? saved.data.userReferences.slice(0, 4)
            : [],
          language: normalizeLanguageOption(saved.data.language),
          visualDirection: saved.data.visualDirection ?? "",
          useSharedBible: saved.data.useSharedBible ?? true,
          targetVideoModel: normalizeTargetVideoModel(saved.data.targetVideoModel),
          criticReport: saved.data.criticReport ?? null,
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
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => {
      saveProject({
        id: state.id,
        tool: "storyboard",
        title: state.title || "Storyboard",
        updatedAt: Date.now(),
        data: state,
      }).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [state, hydrated]);

  const selectedStyle =
    STORYBOARD_STYLES.find((s) => s.id === state.styleId) ?? STORYBOARD_STYLES[0];
  const selectedPreset =
    STORYBOARD_PRESETS.find((p) => p.id === state.presetId) ?? STORYBOARD_PRESETS[0];
  const selectedVideoModelSpec = getTargetVideoModelSpec(state.targetVideoModel);

  const handleResetProject = async () => {
    abortRef.current?.abort();
    const fresh = createDefaultStoryboard();
    setFinalVideoBlob(null);
    setQueueItems([]);
    setVideoQueueItems([]);
    setFrameError("");
    setVideoError("");
    setAiVideoUnavailableMsg("");
    setPlanError("");
    setPlanErrorDetail("");
    setPlanErrorAgentId(null);
    setUploadError("");
    setReferenceError("");
    setFallbackModelNotice("");
    setFramePromptErrors({});
    setFrameAudioErrors({});
    setRenderProgress(null);
    setState(fresh);
    await saveProject({
      id: fresh.id,
      tool: "storyboard",
      title: fresh.title,
      updatedAt: Date.now(),
      data: fresh,
    }).catch(() => {});
  };

  const handleAddReferences = async (e: ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.currentTarget;
    const files = Array.from(inputEl.files ?? []);
    if (!files.length) return;
    const slotsLeft = Math.max(0, 4 - state.userReferences.length);
    if (slotsLeft <= 0) {
      setReferenceError(
        "Maksimal 4 gambar referensi — hapus salah satu dulu untuk menambah yang baru."
      );
      inputEl.value = "";
      return;
    }
    const chosen = files.slice(0, slotsLeft);
    const newRefs: UserReference[] = [];
    for (const file of chosen) {
      const assetId = await saveAssetBlob(file, "image");
      newRefs.push({
        id: `ref_${crypto.randomUUID()}`,
        name: file.name,
        assetId,
      });
    }
    setState((p) => ({
      ...p,
      userReferences: [...p.userReferences, ...newRefs].slice(0, 4),
    }));
    if (files.length > slotsLeft) {
      setReferenceError(
        `Maksimal 4 gambar referensi — hanya ${slotsLeft} gambar pertama yang ditambahkan. Hapus salah satu dulu untuk menambah yang baru.`
      );
    } else {
      setReferenceError("");
    }
    inputEl.value = "";
  };

  const handleRemoveReference = (id: string) => {
    setReferenceError("");
    setState((p) => ({
      ...p,
      userReferences: p.userReferences.filter((r) => r.id !== id),
    }));
  };

  const handlePlanFrames = async () => {
    const activeManualScenes = resizeManualScenes(state.manualScenes, state.frameCount);
    if (state.tab === "auto" && !state.storyDescription.trim()) {
      setPlanError("Ceritakan kisah, suasana, dan aksinya terlebih dahulu.");
      return;
    }
    if (
      state.tab === "manual" &&
      activeManualScenes.every((s) => !s.trim())
    ) {
      setPlanError("Isi setidaknya satu kolom adegan manual.");
      return;
    }

    setPlanError("");
    setPlanErrorDetail("");
    setPlanErrorAgentId(null);
    setFallbackModelNotice("");
    setSharedSyncedNotice("");
    setFramePromptErrors({});
    setPlanning(true);

    try {
      const sharedBible =
        state.useSharedBible !== false ? loadSharedStoryBible() : null;
      const plan = await runStoryboardAgentsPlan({
        tab: state.tab,
        storyDescription: state.storyDescription,
        manualScenes: activeManualScenes,
        frameCount: state.frameCount,
        defaultDurationSec: state.defaultFrameDurationSec,
        styleName: selectedStyle.name,
        styleSentence: selectedStyle.styleSentence,
        presetName: selectedPreset.name,
        presetDescription: selectedPreset.description,
        presetRule: selectedPreset.promptRule,
        format: state.format,
        language: normalizeLanguageOption(state.language),
        visualDirection: state.visualDirection,
        sharedBible,
        onFallbackModelUsed: ({ modelUsed }) => {
          setFallbackModelNotice(`Memakai model cadangan: ${modelUsed}`);
        },
      });

      const characters: CharacterEntry[] = plan.bible.characters.map((c) => ({
        id: c.id || `ch_${crypto.randomUUID()}`,
        name: c.name,
        face: c.face,
        hair: c.hair,
        age: c.age,
        outfit: c.outfit,
        signatureColors: c.signatureColors,
      }));

      const frames: StoryFrame[] = plan.frames.map((f) => ({
        id: `fr_${crypto.randomUUID()}`,
        prompt: f.prompt,
        engineeredPrompt: f.engineeredPrompt,
        engineeredForScenePrompt: f.engineeredForScenePrompt,
        finalPrompt: f.finalPrompt,
        narration: f.narration ?? "",
        location: f.location,
        cameraAngle: f.cameraAngle,
        cameraMotion: f.cameraMotion,
        tempo: f.tempo,
        continuityNote: f.continuityNote,
        voiceDirection: f.voiceDirection,
        durationSec: f.durationSec,
      }));

      if (!frames.length) {
        throw new Error("AI tidak menghasilkan daftar frame. Coba jelaskan cerita lebih detail.");
      }

      setFinalVideoBlob(null);
      setQueueItems([]);
      setVideoQueueItems([]);
      setState((prev) => ({
        ...prev,
        step: 2,
        title: plan.title || "Storyboard",
        location: plan.bible.location || "",
        lighting: plan.bible.lighting || "",
        characters,
        frames,
        criticReport: plan.criticReport,
        lastPlanTextCalls: plan.textCallsUsed,
        finalVideoAssetId: undefined,
      }));
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : "Gagal merencanakan storyboard."
      );
      setPlanErrorDetail(getErrorDetail(err));
      setPlanErrorAgentId(isDeepInfraError(err) ? getErrorAgentId(err) ?? "penulis_cerita" : null);
    } finally {
      setPlanning(false);
    }
  };

  const buildStoryBibleFromState = (chars: CharacterEntry[] = state.characters): AgentStoryBible => ({
    title: state.title.trim() || "Storyboard",
    location: state.location.trim(),
    lighting: state.lighting.trim(),
    characters: chars.map((c) => ({
      id: c.id,
      name: c.name,
      face: c.face,
      hair: c.hair,
      age: c.age,
      outfit: c.outfit,
      signatureColors: c.signatureColors,
    })),
    sourceTool: "storyboard",
    updatedAt: Date.now(),
  });

  const buildFramePromptBundle = (
    frame: StoryFrame,
    frameIndex: number,
    chars: CharacterEntry[] = state.characters,
    options?: { forceRebuild?: boolean }
  ) => {
    const bible = buildStoryBibleFromState(chars);
    const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
      frame.prompt,
      frame.narration,
    ]);
    const hasFreshEngineeredPrompt =
      Boolean(frame.engineeredPrompt?.trim()) &&
      (frame.engineeredForScenePrompt === undefined ||
        frame.engineeredForScenePrompt.trim() === frame.prompt.trim());
    const extraParts: string[] = [];
    // Jika belum ada prompt detail dari Prompt Engineer AI, sertakan arahan preset ringkas sebagai cadangan.
    if (!hasFreshEngineeredPrompt) {
      extraParts.push(
        `Preset direction (${selectedPreset.name}): ${selectedPreset.promptRule.replace(/[.]+$/, "")}.`
      );
    }
    if (state.userReferences.length > 0) {
      extraParts.push(
        `Match visual identity and props from the ${state.userReferences.length} attached user reference image(s).`
      );
    }
    if (frame.continuityNote?.trim()) {
      extraParts.push(`Transition: ${frame.continuityNote.trim().replace(/[.]+$/, "")}.`);
    }
    const resolvedVoiceDir =
      frame.voiceDirection ??
      VoiceDirectorAgent.normalizeDirection(undefined, frame.tempo ?? "sedang", {
        sceneIndex: frameIndex,
        text: frame.narration || frame.prompt,
      });
    return PromptEngineerAgent.buildBundle({
      mode: "image",
      subjectAndAction: frame.prompt,
      engineeredImagePrompt: hasFreshEngineeredPrompt ? frame.engineeredPrompt : undefined,
      compositionOrCamera: frame.cameraAngle,
      cameraMotion: frame.cameraMotion,
      tempo: frame.tempo ?? "sedang",
      transitionNote: frame.continuityNote,
      styleName: selectedStyle.name,
      styleSentence: selectedStyle.styleSentence,
      aspectRatio: state.format,
      visualDirection: state.visualDirection,
      bible,
      projectLighting: state.lighting,
      focusCharacterNames: relevantChars,
      focusLocationName: frame.location?.trim() || undefined,
      voiceDirection: resolvedVoiceDir,
      language: normalizeLanguageOption(state.language),
      durationSec: frame.durationSec,
      extraRules: extraParts.join(" "),
      customImagePrompt: options?.forceRebuild ? undefined : frame.customImagePrompt,
      targetVideoModel: selectedVideoModelSpec.id,
    });
  };

  const evaluateStoryboardCritic = (options?: { forceRebuild?: boolean }) => {
    const bible = buildStoryBibleFromState();
    return QualityCriticAgent.evaluatePlan({
      items: state.frames.map((fr, idx) => {
        const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
          fr.prompt,
          fr.narration,
        ]);
        const bundle = buildFramePromptBundle(fr, idx, state.characters, options);
        return {
          label: `Frame ${idx + 1}`,
          scenePrompt: fr.prompt,
          imagePrompt: bundle.imagePrompt,
          styleSentence: bundle.effectiveStyleSentence || selectedStyle.styleSentence,
          aspectRatio: state.format,
          durationSec: fr.durationSec,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
        };
      }),
      priorReport: state.criticReport,
    });
  };

  const liveCriticReport = evaluateStoryboardCritic();

  const gatherReferenceBlobs = async (
    chars: CharacterEntry[],
    previousFrameAssetId?: string
  ): Promise<ReferenceImageInput[]> => {
    const refs: ReferenceImageInput[] = [];
    for (const c of chars) {
      if (c.sheetAssetId) {
        const asset = await getAsset(c.sheetAssetId);
        if (asset?.blob) {
          refs.push({ blob: asset.blob, label: `Character sheet for ${c.name}` });
        }
      }
    }
    for (let i = 0; i < state.userReferences.length; i++) {
      const asset = await getAsset(state.userReferences[i].assetId);
      if (asset?.blob) {
        refs.push({ blob: asset.blob, label: `User reference ${i + 1}` });
      }
    }
    if (previousFrameAssetId) {
      const prevAsset = await getAsset(previousFrameAssetId);
      if (prevAsset?.blob) {
        refs.push({
          blob: prevAsset.blob,
          label: "Previous frame for visual, outfit, and lighting continuity",
        });
      }
    }
    return refs;
  };

  const generateCharacterSheet = async (
    char: CharacterEntry,
    signal?: AbortSignal
  ): Promise<string> => {
    const userRefs: ReferenceImageInput[] = [];
    for (let i = 0; i < state.userReferences.length; i++) {
      const a = await getAsset(state.userReferences[i].assetId);
      if (a?.blob) {
        userRefs.push({ blob: a.blob, label: `User reference ${i + 1}` });
      }
    }
    const userRefPart =
      userRefs.length > 0
        ? `Follow visual identity, style cues, and subject details from the ${userRefs.length} attached user reference image(s).`
        : "";
    const bundle = PromptEngineerAgent.buildBundle({
      mode: "character-sheet",
      subjectAndAction: `${char.name}, face: ${char.face}, hair: ${char.hair}, age: ${char.age}, outfit: ${char.outfit}, signature colors: ${char.signatureColors}`,
      styleName: selectedStyle.name,
      styleSentence: selectedStyle.styleSentence,
      aspectRatio: "16:9",
      visualDirection: state.visualDirection,
      bible: buildStoryBibleFromState(),
      projectLighting: state.lighting,
      focusCharacterNames: [char.name],
      extraRules: userRefPart,
    });

    const { blob } = await generateImage({
      prompt: bundle.imagePrompt,
      aspectRatio: "16:9",
      referenceImages: userRefs,
      signal,
    });
    const assetId = await saveAssetBlob(blob, "image");
    await addToLibrary({
      title: `${state.title.trim() || "Storyboard"} — Karakter: ${char.name}`,
      tool: "storyboard",
      kind: "image",
      assetId,
      aspectRatio: "16:9",
    }).catch(() => {});
    return assetId;
  };

  const composeAndApplyPromptEngineerForFrame = async (params: {
    frame: StoryFrame;
    frameIndex: number;
    chars?: CharacterEntry[];
    prevFrameVisualSummary?: string;
    signal?: AbortSignal;
  }): Promise<{
    detailedPrompt: string;
    bundle: ReturnType<typeof PromptEngineerAgent.buildBundle>;
  }> => {
    const {
      frame,
      frameIndex,
      chars = state.characters,
      prevFrameVisualSummary,
      signal,
    } = params;

    setFramePromptErrors((prev) => {
      if (!(frame.id in prev)) return prev;
      const next = { ...prev };
      delete next[frame.id];
      return next;
    });

    if (!frame.prompt.trim()) {
      const emptyMsg = `Prompt Engineer gagal: Frame ${frameIndex + 1} belum memiliki prompt adegan.`;
      setFramePromptErrors((prev) => ({ ...prev, [frame.id]: emptyMsg }));
      throw new Error(emptyMsg);
    }

    try {
      const bible = buildStoryBibleFromState(chars);
      const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
        frame.prompt,
        frame.narration,
      ]);
      const contextTexts = [
        frame.prompt,
        frame.narration,
        state.visualDirection,
        ...bible.characters.map(
          (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
        ),
      ];
      const allowPhoto = shouldAllowPhotorealistic({
        styleName: selectedStyle.name,
        styleSentence: selectedStyle.styleSentence,
        contextTexts,
      });
      const effectiveStyle = resolveEffectiveStyleSentence({
        styleName: selectedStyle.name,
        styleSentence: selectedStyle.styleSentence,
        contextTexts,
      });
      const prevFrame = frameIndex > 0 ? state.frames[frameIndex - 1] : undefined;
      void prevFrameVisualSummary;
      const resolvedFrameLocation =
        frame.location?.trim() ||
        detectSceneLocationFromText(frame.prompt, state.location) ||
        prevFrame?.location?.trim() ||
        state.location.trim() ||
        "Story setting";

      const peRes = await PromptEngineerAgent.composeDetailedImagePrompt({
        frameIndex,
        totalFrames: state.frames.length,
        scenePrompt: frame.prompt,
        narration: frame.narration,
        location: resolvedFrameLocation,
        lighting: state.lighting.trim() || "Natural lighting",
        cameraAngle: frame.cameraAngle,
        tempo: frame.tempo ?? "sedang",
        continuityNote: frame.continuityNote,
        styleName: selectedStyle.name,
        styleSentence: effectiveStyle,
        presetName: selectedPreset.name,
        presetDescription: selectedPreset.description,
        presetRule: selectedPreset.promptRule,
        aspectRatio: state.format,
        visualDirection: state.visualDirection,
        bible,
        relevantCharacterNames: relevantChars,
        otherFrameScenes: state.frames
          .filter((_, idx) => idx !== frameIndex)
          .map((o) => o.prompt),
        language: normalizeLanguageOption(state.language),
        allowPhotorealistic: allowPhoto,
        signal,
        onFallbackModelUsed: ({ modelUsed }) => {
          setFallbackModelNotice(`Memakai model cadangan: ${modelUsed}`);
        },
      });

      frame.engineeredPrompt = peRes.imagePrompt;
      frame.engineeredForScenePrompt = frame.prompt;
      frame.customImagePrompt = undefined;

      const bundle = buildFramePromptBundle(frame, frameIndex, chars, {
        forceRebuild: true,
      });
      const singleCheck = QualityCriticAgent.evaluatePlan({
        items: [
          {
            label: `Frame ${frameIndex + 1}`,
            scenePrompt: frame.prompt,
            imagePrompt: bundle.imagePrompt,
            styleSentence:
              bundle.effectiveStyleSentence || selectedStyle.styleSentence,
            aspectRatio: state.format,
            durationSec: frame.durationSec,
            expectedCharacterNames: relevantChars,
            expectedCharacterTraits: pickExpectedCharacterTraits(
              bible,
              relevantChars
            ),
          },
        ],
      });
      if (!singleCheck.passed) {
        const criticMsg =
          singleCheck.issues[0] ||
          singleCheck.summary ||
          "Pemeriksaan Kritikus gagal.";
        throw new Error(
          criticMsg.startsWith("Prompt Engineer gagal:")
            ? criticMsg
            : `Prompt Engineer gagal: ${criticMsg}`
        );
      }

      frame.finalPrompt = bundle.imagePrompt;

      setState((p) => ({
        ...p,
        frames: p.frames.map((item) =>
          item.id === frame.id
            ? {
                ...item,
                engineeredPrompt: peRes.imagePrompt,
                engineeredForScenePrompt: frame.prompt,
                finalPrompt: bundle.imagePrompt,
                customImagePrompt: undefined,
              }
            : item
        ),
      }));

      return { detailedPrompt: peRes.imagePrompt, bundle };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      const rawMsg =
        err instanceof Error
          ? err.message
          : "Gagal menyusun prompt gambar dengan Prompt Engineer AI.";
      const msg = rawMsg.startsWith("Prompt Engineer gagal:")
        ? rawMsg
        : `Prompt Engineer gagal: ${rawMsg}`;
      setFramePromptErrors((prev) => ({ ...prev, [frame.id]: msg }));
      throw err instanceof Error && err.message === msg ? err : new Error(msg);
    }
  };

  const generateSingleFrame = async (
    frame: StoryFrame,
    frameIndex: number,
    chars: CharacterEntry[],
    previousFrameAssetId?: string,
    signal?: AbortSignal,
    prevFrameVisualSummary?: string
  ): Promise<string> => {
    // Selalu jalankan Prompt Engineer AI + Penjaga Konsistensi SEBELUM generate gambar frame.
    // Jika Prompt Engineer gagal, proses frame berhenti sebelum memanggil generateImage.
    const { bundle } = await composeAndApplyPromptEngineerForFrame({
      frame,
      frameIndex,
      chars,
      prevFrameVisualSummary,
      signal,
    });
    const refSelection = pickFrameReferenceCharacters(
      buildStoryBibleFromState(chars),
      frame.prompt
    );
    const selectedCharNameSet = new Set(
      refSelection.characterNames.map((n) => n.trim().toLowerCase())
    );
    const selectedChars = chars.filter((c) =>
      selectedCharNameSet.has(c.name.trim().toLowerCase())
    );
    const refs = await gatherReferenceBlobs(
      selectedChars,
      refSelection.includePreviousFrame ? previousFrameAssetId : undefined
    );

    const { blob } = await generateImage({
      prompt: bundle.imagePrompt,
      aspectRatio: state.format,
      referenceImages: refs,
      signal,
    });
    const assetId = await saveAssetBlob(blob, "image");
    await addToLibrary({
      title: `${state.title.trim() || "Storyboard"} — Frame ${frameIndex + 1}`,
      tool: "storyboard",
      kind: "image",
      assetId,
      aspectRatio: state.format,
    }).catch(() => {});
    return assetId;
  };

  const handleRequestGenerateAllFrames = async () => {
    if (imageProviderStatus.missingDeepInfraKey) {
      setFrameError(DEEPINFRA_MISSING_KEY_MESSAGE);
      return;
    }
    const preCheck = evaluateStoryboardCritic({ forceRebuild: true });
    if (!preCheck.passed) {
      setFrameError(
        preCheck.issues[0] ||
          "Rencana ditolak Kritikus. Perbaiki prompt atau durasi frame sebelum generate."
      );
      return;
    }
    const missingChars = state.characters.filter((c) => !c.sheetAssetId).length;
    const missingFrames = state.frames.filter((f) => !f.imageAssetId).length;
    const hasMissing = missingChars > 0 || missingFrames > 0;
    const charCount = hasMissing ? missingChars : state.characters.length;
    const frameCount = hasMissing ? missingFrames : state.frames.length;

    const est = estimateStoryboardFramesCost(charCount, frameCount);
    const limitCheck = await checkSessionCostLimit(est.score);
    setPendingEstimate(est);
    setPendingLimitCheck(limitCheck);
    setPendingAction("frames");
    setPendingFramesOnlyMissing(hasMissing);
    if (est.requiresConfirmation || limitCheck.exceeded) {
      setConfirmOpen(true);
    } else {
      executeGenerateCharactersAndFrames(hasMissing);
    }
  };

  const executeGenerateCharactersAndFrames = async (
    onlyMissing = true,
    retryTaskIds?: Set<string>
  ) => {
    setConfirmOpen(false);
    setFrameError("");
    const controller = new AbortController();
    abortRef.current = controller;
    setIsGeneratingFrames(true);

    const workingChars = state.characters.map((c) => ({ ...c }));
    const workingFrames = state.frames.map((f) => ({ ...f }));

    // Phase 1: Character sheets (max 2 parallel)
    const charTasks: QueueTask<void>[] = [];
    for (const char of workingChars) {
      const taskId = `char:${char.id}`;
      const shouldRun = retryTaskIds
        ? retryTaskIds.has(taskId)
        : !onlyMissing || !char.sheetAssetId;
      if (shouldRun) {
        charTasks.push({
          id: taskId,
          label: `Lembar karakter: ${char.name}`,
          taskKind: "image",
          noRetryOn429: true,
          run: async (sig) => {
            const assetId = await generateCharacterSheet(char, sig);
            char.sheetAssetId = assetId;
            setState((prev) => ({
              ...prev,
              characters: prev.characters.map((c) =>
                c.id === char.id ? { ...c, sheetAssetId: assetId } : c
              ),
            }));
          },
        });
      }
    }

    // Phase 2: Sequential frames (concurrency 1) so each frame gets the previous frame as continuity reference
    const frameTasks: QueueTask<void>[] = [];
    for (let i = 0; i < workingFrames.length; i++) {
      const fr = workingFrames[i];
      const taskId = `frame:${fr.id}`;
      const shouldRun = retryTaskIds
        ? retryTaskIds.has(taskId)
        : !onlyMissing || !fr.imageAssetId;
      if (shouldRun) {
        frameTasks.push({
          id: taskId,
          label: `Frame ${i + 1} (${fr.cameraAngle})`,
          taskKind: "image",
          noRetryOn429: true,
          run: async (sig) => {
            const prevFrame = i > 0 ? workingFrames[i - 1] : undefined;
            const prevFrameId = prevFrame?.imageAssetId;
            const prevVisualSummary = prevFrame
              ? (
                  prevFrame.engineeredPrompt ||
                  prevFrame.finalPrompt ||
                  prevFrame.prompt
                ).slice(0, 180)
              : undefined;
            const assetId = await generateSingleFrame(
              fr,
              i,
              workingChars,
              prevFrameId,
              sig,
              prevVisualSummary
            );
            fr.imageAssetId = assetId;
            setState((prev) => ({
              ...prev,
              frames: prev.frames.map((item) =>
                item.id === fr.id
                  ? {
                      ...item,
                      imageAssetId: assetId,
                      engineeredPrompt: fr.engineeredPrompt,
                      engineeredForScenePrompt: fr.engineeredForScenePrompt,
                      finalPrompt: fr.finalPrompt,
                      customImagePrompt: undefined,
                    }
                  : item
              ),
            }));
          },
        });
      }
    }

    const combinedStates: QueueItemState[] = [
      ...charTasks.map((t) => ({ id: t.id, label: t.label, status: "waiting" as const, attempt: 0 })),
      ...frameTasks.map((t) => ({ id: t.id, label: t.label, status: "waiting" as const, attempt: 0 })),
    ];
    if (combinedStates.length > 0) {
      setQueueItems(combinedStates.map((s) => ({ ...s })));
    }
    const mergePhaseStates = (phaseItems: QueueItemState[]) => {
      const byId = new Map(phaseItems.map((it) => [it.id, it]));
      for (let idx = 0; idx < combinedStates.length; idx++) {
        const updated = byId.get(combinedStates[idx].id);
        if (updated) combinedStates[idx] = { ...updated };
      }
      setQueueItems(combinedStates.map((s) => ({ ...s })));
    };

    try {
      if (charTasks.length > 0) {
        const res1 = await runQueue(charTasks, {
          concurrency: 2,
          maxRetries: 3,
          stopOnQuota: true,
          signal: controller.signal,
          onStateChange: mergePhaseStates,
        });
        if (res1.cancelled) {
          for (const s of combinedStates) {
            if (s.status === "waiting" || s.status === "running") s.status = "cancelled";
          }
          setQueueItems(combinedStates.map((s) => ({ ...s })));
          setFrameError("Pembuatan karakter dibatalkan.");
          return;
        }
        if (res1.quotaStopped) {
          for (const s of combinedStates) {
            if (s.status === "waiting") {
              s.status = "cancelled";
              s.error = "Dihentikan otomatis: kuota gambar habis.";
            }
          }
          setQueueItems(combinedStates.map((s) => ({ ...s })));
          setFrameError(
            res1.quotaMessage || CostGuardAgent.friendlyQuotaStopMessage("image")
          );
          return;
        }
        if (res1.errors.size > 0) {
          setFrameError("Sebagian lembar karakter gagal dibuat. Coba lagi item yang gagal.");
          return;
        }
      }

      if (frameTasks.length > 0) {
        const res2 = await runQueue(frameTasks, {
          concurrency: 1,
          maxRetries: 3,
          stopOnQuota: true,
          signal: controller.signal,
          onStateChange: mergePhaseStates,
        });
        if (res2.cancelled) {
          setFrameError("Pembuatan frame dibatalkan.");
        } else if (res2.quotaStopped) {
          setFrameError(
            res2.quotaMessage || CostGuardAgent.friendlyQuotaStopMessage("image")
          );
        } else if (res2.errors.size > 0) {
          const firstErr = Array.from(res2.errors.values())[0];
          setFrameError(
            firstErr
              ? `${res2.errors.size} frame gagal dibuat (${firstErr}). Klik Coba lagi untuk melanjutkan.`
              : `${res2.errors.size} frame gagal dibuat. Klik Coba lagi untuk melanjutkan.`
          );
        }
      }
    } finally {
      setIsGeneratingFrames(false);
    }
  };

  const handleRegenerateChar = async (charId: string) => {
    const char = state.characters.find((c) => c.id === charId);
    if (!char) return;
    setRegeneratingCharId(charId);
    setFrameError("");
    try {
      const assetId = await generateCharacterSheet(char);
      setState((p) => ({
        ...p,
        characters: p.characters.map((c) =>
          c.id === charId ? { ...c, sheetAssetId: assetId } : c
        ),
      }));
    } catch (err) {
      setFrameError(
        CostGuardAgent.isQuotaExhaustedError(err)
          ? CostGuardAgent.friendlyQuotaStopMessage("image")
          : err instanceof Error
          ? err.message
          : "Gagal membuat ulang lembar karakter."
      );
    } finally {
      setRegeneratingCharId(null);
    }
  };

  const handleReplaceCharImage = async (
    charId: string,
    e: ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const assetId = await saveAssetBlob(file, "image");
    setState((p) => ({
      ...p,
      characters: p.characters.map((c) =>
        c.id === charId ? { ...c, sheetAssetId: assetId } : c
      ),
    }));
    e.target.value = "";
  };

  const handleRegenerateFrame = async (frameId: string) => {
    const idx = state.frames.findIndex((f) => f.id === frameId);
    if (idx < 0) return;
    const fr = state.frames[idx];
    if (!fr.prompt.trim()) {
      const msg = `Prompt Engineer gagal: Frame ${idx + 1} belum memiliki prompt adegan.`;
      setFrameError(msg);
      setFramePromptErrors((prev) => ({ ...prev, [frameId]: msg }));
      return;
    }
    if (fr.durationSec > 8) {
      setFrameError(`Frame ${idx + 1}: Durasi ${fr.durationSec} detik melebihi batas 8 detik.`);
      return;
    }
    setRegeneratingFrameId(frameId);
    setFrameError("");
    try {
      const prevFrame = idx > 0 ? state.frames[idx - 1] : undefined;
      const prevAssetId = prevFrame?.imageAssetId;
      const prevVisualSummary = prevFrame
        ? (
            prevFrame.engineeredPrompt ||
            prevFrame.finalPrompt ||
            prevFrame.prompt
          ).slice(0, 180)
        : undefined;
      const workingFrame: StoryFrame = { ...fr };
      const assetId = await generateSingleFrame(
        workingFrame,
        idx,
        state.characters,
        prevAssetId,
        undefined,
        prevVisualSummary
      );
      setState((p) => ({
        ...p,
        frames: p.frames.map((f) =>
          f.id === frameId
            ? {
                ...f,
                imageAssetId: assetId,
                engineeredPrompt: workingFrame.engineeredPrompt,
                engineeredForScenePrompt: workingFrame.engineeredForScenePrompt,
                finalPrompt: workingFrame.finalPrompt,
                customImagePrompt: undefined,
              }
            : f
        ),
      }));
    } catch (err) {
      setFrameError(
        CostGuardAgent.isQuotaExhaustedError(err)
          ? CostGuardAgent.friendlyQuotaStopMessage("image")
          : err instanceof Error
          ? err.message
          : "Gagal membuat ulang frame."
      );
    } finally {
      setRegeneratingFrameId(null);
    }
  };

  const handleRewriteFramePromptWithAi = async (frameId: string) => {
    const idx = state.frames.findIndex((f) => f.id === frameId);
    if (idx < 0) return;
    const fr = state.frames[idx];
    if (!fr.prompt.trim()) {
      const msg =
        "Prompt Engineer gagal: Isi adegan frame terlebih dahulu sebelum menulis ulang prompt dengan Prompt Engineer AI.";
      setFrameError(msg);
      setFramePromptErrors((prev) => ({ ...prev, [frameId]: msg }));
      return;
    }
    setRewritingFrameId(frameId);
    setFrameError("");
    try {
      const prevFrame = idx > 0 ? state.frames[idx - 1] : undefined;
      const prevVisualSummary = prevFrame
        ? (
            prevFrame.engineeredPrompt ||
            prevFrame.finalPrompt ||
            prevFrame.prompt
          ).slice(0, 180)
        : undefined;
      const workingFrame: StoryFrame = { ...fr };
      await composeAndApplyPromptEngineerForFrame({
        frame: workingFrame,
        frameIndex: idx,
        chars: state.characters,
        prevFrameVisualSummary: prevVisualSummary,
      });
    } catch (err) {
      setFrameError(
        err instanceof Error
          ? err.message
          : "Prompt Engineer gagal: gagal menulis ulang prompt frame."
      );
    } finally {
      setRewritingFrameId(null);
    }
  };

  const handleDownloadSingleFrame = async (frame: StoryFrame, index: number) => {
    if (!frame.imageAssetId) return;
    const asset = await getAsset(frame.imageAssetId);
    if (!asset?.blob) return;
    const url = URL.createObjectURL(asset.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `frame-${index + 1}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadAllZip = async () => {
    setZipping(true);
    try {
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      for (let i = 0; i < state.characters.length; i++) {
        const ch = state.characters[i];
        if (ch.sheetAssetId) {
          const asset = await getAsset(ch.sheetAssetId);
          if (asset?.blob) {
            zip.file(`karakter-${i + 1}-${ch.name.replace(/\s+/g, "_")}.png`, asset.blob);
          }
        }
      }
      for (let i = 0; i < state.frames.length; i++) {
        const fr = state.frames[i];
        if (fr.imageAssetId) {
          const asset = await getAsset(fr.imageAssetId);
          if (asset?.blob) {
            zip.file(`frame-${String(i + 1).padStart(2, "0")}.png`, asset.blob);
          }
        }
      }
      const content = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(content);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(state.title || "storyboard").toLowerCase().replace(/[^a-z0-9-_]+/gi, "-")}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } finally {
      setZipping(false);
    }
  };

  const handleRenderFrameAudioOnly = async (frameId: string) => {
    const idx = state.frames.findIndex((f) => f.id === frameId);
    if (idx < 0) return;
    const fr = state.frames[idx];
    const narrationText = (fr.narration ?? "").trim();
    if (!narrationText) {
      setFrameAudioErrors((prev) => ({
        ...prev,
        [frameId]: `Frame ${idx + 1}: Narasi frame kosong — isi narasi sebelum render suara.`,
      }));
      return;
    }

    const resolvedTempo = fr.tempo ?? "sedang";
    const resolvedVoiceDir =
      fr.voiceDirection ??
      VoiceDirectorAgent.normalizeDirection(undefined, resolvedTempo, {
        sceneIndex: idx,
        text: narrationText,
      });
    const voicePreset = resolveNarratedVoicePreset();
    const ttsStylePrompt = VoiceDirectorAgent.buildTtsStylePrompt({
      baseVoiceHint: voicePreset.styleHint,
      language: normalizeLanguageOption(state.language),
      direction: resolvedVoiceDir,
    });

    setRenderingAudioFrameId(frameId);
    setFrameAudioErrors((prev) => {
      const next = { ...prev };
      delete next[frameId];
      return next;
    });

    try {
      const { wavBlob, voiceApplied, stylePromptApplied } = await generateTts({
        text: narrationText,
        voiceName: voicePreset.engineVoiceId,
        stylePrompt: ttsStylePrompt,
      });
      const padded = await appendSilenceToWavBlob(
        wavBlob,
        resolvedVoiceDir.pauseSec ?? 0.35
      );
      const assetId = await saveAssetBlob(padded.wavBlob, "audio");
      await addToLibrary({
        title: `${state.title.trim() || "Storyboard"} — Suara Frame ${idx + 1}`,
        tool: "storyboard",
        kind: "audio",
        assetId,
        durationSec: padded.durationSec,
      }).catch(() => {});
      setState((prev) => ({
        ...prev,
        frames: prev.frames.map((item) =>
          item.id === frameId
            ? {
                ...item,
                voiceDirection: resolvedVoiceDir,
                audioAssetId: assetId,
                actualAudioSec: padded.durationSec,
                renderedNarration: narrationText,
                voiceApplied,
                stylePromptApplied,
                renderedVoiceName: voicePreset.engineVoiceId,
                renderedStylePrompt: ttsStylePrompt,
              }
            : item
        ),
      }));
    } catch (err) {
      const msg = CostGuardAgent.isQuotaExhaustedError(err)
        ? CostGuardAgent.friendlyQuotaStopMessage("tts")
        : err instanceof Error
        ? err.message
        : "Gagal merender suara frame ini.";
      setFrameAudioErrors((prev) => ({ ...prev, [frameId]: msg }));
    } finally {
      setRenderingAudioFrameId(null);
    }
  };

  const handleUploadMusic = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const assetId = await saveAssetBlob(file, "audio");
    setState((p) => ({
      ...p,
      bgMusicAssetId: assetId,
      bgMusicName: file.name,
    }));
    e.target.value = "";
  };

  const handleRequestBuildVideo = async () => {
    if (!AI_VIDEO_ENABLED && state.videoMode === "ai") {
      setVideoError(AI_VIDEO_DISABLED_MESSAGE);
      return;
    }
    const est = estimateStoryboardVideoCost(state.frames.length, state.videoMode);
    const limitCheck = await checkSessionCostLimit(est.score);
    if (est.requiresConfirmation || limitCheck.exceeded) {
      setPendingEstimate(est);
      setPendingLimitCheck(limitCheck);
      setPendingAction("video");
      setConfirmOpen(true);
    } else {
      executeBuildVideo();
    }
  };

  const executeBuildVideo = async (retryTaskIds?: Set<string>) => {
    if (!AI_VIDEO_ENABLED && state.videoMode === "ai") {
      setConfirmOpen(false);
      setVideoError(AI_VIDEO_DISABLED_MESSAGE);
      return;
    }
    setConfirmOpen(false);
    setVideoError("");
    setAiVideoUnavailableMsg("");
    setTabInterrupted(false);
    const controller = new AbortController();
    abortRef.current = controller;
    setIsBuildingVideo(true);

    const workingFrames = state.frames.map((f) => ({ ...f }));

    try {
      if (state.videoMode === "ai") {
        const tasks: QueueTask<void>[] = [];
        for (let i = 0; i < workingFrames.length; i++) {
          const fr = workingFrames[i];
          const taskId = `vid:${fr.id}`;
          const shouldRun = retryTaskIds ? retryTaskIds.has(taskId) : !fr.aiVideoAssetId;
          if (shouldRun) {
            tasks.push({
              id: taskId,
              label: `Klip Video AI Frame ${i + 1}`,
              taskKind: "video",
              maxRetries: 1,
              noRetryOn429: true,
              retryDelayMs: 5000,
              run: async (sig) => {
                if (!fr.imageAssetId) {
                  throw new Error(`Frame ${i + 1} belum memiliki gambar.`);
                }
                const imgAsset = await getAsset(fr.imageAssetId);
                if (!imgAsset?.blob) {
                  throw new Error(`Berkas gambar Frame ${i + 1} tidak ditemukan.`);
                }
                const bundle = buildFramePromptBundle(fr, i, state.characters);
                const bibleForFrame = buildStoryBibleFromState(state.characters);
                const internalVideoPrompt =
                  selectedVideoModelSpec.id === DEFAULT_TARGET_VIDEO_MODEL
                    ? bundle.videoPrompt
                    : PromptEngineerAgent.formatMotionPromptForModel({
                        model: DEFAULT_TARGET_VIDEO_MODEL,
                        subjectAndAction: fr.prompt,
                        characters: bibleForFrame.characters,
                        focusCharacterNames: ConsistencyGuardAgent.detectRelevantCharacters(
                          bibleForFrame,
                          [fr.prompt]
                        ),
                        camera: fr.cameraAngle,
                        cameraMotion: fr.cameraMotion,
                        tempo: fr.tempo ?? "sedang",
                        durationSec: fr.durationSec,
                        location: bundle.resolvedLocation,
                        lighting: state.lighting,
                        styleName: selectedStyle.name,
                        styleSentence: bundle.effectiveStyleSentence || selectedStyle.styleSentence,
                        visualDirection: state.visualDirection,
                        language: normalizeLanguageOption(state.language),
                      }).videoPrompt;
                const { blob } = await generateVideoFromImage({
                  prompt: internalVideoPrompt,
                  imageBlob: imgAsset.blob,
                  aspectRatio: state.format,
                  durationSeconds: state.aiClipDurationSec,
                  signal: sig,
                });
                const vidAssetId = await saveAssetBlob(blob, "video");
                await addToLibrary({
                  title: `${state.title.trim() || "Storyboard"} — Klip Video Frame ${i + 1}`,
                  tool: "storyboard",
                  kind: "video",
                  assetId: vidAssetId,
                  durationSec: state.aiClipDurationSec,
                  aspectRatio: state.format,
                }).catch(() => {});
                fr.aiVideoAssetId = vidAssetId;
                setState((p) => ({
                  ...p,
                  frames: p.frames.map((item) =>
                    item.id === fr.id ? { ...item, aiVideoAssetId: vidAssetId } : item
                  ),
                }));
              },
            });
          }
        }

        if (tasks.length > 0) {
          const res = await runQueue(tasks, {
            concurrency: 2,
            maxRetries: 1,
            stopOnQuota: true,
            signal: controller.signal,
            onStateChange: (items) => setVideoQueueItems(items),
          });
          if (res.cancelled) {
            setVideoError("Pembuatan klip Video AI dibatalkan.");
            return;
          }
          if (res.quotaStopped) {
            setVideoError(
              res.quotaMessage || CostGuardAgent.friendlyQuotaStopMessage("video")
            );
            return;
          }
          if (res.errors.size > 0) {
            const firstMsg = Array.from(res.errors.values())[0] || "";
            if (
              firstMsg.includes("belum tersedia") ||
              firstMsg.includes("belum diaktifkan") ||
              firstMsg.includes("Gerak halus")
            ) {
              setAiVideoUnavailableMsg(firstMsg);
            } else {
              setVideoError(
                `${res.errors.size} klip video gagal dibuat. Periksa daftar di bawah atau gunakan Gerak halus.`
              );
            }
            return;
          }
        }
      }

      // Assemble final video via assembler.ts
      const clips: TimelineClip[] = [];
      for (let i = 0; i < workingFrames.length; i++) {
        const fr = workingFrames[i];
        if (state.videoMode === "ai" && fr.aiVideoAssetId) {
          const vAsset = await getAsset(fr.aiVideoAssetId);
          if (!vAsset?.blob) throw new Error(`Klip video Frame ${i + 1} tidak ditemukan.`);
          clips.push({
            id: fr.id,
            kind: "video",
            blob: vAsset.blob,
            durationSec: state.aiClipDurationSec,
          });
        } else {
          if (!fr.imageAssetId) throw new Error(`Gambar Frame ${i + 1} belum dibuat.`);
          const imgAsset = await getAsset(fr.imageAssetId);
          if (!imgAsset?.blob) throw new Error(`Berkas gambar Frame ${i + 1} tidak ditemukan.`);
          clips.push({
            id: fr.id,
            kind: "image",
            blob: imgAsset.blob,
            durationSec: fr.durationSec || DEFAULT_FRAME_DURATION,
            motion: pickRandomMotion(i),
          });
        }
      }

      let backgroundMusic: { blob: Blob; volume: number } | undefined;
      if (state.bgMusicAssetId) {
        const bgAsset = await getAsset(state.bgMusicAssetId);
        if (bgAsset?.blob) {
          backgroundMusic = { blob: bgAsset.blob, volume: state.bgMusicVolume };
        }
      }

      const output = await renderVideo(
        {
          clips,
          aspectRatio: state.format,
          crossfadeSec: 0.4,
          captionsEnabled: false,
          backgroundMusic,
        },
        (p) => setRenderProgress(p),
        controller.signal
      );

      const finalId = await saveAssetBlob(output.blob, "video");
      let autoSavedAssetId: string | undefined;
      try {
        await addToLibrary({
          title: state.title || "Storyboard Video",
          tool: "storyboard",
          kind: "video",
          assetId: finalId,
          durationSec: output.durationSec,
          aspectRatio: state.format,
        });
        autoSavedAssetId = finalId;
      } catch {
        // Auto-save error must not block previewing rendered video
      }
      setFinalVideoBlob(output.blob);
      setTabInterrupted(Boolean(output.tabInterrupted));
      setState((p) => ({
        ...p,
        finalVideoAssetId: finalId,
        finalVideoExt: output.extension,
        finalVideoDurationSec: output.durationSec,
        savedVideoAssetId: autoSavedAssetId ?? p.savedVideoAssetId,
      }));
    } catch (err) {
      if (err instanceof AiApiError && err.unavailable) {
        setAiVideoUnavailableMsg(err.message);
      } else if (!(err instanceof DOMException && err.name === "AbortError")) {
        setVideoError(
          err instanceof Error ? err.message : "Gagal menggabungkan video."
        );
      }
    } finally {
      setIsBuildingVideo(false);
    }
  };

  const handleSaveToLibrary = async (blob: Blob, ext: "mp4" | "webm") => {
    const assetId = state.finalVideoAssetId ?? (await saveAssetBlob(blob, "video"));
    await addToLibrary({
      title: state.title.trim() || "Storyboard Video",
      tool: "storyboard",
      kind: "video",
      assetId,
      durationSec: state.finalVideoDurationSec,
      aspectRatio: state.format,
    });
    setState((p) => ({
      ...p,
      finalVideoAssetId: assetId,
      finalVideoExt: ext,
      savedVideoAssetId: assetId,
    }));
  };

  const allFramesHaveImages =
    state.frames.length > 0 && state.frames.every((f) => Boolean(f.imageAssetId));
  const maxStep = allFramesHaveImages ? 3 : state.frames.length > 0 ? 2 : 1;

  const frameCostEstimate = (() => {
    const missingChars = state.characters.filter((c) => !c.sheetAssetId).length;
    const missingFrames = state.frames.filter((f) => !f.imageAssetId).length;
    const hasMissing = missingChars > 0 || missingFrames > 0;
    const c = hasMissing ? missingChars : state.characters.length;
    const f = hasMissing ? missingFrames : state.frames.length;
    const base = estimateStoryboardFramesCost(c, f);
    if (imageProviderStatus.isDeepInfra && base.totalCalls > 0) {
      return {
        ...base,
        label: `${base.label} ${imageProviderStatus.costSuffix(base.totalCalls)}`,
      };
    }
    return base;
  })();

  const videoCostEstimate = estimateStoryboardVideoCost(
    state.frames.length,
    state.videoMode
  );

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      <StepHeader
        title="Storyboard"
        subtitle="Bangun buku karakter konsisten dan rangkaian frame berkesinambungan dari ide hingga video."
        steps={[
          { number: 1, label: "Script" },
          { number: 2, label: "Frames" },
          {
            number: 3,
            label: "Video",
            disabled: !AI_VIDEO_ENABLED,
            disabledReason: AI_VIDEO_DISABLED_MESSAGE,
          },
        ]}
        currentStep={state.step}
        maxReachableStep={maxStep}
        onStepClick={(num) => {
          if (num === 3 && !AI_VIDEO_ENABLED) return;
          setState((p) => ({ ...p, step: num as 1 | 2 | 3 }));
        }}
        onBack={onBackToHub}
        backLabel="← Story Studio"
      />
      {!AI_VIDEO_ENABLED && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 flex items-center gap-2 text-xs text-amber-200">
          <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Langkah 3 Video terkunci: {AI_VIDEO_DISABLED_MESSAGE}</span>
        </div>
      )}

      {state.step === 1 && (
        <div className="rounded-2xl bg-[#11141B] border border-white/8 p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="inline-flex p-1 rounded-xl bg-[#090B0F] border border-white/8">
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, tab: "auto" }))}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  state.tab === "auto"
                    ? "bg-blue-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() =>
                  setState((p) => ({
                    ...p,
                    tab: "manual",
                    manualScenes: resizeManualScenes(p.manualScenes, p.frameCount),
                  }))
                }
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  state.tab === "manual"
                    ? "bg-blue-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Manual
              </button>
            </div>

            <div className="flex flex-wrap items-start gap-2">
              <ScriptUploadButton
                onExtracted={(text) => {
                  setUploadError("");
                  setPlanError("");
                  setState((p) => ({
                    ...p,
                    storyDescription: text,
                    tab: "auto",
                  }));
                }}
                onError={setUploadError}
              />
              {state.frames.length > 0 && (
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

          {state.tab === "auto" ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label className="block text-sm font-medium text-zinc-200">
                  Ceritakan kisah, suasana, dan aksinya
                </label>
                <span className="text-xs text-zinc-400">
                  Tulis ceritanya agak detail (sekitar beberapa ratus karakter sudah cukup)
                </span>
              </div>
              <textarea
                rows={6}
                value={state.storyDescription}
                onChange={(e) =>
                  setState((p) => ({ ...p, storyDescription: e.target.value }))
                }
                placeholder="Misalnya: Pagi hari yang hangat di rumah kayu yang tenang, seekor kucing oren muda bernama Mochi baru terbangun di atas kasur lembut di kamarnya. Ia menguap lebar dengan mata masih setengah terpejam terkena cahaya matahari pagi dari jendela. Karena lapar, Mochi berjalan melangkah pelan dengan empat kaki menyusuri lantai menuju dapur dengan ekor terangkat, sementara mangkuk putih kosongnya terlihat di kejauhan lantai dapur. Tak lama kemudian pemiliknya datang membawa sepiring ikan segar, dan Mochi pun melompat gembira ke udara menyambut sarapannya."
                className="w-full rounded-xl bg-[#090B0F] border border-white/10 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 leading-relaxed"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="text-zinc-400">
                  Semakin detail ceritamu, semakin sedikit AI mengarang sendiri.
                </p>
                <span className="font-mono tabular-nums text-zinc-300 shrink-0">
                  {state.storyDescription.length} karakter
                </span>
              </div>
              {state.storyDescription.trim().length > 0 &&
                state.storyDescription.trim().length < 200 && (
                  <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-200">
                    Terlalu pendek — AI bakal banyak ngarang sendiri.
                  </div>
                )}
              <details className="rounded-xl bg-[#090B0F]/70 border border-white/8 px-3.5 py-2.5 text-xs text-zinc-400">
                <summary className="cursor-pointer select-none text-zinc-300 font-medium">
                  Lihat contoh cerita detail (siapa, di mana, terjadi apa, suasana)
                </summary>
                <div className="mt-2 space-y-2 leading-relaxed">
                  <p className="text-zinc-300">
                    Pagi hari yang hangat di rumah kayu yang tenang, seekor kucing oren muda bernama Mochi baru terbangun di atas kasur lembut di kamarnya. Ia menguap lebar dengan mata masih setengah terpejam terkena cahaya matahari pagi dari jendela. Karena lapar, Mochi berjalan melangkah pelan dengan empat kaki menyusuri lantai menuju dapur dengan ekor terangkat, sementara mangkuk putih kosongnya terlihat di kejauhan lantai dapur. Tak lama kemudian pemiliknya datang membawa sepiring ikan segar, dan Mochi pun melompat gembira ke udara menyambut sarapannya.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setState((p) => ({
                        ...p,
                        storyDescription:
                          "Pagi hari yang hangat di rumah kayu yang tenang, seekor kucing oren muda bernama Mochi baru terbangun di atas kasur lembut di kamarnya. Ia menguap lebar dengan mata masih setengah terpejam terkena cahaya matahari pagi dari jendela. Karena lapar, Mochi berjalan melangkah pelan dengan empat kaki menyusuri lantai menuju dapur dengan ekor terangkat, sementara mangkuk putih kosongnya terlihat di kejauhan lantai dapur. Tak lama kemudian pemiliknya datang membawa sepiring ikan segar, dan Mochi pun melompat gembira ke udara menyambut sarapannya.",
                      }))
                    }
                    className="px-2.5 py-1 rounded-md bg-white/8 hover:bg-white/14 text-zinc-200 text-[11px] font-medium transition-colors"
                  >
                    Pakai contoh cerita ini
                  </button>
                </div>
              </details>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-sm font-medium text-zinc-200">
                  Adegan manual per frame ({state.frameCount} frame)
                </label>
                <span className="text-xs text-zinc-400">
                  Ubah slider Frames di bawah (1–8) untuk menyesuaikan jumlah kolom frame.
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {resizeManualScenes(state.manualScenes, state.frameCount).map(
                  (val, idx) => (
                    <div key={idx} className="relative">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-medium text-zinc-400 font-mono tabular-nums">
                          Frame {idx + 1}
                        </span>
                      </div>
                      <textarea
                        rows={2}
                        value={val}
                        onChange={(e) =>
                          setState((p) => {
                            const synced = resizeManualScenes(
                              p.manualScenes,
                              p.frameCount
                            );
                            synced[idx] = e.target.value;
                            return { ...p, manualScenes: synced };
                          })
                        }
                        placeholder={`Apa yang terjadi di frame ${idx + 1}...`}
                        className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  )
                )}
              </div>
            </div>
          )}

          {/* Reference images (up to 4 uploaded, up to 10 combined sent) */}
          {(() => {
            const readySheetCount = state.characters.filter((c) => Boolean(c.sheetAssetId)).length;
            const sheetEstimateCount =
              readySheetCount > 0 ? readySheetCount : state.characters.length;
            const prevFrameRefCount = state.frameCount > 1 ? 1 : 0;
            const combinedStep1Refs = Math.min(
              10,
              sheetEstimateCount + state.userReferences.length + prevFrameRefCount
            );
            return (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <span className="block text-sm font-medium text-zinc-200">
                  Gambar referensi karakter atau lokasi
                </span>
                <span className="block text-xs text-zinc-400">
                  Unggahan saya: <span className="font-mono text-zinc-200">{state.userReferences.length}/4</span> (opsional).
                  Saat generate frame: lembar karakter{" "}
                  <span className="font-mono text-zinc-200">{sheetEstimateCount}</span> + unggahan saya{" "}
                  <span className="font-mono text-zinc-200">{state.userReferences.length}/4</span> + frame sebelumnya{" "}
                  <span className="font-mono text-zinc-200">{prevFrameRefCount}</span> — total dikirim{" "}
                  <span className="font-mono text-sky-300 font-semibold">{combinedStep1Refs}/10</span>.
                </span>
                <span className="block text-[11px] text-sky-300/90">
                  Urutan pengiriman (maks. 10 gambar ke model): 1) lembar karakter, 2) unggahan saya (maks. 4), 3) frame sebelumnya.
                </span>
              </div>
              {state.userReferences.length >= 4 ? (
                <button
                  type="button"
                  aria-label="References"
                  title="Maksimal 4 unggahan referensi"
                  onClick={() =>
                    setReferenceError(
                      "Maksimal 4 gambar referensi unggahan — hapus salah satu dulu untuk menambah yang baru."
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/6 border border-white/10 text-zinc-300 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>Unggahan ({state.userReferences.length}/4) · Total {combinedStep1Refs}/10</span>
                </button>
              ) : (
                <div className="relative overflow-hidden inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/6 border border-white/10 text-zinc-200 hover:bg-white/10 focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center gap-1.5 pointer-events-none select-none"
                  >
                    <ImagePlus className="w-4 h-4" />
                    <span>Unggahan ({state.userReferences.length}/4) · Total {combinedStep1Refs}/10</span>
                  </span>
                  <input
                    type="file"
                    aria-label="References"
                    title="References"
                    accept="image/*"
                    multiple
                    onClick={(e) => {
                      e.currentTarget.value = "";
                    }}
                    onChange={handleAddReferences}
                    className="absolute inset-0 z-10 w-full h-full min-w-0 opacity-0 cursor-pointer text-[0px] file:cursor-pointer"
                  />
                </div>
              )}
            </div>

            {referenceError && (
              <p
                role="alert"
                className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2"
              >
                {referenceError}
              </p>
            )}

            {state.userReferences.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-2xl">
                {state.userReferences.map((ref) => (
                  <div
                    key={ref.id}
                    className="relative rounded-lg overflow-hidden border border-white/10 bg-[#090B0F] aspect-square group"
                  >
                    <BlobImage
                      assetId={ref.assetId}
                      alt={ref.name}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveReference(ref.id)}
                      className="absolute top-1.5 right-1.5 p-1 rounded-md bg-black/75 text-zinc-200 hover:text-rose-400"
                      title="Hapus referensi"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
            );
          })()}

          <StylePicker
            label="Style"
            options={STORYBOARD_STYLES}
            selectedId={state.styleId}
            onChange={(styleId) => setState((p) => ({ ...p, styleId }))}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-medium text-zinc-200">
                  Preset
                </label>
                <span className="text-[11px] text-zinc-400">
                  Gaya (Auto &amp; Manual)
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {STORYBOARD_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setState((p) => ({ ...p, presetId: preset.id }))}
                    className={`px-3 py-2 rounded-lg text-xs font-medium border text-left transition-colors ${
                      state.presetId === preset.id
                        ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                        : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                    }`}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
              {state.tab === "manual" && (
                <p className="mt-1.5 text-[11px] text-zinc-400 leading-snug">
                  Preset tetap dipakai untuk gaya; urutan adegan mengikuti cerita persis.
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                Format
              </label>
              <div className="grid grid-cols-2 gap-2">
                {STORYBOARD_FORMATS.map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setState((p) => ({ ...p, format: fmt }))}
                    className={`px-2.5 py-2 rounded-lg text-xs font-mono font-medium border transition-colors ${
                      state.format === fmt
                        ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                        : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label
                  htmlFor="step1-frame-count"
                  className="text-sm font-medium text-zinc-200"
                >
                  Jumlah frame: {state.frameCount} (min 1, maks 8)
                </label>
              </div>
              <input
                id="step1-frame-count"
                type="range"
                min={1}
                max={8}
                value={state.frameCount}
                onChange={(e) => {
                  const nextCount = Number(e.target.value);
                  setState((p) => ({
                    ...p,
                    frameCount: nextCount,
                    manualScenes: resizeManualScenes(p.manualScenes, nextCount),
                  }));
                }}
                className="w-full accent-blue-500 mt-2"
              />
              <div className="relative h-5 text-[11px] font-mono text-zinc-500 mt-1">
                <span className="absolute left-0">1</span>
                <span
                  className="absolute -translate-x-1/2 text-zinc-400"
                  style={{ left: "71.43%" }}
                >
                  6 (default)
                </span>
                <span className="absolute right-0">8</span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label
                  htmlFor="step1-default-duration"
                  className="text-sm font-medium text-zinc-200"
                >
                  Durasi/frame
                </label>
                <span className="text-sm font-mono tabular-nums text-blue-300">
                  {state.defaultFrameDurationSec} dtk
                </span>
              </div>
              <input
                id="step1-default-duration"
                type="range"
                min={5}
                max={8}
                step={0.5}
                value={state.defaultFrameDurationSec}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setState((p) => ({
                    ...p,
                    defaultFrameDurationSec: Number.isFinite(v)
                      ? Math.min(8, Math.max(5, v))
                      : DEFAULT_FRAME_DURATION,
                  }));
                }}
                className="w-full accent-blue-500 mt-2"
              />
              <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 mt-1">
                <span>5 (default)</span>
                <span>8 dtk</span>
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
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    Language / Bahasa
                  </label>
                  <select
                    value={normalizeLanguageOption(state.language)}
                    onChange={(e) =>
                      setState((p) => ({
                        ...p,
                        language: normalizeLanguageOption(e.target.value),
                      }))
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
                    placeholder="cahaya sore hangat, palet teal lembut"
                    className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <label className="md:col-span-2 inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={state.useSharedBible ?? true}
                    onChange={(e) =>
                      setState((p) => ({ ...p, useSharedBible: e.target.checked }))
                    }
                    className="accent-blue-500 rounded"
                  />
                  <span>
                    Ikuti Buku Karakter &amp; Lokasi Bersama (jika sudah dibuat di tab lain)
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
                    onClick={handlePlanFrames}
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

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/8">
            <p className="text-xs text-zinc-400">
              {(() => {
                const targetCount = state.frameCount;
                const stage1MinCalls = 2 + targetCount;
                const stage1MaxCalls = 3 + targetCount;
                const stage1MinScore = calculateCostScore({ text: stage1MinCalls });
                const stage1MaxScore = calculateCostScore({ text: stage1MaxCalls });
                const stage2MinScore = calculateCostScore({ image: targetCount });
                const stage2UsdEst = formatDeepInfraEstimateUsd(
                  targetCount,
                  imageProviderStatus.mode,
                  imageProviderStatus.megapixels
                );
                const perCharUsdEst = formatDeepInfraEstimateUsd(
                  1,
                  imageProviderStatus.mode,
                  imageProviderStatus.megapixels
                );
                const actualNote = state.lastPlanTextCalls
                  ? ` (rencana terakhir memakai ${state.lastPlanTextCalls} panggilan · skor ${formatCostScore(calculateCostScore({ text: state.lastPlanTextCalls }))})`
                  : "";
                return `Langkah 1 memakai 2–3 panggilan Penulis Cerita + ${targetCount} panggilan Prompt Engineer AI = ${stage1MinCalls}–${stage1MaxCalls} panggilan teks (perkiraan skor biaya ${formatCostScore(stage1MinScore)}–${formatCostScore(stage1MaxScore)})${actualNote}. Perkiraan tahap 2 untuk ${targetCount} frame: minimal skor biaya ${formatCostScore(stage2MinScore)} (${stage2UsdEst}; +1 skor / ${perCharUsdEst} per karakter).`;
              })()}
            </p>
            <button
              type="button"
              disabled={planning}
              onClick={handlePlanFrames}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {planning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {planning
                  ? "Merencanakan frame..."
                  : estimateTextPlanCost("Rencanakan frame", state.frameCount).label}
              </span>
            </button>
          </div>
        </div>
      )}

      {state.step === 2 && (
        <div className="space-y-6">
          <div className="rounded-xl bg-[#11141B] border border-white/8 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Judul storyboard
              </label>
              <input
                type="text"
                value={state.title}
                onChange={(e) => setState((p) => ({ ...p, title: e.target.value }))}
                className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-sm font-medium text-zinc-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, step: 1 }))}
                className="px-3.5 py-2 rounded-lg text-sm font-medium bg-white/6 text-zinc-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                Kembali ke cerita
              </button>
              {allFramesHaveImages && (
                <button
                  type="button"
                  disabled={zipping}
                  onClick={handleDownloadAllZip}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  {zipping ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Archive className="w-4 h-4" />
                  )}
                  <span>Unduh semua (ZIP)</span>
                </button>
              )}
              <button
                type="button"
                disabled={
                  isGeneratingFrames ||
                  !liveCriticReport.passed ||
                  imageProviderStatus.missingDeepInfraKey
                }
                onClick={handleRequestGenerateAllFrames}
                title={
                  imageProviderStatus.missingDeepInfraKey
                    ? DEEPINFRA_MISSING_KEY_MESSAGE
                    : !liveCriticReport.passed
                    ? liveCriticReport.issues[0] || "Perbaiki masalah Kritikus terlebih dahulu"
                    : undefined
                }
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                {isGeneratingFrames ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>
                  {isGeneratingFrames
                    ? "Membuat gambar..."
                    : frameCostEstimate.label}
                </span>
              </button>
              {allFramesHaveImages && (
                <button
                  type="button"
                  disabled={!AI_VIDEO_ENABLED}
                  title={!AI_VIDEO_ENABLED ? AI_VIDEO_DISABLED_MESSAGE : undefined}
                  onClick={() => {
                    if (!AI_VIDEO_ENABLED) return;
                    setState((p) => ({ ...p, step: 3 }));
                  }}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    !AI_VIDEO_ENABLED
                      ? "bg-white/6 text-zinc-400 border border-white/10 opacity-65 cursor-not-allowed"
                      : "bg-emerald-600 text-white hover:bg-emerald-500"
                  }`}
                >
                  {!AI_VIDEO_ENABLED ? (
                    <Lock className="w-4 h-4" />
                  ) : (
                    <Film className="w-4 h-4" />
                  )}
                  <span>
                    {!AI_VIDEO_ENABLED ? "Video (nonaktif)" : "Lanjut ke Video"}
                  </span>
                </button>
              )}
            </div>
          </div>

          <DeepInfraMissingKeyNotice
            missingKey={imageProviderStatus.missingDeepInfraKey}
          />

          {!liveCriticReport.passed && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
              <strong className="text-rose-300">Ditahan Kritikus:</strong>{" "}
              {liveCriticReport.issues[0]}
            </div>
          )}

          {fallbackModelNotice && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200">
              {fallbackModelNotice}
            </div>
          )}

          {queueItems.length > 0 && (
            <ProgressList
              title="Progres lembar karakter & frame"
              items={queueItems}
              running={isGeneratingFrames}
              onCancel={() => abortRef.current?.abort()}
              onRetryItem={(id) =>
                executeGenerateCharactersAndFrames(true, new Set([id]))
              }
              onRetryAllFailed={() => {
                const failed = new Set(
                  queueItems.filter((i) => i.status === "error").map((i) => i.id)
                );
                if (failed.size > 0) executeGenerateCharactersAndFrames(true, failed);
              }}
            />
          )}

          {frameError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-rose-300">{frameError}</p>
              <div className="flex items-center gap-2">
                {!isGeneratingFrames && (
                  <button
                    type="button"
                    onClick={handleRequestGenerateAllFrames}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                  >
                    Coba lagi
                  </button>
                )}
              </div>
            </div>
          )}

          {(() => {
            const bible = buildStoryBibleFromState();
            void sharedBibleRev;
            const sharedBible = loadSharedStoryBible();
            const missingChars = state.characters.filter((c) => !c.sheetAssetId).length;
            const missingFrames = state.frames.filter((f) => !f.imageAssetId).length;
            const costImages =
              missingChars + missingFrames > 0
                ? missingChars + missingFrames
                : state.characters.length + state.frames.length;
            const baseCostSummary = CostGuardAgent.summarizePlanCost({
              textCalls: state.lastPlanTextCalls ?? 1 + state.frames.length,
              images: costImages,
            });
            const costSummary =
              imageProviderStatus.isDeepInfra && costImages > 0
                ? {
                    ...baseCostSummary,
                    label: `${baseCostSummary.label} ${imageProviderStatus.costSuffix(costImages)}`,
                  }
                : baseCostSummary;
            return (
              <AgentPlanSummaryCard
                toolLabel="Storyboard"
                promptEngineerIsAi={true}
                bible={bible}
                sharedBible={sharedBible}
                projectLighting={state.lighting}
                criticReport={liveCriticReport}
                preGenCheck={{
                  passed: liveCriticReport.passed,
                  warnings: liveCriticReport.issues,
                  checkedItems: state.frames.length,
                }}
                costSummary={costSummary}
                sharedSyncedNotice={sharedSyncedNotice}
                onSyncSharedBible={() => {
                  saveSharedStoryBible(bible);
                  setSharedBibleRev((r) => r + 1);
                  setSharedSyncedNotice("Tersimpan ke Buku Bersama");
                  setTimeout(() => setSharedSyncedNotice(""), 2500);
                }}
              />
            );
          })()}

          {/* Target model video (format motion prompt saja, tersimpan per proyek) */}
          <section
            aria-label="Target model video"
            className="rounded-xl bg-[#11141B] border border-white/8 p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-[220px] flex-1">
                <label
                  htmlFor="sb-target-video-model-frames"
                  className="block text-sm font-semibold text-zinc-50"
                >
                  Target model video
                </label>
                <p className="text-xs text-zinc-400">
                  Hanya memformat ulang prompt gerak video di panel &ldquo;Lihat prompt&rdquo; dari data adegan yang sama — tidak merencanakan ulang dan tidak mengubah prompt gambar final.
                </p>
              </div>
              <select
                id="sb-target-video-model-frames"
                aria-label="Target model video"
                value={selectedVideoModelSpec.id}
                onChange={(e) =>
                  setState((p) => ({
                    ...p,
                    targetVideoModel: normalizeTargetVideoModel(e.target.value),
                  }))
                }
                className="rounded-lg bg-[#090B0F] border border-white/15 px-3 py-2 text-xs font-medium text-zinc-100 focus:outline-none focus:border-blue-500 min-w-[220px]"
              >
                {TARGET_VIDEO_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="rounded-lg bg-[#090B0F] border border-white/6 px-3 py-2 text-[11px] text-zinc-300 space-y-1">
              <p>
                <span className="font-semibold text-blue-300">
                  Formula {selectedVideoModelSpec.label}:
                </span>{" "}
                {selectedVideoModelSpec.formulaLabel} — {selectedVideoModelSpec.formulaSummary}
              </p>
              <p className="text-zinc-400">
                <span className="font-medium text-zinc-300">Batas durasi/rasio:</span>{" "}
                {selectedVideoModelSpec.durationRatioNote}
              </p>
              <p className="text-amber-200/90">
                <span className="font-medium">Penjaga Biaya:</span> {HONEST_VIDEO_COST_NOTE}
              </p>
            </div>
          </section>

          {/* Buku Karakter & Lokasi */}
          <section className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-zinc-50">
                Buku karakter & lingkungan
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Semua detail di bawah otomatis disertakan bersama lembar karakter agar wajah, pakaian, dan cahaya konsisten.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Lokasi utama
                </label>
                <input
                  type="text"
                  value={state.location}
                  onChange={(e) =>
                    setState((p) => ({ ...p, location: e.target.value }))
                  }
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Pencahayaan & atmosfer
                </label>
                <input
                  type="text"
                  value={state.lighting}
                  onChange={(e) =>
                    setState((p) => ({ ...p, lighting: e.target.value }))
                  }
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {state.characters.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-xl bg-[#090B0F] border border-white/8 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={ch.name}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          characters: p.characters.map((c) =>
                            c.id === ch.id ? { ...c, name: e.target.value } : c
                          ),
                        }))
                      }
                      className="font-semibold text-sm text-zinc-100 bg-transparent border-b border-white/10 focus:border-blue-500 focus:outline-none pb-0.5"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={regeneratingCharId === ch.id}
                        onClick={() => handleRegenerateChar(ch.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${
                            regeneratingCharId === ch.id ? "animate-spin" : ""
                          }`}
                        />
                        <span>Buat ulang</span>
                      </button>
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 cursor-pointer whitespace-nowrap shrink-0">
                        <Upload className="w-3 h-3" />
                        <span>Ganti dengan gambar saya</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => handleReplaceCharImage(ch.id, e)}
                        />
                      </label>
                    </div>
                  </div>

                  {ch.sheetAssetId && (
                    <div className="rounded-lg overflow-hidden border border-white/10 aspect-video bg-[#11141B]">
                      <BlobImage
                        assetId={ch.sheetAssetId}
                        alt={`Lembar karakter ${ch.name}`}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-zinc-500">Wajah</span>
                      <input
                        type="text"
                        value={ch.face}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, face: e.target.value } : c
                            ),
                          }))
                        }
                        className="mt-0.5 w-full rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <span className="text-zinc-500">Rambut</span>
                      <input
                        type="text"
                        value={ch.hair}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, hair: e.target.value } : c
                            ),
                          }))
                        }
                        className="mt-0.5 w-full rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <span className="text-zinc-500">Usia</span>
                      <input
                        type="text"
                        value={ch.age}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, age: e.target.value } : c
                            ),
                          }))
                        }
                        className="mt-0.5 w-full rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <span className="text-zinc-500">Warna ciri khas</span>
                      <input
                        type="text"
                        value={ch.signatureColors}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id
                                ? { ...c, signatureColors: e.target.value }
                                : c
                            ),
                          }))
                        }
                        className="mt-0.5 w-full rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="col-span-2">
                      <span className="text-zinc-500">Pakaian</span>
                      <input
                        type="text"
                        value={ch.outfit}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, outfit: e.target.value } : c
                            ),
                          }))
                        }
                        className="mt-0.5 w-full rounded bg-[#11141B] border border-white/8 px-2 py-1 text-zinc-200 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Daftar Frame */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-zinc-50">
                Rangkaian Frame ({state.frames.length})
              </h2>
              {(() => {
                const readySheets = state.characters.filter((c) => Boolean(c.sheetAssetId)).length;
                const effectiveSheets = readySheets > 0 ? readySheets : state.characters.length;
                const maxPrev = state.frames.length > 1 ? 1 : 0;
                const maxTotalSent = Math.min(
                  10,
                  effectiveSheets + state.userReferences.length + maxPrev
                );
                return (
                  <p className="text-[11px] text-zinc-400">
                    Referensi tiap frame (urutan: 1. lembar karakter, 2. unggahan saya, 3. frame sebelumnya):{" "}
                    <span className="font-mono text-zinc-200">
                      lembar karakter {effectiveSheets} + unggahan saya {state.userReferences.length}/4 + frame sebelumnya 0–{maxPrev} — total dikirim maks. {maxTotalSent}/10
                    </span>
                  </p>
                );
              })()}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {state.frames.map((fr, idx) => {
                const bundle = buildFramePromptBundle(fr, idx);
                const resolvedTempo = fr.tempo ?? "sedang";
                const resolvedMotion = DirectorAgent.normalizeCameraMotion(
                  fr.cameraMotion,
                  resolvedTempo
                );
                const resolvedVoiceDir =
                  fr.voiceDirection ??
                  VoiceDirectorAgent.normalizeDirection(undefined, resolvedTempo, {
                    sceneIndex: idx,
                    text: fr.narration || fr.prompt,
                  });
                const isRenderingThisAudio = renderingAudioFrameId === fr.id;
                const frameAudioErr = frameAudioErrors[fr.id];
                return (
                <div
                  key={fr.id}
                  className="rounded-xl bg-[#11141B] border border-white/8 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs text-zinc-400">
                      <span className="font-mono font-semibold text-zinc-100 tabular-nums">
                        Frame {idx + 1}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>{fr.cameraAngle}</span>
                    </div>

                    <div className="flex items-center gap-1">
                      {fr.imageAssetId && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxFrame({
                                index: idx,
                                assetId: fr.imageAssetId!,
                                prompt: fr.prompt,
                              })
                            }
                            title="Lihat besar"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/6"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadSingleFrame(fr, idx)}
                            title="Unduh frame"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/6"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={regeneratingFrameId === fr.id}
                        onClick={() => handleRegenerateFrame(fr.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${
                            regeneratingFrameId === fr.id ? "animate-spin" : ""
                          }`}
                        />
                        <span>Buat ulang</span>
                      </button>
                    </div>
                  </div>

                  {fr.imageAssetId && (
                    <div
                      onClick={() =>
                        setLightboxFrame({
                          index: idx,
                          assetId: fr.imageAssetId!,
                          prompt: fr.prompt,
                        })
                      }
                      className="rounded-lg overflow-hidden border border-white/10 bg-[#090B0F] aspect-video cursor-pointer"
                    >
                      <BlobImage
                        assetId={fr.imageAssetId}
                        alt={`Frame ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                        Prompt adegan frame (dapat diedit)
                      </label>
                      <textarea
                        rows={3}
                        value={fr.prompt}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            frames: p.frames.map((item) =>
                              item.id === fr.id
                                ? { ...item, prompt: e.target.value }
                                : item
                            ),
                          }))
                        }
                        placeholder="Isi deskripsi adegan frame..."
                        className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                      />
                      {(!fr.prompt.trim() || !bundle.imagePrompt.trim()) && (
                        <p className="mt-1 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded px-2 py-1">
                          {!fr.prompt.trim()
                            ? `Frame ${idx + 1}: Prompt adegan kosong — isi dulu sebelum generate.`
                            : `Frame ${idx + 1}: Prompt gambar final kosong — isi dulu sebelum generate.`}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                          Sudut kamera
                        </label>
                        <input
                          type="text"
                          value={fr.cameraAngle}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              frames: p.frames.map((item) =>
                                item.id === fr.id
                                  ? { ...item, cameraAngle: e.target.value }
                                  : item
                              ),
                            }))
                          }
                          className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                          Tempo
                        </label>
                        <select
                          value={resolvedTempo}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              frames: p.frames.map((item) =>
                                item.id === fr.id
                                  ? { ...item, tempo: e.target.value as AgentTempo }
                                  : item
                              ),
                            }))
                          }
                          className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                        >
                          <option value="lambat">Lambat</option>
                          <option value="sedang">Sedang</option>
                          <option value="cepat">Cepat</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                          Durasi (maks 8 dtk)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={8}
                          step={0.5}
                          value={fr.durationSec}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const parsed = raw === "" ? 0 : Number(raw);
                            setState((p) => ({
                              ...p,
                              frames: p.frames.map((item) =>
                                item.id === fr.id
                                  ? {
                                      ...item,
                                      durationSec: Number.isFinite(parsed) ? parsed : 0,
                                    }
                                  : item
                              ),
                            }));
                          }}
                          className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs font-mono text-zinc-200 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    {(fr.durationSec > 8 || fr.durationSec < 2 || !Number.isFinite(fr.durationSec)) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded px-2.5 py-1.5">
                        <span>
                          {fr.durationSec > 8
                            ? `Frame ${idx + 1}: Durasi ${fr.durationSec} detik melebihi 8 detik — ubah ke ≤ 8 detik atau jepit ke 8 detik.`
                            : `Frame ${idx + 1}: Durasi harus antara 2–8 detik.`}
                        </span>
                        {fr.durationSec > 8 && (
                          <button
                            type="button"
                            onClick={() => {
                              const note = `Frame ${idx + 1}: Durasi melebihi 8 detik — dijepit ke 8 detik.`;
                              setState((p) => {
                                const prevReasons = p.criticReport?.repairReasons ?? [];
                                const nextReasons = prevReasons.includes(note)
                                  ? prevReasons
                                  : [...prevReasons, note];
                                return {
                                  ...p,
                                  frames: p.frames.map((item) =>
                                    item.id === fr.id ? { ...item, durationSec: 8 } : item
                                  ),
                                  criticReport: {
                                    checkedAt: Date.now(),
                                    passed: true,
                                    repairedOnce: true,
                                    issues: [],
                                    repairReasons: nextReasons,
                                    summary: `Kritikus menjepit durasi Frame ${idx + 1} ke 8 detik.`,
                                  },
                                };
                              });
                            }}
                            className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 font-medium whitespace-nowrap shrink-0"
                          >
                            Jepit ke 8 dtk
                          </button>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                          Lokasi adegan (Setting frame ini)
                        </label>
                        <input
                          type="text"
                          value={fr.location ?? ""}
                          placeholder={bundle.resolvedLocation || state.location || "Lokasi adegan"}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              frames: p.frames.map((item) =>
                                item.id === fr.id
                                  ? { ...item, location: e.target.value }
                                  : item
                              ),
                            }))
                          }
                          className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                          Catatan sambungan adegan (Sutradara)
                        </label>
                        <input
                          type="text"
                          value={fr.continuityNote}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              frames: p.frames.map((item) =>
                                item.id === fr.id
                                  ? { ...item, continuityNote: e.target.value }
                                  : item
                              ),
                            }))
                          }
                          className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                        Narasi frame (untuk suara TTS)
                      </label>
                      <textarea
                        rows={2}
                        value={fr.narration ?? ""}
                        placeholder="Isi narasi singkat yang akan dibacakan untuk frame ini..."
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            frames: p.frames.map((item) =>
                              item.id === fr.id
                                ? { ...item, narration: e.target.value }
                                : item
                            ),
                          }))
                        }
                        className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 resize-none"
                      />
                    </div>

                    <div className="rounded-lg bg-[#090B0F] border border-white/8 p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleRenderFrameAudioOnly(fr.id)}
                          disabled={isRenderingThisAudio}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-white/8 hover:bg-white/12 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-medium text-zinc-100 transition-colors"
                        >
                          {isRenderingThisAudio ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Merender suara...
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" />
                              Render suara frame ini saja
                            </>
                          )}
                        </button>
                        {typeof fr.actualAudioSec === "number" && fr.actualAudioSec > 0 && (
                          <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                            {fr.actualAudioSec.toFixed(1)} dtk
                          </span>
                        )}
                      </div>
                      {frameAudioErr && (
                        <p className="text-[11px] text-rose-300">{frameAudioErr}</p>
                      )}
                      {fr.audioAssetId && (
                        <div className="pt-0.5 space-y-1.5">
                          <BlobAudio assetId={fr.audioAssetId} />
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            {fr.stylePromptApplied === true ? (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                Arahan suara dipakai
                                {fr.voiceApplied === true
                                  ? ` · voice_id dipakai (${fr.renderedVoiceName || "preset"})`
                                  : fr.voiceApplied === false
                                  ? " · voice bawaan model (voice_id ditolak)"
                                  : ""}
                              </span>
                            ) : fr.stylePromptApplied === false ? (
                              <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-200">
                                Arahan suara tidak didukung model, dirender tanpa arahan
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-400">
                                Dirender sebelum pelacakan arahan — render ulang untuk bukti status
                              </span>
                            )}
                          </div>
                          {fr.renderedNarration && (
                            <p className="text-[11px] text-zinc-400 break-words">
                              Teks dikirim ke TTS:{" "}
                              <span className="font-mono text-zinc-200">
                                &ldquo;{fr.renderedNarration}&rdquo;
                              </span>
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {framePromptErrors[fr.id] && (
                      <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded px-2.5 py-1.5">
                        {framePromptErrors[fr.id]}
                      </p>
                    )}

                    <PromptPreviewPanel
                      assembledImagePrompt={bundle.imagePrompt}
                      customImagePrompt={fr.customImagePrompt}
                      onChangeCustomPrompt={(val) =>
                        setState((p) => ({
                          ...p,
                          frames: p.frames.map((item) =>
                            item.id === fr.id
                              ? { ...item, customImagePrompt: val }
                              : item
                          ),
                        }))
                      }
                      videoPrompt={bundle.videoPrompt}
                      consistencyInjected={bundle.consistencyInjected}
                      cameraAngle={fr.cameraAngle}
                      cameraMotion={resolvedMotion}
                      tempo={resolvedTempo}
                      transitionNote={fr.continuityNote}
                      voiceDirection={resolvedVoiceDir}
                      ttsStylePrompt={bundle.ttsStylePrompt}
                      targetVideoModel={selectedVideoModelSpec.label}
                      modelFormulaLabel={selectedVideoModelSpec.formulaLabel}
                      negativePrompt={bundle.negativePrompt}
                      supportsNegativePrompt={selectedVideoModelSpec.supportsNegativePrompt}
                      negativePromptNote={selectedVideoModelSpec.negativePromptNote}
                      onRewritePromptWithAi={() => handleRewriteFramePromptWithAi(fr.id)}
                      rewritingPrompt={rewritingFrameId === fr.id}
                    />
                  </div>
                </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {state.step === 3 && (
        <div className="space-y-6">
          <div className="rounded-xl bg-[#11141B] border border-white/8 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-zinc-50">
                  Pilih metode video
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Gabungkan semua frame storyboard menjadi satu video utuh.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, step: 2 }))}
                className="px-3.5 py-2 rounded-lg text-sm font-medium bg-white/6 text-zinc-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                Kembali ke Frame
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, videoMode: "motion" }))}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  state.videoMode === "motion"
                    ? "bg-blue-600/15 border-blue-500/60"
                    : "bg-[#090B0F] border-white/8 hover:border-white/18"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-50">
                    Gerak halus (gratis, cepat)
                  </span>
                  <span className="text-xs font-mono text-emerald-400">
                    0 panggilan AI
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">
                  Menerapkan gerak kamera Ken Burns dan transisi crossfade antar frame secara lokal di browser.
                </p>
              </button>

              <button
                type="button"
                disabled={!AI_VIDEO_ENABLED}
                title={!AI_VIDEO_ENABLED ? AI_VIDEO_DISABLED_MESSAGE : undefined}
                onClick={() => {
                  if (!AI_VIDEO_ENABLED) return;
                  setState((p) => ({ ...p, videoMode: "ai" }));
                }}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  !AI_VIDEO_ENABLED
                    ? "bg-[#090B0F] border-white/8 opacity-60 cursor-not-allowed"
                    : state.videoMode === "ai"
                    ? "bg-blue-600/15 border-blue-500/60"
                    : "bg-[#090B0F] border-white/8 hover:border-white/18"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-50">
                    {!AI_VIDEO_ENABLED && <Lock className="w-3.5 h-3.5 text-amber-400" />}
                    <span>Video AI</span>
                  </span>
                  <span className="text-xs font-mono text-amber-400">
                    {!AI_VIDEO_ENABLED ? "Nonaktif sementara" : "Berbiaya tinggi"}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">
                  {!AI_VIDEO_ENABLED
                    ? AI_VIDEO_DISABLED_MESSAGE
                    : "Menghidupkan tiap frame menjadi klip video AI berdurasi 4–8 detik lalu menggabungkannya."}
                </p>
              </button>
            </div>

            <div className="rounded-xl bg-[#090B0F] border border-white/8 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <label
                    htmlFor="sb-target-video-model-video"
                    className="block text-xs font-semibold text-zinc-100"
                  >
                    Target model video (format prompt)
                  </label>
                  <p className="text-[11px] text-zinc-400">
                    Tersimpan per proyek dan dipakai untuk memformat prompt gerak video di tab Frames. Tidak memanggil layanan luar.
                  </p>
                </div>
                <select
                  id="sb-target-video-model-video"
                  aria-label="Target model video"
                  value={selectedVideoModelSpec.id}
                  onChange={(e) =>
                    setState((p) => ({
                      ...p,
                      targetVideoModel: normalizeTargetVideoModel(e.target.value),
                    }))
                  }
                  className="rounded-lg bg-[#11141B] border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-100 focus:outline-none focus:border-blue-500 min-w-[220px]"
                >
                  {TARGET_VIDEO_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-[11px] text-zinc-400">
                <span className="font-medium text-zinc-300">Batas durasi/rasio:</span>{" "}
                {selectedVideoModelSpec.durationRatioNote}
              </p>
              <p className="text-[11px] text-amber-200/90">
                <span className="font-medium">Penjaga Biaya:</span> {HONEST_VIDEO_COST_NOTE}
              </p>
            </div>

            {state.videoMode === "ai" && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-2.5 max-w-xl">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-200 leading-relaxed">
                    Mode Video AI memanggil model generasi video untuk setiap frame ({state.frames.length} klip) dan membutuhkan biaya kuota yang besar serta waktu pemrosesan lebih lama.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-zinc-300">Durasi klip:</label>
                  <select
                    value={state.aiClipDurationSec}
                    onChange={(e) =>
                      setState((p) => ({
                        ...p,
                        aiClipDurationSec: Number(e.target.value),
                      }))
                    }
                    className="rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs font-mono text-zinc-100"
                  >
                    {[4, 5, 6, 7, 8].map((sec) => (
                      <option key={sec} value={sec}>
                        {sec} detik
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/8">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 border border-white/10 hover:bg-white/10 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                  <Music className="w-3.5 h-3.5" />
                  <span>
                    {state.bgMusicName
                      ? `Musik: ${state.bgMusicName}`
                      : "Tambah musik latar (opsional)"}
                  </span>
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={handleUploadMusic}
                  />
                </label>

                {state.bgMusicAssetId && (
                  <>
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <span>Volume</span>
                      <input
                        type="range"
                        min={5}
                        max={80}
                        value={Math.round(state.bgMusicVolume * 100)}
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            bgMusicVolume: Number(e.target.value) / 100,
                          }))
                        }
                        className="w-24 accent-blue-500"
                      />
                      <span className="font-mono tabular-nums">
                        {Math.round(state.bgMusicVolume * 100)}%
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setState((p) => ({
                          ...p,
                          bgMusicAssetId: undefined,
                          bgMusicName: undefined,
                        }))
                      }
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400"
                      title="Hapus musik"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={isBuildingVideo}
                onClick={handleRequestBuildVideo}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {isBuildingVideo ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                <span>
                  {isBuildingVideo ? "Memproses video..." : videoCostEstimate.label}
                </span>
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              <span className="text-amber-300 font-medium">Biarkan tab ini terlihat sampai render selesai.</span>{" "}
              Perakitan video akhir berjalan di browser dengan kecepatan sekitar real-time.
            </p>
          </div>

          {videoQueueItems.length > 0 && (
            <ProgressList
              title="Progres Video AI per frame"
              items={videoQueueItems}
              running={isBuildingVideo}
              onCancel={() => abortRef.current?.abort()}
              onRetryItem={(id) => executeBuildVideo(new Set([id]))}
              onRetryAllFailed={() => {
                const failed = new Set(
                  videoQueueItems.filter((i) => i.status === "error").map((i) => i.id)
                );
                if (failed.size > 0) executeBuildVideo(failed);
              }}
            />
          )}

          {renderProgress && isBuildingVideo && (
            <div className="rounded-xl bg-[#11141B] border border-blue-500/30 p-4 space-y-2">
              {renderProgress.tabInterrupted && (
                <div className="rounded-lg bg-amber-500/15 border border-amber-500/35 px-3 py-2 text-xs font-medium text-amber-200">
                  Render sempat terhenti karena tab disembunyikan. Biarkan tab ini terlihat sampai render selesai.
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
                  </span>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-rose-500/15 text-rose-300"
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
            </div>
          )}

          {aiVideoUnavailableMsg && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 space-y-3">
              <p className="text-sm text-amber-200">{aiVideoUnavailableMsg}</p>
              <button
                type="button"
                onClick={() => {
                  setAiVideoUnavailableMsg("");
                  setState((p) => ({ ...p, videoMode: "motion" }));
                }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                Pindah ke Gerak halus (gratis, cepat)
              </button>
            </div>
          )}

          {videoError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex items-center justify-between gap-3">
              <p className="text-sm text-rose-300">{videoError}</p>
              {!isBuildingVideo && (
                <button
                  type="button"
                  onClick={handleRequestBuildVideo}
                  className="px-3 py-1 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                >
                  Coba lagi
                </button>
              )}
            </div>
          )}

          {finalVideoBlob && (
            <VideoResultPanel
              title={state.title}
              videoBlob={finalVideoBlob}
              extension={state.finalVideoExt ?? "webm"}
              durationSec={state.finalVideoDurationSec ?? 0}
              aspectRatio={state.format}
              tabInterrupted={tabInterrupted}
              alreadySaved={Boolean(
                state.finalVideoAssetId && state.savedVideoAssetId === state.finalVideoAssetId
              )}
              onSaveToLibrary={handleSaveToLibrary}
              onConvertedMp4={async (mp4Blob) => {
                const assetId = await saveAssetBlob(mp4Blob, "video");
                setFinalVideoBlob(mp4Blob);
                setState((p) => ({
                  ...p,
                  finalVideoAssetId: assetId,
                  finalVideoExt: "mp4",
                }));
              }}
              onSendToMediaStudio={
                onSendToMediaStudio
                  ? async () => {
                      const bridgeClips: BridgeMediaPayload["clips"] = [];
                      for (let i = 0; i < state.frames.length; i++) {
                        const fr = state.frames[i];
                        if (state.videoMode === "ai" && fr.aiVideoAssetId) {
                          const vAsset = await getAsset(fr.aiVideoAssetId);
                          if (vAsset?.blob) {
                            bridgeClips.push({
                              kind: "video",
                              blob: vAsset.blob,
                              durationSec: state.aiClipDurationSec,
                              name: `Frame-${i + 1}.mp4`,
                              track: "VID",
                            });
                          }
                        } else if (fr.imageAssetId) {
                          const imgAsset = await getAsset(fr.imageAssetId);
                          if (imgAsset?.blob) {
                            bridgeClips.push({
                              kind: "image",
                              blob: imgAsset.blob,
                              durationSec: fr.durationSec || DEFAULT_FRAME_DURATION,
                              name: `Frame-${i + 1}.png`,
                              track: "VID",
                            });
                          }
                        }
                      }
                      if (state.bgMusicAssetId) {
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
                      }
                      if (bridgeClips.length === 0 && finalVideoBlob) {
                        bridgeClips.push({
                          kind: "video",
                          blob: finalVideoBlob,
                          durationSec: state.finalVideoDurationSec || 10,
                          name: `${state.title || "Storyboard"}.${state.finalVideoExt ?? "webm"}`,
                          track: "VID",
                        });
                      }
                      await onSendToMediaStudio({
                        title: state.title || "Storyboard",
                        aspectRatio: state.format,
                        transcriptionLanguage: normalizeLanguageOption(state.language),
                        clips: bridgeClips,
                      });
                    }
                  : undefined
              }
            />
          )}
        </div>
      )}

      {lightboxFrame && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setLightboxFrame(null)}
        >
          <div
            className="max-w-4xl w-full rounded-2xl bg-[#11141B] border border-white/12 p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">
                Frame {lightboxFrame.index + 1}
              </span>
              <button
                type="button"
                onClick={() => setLightboxFrame(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-black max-h-[72vh] flex justify-center">
              <BlobImage
                assetId={lightboxFrame.assetId}
                alt={`Frame ${lightboxFrame.index + 1}`}
                className="max-h-[72vh] w-auto object-contain"
              />
            </div>
            <p className="text-xs text-zinc-400">{lightboxFrame.prompt}</p>
          </div>
        </div>
      )}

      <ConfirmCost
        open={confirmOpen}
        estimate={pendingEstimate}
        limitCheck={pendingLimitCheck}
        warningText={
          pendingAction === "video"
            ? "Pembuatan Video AI menggunakan model video per frame dengan biaya jauh lebih tinggi daripada gambar diam."
            : undefined
        }
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (pendingAction === "frames") {
            executeGenerateCharactersAndFrames(pendingFramesOnlyMissing);
          } else if (pendingAction === "video") {
            executeBuildVideo();
          }
        }}
      />
    </div>
  );
}
