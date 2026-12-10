import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Maximize2,
  Music,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { StepHeader } from "../components/shared/StepHeader";
import { StylePicker } from "../components/shared/StylePicker";
import { ProgressList } from "../components/shared/ProgressList";
import { ConfirmCost } from "../components/shared/ConfirmCost";
import { BlobImage } from "../components/shared/BlobMedia";
import { VideoResultPanel } from "../components/shared/VideoResultPanel";
import { STORYBOARD_PRESETS, STORYBOARD_STYLES } from "../config/styles";
import {
  AiApiError,
  generateImage,
  generateJsonText,
  generateVideoFromImage,
  getErrorDetail,
  ReferenceImageInput,
} from "../lib/ai";
import {
  checkSessionCostLimit,
  CostEstimate,
  estimateStoryboardFramesCost,
  estimateStoryboardVideoCost,
  estimateTextPlanCost,
  SessionCostLimitCheck,
} from "../lib/cost";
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

type StoryTab = "auto" | "manual";
type AspectFormat = "16:9" | "9:16" | "1:1";
type VideoMode = "motion" | "ai";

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

interface StoryFrame {
  id: string;
  prompt: string;
  cameraAngle: string;
  continuityNote: string;
  durationSec: number;
  imageAssetId?: string;
  aiVideoAssetId?: string;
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
  title: string;
  location: string;
  lighting: string;
  characters: CharacterEntry[];
  frames: StoryFrame[];
  videoMode: VideoMode;
  aiClipDurationSec: number;
  bgMusicAssetId?: string;
  bgMusicName?: string;
  bgMusicVolume: number;
  finalVideoAssetId?: string;
  finalVideoExt?: "mp4" | "webm";
  finalVideoDurationSec?: number;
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
    format: "16:9",
    frameCount: 6,
    title: "Storyboard Baru",
    location: "",
    lighting: "",
    characters: [],
    frames: [],
    videoMode: "motion",
    aiClipDurationSec: 5,
    bgMusicVolume: 0.2,
  };
}

interface StoryboardPageProps {
  onSendToMediaStudio?: (payload: BridgeMediaPayload) => Promise<void>;
}

