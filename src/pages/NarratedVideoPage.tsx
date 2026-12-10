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
  Upload,
  Volume2,
} from "lucide-react";
import { StepHeader } from "../components/shared/StepHeader";
import { StylePicker } from "../components/shared/StylePicker";
import { SceneCard } from "../components/shared/SceneCard";
import { ProgressList } from "../components/shared/ProgressList";
import { ConfirmCost } from "../components/shared/ConfirmCost";
import { VideoResultPanel } from "../components/shared/VideoResultPanel";
import { NARRATION_STYLES, NARRATED_STYLES } from "../config/styles";
import { TTS_VOICES, TtsVoiceId } from "../config/models";
import { generateImage, generateJsonText, generateTts, getErrorDetail } from "../lib/ai";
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
  deleteProject,
  getAsset,
  getLatestProjectByTool,
  saveAssetBlob,
  saveProject,
} from "../lib/store";
import { BridgeMediaPayload } from "../lib/mediaStudioUtils";

type InputTab = "topic" | "script";
type DurationOption = 30 | 60 | 120 | 180;
type OrientationOption = "16:9" | "9:16";

interface NarratedScene {
  id: string;
  narration: string;
  imagePrompt: string;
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
  voiceId: TtsVoiceId;
  bgMusicEnabled: boolean;
  bgMusicAssetId?: string;
  bgMusicName?: string;
  bgMusicVolume: number;
  captionsEnabled: boolean;
  title: string;
  scenes: NarratedScene[];
  finalVideoAssetId?: string;
  finalVideoExt?: "mp4" | "webm";
  finalVideoDurationSec?: number;
}

const LANGUAGES = [
  "Bahasa Indonesia",
  "English",
  "Bahasa Jawa",
  "Bahasa Sunda",
  "日本語 (Jepang)",
  "Español",
];

function createDefaultState(): NarratedProjectState {
  return {
    id: `nv_${crypto.randomUUID()}`,
    step: 1,
    tab: "topic",
    narrationStyle: "Edukasi",
    topicOrScript: "",
    styleId: NARRATED_STYLES[0].id,
    durationSec: 60,
    orientation: "16:9",
    language: "Bahasa Indonesia",
    voiceId: "Kore",
    bgMusicEnabled: false,
    bgMusicVolume: 0.15,
    captionsEnabled: true,
    title: "Cerita Tanpa Judul",
    scenes: [],
  };
}

interface NarratedVideoPageProps {
  onSendToMediaStudio?: (payload: BridgeMediaPayload) => Promise<void>;
}

