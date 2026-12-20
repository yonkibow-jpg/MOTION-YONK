import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Film,
  Image as ImageIcon,
  Loader2,
  Lock,
  Music,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Volume2,
} from "lucide-react";
import { ConfirmCost } from "../components/shared/ConfirmCost";
import { BlobAudio, BlobImage, BlobVideo } from "../components/shared/BlobMedia";
import { ProgressList } from "../components/shared/ProgressList";
import { ScriptUploadButton } from "../components/shared/ScriptUploadButton";
import { StepHeader } from "../components/shared/StepHeader";
import { StylePicker } from "../components/shared/StylePicker";
import { VideoResultPanel } from "../components/shared/VideoResultPanel";
import {
  AgentPlanSummaryCard,
  PromptPreviewPanel,
} from "../components/shared/AgentInspector";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguageOption,
  SUPPORTED_LANGUAGES,
} from "../config/languages";
import { TTS_VOICES, TtsVoiceId } from "../config/models";
import { normalizeSeriesStyleId, SERIES_STYLES } from "../config/styles";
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
import { DEEPINFRA_MISSING_KEY_MESSAGE } from "../config/deepinfra";
import { useImageProviderStatus } from "../lib/imageProvider";
import { DeepInfraMissingKeyNotice } from "../components/shared/DeepInfraFallbackBanner";
import {
  AgentCriticReport,
  AgentStoryBible,
  AgentTempo,
  AgentVoiceDirection,
  ConsistencyGuardAgent,
  CostGuardAgent,
  DirectorAgent,
  PromptEngineerAgent,
  QualityCriticAgent,
  VoiceDirectorAgent,
  loadSharedStoryBible,
  pickExpectedCharacterTraits,
  runSeriesAgentsPlan,
  saveSharedStoryBible,
} from "../lib/agents";
import {
  pickRandomMotion,
  renderVideo,
  RenderProgress,
  TimelineClip,
  TransitionType,
} from "../lib/assembler";
import {
  checkSessionCostLimit,
  CostEstimate,
  estimateSeriesEpisodeCost,
  estimateSeriesScriptCost,
  SessionCostLimitCheck,
} from "../lib/cost";
import { BridgeMediaPayload } from "../lib/mediaStudioUtils";
import { QueueItemState } from "../lib/queue";
import { calculateCostScore, formatCostScore } from "../lib/usage";
import {
  addToLibrary,
  getAsset,
  getLatestProjectByTool,
  getProject,
  saveAssetBlob,
  saveProject,
} from "../lib/store";

type SeriesFormat = "9:16" | "16:9";
type ProductionMode = "voice-image" | "video";
type VideoQuality = "draft" | "standard";
type ShotStatus = "pending" | "ready" | "error" | "blocked";

interface SeriesCharacter {
  id: string;
  name: string;
  age: string;
  face: string;
  hair: string;
  outfit: string;
  signatureColors: string;
  voiceTraits: string;
  voiceId: TtsVoiceId;
  sheetAssetId?: string;
  locked: boolean;
  lastError?: string;
}

interface SeriesLocation {
  id: string;
  name: string;
  visualDescription: string;
  lighting: string;
  sheetAssetId?: string;
  locked: boolean;
  lastError?: string;
}

interface SeriesShot {
  id: string;
  sceneTitle: string;
  locationName: string;
  visualDescription: string;
  cameraAngle: string;
  cameraMotion?: string;
  tempo?: AgentTempo;
  transitionNote?: string;
  voiceDirection?: AgentVoiceDirection;
  customImagePrompt?: string;
  speaker: string;
  dialogue: string;
  durationSec: number;
  status: ShotStatus;
  errorMessage?: string;
  startImageAssetId?: string;
  audioAssetId?: string;
  actualAudioSec?: number;
  aiVideoAssetId?: string;
}

interface SeriesEpisode {
  id: string;
  title: string;
  summary: string;
  shots: SeriesShot[];
  finalVideoAssetId?: string;
  finalVideoExt?: "mp4" | "webm";
  finalVideoDurationSec?: number;
  savedVideoAssetId?: string;
}

interface SeriesProjectState {
  id: string;
  step: 1 | 2;
  scriptText: string;
  styleId: string;
  format: SeriesFormat;
  language: string;
  visualDirection?: string;
  useSharedBible?: boolean;
  productionMode: ProductionMode;
  videoQuality: VideoQuality;
  captionsEnabled: boolean;
  transition: TransitionType;
  bgMusicAssetId?: string;
  bgMusicName?: string;
  bgMusicVolume: number;
  title: string;
  characters: SeriesCharacter[];
  locations: SeriesLocation[];
  episodes: SeriesEpisode[];
  criticReport?: AgentCriticReport | null;
}

function createDefaultSeries(): SeriesProjectState {
  return {
    id: `sr_${crypto.randomUUID()}`,
    step: 1,
    scriptText: "",
    styleId: SERIES_STYLES[0].id,
    format: "9:16",
    language: DEFAULT_LANGUAGE,
    visualDirection: "",
    useSharedBible: true,
    productionMode: "voice-image",
    videoQuality: "draft",
    captionsEnabled: true,
    transition: "dissolve",
    bgMusicVolume: 0.15,
    title: "Serial Baru",
    characters: [],
    locations: [],
    episodes: [],
    criticReport: null,
  };
}

function splitDialogueIntoChunks(dialogue: string, maxWords = 10): string[] {
  const words = dialogue.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [dialogue.trim()];
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(" "));
  }
  return chunks;
}

interface SeriesPageProps {
  initialProjectId?: string | null;
  onConsumeInitialProject?: () => void;
  onBackToHub?: () => void;
  onSendToMediaStudio?: (payload: BridgeMediaPayload) => Promise<void>;
}