export function StoryboardPage({ onSendToMediaStudio }: StoryboardPageProps) {
  const [state, setState] = useState<StoryboardProjectState>(createDefaultStoryboard);
  const [hydrated, setHydrated] = useState(false);

  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState("");
  const [planErrorDetail, setPlanErrorDetail] = useState("");
  const [fallbackModelNotice, setFallbackModelNotice] = useState("");

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<CostEstimate | null>(null);
  const [pendingLimitCheck, setPendingLimitCheck] = useState<SessionCostLimitCheck | null>(null);
  const [pendingAction, setPendingAction] = useState<"frames" | "video" | null>(null);

  const [queueItems, setQueueItems] = useState<QueueItemState[]>([]);
  const [isGeneratingFrames, setIsGeneratingFrames] = useState(false);
  const [frameError, setFrameError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const [regeneratingCharId, setRegeneratingCharId] = useState<string | null>(null);
  const [regeneratingFrameId, setRegeneratingFrameId] = useState<string | null>(null);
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

  useEffect(() => {
    let active = true;
    async function load() {
      const saved = await getLatestProjectByTool<StoryboardProjectState>("storyboard");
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

  const handleResetProject = async () => {
    abortRef.current?.abort();
    await deleteProject(state.id).catch(() => {});
    setFinalVideoBlob(null);
    setQueueItems([]);
    setVideoQueueItems([]);
    setFrameError("");
    setVideoError("");
    setAiVideoUnavailableMsg("");
    setPlanError("");
    setPlanErrorDetail("");
    setFallbackModelNotice("");
    setRenderProgress(null);
    setState(createDefaultStoryboard());
  };

  const handleAddReferences = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    const slotsLeft = Math.max(0, 3 - state.userReferences.length);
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
      userReferences: [...p.userReferences, ...newRefs].slice(0, 3),
    }));
    e.target.value = "";
  };

  const handleRemoveReference = (id: string) => {
    setState((p) => ({
      ...p,
      userReferences: p.userReferences.filter((r) => r.id !== id),
    }));
  };

  const handlePlanFrames = async () => {
    if (state.tab === "auto" && !state.storyDescription.trim()) {
      setPlanError("Ceritakan kisah, suasana, dan aksinya terlebih dahulu.");
      return;
    }
    if (
      state.tab === "manual" &&
      state.manualScenes.every((s) => !s.trim())
    ) {
      setPlanError("Isi setidaknya satu kolom adegan manual.");
      return;
    }

    setPlanError("");
    setPlanErrorDetail("");
    setFallbackModelNotice("");
    setPlanning(true);

    try {
      const targetFrameCount =
        state.tab === "manual" ? state.manualScenes.length : state.frameCount;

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
              required: [
                "name",
                "face",
                "hair",
                "age",
                "outfit",
                "signatureColors",
              ],
            },
          },
          frames: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                prompt: { type: "STRING" },
                cameraAngle: { type: "STRING" },
                continuityNote: { type: "STRING" },
                durationSec: { type: "NUMBER" },
              },
              required: ["prompt", "cameraAngle", "continuityNote", "durationSec"],
            },
          },
        },
        required: ["title", "location", "lighting", "characters", "frames"],
      };

      const systemInstruction = `Kamu adalah sutradara storyboard dan perancang karakter.
Tugasmu merancang "Buku karakter" yang sangat detail agar penampilan tokoh tetap 100% konsisten di semua frame, beserta daftar ${targetFrameCount} frame berkesinambungan.
Gaya visual: ${selectedStyle.name}. Preset format: ${selectedPreset.name} (${selectedPreset.description}).
Tulis seluruh deskripsi karakter (wajah, rambut, usia, pakaian, warna ciri khas), lokasi, pencahayaan, dan prompt setiap frame dalam Bahasa Inggris yang presisi dan sinematik agar model generator gambar menghasilkan visual yang sangat konsisten (kecuali "title" dan "continuityNote" boleh dalam Bahasa Indonesia).
Jika cerita tidak memiliki tokoh manusia/makhluk khusus (misalnya murni foto produk), buat 1 entri karakter yang mendeskripsikan objek utama/produk secara detail agar tetap konsisten di semua sudut.`;

      const userPrompt =
        state.tab === "auto"
          ? `Cerita, suasana, dan aksi:\n${state.storyDescription.trim()}\n\nBuat tepat ${targetFrameCount} frame berurutan.`
          : `Adegan manual berurutan (${targetFrameCount} frame):\n${state.manualScenes
              .map((s, i) => `Adegan ${i + 1}: ${s.trim() || "(lanjutan aksi alami)"}`)
              .join("\n")}`;

      const result = await generateJsonText<{
        title?: string;
        location?: string;
        lighting?: string;
        characters?: Array<Partial<Omit<CharacterEntry, "id">>>;
        frames?: Array<Partial<Omit<StoryFrame, "id">>>;
      }>({
        prompt: userPrompt,
        systemInstruction,
        responseSchema: schema,
        requiredKeys: ["characters", "frames"],
        onFallbackModelUsed: ({ modelUsed }) => {
          setFallbackModelNotice(`Memakai model cadangan: ${modelUsed}`);
        },
      });

      const characters: CharacterEntry[] = (result?.characters ?? []).map((c) => ({
        id: `ch_${crypto.randomUUID()}`,
        name: c?.name || "Karakter",
        face: c?.face || "",
        hair: c?.hair || "",
        age: c?.age || "",
        outfit: c?.outfit || "",
        signatureColors: c?.signatureColors || "",
      }));

      const frames: StoryFrame[] = (result?.frames ?? []).map((f) => ({
        id: `fr_${crypto.randomUUID()}`,
        prompt: f?.prompt || "",
        cameraAngle: f?.cameraAngle || "Medium shot",
        continuityNote: f?.continuityNote || "",
        durationSec: Math.max(3, Math.min(8, Number(f?.durationSec) || 4)),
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
        title: result?.title || "Storyboard",
        location: result?.location || "",
        lighting: result?.lighting || "",
        characters,
        frames,
        finalVideoAssetId: undefined,
      }));
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : "Gagal merencanakan storyboard."
      );
      setPlanErrorDetail(getErrorDetail(err));
    } finally {
      setPlanning(false);
    }
  };

  const buildCharacterBookPrompt = (chars: CharacterEntry[]) => {
    const charLines = chars
      .map(
        (c) =>
          `- ${c.name}: face (${c.face}), hair (${c.hair}), age (${c.age}), outfit (${c.outfit}), signature colors (${c.signatureColors}).`
      )
      .join("\n");
    return `Character Bible:\n${charLines}\nLocation: ${state.location}\nLighting & Atmosphere: ${state.lighting}`;
  };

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
    const prompt = `Character turnaround reference sheet on a clean plain neutral studio background, showing clear front face close-up and full-body standing pose together. Character name: ${char.name}. Face: ${char.face}. Hair: ${char.hair}. Age: ${char.age}. Outfit: ${char.outfit}. Signature colors: ${char.signatureColors}. Style: ${selectedStyle.styleSentence}`;

    const { blob } = await generateImage({
      prompt,
      aspectRatio: "16:9",
      referenceImages: userRefs,
      signal,
    });
    return saveAssetBlob(blob, "image");
  };

  const generateSingleFrame = async (
    frame: StoryFrame,
    frameIndex: number,
    chars: CharacterEntry[],
    previousFrameAssetId?: string,
    signal?: AbortSignal
  ): Promise<string> => {
    const refs = await gatherReferenceBlobs(chars, previousFrameAssetId);
    const book = buildCharacterBookPrompt(chars);
    const prompt = `${book}\n\nPreset: ${selectedPreset.name}.\nFrame ${frameIndex + 1} camera angle: ${frame.cameraAngle}.\nScene action & composition: ${frame.prompt}\nMaintain exact same faces, hair, outfits, signature colors, location, and lighting across all frames.\nStyle: ${selectedStyle.styleSentence}`;

    const { blob } = await generateImage({
      prompt,
      aspectRatio: state.format,
      referenceImages: refs,
      signal,
    });
    return saveAssetBlob(blob, "image");
  };

  const handleRequestGenerateAllFrames = async () => {
    const missingChars = state.characters.filter((c) => !c.sheetAssetId).length;
    const missingFrames = state.frames.filter((f) => !f.imageAssetId).length;
    const charCount = missingChars > 0 ? missingChars : state.characters.length;
    const frameCount = missingFrames > 0 ? missingFrames : state.frames.length;

    const est = estimateStoryboardFramesCost(charCount, frameCount);
    const limitCheck = await checkSessionCostLimit(est.score);
    setPendingEstimate(est);
    setPendingLimitCheck(limitCheck);
    setPendingAction("frames");
    if (est.requiresConfirmation || limitCheck.exceeded) {
      setConfirmOpen(true);
    } else {
      executeGenerateCharactersAndFrames(missingChars > 0 || missingFrames > 0);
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

    try {
      if (charTasks.length > 0) {
        const res1 = await runQueue(charTasks, {
          concurrency: 2,
          maxRetries: 3,
          signal: controller.signal,
          onStateChange: (items) => setQueueItems(items),
        });
        if (res1.cancelled) {
          setFrameError("Pembuatan karakter dibatalkan.");
          return;
        }
        if (res1.errors.size > 0) {
          setFrameError("Sebagian lembar karakter gagal dibuat. Coba lagi item yang gagal.");
          return;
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
            run: async (sig) => {
              const prevFrameId = i > 0 ? workingFrames[i - 1].imageAssetId : undefined;
              const assetId = await generateSingleFrame(
                fr,
                i,
                workingChars,
                prevFrameId,
                sig
              );
              fr.imageAssetId = assetId;
              setState((prev) => ({
                ...prev,
                frames: prev.frames.map((item) =>
                  item.id === fr.id ? { ...item, imageAssetId: assetId } : item
                ),
              }));
            },
          });
        }
      }

      if (frameTasks.length > 0) {
        const res2 = await runQueue(frameTasks, {
          concurrency: 1,
          maxRetries: 3,
          signal: controller.signal,
          onStateChange: (items) => setQueueItems(items),
        });
        if (res2.cancelled) {
          setFrameError("Pembuatan frame dibatalkan.");
        } else if (res2.errors.size > 0) {
          setFrameError(
            `${res2.errors.size} frame gagal dibuat. Klik Coba lagi untuk melanjutkan.`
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
        err instanceof Error ? err.message : "Gagal membuat ulang lembar karakter."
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
    setRegeneratingFrameId(frameId);
    setFrameError("");
    try {
      const prevAssetId = idx > 0 ? state.frames[idx - 1].imageAssetId : undefined;
      const assetId = await generateSingleFrame(
        state.frames[idx],
        idx,
        state.characters,
        prevAssetId
      );
      setState((p) => ({
        ...p,
        frames: p.frames.map((f) =>
          f.id === frameId ? { ...f, imageAssetId: assetId } : f
        ),
      }));
    } catch (err) {
      setFrameError(
        err instanceof Error ? err.message : "Gagal membuat ulang frame."
      );
    } finally {
      setRegeneratingFrameId(null);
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
                const { blob } = await generateVideoFromImage({
                  prompt: `${fr.cameraAngle}. ${fr.prompt}. Smooth cinematic motion, consistent character and lighting.`,
                  imageBlob: imgAsset.blob,
                  aspectRatio: state.format,
                  durationSeconds: state.aiClipDurationSec,
                  signal: sig,
                });
                const vidAssetId = await saveAssetBlob(blob, "video");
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
            signal: controller.signal,
            onStateChange: (items) => setVideoQueueItems(items),
          });
          if (res.cancelled) {
            setVideoError("Pembuatan klip Video AI dibatalkan.");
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
            durationSec: fr.durationSec || 4,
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
      setFinalVideoBlob(output.blob);
      setTabInterrupted(Boolean(output.tabInterrupted));
      setState((p) => ({
        ...p,
        finalVideoAssetId: finalId,
        finalVideoExt: output.extension,
        finalVideoDurationSec: output.durationSec,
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
    const assetId = await saveAssetBlob(blob, "video");
    await addToLibrary({
      title: state.title || "Storyboard Video",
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
    }));
  };

  const allFramesHaveImages =
    state.frames.length > 0 && state.frames.every((f) => Boolean(f.imageAssetId));
  const maxStep = allFramesHaveImages ? 3 : state.frames.length > 0 ? 2 : 1;

  const frameCostEstimate = (() => {
    const missingChars = state.characters.filter((c) => !c.sheetAssetId).length;
    const missingFrames = state.frames.filter((f) => !f.imageAssetId).length;
    const c = missingChars > 0 ? missingChars : state.characters.length;
    const f = missingFrames > 0 ? missingFrames : state.frames.length;
    return estimateStoryboardFramesCost(c, f);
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
          { number: 1, label: "Cerita" },
          { number: 2, label: "Frame" },
          { number: 3, label: "Video" },
        ]}
        currentStep={state.step}
        maxReachableStep={maxStep}
        onStepClick={(num) => setState((p) => ({ ...p, step: num as 1 | 2 | 3 }))}
      />

      {state.step === 1 && (
        <div className="rounded-2xl bg-[#11141B] border border-white/8 p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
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
                Otomatis
              </button>
              <button
                type="button"
                onClick={() => setState((p) => ({ ...p, tab: "manual" }))}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  state.tab === "manual"
                    ? "bg-blue-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Manual
              </button>
            </div>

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

          {state.tab === "auto" ? (
            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                Ceritakan kisah, suasana, dan aksinya
              </label>
              <textarea
                rows={5}
                value={state.storyDescription}
                onChange={(e) =>
                  setState((p) => ({ ...p, storyDescription: e.target.value }))
                }
                placeholder="Misalnya: Seorang kurir sepeda malam hari di Jakarta menemukan paket bersinar di gang hujan..."
                className="w-full rounded-xl bg-[#090B0F] border border-white/10 px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 leading-relaxed"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-zinc-200">
                  Urutan adegan manual ({state.manualScenes.length}/8)
                </label>
                {state.manualScenes.length < 8 && (
                  <button
                    type="button"
                    onClick={() =>
                      setState((p) => ({
                        ...p,
                        manualScenes: [...p.manualScenes, ""],
                        frameCount: p.manualScenes.length + 1,
                      }))
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah adegan</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {state.manualScenes.map((val, idx) => (
                  <div key={idx} className="relative">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-medium text-zinc-400 font-mono tabular-nums">
                        Apa yang terjadi di adegan {idx + 1}
                      </span>
                      {state.manualScenes.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setState((p) => {
                              const next = p.manualScenes.filter((_, i) => i !== idx);
                              return {
                                ...p,
                                manualScenes: next,
                                frameCount: next.length,
                              };
                            })
                          }
                          className="text-xs text-zinc-500 hover:text-rose-400"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={2}
                      value={val}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          manualScenes: p.manualScenes.map((item, i) =>
                            i === idx ? e.target.value : item
                          ),
                        }))
                      }
                      placeholder={`Apa yang terjadi di adegan ${idx + 1}...`}
                      className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Reference images */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="block text-sm font-medium text-zinc-200">
                  Gambar referensi karakter atau lokasi ({state.userReferences.length}/3)
                </span>
                <span className="text-xs text-zinc-400">
                  Opsional — unggah sampai 3 gambar agar wajah atau suasana tetap terjaga.
                </span>
              </div>
              {state.userReferences.length < 3 && (
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 border border-white/10 hover:bg-white/10 cursor-pointer transition-colors whitespace-nowrap shrink-0">
                  <ImagePlus className="w-4 h-4" />
                  <span>Tambah referensi</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={handleAddReferences}
                  />
                </label>
              )}
            </div>

            {state.userReferences.length > 0 && (
              <div className="grid grid-cols-3 gap-3 max-w-lg">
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

          <StylePicker
            label="Gaya visual"
            options={STORYBOARD_STYLES}
            selectedId={state.styleId}
            onChange={(styleId) => setState((p) => ({ ...p, styleId }))}
          />

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                Preset
              </label>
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
            </div>

            <div>
              <label className="block text-sm font-medium text-zinc-200 mb-2">
                Format rasio
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(["16:9", "9:16", "1:1"] as AspectFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setState((p) => ({ ...p, format: fmt }))}
                    className={`px-3 py-2 rounded-lg text-xs font-mono font-medium border transition-colors ${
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

            {state.tab === "auto" && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium text-zinc-200">
                    Jumlah frame
                  </label>
                  <span className="text-sm font-mono tabular-nums text-blue-300">
                    {state.frameCount} frame
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={8}
                  value={state.frameCount}
                  onChange={(e) =>
                    setState((p) => ({ ...p, frameCount: Number(e.target.value) }))
                  }
                  className="w-full accent-blue-500 mt-2"
                />
                <div className="flex justify-between text-[11px] font-mono text-zinc-500 mt-1">
                  <span>2</span>
                  <span>6 (default)</span>
                  <span>8</span>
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
                  onClick={handlePlanFrames}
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

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/8">
            <p className="text-xs text-zinc-400">
              AI menyusun buku karakter, pencahayaan, dan rencana frame berurutan agar mudah diperiksa sebelum menggambar.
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
                  : estimateTextPlanCost("Rencanakan frame (~1 panggilan AI)").label}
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
                disabled={isGeneratingFrames}
                onClick={handleRequestGenerateAllFrames}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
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
                  onClick={() => setState((p) => ({ ...p, step: 3 }))}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0"
                >
                  <Film className="w-4 h-4" />
                  <span>Lanjut ke Video</span>
                </button>
              )}
            </div>
          </div>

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
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex items-center justify-between gap-3">
              <p className="text-sm text-rose-300">{frameError}</p>
              {!isGeneratingFrames && (
                <button
                  type="button"
                  onClick={handleRequestGenerateAllFrames}
                  className="px-3 py-1 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                >
                  Coba lagi
                </button>
              )}
            </div>
          )}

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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 disabled:opacity-50 whitespace-nowrap shrink-0"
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
            <h2 className="text-base font-semibold text-zinc-50">
              Rangkaian Frame ({state.frames.length})
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {state.frames.map((fr, idx) => (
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 disabled:opacity-50 whitespace-nowrap shrink-0"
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
                        Prompt frame (dapat diedit)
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
                        className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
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
                          Durasi tampil (detik)
                        </label>
                        <input
                          type="number"
                          min={2}
                          max={10}
                          step={0.5}
                          value={fr.durationSec}
                          onChange={(e) =>
                            setState((p) => ({
                              ...p,
                              frames: p.frames.map((item) =>
                                item.id === fr.id
                                  ? {
                                      ...item,
                                      durationSec: Math.max(
                                        2,
                                        Number(e.target.value) || 4
                                      ),
                                    }
                                  : item
                              ),
                            }))
                          }
                          className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs font-mono text-zinc-200 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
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
                onClick={() => setState((p) => ({ ...p, videoMode: "ai" }))}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  state.videoMode === "ai"
                    ? "bg-blue-600/15 border-blue-500/60"
                    : "bg-[#090B0F] border-white/8 hover:border-white/18"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-50">
                    Video AI
                  </span>
                  <span className="text-xs font-mono text-amber-400">
                    Berbiaya tinggi
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">
                  Menghidupkan tiap frame menjadi klip video AI berdurasi 4–8 detik lalu menggabungkannya.
                </p>
              </button>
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
                              durationSec: fr.durationSec || 4,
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
            executeGenerateCharactersAndFrames(true);
          } else if (pendingAction === "video") {
            executeBuildVideo();
          }
        }}
      />
    </div>
  );
}