export function NarratedVideoPage({ onSendToMediaStudio }: NarratedVideoPageProps) {
  const [state, setState] = useState<NarratedProjectState>(createDefaultState);
  const [hydrated, setHydrated] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState("");
  const [planErrorDetail, setPlanErrorDetail] = useState("");
  const [fallbackModelNotice, setFallbackModelNotice] = useState("");

  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const [voicePreviewError, setVoicePreviewError] = useState("");
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<CostEstimate | null>(null);
  const [pendingLimitCheck, setPendingLimitCheck] = useState<SessionCostLimitCheck | null>(null);

  const [queueItems, setQueueItems] = useState<QueueItemState[]>([]);
  const [isProducing, setIsProducing] = useState(false);
  const [productionError, setProductionError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const [renderProgress, setRenderProgress] = useState<RenderProgress | null>(null);
  const [isAssembling, setIsAssembling] = useState(false);
  const [finalVideoBlob, setFinalVideoBlob] = useState<Blob | null>(null);
  const [tabInterrupted, setTabInterrupted] = useState(false);
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(null);

  // Hydrate latest project from IndexedDB
  useEffect(() => {
    let active = true;
    async function load() {
      const saved = await getLatestProjectByTool<NarratedProjectState>("narrated-video");
      if (!active) return;
      if (saved?.data) {
        setState(saved.data);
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

  const handleResetProject = async () => {
    abortRef.current?.abort();
    await deleteProject(state.id).catch(() => {});
    setFinalVideoBlob(null);
    setQueueItems([]);
    setProductionError("");
    setPlanError("");
    setPlanErrorDetail("");
    setFallbackModelNotice("");
    setRenderProgress(null);
    setState(createDefaultState());
  };

  const handleUploadScriptTxt = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setState((prev) => ({
      ...prev,
      topicOrScript: text,
      tab: "script",
    }));
    e.target.value = "";
  };

  const handleUploadMusic = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const assetId = await saveAssetBlob(file, "audio");
    setState((prev) => ({
      ...prev,
      bgMusicEnabled: true,
      bgMusicAssetId: assetId,
      bgMusicName: file.name,
    }));
    e.target.value = "";
  };

  const handlePreviewVoice = async (voiceId: TtsVoiceId) => {
    setVoicePreviewError("");
    setPreviewingVoice(voiceId);
    try {
      previewAudioRef.current?.pause();
      const voice = TTS_VOICES.find((v) => v.id === voiceId) ?? TTS_VOICES[0];
      const { wavBlob } = await generateTts({
        text: voice.sampleText,
        voiceName: voiceId,
        stylePrompt: `Clear natural ${selectedNarrationTone.toneHint} narrator voice`,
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
    setFallbackModelNotice("");
    setPlanning(true);

    try {
      const targetWords = Math.round((state.durationSec / 60) * 150);
      const suggestedScenes = Math.max(
        3,
        Math.min(12, Math.round(targetWords / 19))
      );

      const schema = {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          scenes: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                narration: { type: "STRING" },
                imagePrompt: { type: "STRING" },
                estimatedSec: { type: "NUMBER" },
              },
              required: ["narration", "imagePrompt", "estimatedSec"],
            },
          },
        },
        required: ["title", "scenes"],
      };

      const systemInstruction =
        state.tab === "topic"
          ? `Kamu adalah penulis naskah video penjelas (faceless explainer) profesional.
Tulis narasi dalam bahasa: ${state.language}.
Nada gaya narasi: ${state.narrationStyle} (${selectedNarrationTone.toneHint}).
Struktur wajib: (1) satu hook pembuka yang kuat, (2) jawaban singkat inti topik, (3) tiga poin utama yang runtut, (4) rekap penutup yang mengena.
Target total kata sekitar ${targetWords} kata (durasi ~${state.durationSec} detik, ~150 kata/menit), dibagi menjadi sekitar ${suggestedScenes} adegan.
Setiap adegan berisi 12 hingga 25 kata narasi yang enak didengar saat dibacakan, dan prompt gambar deskriptif dalam bahasa Inggris (detail subjek, aksi, komposisi, pencahayaan) yang selaras dengan gaya "${selectedStyle.name}".`
          : `Kamu adalah sutradara storyboard penjelas.
Tugasmu: pecah naskah pengguna menjadi beberapa adegan berurutan (masing-masing sekitar 12-25 kata) dan buatkan prompt gambar deskriptif dalam bahasa Inggris untuk setiap adegan.
ATURAN KERAS: JANGAN mengubah, menambah, mengurangi, atau memparafrase satu kata pun dari naskah asli pengguna. Kolom "narration" setiap adegan harus merupakan potongan PERSIS kata demi kata dari naskah pengguna secara berurutan.`;

      const userPrompt =
        state.tab === "topic"
          ? `Topik video: ${state.topicOrScript.trim()}`
          : `Naskah persis pengguna (pecah menjadi adegan tanpa mengubah kata apa pun):\n\n${state.topicOrScript.trim()}`;

      const result = await generateJsonText<{
        title?: string;
        scenes?: Array<{
          narration?: string;
          imagePrompt?: string;
          estimatedSec?: number;
        }>;
      }>({
        prompt: userPrompt,
        systemInstruction,
        responseSchema: schema,
        requiredKeys: ["scenes"],
        onFallbackModelUsed: ({ modelUsed }) => {
          setFallbackModelNotice(`Memakai model cadangan: ${modelUsed}`);
        },
      });

      const scenes: NarratedScene[] = (result?.scenes ?? []).map((sc, idx) => ({
        id: `sc_${crypto.randomUUID()}`,
        narration: sc?.narration?.trim() || "",
        imagePrompt: sc?.imagePrompt?.trim() || "",
        estimatedSec: Math.max(3, Number(sc?.estimatedSec) || 6),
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
        title: result?.title?.trim() || "Video Penjelas",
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
    } finally {
      setPlanning(false);
    }
  };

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
    for (const sc of state.scenes) {
      const fullPrompt = `${sc.imagePrompt.trim()}. Style: ${selectedStyle.styleSentence}`;
      if (!sc.imageAssetId || sc.renderedPrompt !== fullPrompt) {
        imgCount++;
      }
      if (
        !sc.audioAssetId ||
        sc.renderedNarration !== sc.narration.trim() ||
        sc.renderedVoice !== state.voiceId
      ) {
        ttsCount++;
      }
    }
    return { imgCount, ttsCount, total: imgCount + ttsCount };
  };

  const handleRequestRender = async () => {
    const valid = state.scenes.every(
      (s) => s.narration.trim().length > 0 && s.imagePrompt.trim().length > 0
    );
    if (!valid) {
      setProductionError(
        "Pastikan setiap adegan memiliki teks narasi dan prompt gambar sebelum dirender."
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
      if (state.bgMusicEnabled && state.bgMusicAssetId) {
        const bgAsset = await getAsset(state.bgMusicAssetId);
        if (bgAsset?.blob) {
          backgroundMusic = {
            blob: bgAsset.blob,
            volume: state.bgMusicVolume,
          };
        }
      }

      const output = await renderVideo(
        {
          clips,
          aspectRatio: state.orientation,
          crossfadeSec: 0.4,
          captionsEnabled: state.captionsEnabled,
          backgroundMusic,
        },
        (prog) => setRenderProgress(prog),
        signal
      );

      const videoAssetId = await saveAssetBlob(output.blob, "video");
      setFinalVideoBlob(output.blob);
      setTabInterrupted(Boolean(output.tabInterrupted));
      setState((prev) => ({
        ...prev,
        scenes: scenesSnapshot,
        finalVideoAssetId: videoAssetId,
        finalVideoExt: output.extension,
        finalVideoDurationSec: output.durationSec,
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
      const fullPrompt = `${sc.imagePrompt.trim()}. Style: ${selectedStyle.styleSentence}`;

      const imgTaskId = `img:${sc.id}`;
      const needsImg =
        onlyTaskIds?.has(imgTaskId) ||
        !sc.imageAssetId ||
        sc.renderedPrompt !== fullPrompt;

      if (needsImg) {
        tasks.push({
          id: imgTaskId,
          label: `Gambar Adegan ${i + 1}`,
          run: async (sig) => {
            const { blob } = await generateImage({
              prompt: fullPrompt,
              aspectRatio: state.orientation,
              signal: sig,
            });
            const assetId = await saveAssetBlob(blob, "image");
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
        sc.renderedVoice !== state.voiceId;

      if (needsTts) {
        tasks.push({
          id: ttsTaskId,
          label: `Suara Narasi Adegan ${i + 1}`,
          run: async (sig) => {
            const { wavBlob, durationSec } = await generateTts({
              text: sc.narration.trim(),
              voiceName: state.voiceId,
              stylePrompt: `${selectedNarrationTone.toneHint}, spoken in ${state.language}`,
              signal: sig,
            });
            const assetId = await saveAssetBlob(wavBlob, "audio");
            sc.audioAssetId = assetId;
            sc.actualAudioSec = durationSec;
            sc.renderedNarration = sc.narration.trim();
            sc.renderedVoice = state.voiceId;
            setState((prev) => ({
              ...prev,
              scenes: prev.scenes.map((item) =>
                item.id === sc.id
                  ? {
                      ...item,
                      audioAssetId: assetId,
                      actualAudioSec: durationSec,
                      renderedNarration: sc.renderedNarration,
                      renderedVoice: state.voiceId,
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
          signal: controller.signal,
          onStateChange: (items) => setQueueItems(items),
        });

        if (res.cancelled) {
          setProductionError("Proses dibatalkan oleh pengguna.");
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
    const fullPrompt = `${sc.imagePrompt.trim()}. Style: ${selectedStyle.styleSentence}`;

    setRegeneratingSceneId(sceneId);
    setProductionError("");
    try {
      const { blob } = await generateImage({
        prompt: fullPrompt,
        aspectRatio: state.orientation,
      });
      const assetId = await saveAssetBlob(blob, "image");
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
      setProductionError(
        err instanceof Error ? err.message : "Gagal membuat ulang gambar adegan."
      );
    } finally {
      setRegeneratingSceneId(null);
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
    const assetId = await saveAssetBlob(blob, "video");
    await addToLibrary({
      title: state.title || "Narrated Video",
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
    }));
  };

  const productionCostPreview = (() => {
    const { imgCount, ttsCount } = countNeededCalls();
    const total = imgCount + ttsCount;
    if (total === 0 && state.scenes.length > 0) {
      return "Rakit ulang video (0 panggilan AI · skor biaya 0)";
    }
    const score = calculateCostScore({ image: imgCount, tts: ttsCount });
    return `Render ${imgCount} gambar + ${ttsCount} suara (~${total} panggilan · skor biaya ${formatCostScore(score)})`;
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
          { number: 1, label: "Topik" },
          { number: 2, label: "Adegan" },
        ]}
        currentStep={state.step}
        maxReachableStep={state.scenes.length > 0 ? 2 : 1}
        onStepClick={(num) => setState((p) => ({ ...p, step: num as 1 | 2 }))}
      />

      {state.step === 1 && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#11141B] border border-white/8 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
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
                  Topik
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
                  Naskah
                </button>
              </div>

              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 border border-white/10 hover:bg-white/10 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Unggah naskah (.txt)</span>
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    className="hidden"
                    onChange={handleUploadScriptTxt}
                  />
                </label>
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

            {state.tab === "topic" && (
              <div>
                <span className="block text-xs font-medium text-zinc-400 mb-2">
                  Gaya narasi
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
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                {state.tab === "topic"
                  ? "Ide atau topik video"
                  : "Naskah lengkap (dibaca persis apa adanya)"}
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
                    : "Tempel naskah lengkap di sini. AI tidak akan mengubah satu kata pun dan hanya membagi adegan serta membuat prompt gambarnya."
                }
                className="w-full rounded-xl bg-[#090B0F] border border-white/10 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 leading-relaxed"
              />
            </div>

            <StylePicker
              label="Gaya visual"
              options={NARRATED_STYLES}
              selectedId={state.styleId}
              onChange={(styleId) => setState((p) => ({ ...p, styleId }))}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              {state.tab === "topic" && (
                <div>
                  <label className="block text-sm font-medium text-zinc-200 mb-2">
                    Target durasi
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        { val: 30, label: "30 detik" },
                        { val: 60, label: "1 menit" },
                        { val: 120, label: "2 menit" },
                        { val: 180, label: "3 menit" },
                      ] as Array<{ val: DurationOption; label: string }>
                    ).map((d) => (
                      <button
                        key={d.val}
                        type="button"
                        onClick={() =>
                          setState((p) => ({ ...p, durationSec: d.val }))
                        }
                        className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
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

              <div>
                <label className="block text-sm font-medium text-zinc-200 mb-2">
                  Orientasi layar
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { val: "16:9", label: "16:9 (Lanskap)" },
                      { val: "9:16", label: "9:16 (Vertikal)" },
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
                <span>Lainnya (Bahasa, Suara, Musik latar, Caption)</span>
              </button>

              {moreOpen && (
                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                        Bahasa narasi
                      </label>
                      <select
                        value={state.language}
                        onChange={(e) =>
                          setState((p) => ({ ...p, language: e.target.value }))
                        }
                        className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-blue-500"
                      >
                        {LANGUAGES.map((lang) => (
                          <option key={lang} value={lang}>
                            {lang}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label className="flex items-center gap-2.5 text-sm text-zinc-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={state.captionsEnabled}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              captionsEnabled: e.target.checked,
                            }))
                          }
                          className="rounded border-white/20 bg-[#090B0F] text-blue-600 focus:ring-blue-500"
                        />
                        <span>Tampilkan caption (3–5 kata di bawah layar)</span>
                      </label>

                      <label className="flex items-center gap-2.5 text-sm text-zinc-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={state.bgMusicEnabled}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              bgMusicEnabled: e.target.checked,
                            }))
                          }
                          className="rounded border-white/20 bg-[#090B0F] text-blue-600 focus:ring-blue-500"
                        />
                        <span>Musik latar</span>
                      </label>

                      {state.bgMusicEnabled && (
                        <div className="pl-6 space-y-2.5 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 border border-white/10 hover:bg-white/10 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                              <Music className="w-3.5 h-3.5" />
                              <span>
                                {state.bgMusicName
                                  ? `Ganti musik (${state.bgMusicName})`
                                  : "Unggah file musik"}
                              </span>
                              <input
                                type="file"
                                accept="audio/*"
                                className="hidden"
                                onChange={handleUploadMusic}
                              />
                            </label>
                          </div>

                          <div>
                            <div className="flex items-center justify-between text-xs text-zinc-400 mb-1">
                              <span>Volume musik latar</span>
                              <span className="font-mono tabular-nums">
                                {Math.round(state.bgMusicVolume * 100)}%
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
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
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="block text-xs font-medium text-zinc-400">
                      Pilihan suara narator
                    </span>
                    <div className="space-y-1.5">
                      {TTS_VOICES.map((voice) => {
                        const active = state.voiceId === voice.id;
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
                                setState((p) => ({ ...p, voiceId: voice.id }))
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
                              <span>Dengar contoh</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    {voicePreviewError && (
                      <p className="text-xs text-rose-400">{voicePreviewError}</p>
                    )}
                  </div>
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
                  <button
                    type="button"
                    disabled={planning}
                    onClick={handleWriteNarration}
                    className="px-3 py-1 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {planning ? "Mencoba..." : "Coba lagi"}
                  </button>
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
                Langkah 1 hanya memakai model teks berbiaya rendah sebelum membuat gambar atau suara.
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
                    : `${estimateTextPlanCost("Tulis narasi (~1 panggilan AI)").label}`}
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
                disabled={isProducing || state.scenes.length === 0}
                onClick={handleRequestRender}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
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

          <p className="text-xs text-zinc-400">
            Gaya terpilih: <span className="text-zinc-200 font-medium">{selectedStyle.name}</span> · Suara:{" "}
            <span className="text-zinc-200 font-medium">{state.voiceId}</span> · Rasio:{" "}
            <span className="text-zinc-200 font-mono">{state.orientation}</span> ·{" "}
            <span className="text-amber-300 font-medium">Biarkan tab ini terlihat sampai render selesai.</span>
          </p>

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
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex items-center justify-between gap-3">
              <p className="text-sm text-rose-300">{productionError}</p>
              {!isProducing && (
                <button
                  type="button"
                  onClick={handleRequestRender}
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
              aspectRatio={state.orientation}
              tabInterrupted={tabInterrupted}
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
                      if (state.bgMusicEnabled && state.bgMusicAssetId) {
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
                          name: `${state.title || "Narrated"}.${state.finalVideoExt ?? "webm"}`,
                          track: "VID",
                        });
                      }
                      await onSendToMediaStudio({
                        title: state.title || "Narrated Video",
                        aspectRatio: state.orientation,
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

            {state.scenes.map((scene, index) => (
              <SceneCard
                key={scene.id}
                index={index}
                total={state.scenes.length}
                narration={scene.narration}
                imagePrompt={scene.imagePrompt}
                durationSec={
                  scene.actualAudioSec
                    ? scene.actualAudioSec + 0.3
                    : scene.estimatedSec
                }
                imageAssetId={scene.imageAssetId}
                audioAssetId={scene.audioAssetId}
                narrationReadOnly={state.tab === "script"}
                isRegeneratingImage={regeneratingSceneId === scene.id}
                onChangeNarration={(val) =>
                  updateScene(scene.id, { narration: val })
                }
                onChangePrompt={(val) =>
                  updateScene(scene.id, { imagePrompt: val })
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
              />
            ))}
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