export function SeriesPage({
  initialProjectId,
  onConsumeInitialProject,
  onBackToHub,
  onSendToMediaStudio,
}: SeriesPageProps) {
  const [state, setState] = useState<SeriesProjectState>(createDefaultSeries);
  const [hydrated, setHydrated] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const [uploadError, setUploadError] = useState("");
  const [uploadResetKey, setUploadResetKey] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState("");
  const [analyzeErrorDetail, setAnalyzeErrorDetail] = useState("");
  const [analyzeErrorAgentId, setAnalyzeErrorAgentId] = useState<AgentId | null>(null);
  const [fallbackModelNotice, setFallbackModelNotice] = useState("");

  // Active tab in Step 2: "sheets" or episode id
  const [activeSubTab, setActiveSubTab] = useState<string>("sheets");

  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<CostEstimate | null>(null);
  const [pendingLimitCheck, setPendingLimitCheck] = useState<SessionCostLimitCheck | null>(null);
  const [pendingAction, setPendingAction] = useState<
    { type: "sheets" } | { type: "episode"; episodeId: string } | null
  >(null);

  const imageProviderStatus = useImageProviderStatus();
  const [isRunning, setIsRunning] = useState(false);
  const [queueItems, setQueueItems] = useState<QueueItemState[]>([]);
  const [runError, setRunError] = useState("");
  const [aiVideoUnavailableMsg, setAiVideoUnavailableMsg] = useState("");
  const [renderProgress, setRenderProgress] = useState<RenderProgress | null>(null);
  const [episodeVideoBlobs, setEpisodeVideoBlobs] = useState<Record<string, Blob>>({});
  const [episodeTabInterrupted, setEpisodeTabInterrupted] = useState<Record<string, boolean>>({});
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [sharedSyncedNotice, setSharedSyncedNotice] = useState("");
  const [sharedBibleRev, setSharedBibleRev] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const activeBatchRef = useRef<{ type: "sheets" } | { type: "episode"; episodeId: string } | null>(
    null
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let active = true;
    async function load() {
      const rec = initialProjectId
        ? await getProject<SeriesProjectState>(initialProjectId)
        : await getLatestProjectByTool<SeriesProjectState>("series");
      if (!active) return;
      if (rec?.data) {
        setState({
          ...rec.data,
          productionMode:
            !AI_VIDEO_ENABLED && rec.data.productionMode === "video"
              ? "voice-image"
              : rec.data.productionMode,
          styleId: normalizeSeriesStyleId(rec.data.styleId),
          format: rec.data.format === "16:9" ? "16:9" : "9:16",
          language: normalizeLanguageOption(rec.data.language),
          visualDirection: rec.data.visualDirection ?? "",
          useSharedBible: rec.data.useSharedBible ?? true,
          criticReport: rec.data.criticReport ?? null,
        });
        if (rec.data.episodes.length > 0 && rec.data.characters.every((c) => c.sheetAssetId)) {
          setActiveSubTab(rec.data.episodes[0].id);
        } else {
          setActiveSubTab("sheets");
        }
        const loadedVideos: Record<string, Blob> = {};
        for (const ep of rec.data.episodes) {
          if (ep.finalVideoAssetId) {
            const asset = await getAsset(ep.finalVideoAssetId);
            if (asset?.blob) loadedVideos[ep.id] = asset.blob;
          }
        }
        if (active) setEpisodeVideoBlobs(loadedVideos);
      }
      if (initialProjectId) onConsumeInitialProject?.();
      setHydrated(true);
    }
    load();
    return () => {
      active = false;
    };
  }, [initialProjectId, onConsumeInitialProject]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => {
      saveProject({
        id: state.id,
        tool: "series",
        title: state.title || "Serial Tanpa Judul",
        updatedAt: Date.now(),
        data: state,
      }).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [state, hydrated]);

  const handleResetProject = async () => {
    abortRef.current?.abort();
    previewAudioRef.current?.pause();
    const fresh = createDefaultSeries();
    setState(fresh);
    setEpisodeVideoBlobs({});
    setEpisodeTabInterrupted({});
    setQueueItems([]);
    setRenderProgress(null);
    setConfirmOpen(false);
    setPendingAction(null);
    setUploadError("");
    setUploadResetKey((k) => k + 1);
    setRunError("");
    setAiVideoUnavailableMsg("");
    setAnalyzeError("");
    setAnalyzeErrorDetail("");
    setFallbackModelNotice("");
    setActiveSubTab("sheets");
    setMoreOpen(false);
    await saveProject({
      id: fresh.id,
      tool: "series",
      title: fresh.title,
      updatedAt: Date.now(),
      data: fresh,
    }).catch(() => {});
  };

  const handleAnalyzeScript = async () => {
    if (!state.scriptText.trim()) {
      setAnalyzeError("Tempel naskah atau unggah berkas naskah terlebih dahulu.");
      setAnalyzeErrorDetail("");
      return;
    }

    setAnalyzing(true);
    setAnalyzeError("");
    setAnalyzeErrorDetail("");
    setFallbackModelNotice("");
    setSharedSyncedNotice("");

    const selectedStyle =
      SERIES_STYLES.find((s) => s.id === state.styleId) ?? SERIES_STYLES[0];

    try {
      const sharedBible =
        state.useSharedBible !== false ? loadSharedStoryBible() : null;
      const plan = await runSeriesAgentsPlan({
        scriptText: state.scriptText,
        styleName: selectedStyle.name,
        styleSentence: selectedStyle.styleSentence,
        format: state.format,
        language: state.language,
        visualDirection: state.visualDirection,
        validVoices: TTS_VOICES.map((v) => v.id),
        sharedBible,
        onFallbackModelUsed: ({ modelUsed }) => {
          setFallbackModelNotice(`Memakai model cadangan: ${modelUsed}`);
        },
      });

      const validVoiceIds = new Set(TTS_VOICES.map((v) => v.id));

      const characters: SeriesCharacter[] = plan.characters.map((c, idx) => {
        const picked = validVoiceIds.has(c.suggestedVoice as TtsVoiceId)
          ? (c.suggestedVoice as TtsVoiceId)
          : TTS_VOICES[idx % TTS_VOICES.length].id;
        return {
          id: c.id || `char_${crypto.randomUUID()}`,
          name: c.name,
          age: c.age,
          face: c.face,
          hair: c.hair,
          outfit: c.outfit,
          signatureColors: c.signatureColors,
          voiceTraits: c.voiceTraits,
          voiceId: picked,
          locked: false,
        };
      });

      const locations: SeriesLocation[] = plan.locations.map((l) => ({
        id: l.id || `loc_${crypto.randomUUID()}`,
        name: l.name,
        visualDescription: l.visualDescription,
        lighting: l.lighting || "Cahaya alami konsisten",
        locked: false,
      }));

      const episodes: SeriesEpisode[] = plan.episodes.map((ep) => ({
        id: `ep_${crypto.randomUUID()}`,
        title: ep.title,
        summary: ep.summary,
        shots: ep.shots.map((sh) => ({
          id: `shot_${crypto.randomUUID()}`,
          sceneTitle: sh.sceneTitle,
          locationName: sh.locationName || locations[0]?.name || "",
          visualDescription: sh.visualDescription,
          cameraAngle: sh.cameraAngle,
          cameraMotion: sh.cameraMotion,
          tempo: sh.tempo,
          transitionNote: sh.transitionNote,
          voiceDirection: sh.voiceDirection,
          speaker: sh.speaker,
          dialogue: sh.dialogue,
          durationSec: sh.durationSec,
          status: "pending",
        })),
      }));

      if (!episodes.length) {
        throw new Error("AI tidak menghasilkan daftar episode. Coba perjelas naskah Anda.");
      }

      setState((p) => ({
        ...p,
        step: 2,
        title: plan.title || "Serial Baru",
        characters,
        locations,
        episodes,
        criticReport: plan.criticReport,
      }));
      setActiveSubTab("sheets");
    } catch (err) {
      setAnalyzeError(
        err instanceof Error ? err.message : "Gagal menganalisis naskah menjadi serial."
      );
      setAnalyzeErrorDetail(getErrorDetail(err));
      setAnalyzeErrorAgentId(isDeepInfraError(err) ? getErrorAgentId(err) ?? "penulis_cerita" : null);
    } finally {
      setAnalyzing(false);
    }
  };

  const handlePreviewVoice = async (voiceId: TtsVoiceId, traits?: string) => {
    setPreviewingVoice(voiceId);
    try {
      const voice = TTS_VOICES.find((v) => v.id === voiceId) ?? TTS_VOICES[0];
      const { wavBlob } = await generateTts({
        text: voice.sampleText,
        voiceName: voiceId,
        stylePrompt: traits || undefined,
      });
      const url = URL.createObjectURL(wavBlob);
      previewAudioRef.current?.pause();
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch {
      // Ignore audio preview failure silently or show error
    } finally {
      setPreviewingVoice(null);
    }
  };

  const buildSeriesBibleFromState = (snap: SeriesProjectState = stateRef.current): AgentStoryBible => ({
    title: snap.title.trim() || "Serial Baru",
    location: snap.locations[0]?.name || "",
    lighting: snap.locations[0]?.lighting || "Cahaya alami konsisten",
    characters: snap.characters.map((c) => ({
      id: c.id,
      name: c.name,
      face: c.face,
      hair: c.hair,
      age: c.age,
      outfit: c.outfit,
      signatureColors: c.signatureColors,
      voiceTraits: c.voiceTraits,
    })),
    locations: snap.locations.map((l) => ({
      id: l.id,
      name: l.name,
      visualDescription: l.visualDescription,
      lighting: l.lighting,
    })),
    sourceTool: "series",
    updatedAt: Date.now(),
  });

  const buildShotPromptBundle = (
    shot: SeriesShot,
    snap: SeriesProjectState = stateRef.current,
    options?: { forceRebuild?: boolean }
  ) => {
    const style = SERIES_STYLES.find((s) => s.id === snap.styleId) ?? SERIES_STYLES[0];
    const matchedLoc = snap.locations.find(
      (l) => l.name.toLowerCase() === shot.locationName.toLowerCase()
    );
    const speakerChar = snap.characters.find(
      (c) => c.name.toLowerCase() === shot.speaker.toLowerCase()
    );
    const baseBible = buildSeriesBibleFromState(snap);
    const shotBible: AgentStoryBible = {
      ...baseBible,
      location: matchedLoc?.name || shot.locationName || baseBible.location,
      lighting: matchedLoc?.lighting || baseBible.lighting,
    };
    const relevantCharNames = ConsistencyGuardAgent.detectRelevantCharacters(shotBible, [
      shot.visualDescription,
      shot.speaker,
      shot.dialogue,
    ]);

    return PromptEngineerAgent.buildBundle({
      mode: "image",
      subjectAndAction: shot.visualDescription.trim()
        ? shot.sceneTitle.trim() &&
          !shot.visualDescription.toLowerCase().includes(shot.sceneTitle.trim().toLowerCase())
          ? `${shot.visualDescription.trim().replace(/[.]+$/, "")}. Scene: ${shot.sceneTitle.trim()}`
          : shot.visualDescription.trim()
        : "",
      compositionOrCamera: shot.cameraAngle,
      cameraMotion: shot.cameraMotion,
      tempo: shot.tempo ?? "sedang",
      transitionNote: shot.transitionNote,
      styleSentence: style.styleSentence,
      aspectRatio: snap.format,
      visualDirection: snap.visualDirection,
      bible: shotBible,
      projectLighting: shotBible.lighting,
      focusCharacterNames: relevantCharNames,
      focusLocationName: matchedLoc?.name || shot.locationName,
      dialogueForVideo: shot.dialogue,
      voiceBaseHint: speakerChar?.voiceTraits,
      voiceDirection: shot.voiceDirection,
      language: snap.language,
      extraRules: "Match character and outfit references cleanly.",
      customImagePrompt: options?.forceRebuild ? undefined : shot.customImagePrompt,
    });
  };

  const evaluateSeriesCritic = (
    targetShots: SeriesShot[],
    snap: SeriesProjectState = stateRef.current
  ): AgentCriticReport => {
    const style = SERIES_STYLES.find((s) => s.id === snap.styleId) ?? SERIES_STYLES[0];
    const baseBible = buildSeriesBibleFromState(snap);
    return QualityCriticAgent.evaluatePlan({
      items: targetShots.map((sh, i) => {
        const bundle = buildShotPromptBundle(sh, snap);
        const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(baseBible, [
          sh.visualDescription,
          sh.speaker,
          sh.dialogue,
        ]);
        return {
          label: `Shot ${i + 1}`,
          scenePrompt: sh.visualDescription,
          imagePrompt: bundle.imagePrompt,
          styleSentence: style.styleSentence,
          aspectRatio: snap.format,
          durationSec: sh.durationSec,
          ttsStylePrompt:
            snap.productionMode === "voice-image" && sh.dialogue.trim()
              ? bundle.ttsStylePrompt
              : undefined,
          expectedCharacterNames: relevantChars,
          expectedCharacterTraits: pickExpectedCharacterTraits(baseBible, relevantChars),
          dialogs: sh.dialogue.trim() ? [sh.dialogue] : undefined,
          maxDialogWords: 10,
        };
      }),
      priorReport: snap.criticReport,
    });
  };

  const buildCharacterSheetPrompt = (ch: SeriesCharacter) => {
    const snap = stateRef.current;
    const style = SERIES_STYLES.find((s) => s.id === snap.styleId) ?? SERIES_STYLES[0];
    const baseBible = buildSeriesBibleFromState(snap);
    return PromptEngineerAgent.buildBundle({
      mode: "character-sheet",
      subjectAndAction: `${ch.name}, age: ${ch.age}, face: ${ch.face}, hair: ${ch.hair}, outfit: ${ch.outfit}, signature colors: ${ch.signatureColors}`,
      styleSentence: style.styleSentence,
      aspectRatio: "16:9",
      visualDirection: snap.visualDirection,
      bible: baseBible,
      projectLighting: baseBible.lighting,
      focusCharacterNames: [ch.name],
    }).imagePrompt;
  };

  const buildLocationSheetPrompt = (loc: SeriesLocation) => {
    const snap = stateRef.current;
    const style = SERIES_STYLES.find((s) => s.id === snap.styleId) ?? SERIES_STYLES[0];
    const baseBible = buildSeriesBibleFromState(snap);
    const activeLighting = loc.lighting || baseBible.lighting;
    return PromptEngineerAgent.buildBundle({
      mode: "location-sheet",
      subjectAndAction: `Location ${loc.name}: ${loc.visualDescription}`,
      styleSentence: style.styleSentence,
      aspectRatio: snap.format,
      visualDirection: snap.visualDirection,
      bible: {
        ...baseBible,
        location: loc.name,
        lighting: activeLighting,
      },
      projectLighting: activeLighting,
      focusLocationName: loc.name,
    }).imagePrompt;
  };

  const handleGenerateSingleCharacterSheet = async (charId: string) => {
    const ch = stateRef.current.characters.find((c) => c.id === charId);
    if (!ch || ch.locked) return;
    setBusyItemId(charId);
    setRunError("");
    setState((p) => ({
      ...p,
      characters: p.characters.map((c) =>
        c.id === charId ? { ...c, lastError: undefined } : c
      ),
    }));
    try {
      const { blob } = await generateImage({
        prompt: buildCharacterSheetPrompt(ch),
        aspectRatio: "16:9",
      });
      const assetId = await saveAssetBlob(blob, "image");
      await addToLibrary({
        title: `${stateRef.current.title.trim() || "Series"} — Karakter: ${ch.name}`,
        tool: "series",
        kind: "image",
        assetId,
        aspectRatio: "16:9",
      }).catch(() => {});
      setState((p) => ({
        ...p,
        characters: p.characters.map((c) =>
          c.id === charId ? { ...c, sheetAssetId: assetId, lastError: undefined } : c
        ),
      }));
    } catch (err) {
      const quotaHit = CostGuardAgent.isQuotaExhaustedError(err);
      const msg = quotaHit
        ? CostGuardAgent.friendlyQuotaStopMessage("image")
        : err instanceof Error
        ? err.message
        : "Gagal membuat lembar karakter.";
      if (quotaHit) setRunError(msg);
      setState((p) => ({
        ...p,
        characters: p.characters.map((c) =>
          c.id === charId ? { ...c, lastError: msg } : c
        ),
      }));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleUploadCharacterSheet = async (
    charId: string,
    e: ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ch = stateRef.current.characters.find((c) => c.id === charId);
    if (ch?.locked) return;
    const assetId = await saveAssetBlob(file, "image");
    setState((p) => ({
      ...p,
      characters: p.characters.map((c) =>
        c.id === charId ? { ...c, sheetAssetId: assetId, lastError: undefined } : c
      ),
    }));
    e.target.value = "";
  };

  const handleGenerateSingleLocationSheet = async (locId: string) => {
    const loc = stateRef.current.locations.find((l) => l.id === locId);
    if (!loc || loc.locked) return;
    setBusyItemId(locId);
    setRunError("");
    setState((p) => ({
      ...p,
      locations: p.locations.map((l) =>
        l.id === locId ? { ...l, lastError: undefined } : l
      ),
    }));
    try {
      const { blob } = await generateImage({
        prompt: buildLocationSheetPrompt(loc),
        aspectRatio: stateRef.current.format,
      });
      const assetId = await saveAssetBlob(blob, "image");
      await addToLibrary({
        title: `${stateRef.current.title.trim() || "Series"} — Lokasi: ${loc.name}`,
        tool: "series",
        kind: "image",
        assetId,
        aspectRatio: stateRef.current.format,
      }).catch(() => {});
      setState((p) => ({
        ...p,
        locations: p.locations.map((l) =>
          l.id === locId ? { ...l, sheetAssetId: assetId, lastError: undefined } : l
        ),
      }));
    } catch (err) {
      const quotaHit = CostGuardAgent.isQuotaExhaustedError(err);
      const msg = quotaHit
        ? CostGuardAgent.friendlyQuotaStopMessage("image")
        : err instanceof Error
        ? err.message
        : "Gagal membuat acuan lokasi.";
      if (quotaHit) setRunError(msg);
      setState((p) => ({
        ...p,
        locations: p.locations.map((l) =>
          l.id === locId ? { ...l, lastError: msg } : l
        ),
      }));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleUploadLocationSheet = async (
    locId: string,
    e: ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const loc = stateRef.current.locations.find((l) => l.id === locId);
    if (loc?.locked) return;
    const assetId = await saveAssetBlob(file, "image");
    setState((p) => ({
      ...p,
      locations: p.locations.map((l) =>
        l.id === locId ? { ...l, sheetAssetId: assetId, lastError: undefined } : l
      ),
    }));
    e.target.value = "";
  };

  const executeGenerateAllSheets = async (onlyIds?: Set<string>) => {
    setConfirmOpen(false);
    setRunError("");
    activeBatchRef.current = { type: "sheets" };
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);

    const charsTodo = stateRef.current.characters.filter(
      (c) => !c.locked && (!c.sheetAssetId || onlyIds?.has(c.id)) && (!onlyIds || onlyIds.has(c.id))
    );
    const locsTodo = stateRef.current.locations.filter(
      (l) => !l.locked && (!l.sheetAssetId || onlyIds?.has(l.id)) && (!onlyIds || onlyIds.has(l.id))
    );

    const queue: QueueItemState[] = [
      ...charsTodo.map((c) => ({
        id: c.id,
        label: `Lembar karakter: ${c.name}`,
        status: "waiting" as const,
        attempt: 0,
      })),
      ...locsTodo.map((l) => ({
        id: l.id,
        label: `Acuan lokasi: ${l.name}`,
        status: "waiting" as const,
        attempt: 0,
      })),
    ];
    setQueueItems(queue);

    const updateQ = (id: string, patch: Partial<QueueItemState>) => {
      setQueueItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
    };
    const cancelRemainingWaiting = (reason: string) => {
      setQueueItems((prev) =>
        prev.map((it) =>
          it.status === "waiting" ? { ...it, status: "cancelled", error: reason } : it
        )
      );
    };

    let quotaHit = false;

    try {
      for (const ch of charsTodo) {
        if (controller.signal.aborted || quotaHit) break;
        updateQ(ch.id, { status: "running", attempt: 1 });
        try {
          const { blob } = await generateImage({
            prompt: buildCharacterSheetPrompt(ch),
            aspectRatio: "16:9",
            signal: controller.signal,
          });
          const assetId = await saveAssetBlob(blob, "image");
          await addToLibrary({
            title: `${stateRef.current.title.trim() || "Series"} — Karakter: ${ch.name}`,
            tool: "series",
            kind: "image",
            assetId,
            aspectRatio: "16:9",
          }).catch(() => {});
          setState((p) => ({
            ...p,
            characters: p.characters.map((c) =>
              c.id === ch.id ? { ...c, sheetAssetId: assetId, lastError: undefined } : c
            ),
          }));
          updateQ(ch.id, { status: "done" });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            updateQ(ch.id, { status: "cancelled" });
            break;
          }
          if (CostGuardAgent.isQuotaExhaustedError(err)) {
            const quotaMsg = CostGuardAgent.friendlyQuotaStopMessage("image");
            quotaHit = true;
            updateQ(ch.id, { status: "error", error: quotaMsg });
            cancelRemainingWaiting("Dihentikan otomatis: kuota gambar habis.");
            setRunError(quotaMsg);
            setState((p) => ({
              ...p,
              characters: p.characters.map((c) =>
                c.id === ch.id ? { ...c, lastError: quotaMsg } : c
              ),
            }));
            break;
          }
          const msg = err instanceof Error ? err.message : "Gagal membuat lembar.";
          updateQ(ch.id, { status: "error", error: msg });
          setState((p) => ({
            ...p,
            characters: p.characters.map((c) =>
              c.id === ch.id ? { ...c, lastError: msg } : c
            ),
          }));
        }
      }

      for (const loc of locsTodo) {
        if (controller.signal.aborted || quotaHit) break;
        updateQ(loc.id, { status: "running", attempt: 1 });
        try {
          const { blob } = await generateImage({
            prompt: buildLocationSheetPrompt(loc),
            aspectRatio: stateRef.current.format,
            signal: controller.signal,
          });
          const assetId = await saveAssetBlob(blob, "image");
          await addToLibrary({
            title: `${stateRef.current.title.trim() || "Series"} — Lokasi: ${loc.name}`,
            tool: "series",
            kind: "image",
            assetId,
            aspectRatio: stateRef.current.format,
          }).catch(() => {});
          setState((p) => ({
            ...p,
            locations: p.locations.map((l) =>
              l.id === loc.id ? { ...l, sheetAssetId: assetId, lastError: undefined } : l
            ),
          }));
          updateQ(loc.id, { status: "done" });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            updateQ(loc.id, { status: "cancelled" });
            break;
          }
          if (CostGuardAgent.isQuotaExhaustedError(err)) {
            const quotaMsg = CostGuardAgent.friendlyQuotaStopMessage("image");
            quotaHit = true;
            updateQ(loc.id, { status: "error", error: quotaMsg });
            cancelRemainingWaiting("Dihentikan otomatis: kuota gambar habis.");
            setRunError(quotaMsg);
            setState((p) => ({
              ...p,
              locations: p.locations.map((l) =>
                l.id === loc.id ? { ...l, lastError: quotaMsg } : l
              ),
            }));
            break;
          }
          const msg = err instanceof Error ? err.message : "Gagal membuat acuan lokasi.";
          updateQ(loc.id, { status: "error", error: msg });
          setState((p) => ({
            ...p,
            locations: p.locations.map((l) =>
              l.id === loc.id ? { ...l, lastError: msg } : l
            ),
          }));
        }
      }
    } finally {
      setIsRunning(false);
    }
  };

  // Helper: assemble an episode video from its completed shots
  const assembleEpisode = async (episodeId: string, signal?: AbortSignal) => {
    const ep = stateRef.current.episodes.find((e) => e.id === episodeId);
    if (!ep) return;

    const clips: TimelineClip[] = [];
    for (let i = 0; i < ep.shots.length; i++) {
      const sh = ep.shots[i];
      if (stateRef.current.productionMode === "video" && sh.aiVideoAssetId) {
        const vidAsset = await getAsset(sh.aiVideoAssetId);
        if (!vidAsset?.blob) continue;
        clips.push({
          id: sh.id,
          kind: "video",
          blob: vidAsset.blob,
          durationSec: sh.durationSec || 5,
          transition: stateRef.current.transition,
          transitionSec: 0.35,
          captionText: stateRef.current.captionsEnabled ? sh.dialogue : undefined,
        });
      } else if (sh.startImageAssetId) {
        const imgAsset = await getAsset(sh.startImageAssetId);
        if (!imgAsset?.blob) continue;
        let audioBlob: Blob | undefined;
        if (sh.audioAssetId) {
          const audAsset = await getAsset(sh.audioAssetId);
          audioBlob = audAsset?.blob;
        }
        const dur = sh.actualAudioSec
          ? Math.max(2, sh.actualAudioSec + 0.45)
          : sh.durationSec || 3.5;
        clips.push({
          id: sh.id,
          kind: "image",
          blob: imgAsset.blob,
          durationSec: dur,
          motion: pickRandomMotion(i),
          audioBlob,
          audioDurationSec: sh.actualAudioSec,
          captionText:
            stateRef.current.captionsEnabled && sh.dialogue
              ? sh.speaker
                ? `${sh.speaker}: ${sh.dialogue}`
                : sh.dialogue
              : undefined,
          transition: stateRef.current.transition,
          transitionSec: 0.35,
        });
      }
    }

    if (clips.length === 0) {
      throw new Error("Belum ada shot yang selesai untuk dirakit.");
    }

    let backgroundMusic: { blob: Blob; volume: number } | undefined;
    if (stateRef.current.bgMusicAssetId) {
      const bgAsset = await getAsset(stateRef.current.bgMusicAssetId);
      if (bgAsset?.blob) {
        backgroundMusic = {
          blob: bgAsset.blob,
          volume: stateRef.current.bgMusicVolume,
        };
      }
    }

    setEpisodeTabInterrupted((prev) => ({ ...prev, [episodeId]: false }));

    const out = await renderVideo(
      {
        clips,
        aspectRatio: stateRef.current.format,
        defaultTransition: stateRef.current.transition,
        crossfadeSec: 0.35,
        captionsEnabled: stateRef.current.captionsEnabled,
        captionStyle: "classic",
        backgroundMusic,
      },
      (p) => setRenderProgress(p),
      signal
    );

    const vidId = await saveAssetBlob(out.blob, "video");
    let autoSavedAssetId: string | undefined;
    try {
      await addToLibrary({
        title: `${stateRef.current.title || "Series"} — ${ep.title}`,
        tool: "series",
        kind: "video",
        assetId: vidId,
        durationSec: out.durationSec,
        aspectRatio: stateRef.current.format,
      });
      autoSavedAssetId = vidId;
    } catch {
      // Auto-save error must not discard rendered video
    }
    setEpisodeVideoBlobs((prev) => ({ ...prev, [episodeId]: out.blob }));
    setEpisodeTabInterrupted((prev) => ({
      ...prev,
      [episodeId]: Boolean(out.tabInterrupted),
    }));
    setState((p) => ({
      ...p,
      episodes: p.episodes.map((e) =>
        e.id === episodeId
          ? {
              ...e,
              finalVideoAssetId: vidId,
              finalVideoExt: out.extension,
              finalVideoDurationSec: out.durationSec,
              savedVideoAssetId: autoSavedAssetId ?? e.savedVideoAssetId,
            }
          : e
      ),
    }));
  };

  const handleAssembleEpisodeOnly = async (episodeId: string) => {
    const ep = stateRef.current.episodes.find((e) => e.id === episodeId);
    if (!ep) return;
    const readyCount = ep.shots.filter((sh) =>
      stateRef.current.productionMode === "video"
        ? Boolean(sh.aiVideoAssetId)
        : Boolean(sh.startImageAssetId)
    ).length;

    if (readyCount === 0) {
      setRunError(
        stateRef.current.productionMode === "video"
          ? "Belum ada klip video AI shot yang selesai. Buat video shot terlebih dahulu sebelum merakit episode."
          : "Belum ada gambar shot yang dibuat. Buat gambar shot terlebih dahulu sebelum merakit episode."
      );
      return;
    }

    setRunError("");
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    try {
      await assembleEpisode(episodeId, controller.signal);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setRunError(err instanceof Error ? err.message : "Gagal merakit video episode.");
      }
    } finally {
      setIsRunning(false);
    }
  };

  // Produce a single shot (image + TTS/AI Video). Respects locked character/location sheets!
  const produceSingleShot = async (
    episodeId: string,
    shot: SeriesShot,
    prevSceneShotImageAssetId: string | undefined,
    signal: AbortSignal
  ): Promise<{ imageAssetId: string }> => {
    const snap = stateRef.current;
    const style = SERIES_STYLES.find((s) => s.id === snap.styleId) ?? SERIES_STYLES[0];
    const epObj = snap.episodes.find((e) => e.id === episodeId);
    const epTitle = epObj?.title || "Episode";
    const shotIdx = epObj ? epObj.shots.findIndex((s) => s.id === shot.id) : -1;
    const shotLabel = shotIdx >= 0 ? `Shot ${shotIdx + 1}` : shot.sceneTitle || "Shot";
    const projectTitle = snap.title.trim() || "Series";
    const refs: ReferenceImageInput[] = [];

    // 1. Add matching character sheets (always prioritize locked sheets!)
    const relevantChars = snap.characters.filter(
      (c) =>
        c.name.toLowerCase() === shot.speaker.toLowerCase() ||
        shot.visualDescription.toLowerCase().includes(c.name.toLowerCase())
    );
    for (const ch of relevantChars.slice(0, 3)) {
      if (ch.sheetAssetId) {
        const stored = await getAsset(ch.sheetAssetId);
        if (stored?.blob) {
          refs.push({
            blob: stored.blob,
            label: `Character ${ch.name} (${ch.age}, ${ch.outfit}, ${ch.signatureColors})`,
          });
        }
      }
    }

    // 2. Add location reference sheet
    const matchedLoc = snap.locations.find(
      (l) => l.name.toLowerCase() === shot.locationName.toLowerCase()
    );
    if (matchedLoc?.sheetAssetId) {
      const storedLoc = await getAsset(matchedLoc.sheetAssetId);
      if (storedLoc?.blob) {
        refs.push({
          blob: storedLoc.blob,
          label: `Location ${matchedLoc.name} (${matchedLoc.lighting})`,
        });
      }
    }

    // 3. Add previous shot in the same scene for continuity
    if (prevSceneShotImageAssetId) {
      const storedPrev = await getAsset(prevSceneShotImageAssetId);
      if (storedPrev?.blob) {
        refs.push({
          blob: storedPrev.blob,
          label: "Previous shot in same scene for continuity",
        });
      }
    }

    const bundle = buildShotPromptBundle(shot, snap, { forceRebuild: true });

    let imgAssetId = shot.startImageAssetId;
    if (!imgAssetId) {
      const { blob } = await generateImage({
        prompt: bundle.imagePrompt,
        aspectRatio: snap.format,
        referenceImages: refs.slice(0, 10),
        signal,
      });
      imgAssetId = await saveAssetBlob(blob, "image");
      await addToLibrary({
        title: `${projectTitle} — ${epTitle} · ${shotLabel}`,
        tool: "series",
        kind: "image",
        assetId: imgAssetId,
        aspectRatio: snap.format,
      }).catch(() => {});
      setState((p) => ({
        ...p,
        episodes: p.episodes.map((e) =>
          e.id === episodeId
            ? {
                ...e,
                shots: e.shots.map((s) =>
                  s.id === shot.id ? { ...s, startImageAssetId: imgAssetId } : s
                ),
              }
            : e
        ),
      }));
    }

    if (snap.productionMode === "video") {
      if (!AI_VIDEO_ENABLED) {
        throw new Error(AI_VIDEO_DISABLED_MESSAGE);
      }
      if (!shot.aiVideoAssetId) {
        const startAsset = await getAsset(imgAssetId);
        if (!startAsset?.blob) throw new Error("Gambar awal shot tidak ditemukan.");

        const callVideoOnce = () =>
          generateVideoFromImage({
            prompt: bundle.videoPrompt,
            imageBlob: startAsset.blob,
            aspectRatio: snap.format,
            durationSeconds: Math.min(8, Math.max(4, Math.round(shot.durationSec || 5))),
            quality: snap.videoQuality,
            signal,
          });

        let videoResult: Awaited<ReturnType<typeof callVideoOnce>>;
        try {
          videoResult = await callVideoOnce();
        } catch (err) {
          const is503 = err instanceof AiApiError && err.status === 503;
          if (!is503 || signal.aborted) {
            throw err;
          }
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
              signal.removeEventListener("abort", onAbort);
              resolve();
            }, 5000);
            const onAbort = () => {
              clearTimeout(timer);
              reject(new DOMException("Dibatalkan", "AbortError"));
            };
            signal.addEventListener("abort", onAbort, { once: true });
          });
          videoResult = await callVideoOnce();
        }
        const { blob } = videoResult;
        const vidAssetId = await saveAssetBlob(blob, "video");
        await addToLibrary({
          title: `${projectTitle} — ${epTitle} · Video ${shotLabel}`,
          tool: "series",
          kind: "video",
          assetId: vidAssetId,
          durationSec: Math.min(8, Math.max(4, Math.round(shot.durationSec || 5))),
          aspectRatio: snap.format,
        }).catch(() => {});
        setState((p) => ({
          ...p,
          episodes: p.episodes.map((e) =>
            e.id === episodeId
              ? {
                  ...e,
                  shots: e.shots.map((s) =>
                    s.id === shot.id
                      ? { ...s, aiVideoAssetId: vidAssetId, status: "ready", errorMessage: undefined }
                      : s
                  ),
                }
              : e
          ),
        }));
      }
    } else {
      // Gambar bersuara (hemat)
      if (shot.dialogue.trim() && !shot.audioAssetId) {
        const speakerChar = snap.characters.find(
          (c) => c.name.toLowerCase() === shot.speaker.toLowerCase()
        );
        const voiceId = speakerChar?.voiceId ?? TTS_VOICES[0].id;
        const { wavBlob, durationSec } = await generateTts({
          text: shot.dialogue.trim(),
          voiceName: voiceId,
          stylePrompt: bundle.ttsStylePrompt,
          signal,
        });
        const audioId = await saveAssetBlob(wavBlob, "audio");
        await addToLibrary({
          title: `${projectTitle} — ${epTitle} · Suara ${shotLabel}${
            shot.speaker ? ` (${shot.speaker})` : ""
          }`,
          tool: "series",
          kind: "audio",
          assetId: audioId,
          durationSec,
        }).catch(() => {});
        const newDur = Number((durationSec + 0.45).toFixed(2));
        setState((p) => ({
          ...p,
          episodes: p.episodes.map((e) =>
            e.id === episodeId
              ? {
                  ...e,
                  shots: e.shots.map((s) =>
                    s.id === shot.id
                      ? {
                          ...s,
                          audioAssetId: audioId,
                          actualAudioSec: durationSec,
                          durationSec: Math.max(2, newDur),
                          status: "ready",
                          errorMessage: undefined,
                        }
                      : s
                  ),
                }
              : e
          ),
        }));
      } else {
        setState((p) => ({
          ...p,
          episodes: p.episodes.map((e) =>
            e.id === episodeId
              ? {
                  ...e,
                  shots: e.shots.map((s) =>
                    s.id === shot.id ? { ...s, status: "ready", errorMessage: undefined } : s
                  ),
                }
              : e
          ),
        }));
      }
    }

    return { imageAssetId: imgAssetId };
  };

  const executeEpisodeProduction = async (
    episodeId: string,
    forceAssemble = true,
    onlyQueueIds?: Set<string>
  ) => {
    setConfirmOpen(false);
    setRunError("");
    setAiVideoUnavailableMsg("");
    setRenderProgress(null);
    activeBatchRef.current = { type: "episode", episodeId };

    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);

    try {
      const epSnapshot = stateRef.current.episodes.find((e) => e.id === episodeId);
      if (!epSnapshot) return;

      // Determine missing unlocked character/location sheets + unfinished shots (resume!)
      const missingChars = stateRef.current.characters.filter(
        (c) =>
          !c.locked &&
          !c.sheetAssetId &&
          (!onlyQueueIds || onlyQueueIds.has(`sheet_${c.id}`))
      );
      const missingLocs = stateRef.current.locations.filter(
        (l) =>
          !l.locked &&
          !l.sheetAssetId &&
          (!onlyQueueIds || onlyQueueIds.has(`loc_${l.id}`))
      );
      const unfinishedShots = epSnapshot.shots.filter((sh) => {
        if (onlyQueueIds && !onlyQueueIds.has(sh.id)) return false;
        if (!sh.startImageAssetId) return true;
        if (stateRef.current.productionMode === "video") return !sh.aiVideoAssetId;
        if (sh.dialogue.trim()) return !sh.audioAssetId;
        return false;
      });

      const q: QueueItemState[] = [
        ...missingChars.map((c) => ({
          id: `sheet_${c.id}`,
          label: `Lembar karakter: ${c.name}`,
          status: "waiting" as const,
          attempt: 0,
        })),
        ...missingLocs.map((l) => ({
          id: `loc_${l.id}`,
          label: `Acuan lokasi: ${l.name}`,
          status: "waiting" as const,
          attempt: 0,
        })),
        ...unfinishedShots.map((sh) => ({
          id: sh.id,
          label: `Shot ${epSnapshot.shots.findIndex((s) => s.id === sh.id) + 1} (${sh.sceneTitle})`,
          status: "waiting" as const,
          attempt: 0,
        })),
      ];
      setQueueItems(q);

      const updateQ = (id: string, patch: Partial<QueueItemState>) => {
        setQueueItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
      };
      const cancelRemainingWaiting = (reason: string) => {
        setQueueItems((prev) =>
          prev.map((it) =>
            it.status === "waiting" ? { ...it, status: "cancelled", error: reason } : it
          )
        );
      };

      let quotaHit = false;

      // 1. Missing unlocked sheets first
      for (const ch of missingChars) {
        if (controller.signal.aborted || quotaHit) break;
        const qId = `sheet_${ch.id}`;
        updateQ(qId, { status: "running", attempt: 1 });
        try {
          const { blob } = await generateImage({
            prompt: buildCharacterSheetPrompt(ch),
            aspectRatio: "16:9",
            signal: controller.signal,
          });
          const assetId = await saveAssetBlob(blob, "image");
          await addToLibrary({
            title: `${stateRef.current.title.trim() || "Series"} — Karakter: ${ch.name}`,
            tool: "series",
            kind: "image",
            assetId,
            aspectRatio: "16:9",
          }).catch(() => {});
          setState((p) => ({
            ...p,
            characters: p.characters.map((c) =>
              c.id === ch.id ? { ...c, sheetAssetId: assetId, lastError: undefined } : c
            ),
          }));
          updateQ(qId, { status: "done" });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            updateQ(qId, { status: "cancelled" });
            break;
          }
          if (CostGuardAgent.isQuotaExhaustedError(err)) {
            const quotaMsg = CostGuardAgent.friendlyQuotaStopMessage("image");
            quotaHit = true;
            updateQ(qId, { status: "error", error: quotaMsg });
            cancelRemainingWaiting("Dihentikan otomatis: kuota gambar habis.");
            setRunError(quotaMsg);
            break;
          }
          updateQ(qId, {
            status: "error",
            error: err instanceof Error ? err.message : "Gagal membuat lembar.",
          });
        }
      }

      for (const loc of missingLocs) {
        if (controller.signal.aborted || quotaHit) break;
        const qId = `loc_${loc.id}`;
        updateQ(qId, { status: "running", attempt: 1 });
        try {
          const { blob } = await generateImage({
            prompt: buildLocationSheetPrompt(loc),
            aspectRatio: stateRef.current.format,
            signal: controller.signal,
          });
          const assetId = await saveAssetBlob(blob, "image");
          await addToLibrary({
            title: `${stateRef.current.title.trim() || "Series"} — Lokasi: ${loc.name}`,
            tool: "series",
            kind: "image",
            assetId,
            aspectRatio: stateRef.current.format,
          }).catch(() => {});
          setState((p) => ({
            ...p,
            locations: p.locations.map((l) =>
              l.id === loc.id ? { ...l, sheetAssetId: assetId, lastError: undefined } : l
            ),
          }));
          updateQ(qId, { status: "done" });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            updateQ(qId, { status: "cancelled" });
            break;
          }
          if (CostGuardAgent.isQuotaExhaustedError(err)) {
            const quotaMsg = CostGuardAgent.friendlyQuotaStopMessage("image");
            quotaHit = true;
            updateQ(qId, { status: "error", error: quotaMsg });
            cancelRemainingWaiting("Dihentikan otomatis: kuota gambar habis.");
            setRunError(quotaMsg);
            break;
          }
          updateQ(qId, {
            status: "error",
            error: err instanceof Error ? err.message : "Gagal membuat lokasi.",
          });
        }
      }

      // 2. Shots sequentially per scene for visual continuity; resume skips completed shots!
      let lastSceneTitle = "";
      let prevSceneImageId: string | undefined;

      const latestEp = stateRef.current.episodes.find((e) => e.id === episodeId);
      for (const sh of latestEp?.shots ?? []) {
        if (controller.signal.aborted || quotaHit) break;
        if (sh.sceneTitle !== lastSceneTitle) {
          lastSceneTitle = sh.sceneTitle;
          prevSceneImageId = undefined;
        }

        const needsWork = unfinishedShots.some((u) => u.id === sh.id);
        if (!needsWork) {
          prevSceneImageId = sh.startImageAssetId;
          continue;
        }

        updateQ(sh.id, { status: "running", attempt: 1 });
        try {
          const res = await produceSingleShot(
            episodeId,
            sh,
            prevSceneImageId,
            controller.signal
          );
          prevSceneImageId = res.imageAssetId;
          updateQ(sh.id, { status: "done" });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            updateQ(sh.id, { status: "cancelled" });
            break;
          }
          if (CostGuardAgent.isQuotaExhaustedError(err)) {
            const modality = stateRef.current.productionMode === "video" && sh.startImageAssetId
              ? "video"
              : "image";
            const quotaMsg = CostGuardAgent.friendlyQuotaStopMessage(modality);
            quotaHit = true;
            updateQ(sh.id, { status: "error", error: quotaMsg });
            cancelRemainingWaiting(
              modality === "video"
                ? "Dihentikan otomatis: kuota video AI habis."
                : "Dihentikan otomatis: kuota gambar habis."
            );
            setRunError(quotaMsg);
            setState((p) => ({
              ...p,
              episodes: p.episodes.map((e) =>
                e.id === episodeId
                  ? {
                      ...e,
                      shots: e.shots.map((item) =>
                        item.id === sh.id
                          ? { ...item, status: "error", errorMessage: quotaMsg }
                          : item
                      ),
                    }
                  : e
              ),
            }));
            break;
          }
          const isBlocked = err instanceof AiApiError && err.code === "CONTENT_BLOCKED";
          const isVidUnavailable = err instanceof AiApiError && err.unavailable;
          const msg = err instanceof Error ? err.message : "Gagal memproses shot.";
          if (isVidUnavailable) {
            setAiVideoUnavailableMsg(msg);
          }
          updateQ(sh.id, { status: "error", error: msg });
          setState((p) => ({
            ...p,
            episodes: p.episodes.map((e) =>
              e.id === episodeId
                ? {
                    ...e,
                    shots: e.shots.map((item) =>
                      item.id === sh.id
                        ? {
                            ...item,
                            status: isBlocked ? "blocked" : "error",
                            errorMessage: msg,
                          }
                        : item
                    ),
                  }
                : e
            ),
          }));
          // Continue remaining shots even if one prompt is blocked or fails!
        }
      }

      if (!controller.signal.aborted && !quotaHit && forceAssemble) {
        await assembleEpisode(episodeId, controller.signal);
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setRunError(err instanceof Error ? err.message : "Gagal memproduksi episode.");
      }
    } finally {
      setIsRunning(false);
    }
  };

  const handleRegenerateSingleShot = async (episodeId: string, shotId: string) => {
    const ep = stateRef.current.episodes.find((e) => e.id === episodeId);
    const idx = ep?.shots.findIndex((s) => s.id === shotId) ?? -1;
    if (!ep || idx < 0) return;

    const shot = ep.shots[idx];
    const shotCritic = evaluateSeriesCritic([shot], stateRef.current);
    if (!shotCritic.passed) {
      setRunError(
        `Ditolak Kritikus: ${shotCritic.issues[0] || shotCritic.summary}`
      );
      return;
    }

    const prevSameScene =
      idx > 0 && ep.shots[idx - 1].sceneTitle === shot.sceneTitle
        ? ep.shots[idx - 1].startImageAssetId
        : undefined;

    setBusyItemId(shotId);
    setRunError("");
    // Reset only this shot's generated assets so locked character/location sheets stay untouched!
    setState((p) => ({
      ...p,
      episodes: p.episodes.map((e) =>
        e.id === episodeId
          ? {
              ...e,
              shots: e.shots.map((s) =>
                s.id === shotId
                  ? {
                      ...s,
                      startImageAssetId: undefined,
                      audioAssetId: undefined,
                      aiVideoAssetId: undefined,
                      status: "pending",
                      errorMessage: undefined,
                    }
                  : s
              ),
            }
          : e
      ),
    }));

    const controller = new AbortController();
    try {
      await produceSingleShot(
        episodeId,
        {
          ...shot,
          startImageAssetId: undefined,
          audioAssetId: undefined,
          aiVideoAssetId: undefined,
        },
        prevSameScene,
        controller.signal
      );
    } catch (err) {
      const isBlocked = err instanceof AiApiError && err.code === "CONTENT_BLOCKED";
      const quotaHit = CostGuardAgent.isQuotaExhaustedError(err);
      const msg = quotaHit
        ? CostGuardAgent.friendlyQuotaStopMessage("image")
        : err instanceof Error
        ? err.message
        : "Gagal membuat ulang shot.";
      if (quotaHit) setRunError(msg);
      setState((p) => ({
        ...p,
        episodes: p.episodes.map((e) =>
          e.id === episodeId
            ? {
                ...e,
                shots: e.shots.map((s) =>
                  s.id === shotId
                    ? { ...s, status: isBlocked ? "blocked" : "error", errorMessage: msg }
                    : s
                ),
              }
            : e
        ),
      }));
    } finally {
      setBusyItemId(null);
    }
  };

  const countSheetsMissing = () => {
    const missingChars = state.characters.filter((c) => !c.locked && !c.sheetAssetId).length;
    const missingLocs = state.locations.filter((l) => !l.locked && !l.sheetAssetId).length;
    return { missingChars, missingLocs };
  };

  const getEpisodeEstimate = (ep: SeriesEpisode): CostEstimate => {
    const { missingChars, missingLocs } = countSheetsMissing();
    const missingShotImages = ep.shots.filter((s) => !s.startImageAssetId).length;
    const missingVoices =
      state.productionMode === "voice-image"
        ? ep.shots.filter((s) => s.dialogue.trim() && !s.audioAssetId).length
        : 0;
    const missingVideos =
      state.productionMode === "video"
        ? ep.shots.filter((s) => !s.aiVideoAssetId).length
        : 0;

    const base = estimateSeriesEpisodeCost({
      missingSheets: missingChars,
      missingLocations: missingLocs,
      missingShotImages,
      missingVoices,
      missingVideos,
      productionMode: state.productionMode,
    });
    const totalImages = missingChars + missingLocs + missingShotImages;
    if (imageProviderStatus.isDeepInfra && totalImages > 0) {
      return {
        ...base,
        label: `${base.label} ${imageProviderStatus.costSuffix(totalImages)}`,
      };
    }
    return base;
  };

  const requestEpisodeProduction = async (ep: SeriesEpisode) => {
    if (!AI_VIDEO_ENABLED && stateRef.current.productionMode === "video") {
      setRunError(AI_VIDEO_DISABLED_MESSAGE);
      return;
    }
    const { missingChars, missingLocs } = countSheetsMissing();
    const missingShotImages = ep.shots.filter((s) => !s.startImageAssetId).length;
    if (
      missingChars + missingLocs + missingShotImages > 0 &&
      imageProviderStatus.missingDeepInfraKey
    ) {
      setRunError(DEEPINFRA_MISSING_KEY_MESSAGE);
      return;
    }
    const criticCheck = evaluateSeriesCritic(ep.shots, stateRef.current);
    if (!criticCheck.passed) {
      setRunError(
        `Ditolak Kritikus: ${criticCheck.issues[0] || criticCheck.summary}`
      );
      return;
    }
    setRunError("");
    const est = getEpisodeEstimate(ep);
    const limitCheck = await checkSessionCostLimit(est.score);
    if (est.requiresConfirmation || limitCheck.exceeded) {
      setPendingEstimate(est);
      setPendingLimitCheck(limitCheck);
      setPendingAction({ type: "episode", episodeId: ep.id });
      setConfirmOpen(true);
    } else {
      executeEpisodeProduction(ep.id);
    }
  };

  const requestSheetsBatch = async () => {
    const { missingChars, missingLocs } = countSheetsMissing();
    const est = estimateSeriesEpisodeCost({
      missingSheets: missingChars,
      missingLocations: missingLocs,
      missingShotImages: 0,
      missingVoices: 0,
      missingVideos: 0,
      productionMode: "voice-image",
    });
    const limitCheck = await checkSessionCostLimit(est.score);
    if (est.requiresConfirmation || limitCheck.exceeded) {
      setPendingEstimate(est);
      setPendingLimitCheck(limitCheck);
      setPendingAction({ type: "sheets" });
      setConfirmOpen(true);
    } else {
      executeGenerateAllSheets();
    }
  };

  const activeEpisode = state.episodes.find((e) => e.id === activeSubTab);
  const liveSeriesCritic =
    state.step === 2
      ? evaluateSeriesCritic(
          activeEpisode ? activeEpisode.shots : state.episodes[0]?.shots ?? [],
          state
        )
      : state.criticReport;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      <StepHeader
        title="Series from a script"
        subtitle="Ubah naskah cerita menjadi beberapa episode dengan lembar karakter & lokasi terkunci agar konsisten di seluruh seri."
        onBack={onBackToHub}
        backLabel="← Story Studio"
        steps={[
          { number: 1, label: "Script" },
          { number: 2, label: "Episodes" },
        ]}
        currentStep={state.step}
        maxReachableStep={state.episodes.length > 0 ? 2 : 1}
        onStepClick={(n) => setState((p) => ({ ...p, step: n as 1 | 2 }))}
      />

      {state.step === 1 && (
        <div className="rounded-2xl bg-[#11141B] border border-white/8 p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="text-sm font-medium text-zinc-200">
              Naskah Serial
            </label>
            <div className="flex flex-wrap items-start gap-2">
              <ScriptUploadButton
                key={`series-upload-${uploadResetKey}`}
                onExtracted={(txt) => {
                  setUploadError("");
                  setState((p) => ({ ...p, scriptText: txt }));
                }}
                onError={setUploadError}
              />

              <button
                type="button"
                onClick={handleResetProject}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 bg-white/4 border border-white/8 hover:text-white hover:bg-white/8 transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Proyek baru</span>
              </button>
            </div>
          </div>

          {uploadError && (
            <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
              {uploadError}
            </p>
          )}

          <textarea
            rows={10}
            value={state.scriptText}
            onChange={(e) => setState((p) => ({ ...p, scriptText: e.target.value }))}
            placeholder="Tempel naskah di sini, atau klik Upload a script..."
            className="w-full rounded-xl bg-[#090B0F] border border-white/10 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 leading-relaxed"
          />

          <StylePicker
            label="Gaya visual serial"
            options={SERIES_STYLES}
            selectedId={state.styleId}
            onChange={(styleId) => setState((p) => ({ ...p, styleId }))}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                Format layar
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "9:16", label: "9:16 (Vertikal, default)" },
                    { id: "16:9", label: "16:9 (Lanskap)" },
                  ] as Array<{ id: SeriesFormat; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setState((p) => ({ ...p, format: f.id }))}
                    className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                      state.format === f.id
                        ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                        : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                Mode produksi
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setState((p) => ({ ...p, productionMode: "voice-image" }))}
                  className={`px-3 py-2 rounded-lg text-xs font-medium border text-left transition-colors ${
                    state.productionMode === "voice-image"
                      ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                      : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                  }`}
                >
                  Gambar bersuara (hemat)
                </button>
                <button
                  type="button"
                  disabled={!AI_VIDEO_ENABLED}
                  title={!AI_VIDEO_ENABLED ? AI_VIDEO_DISABLED_MESSAGE : undefined}
                  onClick={() => {
                    if (!AI_VIDEO_ENABLED) return;
                    setState((p) => ({ ...p, productionMode: "video" }));
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border text-left transition-colors ${
                    !AI_VIDEO_ENABLED
                      ? "bg-[#090B0F] border-white/8 text-zinc-500 opacity-60 cursor-not-allowed"
                      : state.productionMode === "video"
                      ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                      : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                  }`}
                >
                  {!AI_VIDEO_ENABLED && <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                  <span>Video AI (klip animasi AI)</span>
                </button>
              </div>
              {!AI_VIDEO_ENABLED && (
                <p className="mt-1.5 text-[11px] text-amber-200/90 flex items-center gap-1.5">
                  <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>{AI_VIDEO_DISABLED_MESSAGE}</span>
                </p>
              )}
            </div>
          </div>

          <div className="border-t border-white/8 pt-4">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              className="inline-flex items-center gap-2 text-sm font-medium text-zinc-200 hover:text-white"
            >
              {moreOpen ? (
                <ChevronUp className="w-4 h-4 text-zinc-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400" />
              )}
              <span>Lainnya (Language, Visual direction & Kualitas Video AI)</span>
            </button>

            {moreOpen && (
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    Language / Bahasa dialog
                  </label>
                  <select
                    value={normalizeLanguageOption(state.language)}
                    onChange={(e) => setState((p) => ({ ...p, language: e.target.value }))}
                    className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {l}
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

                {state.productionMode === "video" && (
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Kualitas Video AI
                    </label>
                    <select
                      value={state.videoQuality}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          videoQuality: e.target.value as VideoQuality,
                        }))
                      }
                      className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100"
                    >
                      <option value="draft">Draft (termurah, 360p)</option>
                      <option value="standard">Standar (720p)</option>
                    </select>
                  </div>
                )}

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

            {state.productionMode === "video" && (
              <div className="mt-3 rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 flex items-start gap-2.5 text-xs text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Catatan biaya & kemampuan: Mode <strong>Video AI</strong> menghasilkan klip video animasi AI dari frame awal dan arahan adegan (tanpa lip-sync mulut presisi kata per kata). Mode ini jauh lebih mahal daripada mode Gambar bersuara dan membutuhkan akses model video pada akun Anda.
                </span>
              </div>
            )}
          </div>

          {fallbackModelNotice && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200">
              {fallbackModelNotice}
            </div>
          )}

          {analyzeError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-rose-300">{analyzeError}</p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={handleAnalyzeScript}
                    className="px-3 py-1 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {analyzing ? "Mencoba..." : "Coba lagi"}
                  </button>
                </div>
              </div>
              {analyzeErrorDetail && (
                <details className="text-xs text-rose-200/80">
                  <summary className="cursor-pointer select-none">Detail teknis</summary>
                  <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                    {analyzeErrorDetail}
                  </pre>
                </details>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/8">
            <p className="text-xs text-zinc-400">
              AI memecah naskah menjadi daftar karakter, lokasi, dan shot berdialog ≤ 10 kata agar mudah diperiksa.
            </p>
            <button
              type="button"
              disabled={analyzing}
              onClick={handleAnalyzeScript}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {analyzing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {analyzing
                  ? "Menganalisis naskah..."
                  : estimateSeriesScriptCost().label}
              </span>
            </button>
          </div>
        </div>
      )}

      {state.step === 2 && (
        <div className="space-y-6">
          {/* Header & Sub-tabs */}
          <div className="rounded-xl bg-[#11141B] border border-white/8 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex-1 min-w-[220px]">
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Judul serial
                </label>
                <input
                  type="text"
                  value={state.title}
                  onChange={(e) => setState((p) => ({ ...p, title: e.target.value }))}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-sm font-semibold text-zinc-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetProject}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-zinc-300 bg-white/6 hover:text-white hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Proyek baru</span>
                </button>
                <button
                  type="button"
                  onClick={() => setState((p) => ({ ...p, step: 1 }))}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  Kembali ke naskah
                </button>
                <div className="flex flex-col gap-1">
                  <select
                    value={state.productionMode}
                    onChange={(e) => {
                      const next = e.target.value as ProductionMode;
                      if (next === "video" && !AI_VIDEO_ENABLED) return;
                      setState((p) => ({
                        ...p,
                        productionMode: next,
                      }));
                    }}
                    className="rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-xs font-medium text-zinc-200"
                  >
                    <option value="voice-image">Mode: Gambar bersuara (hemat)</option>
                    <option value="video" disabled={!AI_VIDEO_ENABLED}>
                      {!AI_VIDEO_ENABLED
                        ? "Mode: Video AI (nonaktif)"
                        : "Mode: Video AI"}
                    </option>
                  </select>
                  {!AI_VIDEO_ENABLED && (
                    <span className="text-[10px] text-amber-200/90">
                      {AI_VIDEO_DISABLED_MESSAGE}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/6">
              <button
                type="button"
                onClick={() => setActiveSubTab("sheets")}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeSubTab === "sheets"
                    ? "bg-blue-600 text-white"
                    : "bg-[#090B0F] text-zinc-300 border border-white/8 hover:border-white/18"
                }`}
              >
                Lembar ({state.characters.length} karakter · {state.locations.length} lokasi)
              </button>

              {state.episodes.map((ep, idx) => (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => setActiveSubTab(ep.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeSubTab === ep.id
                      ? "bg-blue-600 text-white"
                      : "bg-[#090B0F] text-zinc-300 border border-white/8 hover:border-white/18"
                  }`}
                >
                  Ep {idx + 1}: {ep.title}
                </button>
              ))}
            </div>
          </div>

          {fallbackModelNotice && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-amber-200">
              {fallbackModelNotice}
            </div>
          )}

          {(() => {
            const bible = buildSeriesBibleFromState(state);
            void sharedBibleRev;
            const sharedBible = loadSharedStoryBible();
            const targetShots = activeEpisode
              ? activeEpisode.shots
              : state.episodes[0]?.shots ?? [];
            const activeCritic =
              liveSeriesCritic ?? evaluateSeriesCritic(targetShots, state);
            const { missingChars, missingLocs } = countSheetsMissing();
            const epRef = activeEpisode ?? state.episodes[0];
            const missingShotImages = epRef
              ? epRef.shots.filter((s) => !s.startImageAssetId).length
              : 0;
            const missingVoices =
              epRef && state.productionMode === "voice-image"
                ? epRef.shots.filter((s) => s.dialogue.trim() && !s.audioAssetId).length
                : 0;
            const missingVideos =
              epRef && state.productionMode === "video"
                ? epRef.shots.filter((s) => !s.aiVideoAssetId).length
                : 0;
            const costSummary = CostGuardAgent.summarizePlanCost({
              images: missingChars + missingLocs + missingShotImages,
              tts: missingVoices,
              videos: missingVideos,
            });
            return (
              <AgentPlanSummaryCard
                toolLabel="Series"
                bible={bible}
                sharedBible={sharedBible}
                projectLighting={bible.lighting}
                criticReport={activeCritic}
                preGenCheck={{
                  passed: activeCritic.passed,
                  warnings: activeCritic.issues,
                  checkedItems: targetShots.length,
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

          {queueItems.length > 0 && (
            <ProgressList
              title="Progres produksi"
              items={queueItems}
              running={isRunning}
              onCancel={() => abortRef.current?.abort()}
              onRetryItem={(itemId) => {
                const batch = activeBatchRef.current;
                if (batch?.type === "sheets") {
                  executeGenerateAllSheets(new Set([itemId]));
                } else if (batch?.type === "episode") {
                  executeEpisodeProduction(batch.episodeId, true, new Set([itemId]));
                }
              }}
              onRetryAllFailed={() => {
                const failed = new Set(
                  queueItems.filter((i) => i.status === "error").map((i) => i.id)
                );
                if (failed.size === 0) return;
                const batch = activeBatchRef.current;
                if (batch?.type === "sheets") {
                  executeGenerateAllSheets(failed);
                } else if (batch?.type === "episode") {
                  executeEpisodeProduction(batch.episodeId, true, failed);
                }
              }}
            />
          )}

          {aiVideoUnavailableMsg && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 space-y-3">
              <p className="text-sm text-amber-200">{aiVideoUnavailableMsg}</p>
              <button
                type="button"
                onClick={() => {
                  setAiVideoUnavailableMsg("");
                  setState((p) => ({ ...p, productionMode: "voice-image" }));
                }}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400"
              >
                Pindah ke mode Gambar bersuara (hemat)
              </button>
            </div>
          )}

          <DeepInfraMissingKeyNotice
            missingKey={imageProviderStatus.missingDeepInfraKey}
          />

          {runError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-rose-300">
              <span>{runError}</span>
            </div>
          )}

          {/* ======================== SUB-TAB A: LEMBAR ======================== */}
          {activeSubTab === "sheets" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-zinc-50">
                    Lembar Karakter & Acuan Lokasi
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Kunci lembar setelah sesuai agar tidak berubah saat shot dibuat atau diperbaiki ulang. Pilih satu suara TTS tetap per karakter.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={
                    isRunning ||
                    (countSheetsMissing().missingChars + countSheetsMissing().missingLocs > 0 &&
                      imageProviderStatus.missingDeepInfraKey)
                  }
                  title={
                    imageProviderStatus.missingDeepInfraKey
                      ? DEEPINFRA_MISSING_KEY_MESSAGE
                      : undefined
                  }
                  onClick={() => {
                    if (imageProviderStatus.missingDeepInfraKey) {
                      setRunError(DEEPINFRA_MISSING_KEY_MESSAGE);
                      return;
                    }
                    requestSheetsBatch();
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {(() => {
                      const { missingChars, missingLocs } = countSheetsMissing();
                      const missingCount = missingChars + missingLocs;
                      const sheetScore = calculateCostScore({ image: missingCount });
                      const diSuffix =
                        missingCount > 0 && imageProviderStatus.isDeepInfra
                          ? ` ${imageProviderStatus.costSuffix(missingCount)}`
                          : "";
                      return `Buat lembar yang belum dikunci (${missingCount} gambar · skor biaya ${formatCostScore(sheetScore)})${diSuffix}`;
                    })()}
                  </span>
                </button>
              </div>

              {/* Characters */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {state.characters.map((ch) => (
                  <div
                    key={ch.id}
                    className={`rounded-xl bg-[#11141B] border p-4 space-y-3 ${
                      ch.locked ? "border-emerald-500/40" : "border-white/8"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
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

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setState((p) => ({
                              ...p,
                              characters: p.characters.map((c) =>
                                c.id === ch.id ? { ...c, locked: !c.locked } : c
                              ),
                            }))
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                            ch.locked
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                              : "bg-white/8 text-zinc-200 hover:bg-white/14"
                          }`}
                        >
                          {ch.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                          <span>{ch.locked ? "Terkunci" : "Kunci"}</span>
                        </button>

                        {!ch.locked && (
                          <>
                            <button
                              type="button"
                              disabled={busyItemId === ch.id || isRunning}
                              onClick={() => handleGenerateSingleCharacterSheet(ch.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-blue-600/20 text-blue-300 hover:bg-blue-600/30 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${busyItemId === ch.id ? "animate-spin" : ""}`}
                              />
                              <span>{ch.sheetAssetId ? "Buat ulang" : "Buat lembar"}</span>
                            </button>

                            <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 cursor-pointer">
                              <Upload className="w-3 h-3" />
                              <span>Ganti</span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => handleUploadCharacterSheet(ch.id, e)}
                              />
                            </label>
                          </>
                        )}
                      </div>
                    </div>

                    {ch.lastError && (
                      <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-2.5 py-1.5">
                        {ch.lastError}
                      </p>
                    )}

                    <div className="rounded-lg overflow-hidden border border-white/10 aspect-video bg-[#090B0F] flex items-center justify-center">
                      {ch.sheetAssetId ? (
                        <BlobImage
                          assetId={ch.sheetAssetId}
                          alt={`Lembar ${ch.name}`}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <span className="text-xs text-zinc-500">Belum ada gambar lembar karakter</span>
                      )}
                    </div>

                    {/* Fixed character voice */}
                    <div className="flex items-center gap-2 bg-[#090B0F] rounded-lg p-2.5 border border-white/8">
                      <Volume2 className="w-4 h-4 text-blue-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <label className="block text-[10px] text-zinc-400">
                          Suara TTS Karakter
                        </label>
                        <select
                          value={ch.voiceId}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              characters: p.characters.map((c) =>
                                c.id === ch.id
                                  ? { ...c, voiceId: e.target.value as TtsVoiceId }
                                  : c
                              ),
                            }))
                          }
                          className="w-full bg-transparent text-xs font-medium text-zinc-100 focus:outline-none"
                        >
                          {TTS_VOICES.map((v) => (
                            <option key={v.id} value={v.id} className="bg-[#11141B]">
                              {v.name} — {v.description}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={previewingVoice !== null}
                        onClick={() => handlePreviewVoice(ch.voiceId, ch.voiceTraits)}
                        className="px-2.5 py-1 rounded text-[11px] font-medium bg-white/8 text-zinc-200 hover:bg-white/14 shrink-0"
                      >
                        {previewingVoice === ch.voiceId ? "..." : "Contoh"}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <input
                        type="text"
                        value={ch.age}
                        placeholder="Usia"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, age: e.target.value } : c
                            ),
                          }))
                        }
                        className="rounded bg-[#090B0F] border border-white/8 px-2 py-1.5 text-zinc-200"
                      />
                      <input
                        type="text"
                        value={ch.signatureColors}
                        placeholder="Warna ciri"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, signatureColors: e.target.value } : c
                            ),
                          }))
                        }
                        className="rounded bg-[#090B0F] border border-white/8 px-2 py-1.5 text-zinc-200"
                      />
                      <input
                        type="text"
                        value={ch.face}
                        placeholder="Wajah"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, face: e.target.value } : c
                            ),
                          }))
                        }
                        className="rounded bg-[#090B0F] border border-white/8 px-2 py-1.5 text-zinc-200"
                      />
                      <input
                        type="text"
                        value={ch.hair}
                        placeholder="Rambut"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, hair: e.target.value } : c
                            ),
                          }))
                        }
                        className="rounded bg-[#090B0F] border border-white/8 px-2 py-1.5 text-zinc-200"
                      />
                      <input
                        type="text"
                        value={ch.outfit}
                        placeholder="Pakaian lengkap"
                        onChange={(e) =>
                          setState((p) => ({
                            ...p,
                            characters: p.characters.map((c) =>
                              c.id === ch.id ? { ...c, outfit: e.target.value } : c
                            ),
                          }))
                        }
                        className="col-span-2 rounded bg-[#090B0F] border border-white/8 px-2 py-1.5 text-zinc-200"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Locations */}
              <div className="space-y-3 pt-2">
                <h3 className="text-sm font-semibold text-zinc-100">
                  Lokasi Utama ({state.locations.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {state.locations.map((loc) => (
                    <div
                      key={loc.id}
                      className={`rounded-xl bg-[#11141B] border p-4 space-y-3 ${
                        loc.locked ? "border-emerald-500/40" : "border-white/8"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <input
                          type="text"
                          value={loc.name}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              locations: p.locations.map((l) =>
                                l.id === loc.id ? { ...l, name: e.target.value } : l
                              ),
                            }))
                          }
                          className="font-semibold text-sm text-zinc-100 bg-transparent border-b border-white/10 focus:outline-none"
                        />

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setState((p) => ({
                                ...p,
                                locations: p.locations.map((l) =>
                                  l.id === loc.id ? { ...l, locked: !l.locked } : l
                                ),
                              }))
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold ${
                              loc.locked
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                                : "bg-white/8 text-zinc-200 hover:bg-white/14"
                            }`}
                          >
                            {loc.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                            <span>{loc.locked ? "Terkunci" : "Kunci"}</span>
                          </button>

                          {!loc.locked && (
                            <>
                              <button
                                type="button"
                                disabled={busyItemId === loc.id || isRunning}
                                onClick={() => handleGenerateSingleLocationSheet(loc.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-blue-600/20 text-blue-300 hover:bg-blue-600/30 disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <ImageIcon className="w-3 h-3" />
                                <span>{loc.sheetAssetId ? "Buat ulang" : "Buat acuan"}</span>
                              </button>
                              <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 cursor-pointer">
                                <Upload className="w-3 h-3" />
                                <span>Ganti</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => handleUploadLocationSheet(loc.id, e)}
                                />
                              </label>
                            </>
                          )}
                        </div>
                      </div>

                      {loc.lastError && (
                        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-2.5 py-1.5">
                          {loc.lastError}
                        </p>
                      )}

                      <div className="rounded-lg overflow-hidden border border-white/10 aspect-video bg-[#090B0F] flex items-center justify-center">
                        {loc.sheetAssetId ? (
                          <BlobImage
                            assetId={loc.sheetAssetId}
                            alt={`Lokasi ${loc.name}`}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-xs text-zinc-500">Belum ada gambar acuan lokasi</span>
                        )}
                      </div>

                      <div className="space-y-2 text-xs">
                        <textarea
                          rows={2}
                          value={loc.visualDescription}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              locations: p.locations.map((l) =>
                                l.id === loc.id ? { ...l, visualDescription: e.target.value } : l
                              ),
                            }))
                          }
                          className="w-full rounded bg-[#090B0F] border border-white/8 px-2.5 py-1.5 text-zinc-200"
                        />
                        <input
                          type="text"
                          value={loc.lighting}
                          placeholder="Pencahayaan"
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              locations: p.locations.map((l) =>
                                l.id === loc.id ? { ...l, lighting: e.target.value } : l
                              ),
                            }))
                          }
                          className="w-full rounded bg-[#090B0F] border border-white/8 px-2.5 py-1.5 text-zinc-200"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ======================== SUB-TAB B: EPISODE ======================== */}
          {activeEpisode && (
            <div className="space-y-6">
              <div className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex-1 min-w-[260px] space-y-2">
                    <input
                      type="text"
                      value={activeEpisode.title}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          episodes: p.episodes.map((ep) =>
                            ep.id === activeEpisode.id ? { ...ep, title: e.target.value } : ep
                          ),
                        }))
                      }
                      className="w-full text-base font-semibold text-zinc-50 bg-transparent border-b border-white/10 focus:outline-none focus:border-blue-500 pb-1"
                    />
                    <textarea
                      rows={2}
                      value={activeEpisode.summary}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          episodes: p.episodes.map((ep) =>
                            ep.id === activeEpisode.id ? { ...ep, summary: e.target.value } : ep
                          ),
                        }))
                      }
                      className="w-full rounded-lg bg-[#090B0F] border border-white/8 px-3 py-1.5 text-xs text-zinc-300"
                    />
                  </div>

                  {(() => {
                    const readyAssemblyCount = activeEpisode.shots.filter((sh) =>
                      state.productionMode === "video"
                        ? Boolean(sh.aiVideoAssetId)
                        : Boolean(sh.startImageAssetId)
                    ).length;
                    const canAssembleOnly = readyAssemblyCount > 0;
                    return (
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isRunning || !canAssembleOnly}
                            title={
                              canAssembleOnly
                                ? "Rakit ulang video dari shot yang sudah selesai"
                                : "Buat gambar shot terlebih dahulu sebelum merakit episode"
                            }
                            onClick={() => handleAssembleEpisodeOnly(activeEpisode.id)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                          >
                            <Film className="w-3.5 h-3.5" />
                            <span>Rakit episode saja</span>
                          </button>

                          <button
                            type="button"
                            disabled={
                              isRunning ||
                              Boolean(liveSeriesCritic && !liveSeriesCritic.passed) ||
                              (countSheetsMissing().missingChars +
                                countSheetsMissing().missingLocs +
                                activeEpisode.shots.filter((s) => !s.startImageAssetId).length >
                                0 &&
                                imageProviderStatus.missingDeepInfraKey)
                            }
                            onClick={() => requestEpisodeProduction(activeEpisode)}
                            title={
                              imageProviderStatus.missingDeepInfraKey
                                ? DEEPINFRA_MISSING_KEY_MESSAGE
                                : liveSeriesCritic && !liveSeriesCritic.passed
                                ? liveSeriesCritic.issues[0] ||
                                  "Perbaiki masalah Kritikus terlebih dahulu"
                                : undefined
                            }
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                          >
                            {isRunning ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isRunning
                                ? "Memproduksi..."
                                : getEpisodeEstimate(activeEpisode).label}
                            </span>
                          </button>
                        </div>
                        {!canAssembleOnly && (
                          <p className="text-[11px] text-amber-300/90">
                            {state.productionMode === "video"
                              ? 'Tombol "Rakit episode saja" aktif setelah minimal 1 klip video shot selesai dibuat.'
                              : 'Tombol "Rakit episode saja" aktif setelah minimal 1 gambar shot dibuat terlebih dahulu.'}
                          </p>
                        )}
                        {liveSeriesCritic && !liveSeriesCritic.passed && (
                          <p className="text-[11px] text-rose-300">
                            Ditahan Kritikus: {liveSeriesCritic.issues[0]}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Assembly Options: Subtitle, Transition, Music */}
                <div className="flex flex-wrap items-center gap-4 pt-3 border-t border-white/6 text-xs">
                  <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={state.captionsEnabled}
                      onChange={(e) =>
                        setState((p) => ({ ...p, captionsEnabled: e.target.checked }))
                      }
                      className="rounded border-white/20 bg-[#090B0F] text-blue-600"
                    />
                    <span>Subtitle otomatis</span>
                  </label>

                  <div className="flex items-center gap-1.5">
                    <span className="text-zinc-400">Transisi:</span>
                    <select
                      value={state.transition}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          transition: e.target.value as TransitionType,
                        }))
                      }
                      className="rounded bg-[#090B0F] border border-white/10 px-2 py-1 text-zinc-200"
                    >
                      <option value="dissolve">Dissolve</option>
                      <option value="fade">Fade</option>
                      <option value="wipe">Wipe</option>
                      <option value="slide">Slide</option>
                    </select>
                  </div>

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/6 text-zinc-200 hover:bg-white/12 cursor-pointer">
                    <Music className="w-3.5 h-3.5" />
                    <span>{state.bgMusicName ? state.bgMusicName : "Musik latar (opsional)"}</span>
                    <input
                      type="file"
                      accept="audio/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const id = await saveAssetBlob(f, "audio");
                        setState((p) => ({ ...p, bgMusicAssetId: id, bgMusicName: f.name }));
                        e.target.value = "";
                      }}
                    />
                  </label>

                  {state.bgMusicAssetId && (
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={5}
                        max={60}
                        value={Math.round(state.bgMusicVolume * 100)}
                        onChange={(e) =>
                          setState((p) => ({ ...p, bgMusicVolume: Number(e.target.value) / 100 }))
                        }
                        className="w-20 accent-blue-500"
                      />
                      <span className="font-mono tabular-nums">
                        {Math.round(state.bgMusicVolume * 100)}%
                      </span>
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-amber-300 font-medium">
                  Biarkan tab ini terlihat sampai render selesai.
                </p>
              </div>

              {renderProgress && (
                <div className="rounded-xl bg-[#11141B] border border-blue-500/30 p-4 space-y-2">
                  {renderProgress.tabInterrupted && (
                    <div className="rounded-lg bg-amber-500/15 border border-amber-500/35 px-3 py-2 text-xs font-medium text-amber-200">
                      Render sempat terhenti karena tab disembunyikan. Biarkan tab ini terlihat sampai selesai.
                    </div>
                  )}
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-100">{renderProgress.stage}</span>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {Math.round(renderProgress.progress * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
                    <div
                      className="h-full bg-blue-500 transition-all"
                      style={{ width: `${Math.round(renderProgress.progress * 100)}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Biarkan tab ini terlihat sampai render selesai (perakitan video berjalan sekitar real-time di browser).
                  </p>
                </div>
              )}

              {episodeVideoBlobs[activeEpisode.id] && (
                <VideoResultPanel
                  title={`${state.title} — ${activeEpisode.title}`}
                  videoBlob={episodeVideoBlobs[activeEpisode.id]}
                  extension={activeEpisode.finalVideoExt ?? "webm"}
                  durationSec={activeEpisode.finalVideoDurationSec ?? 0}
                  aspectRatio={state.format}
                  tabInterrupted={episodeTabInterrupted[activeEpisode.id]}
                  alreadySaved={Boolean(
                    activeEpisode.finalVideoAssetId &&
                      activeEpisode.savedVideoAssetId === activeEpisode.finalVideoAssetId
                  )}
                  onSaveToLibrary={async (blob, ext) => {
                    const assetId =
                      activeEpisode.finalVideoAssetId ?? (await saveAssetBlob(blob, "video"));
                    await addToLibrary({
                      title: `${state.title.trim() || "Series"} — ${activeEpisode.title}`,
                      tool: "series",
                      kind: "video",
                      assetId,
                      durationSec: activeEpisode.finalVideoDurationSec,
                      aspectRatio: state.format,
                    });
                    setState((p) => ({
                      ...p,
                      episodes: p.episodes.map((ep) =>
                        ep.id === activeEpisode.id
                          ? {
                              ...ep,
                              finalVideoAssetId: assetId,
                              finalVideoExt: ext,
                              savedVideoAssetId: assetId,
                            }
                          : ep
                      ),
                    }));
                  }}
                  onConvertedMp4={async (mp4) => {
                    const id = await saveAssetBlob(mp4, "video");
                    setEpisodeVideoBlobs((prev) => ({ ...prev, [activeEpisode.id]: mp4 }));
                    setState((p) => ({
                      ...p,
                      episodes: p.episodes.map((ep) =>
                        ep.id === activeEpisode.id
                          ? { ...ep, finalVideoAssetId: id, finalVideoExt: "mp4" }
                          : ep
                      ),
                    }));
                  }}
                  onSendToMediaStudio={
                    onSendToMediaStudio
                      ? async () => {
                          const clips: BridgeMediaPayload["clips"] = [];
                          for (let i = 0; i < activeEpisode.shots.length; i++) {
                            const sh = activeEpisode.shots[i];
                            if (state.productionMode === "video" && sh.aiVideoAssetId) {
                              const va = await getAsset(sh.aiVideoAssetId);
                              if (va?.blob) {
                                clips.push({
                                  kind: "video",
                                  blob: va.blob,
                                  durationSec: sh.durationSec || 5,
                                  name: `Shot-${i + 1}.mp4`,
                                  track: "VID",
                                });
                              }
                            } else if (sh.startImageAssetId) {
                              const ia = await getAsset(sh.startImageAssetId);
                              if (ia?.blob) {
                                clips.push({
                                  kind: "image",
                                  blob: ia.blob,
                                  durationSec: sh.actualAudioSec ? sh.actualAudioSec + 0.45 : sh.durationSec,
                                  name: `Shot-${i + 1}.png`,
                                  track: "VID",
                                });
                              }
                              if (sh.audioAssetId) {
                                const aa = await getAsset(sh.audioAssetId);
                                if (aa?.blob) {
                                  clips.push({
                                    kind: "audio",
                                    blob: aa.blob,
                                    durationSec: sh.actualAudioSec || sh.durationSec,
                                    name: `Dialog-${sh.speaker || "Narasi"}-${i + 1}.wav`,
                                    track: "VOI",
                                  });
                                }
                              }
                            }
                          }
                          if (state.bgMusicAssetId) {
                            const ba = await getAsset(state.bgMusicAssetId);
                            if (ba?.blob) {
                              clips.push({
                                kind: "audio",
                                blob: ba.blob,
                                durationSec: activeEpisode.finalVideoDurationSec || 12,
                                name: state.bgMusicName || "Musik.mp3",
                                track: "MUS",
                              });
                            }
                          }
                          await onSendToMediaStudio({
                            title: `${state.title} - ${activeEpisode.title}`,
                            aspectRatio: state.format,
                            clips,
                            transcriptionLanguage: normalizeLanguageOption(state.language),
                          });
                        }
                      : undefined
                  }
                />
              )}

              {/* Shot list */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Daftar Shot ({activeEpisode.shots.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      const newShot: SeriesShot = {
                        id: `shot_${crypto.randomUUID()}`,
                        sceneTitle:
                          activeEpisode.shots[activeEpisode.shots.length - 1]?.sceneTitle ||
                          "Adegan Baru",
                        locationName: state.locations[0]?.name || "",
                        visualDescription: "",
                        cameraAngle: "Medium shot",
                        speaker: state.characters[0]?.name || "",
                        dialogue: "",
                        durationSec: 4,
                        status: "pending",
                      };
                      setState((p) => ({
                        ...p,
                        episodes: p.episodes.map((ep) =>
                          ep.id === activeEpisode.id
                            ? { ...ep, shots: [...ep.shots, newShot] }
                            : ep
                        ),
                      }));
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah shot</span>
                  </button>
                </div>

                {activeEpisode.shots.map((sh, sIdx) => {
                  const dlgWords = sh.dialogue.trim().split(/\s+/).filter(Boolean).length;
                  const updateShot = (patch: Partial<SeriesShot>) => {
                    setState((p) => ({
                      ...p,
                      episodes: p.episodes.map((ep) =>
                        ep.id === activeEpisode.id
                          ? {
                              ...ep,
                              shots: ep.shots.map((item) =>
                                item.id === sh.id ? { ...item, ...patch } : item
                              ),
                            }
                          : ep
                      ),
                    }));
                  };

                  const bundle = buildShotPromptBundle(sh, state);
                  const resolvedTempo = sh.tempo ?? "sedang";
                  const resolvedMotion = DirectorAgent.normalizeCameraMotion(
                    sh.cameraMotion,
                    resolvedTempo
                  );
                  const resolvedVoiceDir = VoiceDirectorAgent.normalizeDirection(
                    sh.voiceDirection,
                    resolvedTempo,
                    { sceneIndex: sIdx }
                  );

                  return (
                    <div
                      key={sh.id}
                      className={`rounded-xl bg-[#11141B] border p-4 space-y-3 ${
                        sh.status === "blocked"
                          ? "border-amber-500/40"
                          : sh.status === "error"
                          ? "border-rose-500/40"
                          : sh.status === "ready"
                          ? "border-emerald-500/25"
                          : "border-white/8"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-zinc-100 tabular-nums">
                            Shot {sIdx + 1}
                          </span>
                          <span className="text-zinc-500">·</span>
                          <span className="text-zinc-300">{sh.sceneTitle}</span>
                          <span className="text-zinc-500">·</span>
                          <span
                            className={
                              sh.status === "ready"
                                ? "text-emerald-400"
                                : sh.status === "blocked"
                                ? "text-amber-400"
                                : sh.status === "error"
                                ? "text-rose-400"
                                : "text-zinc-500"
                            }
                          >
                            {sh.status === "ready"
                              ? "Siap"
                              : sh.status === "blocked"
                              ? "Ditolak model"
                              : sh.status === "error"
                              ? "Gagal"
                              : "Menunggu"}
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busyItemId === sh.id || isRunning}
                            onClick={() => handleRegenerateSingleShot(activeEpisode.id, sh.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${busyItemId === sh.id ? "animate-spin" : ""}`}
                            />
                            <span>Buat ulang shot</span>
                          </button>
                          <button
                            type="button"
                            disabled={sIdx === 0}
                            onClick={() => {
                              setState((p) => ({
                                ...p,
                                episodes: p.episodes.map((ep) => {
                                  if (ep.id !== activeEpisode.id) return ep;
                                  const next = [...ep.shots];
                                  [next[sIdx - 1], next[sIdx]] = [next[sIdx], next[sIdx - 1]];
                                  return { ...ep, shots: next };
                                }),
                              }));
                            }}
                            className="p-1.5 rounded text-zinc-400 hover:text-white disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={sIdx === activeEpisode.shots.length - 1}
                            onClick={() => {
                              setState((p) => ({
                                ...p,
                                episodes: p.episodes.map((ep) => {
                                  if (ep.id !== activeEpisode.id) return ep;
                                  const next = [...ep.shots];
                                  [next[sIdx + 1], next[sIdx]] = [next[sIdx], next[sIdx + 1]];
                                  return { ...ep, shots: next };
                                }),
                              }));
                            }}
                            className="p-1.5 rounded text-zinc-400 hover:text-white disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setState((p) => ({
                                ...p,
                                episodes: p.episodes.map((ep) =>
                                  ep.id === activeEpisode.id
                                    ? { ...ep, shots: ep.shots.filter((x) => x.id !== sh.id) }
                                    : ep
                                ),
                              }))
                            }
                            className="p-1.5 rounded text-zinc-400 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {sh.errorMessage && (
                        <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-200 flex items-start gap-2">
                          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <p>{sh.errorMessage}</p>
                            {sh.status === "blocked" && (
                              <p className="text-amber-300/80">
                                Saran: Ubah kata aksi atau deskripsi visual di bawah agar lebih netral, lalu klik &ldquo;Buat ulang shot&rdquo;. Antrean lain tetap berjalan normal.
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4">
                        <div className="space-y-2">
                          <div className="aspect-video md:aspect-[4/3] rounded-lg overflow-hidden border border-white/10 bg-[#090B0F] flex items-center justify-center">
                            {sh.aiVideoAssetId ? (
                              <BlobVideo assetId={sh.aiVideoAssetId} className="w-full h-full object-contain" />
                            ) : sh.startImageAssetId ? (
                              <BlobImage
                                assetId={sh.startImageAssetId}
                                alt={`Shot ${sIdx + 1}`}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className="text-[11px] text-zinc-500">Belum digambar</span>
                            )}
                          </div>
                          {sh.audioAssetId && <BlobAudio assetId={sh.audioAssetId} />}
                        </div>

                        <div className="space-y-2.5 text-xs">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div>
                              <label className="block text-zinc-500 mb-1">Pembicara</label>
                              <input
                                type="text"
                                value={sh.speaker}
                                onChange={(e) => updateShot({ speaker: e.target.value })}
                                placeholder="Nama / kosongkan"
                                className="w-full rounded bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-zinc-100"
                              />
                            </div>
                            <div>
                              <label className="block text-zinc-500 mb-1">Sudut kamera</label>
                              <input
                                type="text"
                                value={sh.cameraAngle}
                                onChange={(e) => updateShot({ cameraAngle: e.target.value })}
                                className="w-full rounded bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-zinc-100"
                              />
                            </div>
                            <div>
                              <label className="block text-zinc-500 mb-1">Tempo</label>
                              <select
                                value={resolvedTempo}
                                onChange={(e) =>
                                  updateShot({ tempo: e.target.value as AgentTempo })
                                }
                                className="w-full rounded bg-[#090B0F] border border-white/10 px-2 py-1.5 text-zinc-100"
                              >
                                <option value="lambat">Lambat</option>
                                <option value="sedang">Sedang</option>
                                <option value="cepat">Cepat</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-zinc-500 mb-1">Durasi (maks 8 dtk)</label>
                              <input
                                type="number"
                                min={1}
                                step={0.5}
                                value={sh.durationSec}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = raw === "" ? 0 : Number(raw);
                                  updateShot({
                                    durationSec: Number.isFinite(parsed) ? parsed : 0,
                                  });
                                }}
                                className="w-full rounded bg-[#090B0F] border border-white/10 px-2.5 py-1.5 font-mono text-zinc-100"
                              />
                            </div>
                          </div>

                          {(sh.durationSec > 8 ||
                            sh.durationSec < 2 ||
                            !Number.isFinite(sh.durationSec)) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded px-2.5 py-1.5">
                              <span>
                                {sh.durationSec > 8
                                  ? `Shot ${sIdx + 1}: Durasi ${sh.durationSec} detik melebihi 8 detik — ubah ke ≤ 8 detik atau jepit ke 8 detik.`
                                  : `Shot ${sIdx + 1}: Durasi harus antara 2–8 detik.`}
                              </span>
                              {sh.durationSec > 8 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const note = `Shot ${sIdx + 1}: Durasi melebihi 8 detik — dijepit ke 8 detik.`;
                                    setState((p) => {
                                      const prevReasons = p.criticReport?.repairReasons ?? [];
                                      const nextReasons = prevReasons.includes(note)
                                        ? prevReasons
                                        : [...prevReasons, note];
                                      return {
                                        ...p,
                                        episodes: p.episodes.map((ep) =>
                                          ep.id === activeEpisode.id
                                            ? {
                                                ...ep,
                                                shots: ep.shots.map((item) =>
                                                  item.id === sh.id
                                                    ? { ...item, durationSec: 8 }
                                                    : item
                                                ),
                                              }
                                            : ep
                                        ),
                                        criticReport: {
                                          checkedAt: Date.now(),
                                          passed: true,
                                          repairedOnce: true,
                                          issues: [],
                                          repairReasons: nextReasons,
                                          summary: `Kritikus menjepit durasi Shot ${sIdx + 1} ke 8 detik.`,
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

                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <label className="text-zinc-500">
                                Dialog ({dlgWords}/10 kata)
                              </label>
                              {dlgWords > 10 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const chunks = splitDialogueIntoChunks(sh.dialogue, 10);
                                    if (chunks.length <= 1) return;
                                    setState((p) => ({
                                      ...p,
                                      episodes: p.episodes.map((ep) => {
                                        if (ep.id !== activeEpisode.id) return ep;
                                        const nextShots = [...ep.shots];
                                        nextShots[sIdx] = { ...sh, dialogue: chunks[0] };
                                        const extras: SeriesShot[] = chunks.slice(1).map((ch) => ({
                                          ...sh,
                                          id: `shot_${crypto.randomUUID()}`,
                                          dialogue: ch,
                                          startImageAssetId: undefined,
                                          audioAssetId: undefined,
                                          aiVideoAssetId: undefined,
                                          status: "pending",
                                        }));
                                        nextShots.splice(sIdx + 1, 0, ...extras);
                                        return { ...ep, shots: nextShots };
                                      }),
                                    }));
                                  }}
                                  className="text-amber-400 hover:underline font-medium"
                                >
                                  Melebihi 10 kata — Pecah jadi shot berikutnya
                                </button>
                              )}
                            </div>
                            <input
                              type="text"
                              value={sh.dialogue}
                              onChange={(e) => updateShot({ dialogue: e.target.value })}
                              placeholder="Dialog maksimal 10 kata..."
                              className="w-full rounded bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-zinc-100"
                            />
                          </div>

                          <div>
                            <label className="block text-zinc-500 mb-1">Deskripsi visual shot</label>
                            <textarea
                              rows={2}
                              value={sh.visualDescription}
                              onChange={(e) => updateShot({ visualDescription: e.target.value })}
                              placeholder="Isi deskripsi visual shot..."
                              className="w-full rounded bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-zinc-200"
                            />
                            {(!sh.visualDescription.trim() || !bundle.imagePrompt.trim()) && (
                              <p className="mt-1 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded px-2 py-1">
                                {!sh.visualDescription.trim()
                                  ? `Shot ${sIdx + 1}: Prompt adegan kosong — isi dulu sebelum generate.`
                                  : `Shot ${sIdx + 1}: Prompt gambar final kosong — isi dulu sebelum generate.`}
                              </p>
                            )}
                          </div>

                          {sh.dialogue.trim() && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="block text-zinc-500 mb-1">
                                  Pengarah Suara — Emosi
                                </label>
                                <input
                                  type="text"
                                  value={resolvedVoiceDir.emotion}
                                  onChange={(e) =>
                                    updateShot({
                                      voiceDirection: {
                                        ...resolvedVoiceDir,
                                        emotion: e.target.value,
                                      },
                                    })
                                  }
                                  className="w-full rounded bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-zinc-200"
                                />
                              </div>
                              <div>
                                <label className="block text-zinc-500 mb-1">
                                  Pengarah Suara — Kecepatan
                                </label>
                                <select
                                  value={resolvedVoiceDir.pace}
                                  onChange={(e) =>
                                    updateShot({
                                      voiceDirection: {
                                        ...resolvedVoiceDir,
                                        pace: e.target.value as AgentVoiceDirection["pace"],
                                      },
                                    })
                                  }
                                  className="w-full rounded bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-zinc-200"
                                >
                                  <option value="lambat">Lambat</option>
                                  <option value="normal">Normal</option>
                                  <option value="cepat">Cepat</option>
                                </select>
                              </div>
                            </div>
                          )}

                          <PromptPreviewPanel
                            assembledImagePrompt={bundle.imagePrompt}
                            customImagePrompt={sh.customImagePrompt}
                            onChangeCustomPrompt={(val) =>
                              updateShot({ customImagePrompt: val })
                            }
                            videoPrompt={bundle.videoPrompt}
                            ttsStylePrompt={
                              sh.dialogue.trim() ? bundle.ttsStylePrompt : undefined
                            }
                            consistencyInjected={bundle.consistencyInjected}
                            cameraAngle={sh.cameraAngle}
                            cameraMotion={resolvedMotion}
                            tempo={resolvedTempo}
                            transitionNote={sh.transitionNote}
                            voiceDirection={
                              sh.dialogue.trim() ? resolvedVoiceDir : undefined
                            }
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmCost
        open={confirmOpen}
        estimate={pendingEstimate}
        limitCheck={pendingLimitCheck}
        warningText={
          pendingAction?.type === "episode" && state.productionMode === "video"
            ? "Mode Video AI membuat klip video animasi AI untuk setiap shot (tanpa lip-sync presisi) dengan biaya lebih tinggi daripada gambar diam."
            : undefined
        }
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (pendingAction?.type === "sheets") {
            executeGenerateAllSheets();
          } else if (pendingAction?.type === "episode") {
            executeEpisodeProduction(pendingAction.episodeId);
          }
        }}
      />
    </div>
  );
}
