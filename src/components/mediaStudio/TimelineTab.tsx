import { ChangeEvent, PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Captions, Check, Download, Film, Loader2, Music, Pause, Play, Plus, Repeat, RotateCcw, Sparkles, Trash2, Upload, Volume2, VolumeX, X, XCircle } from "lucide-react";
import { normalizeLanguageOption, SUPPORTED_LANGUAGES } from "../../config/languages";
import { getErrorDetail, transcribeAudioForCaptions } from "../../lib/ai";
import {
  CaptionBlock,
  CaptionStyleId,
  convertWebmToMp4,
  drawStyledCaption,
  estimateMp4ConvertSeconds,
  getCanvasSize,
  KenBurnsMotion,
  pickRandomMotion,
  renderTransitionPair,
  renderVideo,
  RenderProgress,
  TransitionType,
} from "../../lib/assembler";
import {
  defaultVolumeForTrack,
  exportCaptionsSrt,
  exportCaptionsVtt,
  getTimelineTotalDuration,
  ingestMediaBlobToProject,
  parseSrtOrVtt,
  recomputeVidSequentialStarts,
} from "../../lib/mediaStudioUtils";
import { addToLibrary, getAsset, saveAssetBlob } from "../../lib/store";
import {
  MediaStudioAsset,
  MediaStudioProject,
  MediaStudioVideo,
  MediaTimelineClip,
  MediaTrackType,
} from "../../types/mediaStudio";

interface TimelineTabProps {
  project: MediaStudioProject;
  video: MediaStudioVideo;
  externalExportTrigger: number;
  onUpdateVideo: (updater: (v: MediaStudioVideo) => MediaStudioVideo) => void;
  onAddMediaAsset: (asset: MediaStudioAsset) => void;
}

const CAPTION_STYLES: Array<{ id: CaptionStyleId; label: string }> = [
  { id: "tiktok", label: "TikTok" },
  { id: "classic", label: "Klasik" },
  { id: "bold", label: "Tebal" },
  { id: "minimal", label: "Minimal" },
  { id: "black-on-white", label: "Hitam / Putih" },
  { id: "white-on-black", label: "Putih / Hitam" },
];

const TRANSITION_OPTIONS: Array<{ id: TransitionType; label: string }> = [
  { id: "dissolve", label: "Dissolve" },
  { id: "fade", label: "Fade" },
  { id: "wipe", label: "Wipe" },
  { id: "slide", label: "Slide" },
  { id: "circle-open", label: "Circle open" },
];

const MOTION_OPTIONS: Array<{ id: KenBurnsMotion; label: string }> = [
  { id: "zoom-in", label: "Zoom In" },
  { id: "zoom-out", label: "Zoom Out" },
  { id: "pan-left", label: "Geser Kiri" },
  { id: "pan-right", label: "Geser Kanan" },
  { id: "pan-up", label: "Geser Atas" },
];

const TRACKS: Array<{ id: MediaTrackType; label: string; hint: string; color: string }> = [
  { id: "VID", label: "VID", hint: "Video / Gambar", color: "bg-blue-600/25 border-blue-500/50 text-blue-100" },
  { id: "VOI", label: "VOI", hint: "Voice-over", color: "bg-emerald-600/25 border-emerald-500/50 text-emerald-100" },
  { id: "SFX", label: "SFX", hint: "Efek suara", color: "bg-amber-600/25 border-amber-500/50 text-amber-100" },
  { id: "MUS", label: "MUS", hint: "Musik latar", color: "bg-purple-600/25 border-purple-500/50 text-purple-100" },
];

const PX_PER_SEC = 48;

interface LoadedPreviewMedia {
  assetId: string;
  kind: "image" | "video" | "audio";
  objectUrl?: string;
  img?: HTMLImageElement;
  video?: HTMLVideoElement;
  audioBuffer?: AudioBuffer;
}

export function TimelineTab({
  project,
  video,
  externalExportTrigger,
  onUpdateVideo,
  onAddMediaAsset,
}: TimelineTabProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [pickerTrack, setPickerTrack] = useState<MediaTrackType | null>(null);
  const [captionPanelOpen, setCaptionPanelOpen] = useState(false);

  const [autoCaptioning, setAutoCaptioning] = useState(false);
  const [captionError, setCaptionError] = useState("");
  const [captionErrorDetail, setCaptionErrorDetail] = useState("");

  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<RenderProgress | null>(null);
  const [exportError, setExportError] = useState("");
  const [exportResult, setExportResult] = useState<{
    blob: Blob;
    ext: "mp4" | "webm";
    durationSec: number;
    savedToLibrary: boolean;
    tabInterrupted?: boolean;
  } | null>(null);
  const [convertingMp4, setConvertingMp4] = useState(false);
  const [convertPct, setConvertPct] = useState(0);
  const [convertError, setConvertError] = useState("");

  const exportAbortRef = useRef<AbortController | null>(null);
  const convertAbortRef = useRef<AbortController | null>(null);
  const mediaCacheRef = useRef<Map<string, LoadedPreviewMedia>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeAudioNodesRef = useRef<AudioBufferSourceNode[]>([]);
  const rafRef = useRef<number | null>(null);
  const playStartWallRef = useRef<number>(0);
  const playStartTimelineRef = useRef<number>(0);
  const lastHandledTriggerRef = useRef(0);

  const vidClips = useMemo(
    () =>
      video.clips
        .filter((c) => c.track === "VID")
        .slice()
        .sort((a, b) => a.startSec - b.startSec),
    [video.clips]
  );

  const totalDuration = useMemo(
    () => getTimelineTotalDuration(video.clips, video.captions),
    [video.clips, video.captions]
  );

  const canvasSize = useMemo(
    () => getCanvasSize(project.aspectRatio),
    [project.aspectRatio]
  );

  const selectedClip = useMemo(
    () => video.clips.find((c) => c.id === selectedClipId) ?? null,
    [video.clips, selectedClipId]
  );

  // Clamp currentTime if clips shrink
  useEffect(() => {
    if (currentTime > totalDuration && totalDuration >= 0) {
      setCurrentTime(totalDuration);
    }
  }, [totalDuration, currentTime]);

  // Preload media elements & audio buffers for preview canvas
  const ensureMediaLoaded = useCallback(async (asset: MediaStudioAsset): Promise<LoadedPreviewMedia | null> => {
    const existing = mediaCacheRef.current.get(asset.id);
    if (existing) return existing;

    const stored = await getAsset(asset.blobAssetId);
    if (!stored?.blob) return null;

    if (asset.kind === "image") {
      const objectUrl = URL.createObjectURL(stored.blob);
      const img = await new Promise<HTMLImageElement | undefined>((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(undefined);
        el.src = objectUrl;
      });
      const entry: LoadedPreviewMedia = { assetId: asset.id, kind: "image", objectUrl, img };
      mediaCacheRef.current.set(asset.id, entry);
      return entry;
    }

    if (asset.kind === "video") {
      const objectUrl = URL.createObjectURL(stored.blob);
      const vEl = await new Promise<HTMLVideoElement | undefined>((resolve) => {
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "auto";
        v.onloadeddata = () => resolve(v);
        v.onerror = () => resolve(undefined);
        v.src = objectUrl;
        v.load();
      });
      let audioBuffer: AudioBuffer | undefined;
      try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = audioCtxRef.current ?? new AC();
        audioCtxRef.current = ctx;
        audioBuffer = await ctx.decodeAudioData(await stored.blob.arrayBuffer());
      } catch {
        // Video without audio track
      }
      const entry: LoadedPreviewMedia = {
        assetId: asset.id,
        kind: "video",
        objectUrl,
        video: vEl,
        audioBuffer,
      };
      mediaCacheRef.current.set(asset.id, entry);
      return entry;
    }

    // Audio
    let audioBuffer: AudioBuffer | undefined;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current ?? new AC();
      audioCtxRef.current = ctx;
      audioBuffer = await ctx.decodeAudioData(await stored.blob.arrayBuffer());
    } catch {
      // ignore decode error
    }
    const entry: LoadedPreviewMedia = { assetId: asset.id, kind: "audio", audioBuffer };
    mediaCacheRef.current.set(asset.id, entry);
    return entry;
  }, []);

  useEffect(() => {
    let active = true;
    const usedIds = new Set(video.clips.map((c) => c.mediaAssetId));
    const assetsToLoad = project.mediaAssets.filter((a) => usedIds.has(a.id));
    Promise.all(assetsToLoad.map((a) => ensureMediaLoaded(a))).then(() => {
      if (active) {
        drawFrameAt(currentTime);
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video.clips, project.mediaAssets, ensureMediaLoaded]);

  // Cleanup URLs on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      for (const node of activeAudioNodesRef.current) {
        try {
          node.stop();
        } catch {
          // ignore
        }
      }
      for (const entry of mediaCacheRef.current.values()) {
        if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      }
      mediaCacheRef.current.clear();
    };
  }, []);

  const drawFrameAt = useCallback(
    (timeSec: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const { width, height } = canvasSize;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      ctx.fillStyle = "#050608";
      ctx.fillRect(0, 0, width, height);

      if (vidClips.length > 0) {
        let activeIdx = vidClips.findIndex((c) => {
          const effDur = Math.max(0.4, c.durationSec / (c.speed || 1));
          return timeSec >= c.startSec && timeSec < c.startSec + effDur;
        });
        if (activeIdx < 0) {
          activeIdx = timeSec <= 0 ? 0 : vidClips.length - 1;
        }
        const curr = vidClips[activeIdx];
        const prev = activeIdx > 0 ? vidClips[activeIdx - 1] : null;

        const currLoaded = mediaCacheRef.current.get(curr.mediaAssetId);
        const prevLoaded = prev ? mediaCacheRef.current.get(prev.mediaAssetId) : undefined;

        const effDur = Math.max(0.4, curr.durationSec / (curr.speed || 1));
        const localElapsed = Math.max(0, Math.min(effDur, timeSec - curr.startSec));
        const clipProgress = effDur > 0 ? localElapsed / effDur : 0;

        const transSec = curr.transitionSec ?? 0.4;
        const fadeT = prev && transSec > 0 ? Math.min(1, localElapsed / transSec) : 1;

        const buildSource = (clip: MediaTimelineClip, loaded?: LoadedPreviewMedia) => {
          if (!loaded) return null;
          if (loaded.img && loaded.img.complete && loaded.img.naturalWidth > 0) {
            return {
              el: loaded.img as CanvasImageSource,
              w: loaded.img.naturalWidth,
              h: loaded.img.naturalHeight,
              motion: clip.motion ?? ("zoom-in" as KenBurnsMotion),
            };
          }
          if (loaded.video && loaded.video.readyState >= 2) {
            return {
              el: loaded.video as CanvasImageSource,
              w: loaded.video.videoWidth || width,
              h: loaded.video.videoHeight || height,
              motion: "zoom-in" as KenBurnsMotion,
            };
          }
          return null;
        };

        const currSrc = buildSource(curr, currLoaded);
        const prevSrc = prev ? buildSource(prev, prevLoaded) : null;

        // Sync video element currentTime when paused / scrubbing
        if (!isPlaying && currLoaded?.video) {
          const desiredVidTime =
            (curr.trimStartSec || 0) +
            (curr.loop && curr.sourceDurationSec > 0
              ? (localElapsed * (curr.speed || 1)) % curr.sourceDurationSec
              : localElapsed * (curr.speed || 1));
          if (Math.abs(currLoaded.video.currentTime - desiredVidTime) > 0.12) {
            try {
              currLoaded.video.currentTime = Math.max(0, desiredVidTime);
            } catch {
              // ignore seek error
            }
          }
        }

        if (currSrc) {
          renderTransitionPair(
            ctx,
            prevSrc,
            currSrc,
            width,
            height,
            clipProgress,
            curr.transition || video.defaultTransition || "dissolve",
            fadeT
          );
        }
      } else {
        ctx.fillStyle = "#52525b";
        ctx.font = '500 22px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("Tambahkan media ke jalur VID untuk pratinjau", width / 2, height / 2);
      }

      // Draw active caption block
      const activeCaption = video.captions.find(
        (cap) => timeSec >= cap.startSec && timeSec <= cap.endSec
      );
      if (activeCaption) {
        drawStyledCaption(ctx, activeCaption.text, width, height, video.captionStyle || "tiktok");
      }
    },
    [canvasSize, vidClips, video.captions, video.captionStyle, video.defaultTransition, isPlaying]
  );

  useEffect(() => {
    drawFrameAt(currentTime);
  }, [currentTime, drawFrameAt]);

  const stopPlaybackAudioAndVideos = useCallback(() => {
    for (const node of activeAudioNodesRef.current) {
      try {
        node.stop();
      } catch {
        // ignore
      }
    }
    activeAudioNodesRef.current = [];
    for (const entry of mediaCacheRef.current.values()) {
      if (entry.video && !entry.video.paused) {
        entry.video.pause();
      }
    }
  }, []);

  const togglePlay = async () => {
    if (isPlaying) {
      setIsPlaying(false);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      stopPlaybackAudioAndVideos();
      return;
    }

    if (totalDuration <= 0) return;

    const startAt = currentTime >= totalDuration - 0.05 ? 0 : currentTime;
    setCurrentTime(startAt);

    // Ensure all clips are loaded before starting audio
    const usedIds = new Set(video.clips.map((c) => c.mediaAssetId));
    await Promise.all(
      project.mediaAssets.filter((a) => usedIds.has(a.id)).map((a) => ensureMediaLoaded(a))
    );

    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = audioCtxRef.current ?? new AC();
    audioCtxRef.current = ctx;
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    stopPlaybackAudioAndVideos();
    const nowCtx = ctx.currentTime + 0.04;

    // Schedule audio clips (VOI, SFX, MUS, and non-muted VID video audio)
    for (const clip of video.clips) {
      if (clip.muted || clip.volume <= 0) continue;
      if (clip.track === "VID") {
        const asset = project.mediaAssets.find((a) => a.id === clip.mediaAssetId);
        if (asset?.kind !== "video") continue;
      }
      const loaded = mediaCacheRef.current.get(clip.mediaAssetId);
      if (!loaded?.audioBuffer) continue;

      const effDur = Math.max(0.2, clip.durationSec / (clip.speed || 1));
      const clipEnd = clip.startSec + effDur;
      if (clipEnd <= startAt) continue;

      const src = ctx.createBufferSource();
      src.buffer = loaded.audioBuffer;
      src.playbackRate.value = clip.speed || 1;
      src.loop = clip.loop;

      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(2, clip.volume));
      src.connect(gain);
      gain.connect(ctx.destination);

      const delay = Math.max(0, clip.startSec - startAt);
      const offsetInTimeline = Math.max(0, startAt - clip.startSec);
      const bufferOffset = (clip.trimStartSec || 0) + offsetInTimeline * (clip.speed || 1);
      const remainingPlay = clipEnd - Math.max(startAt, clip.startSec);

      try {
        if (clip.loop) {
          src.start(nowCtx + delay, bufferOffset % loaded.audioBuffer.duration);
          src.stop(nowCtx + delay + remainingPlay);
        } else {
          src.start(nowCtx + delay, bufferOffset, remainingPlay * (clip.speed || 1));
        }
        activeAudioNodesRef.current.push(src);
      } catch {
        // Ignore offset edge errors
      }
    }

    setIsPlaying(true);
    playStartWallRef.current = performance.now();
    playStartTimelineRef.current = startAt;

    let activeVideoElId: string | null = null;

    const step = (nowWall: number) => {
      const elapsedWall = (nowWall - playStartWallRef.current) / 1000;
      const t = playStartTimelineRef.current + elapsedWall;
      if (t >= totalDuration) {
        setCurrentTime(totalDuration);
        setIsPlaying(false);
        stopPlaybackAudioAndVideos();
        return;
      }

      // Trigger playing HTMLVideoElement if active on VID
      const activeVid = vidClips.find((c) => {
        const effDur = Math.max(0.4, c.durationSec / (c.speed || 1));
        return t >= c.startSec && t < c.startSec + effDur;
      });
      if (activeVid) {
        const loaded = mediaCacheRef.current.get(activeVid.mediaAssetId);
        if (loaded?.video && activeVideoElId !== activeVid.id) {
          for (const entry of mediaCacheRef.current.values()) {
            if (entry.video && entry.video !== loaded.video) entry.video.pause();
          }
          activeVideoElId = activeVid.id;
          loaded.video.playbackRate = activeVid.speed || 1;
          loaded.video.loop = activeVid.loop;
          loaded.video.currentTime =
            (activeVid.trimStartSec || 0) + Math.max(0, t - activeVid.startSec) * (activeVid.speed || 1);
          loaded.video.play().catch(() => {});
        }
      }

      setCurrentTime(t);
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
  };

  // Drag / reorder / trim clip interactions
  const handleClipPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    clip: MediaTimelineClip,
    mode: "move" | "trim-end"
  ) => {
    e.stopPropagation();
    setSelectedClipId(clip.id);

    const startX = e.clientX;
    const origStart = clip.startSec;
    const origDur = clip.durationSec;

    const onMove = (ev: PointerEvent) => {
      const deltaSec = (ev.clientX - startX) / PX_PER_SEC;

      if (mode === "trim-end") {
        const nextDur = Math.max(0.5, Number((origDur + deltaSec).toFixed(2)));
        onUpdateVideo((v) => {
          const nextClips = v.clips.map((c) =>
            c.id === clip.id ? { ...c, durationSec: nextDur } : c
          );
          return {
            ...v,
            clips: clip.track === "VID" ? recomputeVidSequentialStarts(nextClips) : nextClips,
          };
        });
      } else if (clip.track !== "VID") {
        const nextStart = Math.max(0, Number((origStart + deltaSec).toFixed(2)));
        onUpdateVideo((v) => ({
          ...v,
          clips: v.clips.map((c) =>
            c.id === clip.id ? { ...c, startSec: nextStart } : c
          ),
        }));
      }
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);

      if (mode === "move" && clip.track === "VID") {
        const deltaSec = (ev.clientX - startX) / PX_PER_SEC;
        const targetTime = origStart + clip.durationSec / 2 + deltaSec;
        const vidList = video.clips
          .filter((c) => c.track === "VID")
          .slice()
          .sort((a, b) => a.startSec - b.startSec);
        const others = video.clips.filter((c) => c.track !== "VID");
        const curIdx = vidList.findIndex((c) => c.id === clip.id);
        if (curIdx >= 0 && Math.abs(deltaSec) > 0.25) {
          let destIdx = vidList.findIndex(
            (c) => targetTime < c.startSec + c.durationSec / 2
          );
          if (destIdx < 0) destIdx = vidList.length - 1;
          const [moved] = vidList.splice(curIdx, 1);
          vidList.splice(Math.min(vidList.length, destIdx), 0, moved);
          onUpdateVideo((v) => ({
            ...v,
            clips: recomputeVidSequentialStarts([...vidList, ...others]),
          }));
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleAddAssetToTrack = (asset: MediaStudioAsset, track: MediaTrackType) => {
    const existingTrackEnd = video.clips
      .filter((c) => c.track === track)
      .reduce((max, c) => Math.max(max, c.startSec + c.durationSec / (c.speed || 1)), 0);

    const newClip: MediaTimelineClip = {
      id: `cl_${crypto.randomUUID()}`,
      track,
      mediaAssetId: asset.id,
      startSec: track === "VID" ? 0 : Number(existingTrackEnd.toFixed(2)),
      durationSec: asset.durationSec || 4,
      sourceDurationSec: asset.durationSec || 4,
      trimStartSec: 0,
      speed: 1,
      volume: defaultVolumeForTrack(track),
      muted: false,
      loop: false,
      transition: video.defaultTransition || "dissolve",
      transitionSec: 0.4,
      motion: pickRandomMotion(video.clips.length),
    };

    onUpdateVideo((v) => {
      const next = [...v.clips, newClip];
      return {
        ...v,
        clips: track === "VID" ? recomputeVidSequentialStarts(next) : next,
      };
    });
    setSelectedClipId(newClip.id);
    setPickerTrack(null);
  };

  const updateSelectedClip = (patch: Partial<MediaTimelineClip>) => {
    if (!selectedClip) return;
    onUpdateVideo((v) => {
      const next = v.clips.map((c) =>
        c.id === selectedClip.id ? { ...c, ...patch } : c
      );
      return {
        ...v,
        clips: selectedClip.track === "VID" ? recomputeVidSequentialStarts(next) : next,
      };
    });
  };

  const handleLoopUntilVoEnd = () => {
    if (!selectedClip) return;
    const voEnd = video.clips
      .filter((c) => c.track === "VOI")
      .reduce((max, c) => Math.max(max, c.startSec + c.durationSec / (c.speed || 1)), 0);
    if (voEnd <= selectedClip.startSec) return;
    const newDur = Number(
      ((voEnd - selectedClip.startSec) * (selectedClip.speed || 1)).toFixed(2)
    );
    updateSelectedClip({ loop: true, durationSec: Math.max(0.5, newDur) });
  };

  const handleAutoCaption = async () => {
    setCaptionError("");
    setCaptionErrorDetail("");
    const voiClips = video.clips.filter((c) => c.track === "VOI");
    if (!voiClips.length) {
      setCaptionError("Belum ada suara di timeline. Tambahkan suara ke trek VOI dulu.");
      return;
    }

    const validAudioClips: Array<{
      clip: MediaTimelineClip;
      blob: Blob;
    }> = [];
    for (const vc of voiClips) {
      const asset = project.mediaAssets.find((a) => a.id === vc.mediaAssetId);
      if (!asset) continue;
      const stored = await getAsset(asset.blobAssetId);
      if (stored?.blob && stored.blob.size > 0) {
        validAudioClips.push({ clip: vc, blob: stored.blob });
      }
    }

    if (!validAudioClips.length) {
      setCaptionError("Belum ada suara di timeline. Tambahkan suara ke trek VOI dulu.");
      return;
    }

    setAutoCaptioning(true);
    try {
      const newBlocks: CaptionBlock[] = [];
      let timingMode: "official" | "estimated" = "official";
      for (const { clip: vc, blob } of validAudioClips) {
        const tr = await transcribeAudioForCaptions({
          audioBlob: blob,
          durationSec: vc.durationSec,
          language: normalizeLanguageOption(video.transcriptionLanguage),
        });
        if (tr.timingMode === "estimated") {
          timingMode = "estimated";
        }

        for (const seg of tr.segments) {
          newBlocks.push({
            id: `cap_${crypto.randomUUID()}`,
            startSec: Number((vc.startSec + seg.startSec).toFixed(2)),
            endSec: Number((vc.startSec + seg.endSec).toFixed(2)),
            text: seg.text,
          });
        }
      }

      if (newBlocks.length === 0) {
        setCaptionError("Transkripsi selesai tetapi tidak ditemukan ucapan yang dapat dijadikan caption.");
        return;
      }

      onUpdateVideo((v) => ({
        ...v,
        captions: newBlocks,
        captionTimingMode: timingMode,
      }));
      setCaptionPanelOpen(true);
    } catch (err) {
      setCaptionError(
        err instanceof Error ? err.message : "Gagal membuat auto-caption."
      );
      setCaptionErrorDetail(getErrorDetail(err));
    } finally {
      setAutoCaptioning(false);
    }
  };

  const handleImportSrtVtt = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    const parsed = parseSrtOrVtt(content);
    if (parsed.length > 0) {
      onUpdateVideo((v) => ({ ...v, captions: parsed }));
      setCaptionPanelOpen(true);
    }
    e.target.value = "";
  };

  const handleDownloadCaptionFile = (format: "srt" | "vtt") => {
    const content =
      format === "srt"
        ? exportCaptionsSrt(video.captions)
        : exportCaptionsVtt(video.captions);
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(video.name || "caption").toLowerCase().replace(/[^a-z0-9-_]+/gi, "-")}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportVideo = useCallback(async () => {
    if (vidClips.length === 0) {
      setExportError("Tambahkan minimal 1 klip di jalur VID sebelum mengekspor.");
      return;
    }

    if (isPlaying) {
      setIsPlaying(false);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      stopPlaybackAudioAndVideos();
    }

    setExportError("");
    setExportResult(null);
    setIsExporting(true);
    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      const timelineClips = [];
      for (const vc of vidClips) {
        const asset = project.mediaAssets.find((a) => a.id === vc.mediaAssetId);
        if (!asset) continue;
        const stored = await getAsset(asset.blobAssetId);
        if (!stored?.blob) continue;
        timelineClips.push({
          id: vc.id,
          kind: asset.kind === "video" ? ("video" as const) : ("image" as const),
          blob: stored.blob,
          durationSec: vc.durationSec,
          motion: vc.motion,
          trimStartSec: vc.trimStartSec,
          speed: vc.speed,
          volume: vc.volume,
          muted: vc.muted,
          loop: vc.loop,
          transition: vc.transition,
          transitionSec: vc.transitionSec,
        });
      }

      const audioTracks = [];
      for (const ac of video.clips.filter((c) => c.track !== "VID")) {
        const asset = project.mediaAssets.find((a) => a.id === ac.mediaAssetId);
        if (!asset) continue;
        const stored = await getAsset(asset.blobAssetId);
        if (!stored?.blob) continue;
        audioTracks.push({
          id: ac.id,
          track: ac.track as "VOI" | "SFX" | "MUS",
          blob: stored.blob,
          startSec: ac.startSec,
          durationSec: ac.durationSec,
          trimStartSec: ac.trimStartSec,
          speed: ac.speed,
          volume: ac.volume,
          muted: ac.muted,
          loop: ac.loop,
        });
      }

      const out = await renderVideo(
        {
          clips: timelineClips,
          aspectRatio: project.aspectRatio,
          defaultTransition: video.defaultTransition,
          captionsEnabled: video.captions.length > 0,
          captionBlocks: video.captions,
          captionStyle: video.captionStyle,
          audioTracks,
        },
        (p) => setExportProgress(p),
        controller.signal
      );

      // Save automatically to BOTH Project Media AND MotionKu Pustaka
      const stamp = new Date().toISOString().slice(11, 16).replace(":", "");
      const exportName = `${video.name}-${stamp}.${out.extension}`;
      const newAsset = await ingestMediaBlobToProject(out.blob, exportName, "video");
      onAddMediaAsset(newAsset);

      const libAssetId = await saveAssetBlob(out.blob, "video");
      await addToLibrary({
        title: `${project.name} — ${video.name}`,
        tool: "media-studio",
        kind: "video",
        assetId: libAssetId,
        durationSec: out.durationSec,
        aspectRatio: project.aspectRatio,
      });

      setExportResult({
        blob: out.blob,
        ext: out.extension,
        durationSec: out.durationSec,
        savedToLibrary: true,
        tabInterrupted: out.tabInterrupted,
      });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setExportError(
          err instanceof Error ? err.message : "Gagal mengekspor video."
        );
      }
    } finally {
      setIsExporting(false);
    }
  }, [
    vidClips,
    isPlaying,
    stopPlaybackAudioAndVideos,
    project.mediaAssets,
    project.aspectRatio,
    project.name,
    video.clips,
    video.defaultTransition,
    video.captions,
    video.captionStyle,
    video.name,
    onAddMediaAsset,
  ]);

  useEffect(() => {
    if (
      externalExportTrigger > 0 &&
      externalExportTrigger !== lastHandledTriggerRef.current &&
      !isExporting
    ) {
      lastHandledTriggerRef.current = externalExportTrigger;
      handleExportVideo();
    }
  }, [externalExportTrigger, isExporting, handleExportVideo]);

  const handleConvertExportMp4 = async () => {
    if (!exportResult || exportResult.ext === "mp4") return;
    const ctrl = new AbortController();
    convertAbortRef.current = ctrl;
    setConvertingMp4(true);
    setConvertPct(0);
    setConvertError("");
    try {
      const mp4 = await convertWebmToMp4(
        exportResult.blob,
        (r) => setConvertPct(Math.round(r * 100)),
        ctrl.signal
      );
      setExportResult({
        ...exportResult,
        blob: mp4,
        ext: "mp4",
      });
      const libAssetId = await saveAssetBlob(mp4, "video");
      await addToLibrary({
        title: `${project.name} — ${video.name} (MP4)`,
        tool: "media-studio",
        kind: "video",
        assetId: libAssetId,
        durationSec: exportResult.durationSec,
        aspectRatio: project.aspectRatio,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setConvertError(
          "Konversi MP4 dibatalkan. Berkas WebM asli tetap bisa langsung diunduh."
        );
      } else {
        const msg = err instanceof Error ? err.message : "Gagal mengonversi ke MP4.";
        setConvertError(
          `Gagal mengonversi ke MP4: ${msg}. Berkas WebM asli tetap bisa diunduh.`
        );
      }
    } finally {
      convertAbortRef.current = null;
      setConvertingMp4(false);
    }
  };

  const timelineWidthPx = Math.max(760, Math.ceil((totalDuration + 6) * PX_PER_SEC));
  const rulerTicks = useMemo(() => {
    const maxTick = Math.max(12, Math.ceil(totalDuration + 4));
    const arr: number[] = [];
    for (let s = 0; s <= maxTick; s += 2) arr.push(s);
    return arr;
  }, [totalDuration]);

  const eligibleAssetsForPicker = useMemo(() => {
    if (!pickerTrack) return [];
    if (pickerTrack === "VID") {
      return project.mediaAssets.filter((a) => a.kind === "image" || a.kind === "video");
    }
    return project.mediaAssets.filter((a) => a.kind === "audio");
  }, [pickerTrack, project.mediaAssets]);

  return (
    <div className="space-y-4">
      {/* Preview Monitor */}
      <div className="rounded-xl bg-[#090B0F] border border-white/8 p-4 flex flex-col items-center gap-3">
        <div className="w-full flex items-center justify-between gap-2 text-xs text-zinc-400">
          <span className="font-mono tabular-nums">
            {project.aspectRatio} · {canvasSize.width}×{canvasSize.height}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCaptionPanelOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                captionPanelOpen
                  ? "bg-blue-600/20 border-blue-500/50 text-blue-300"
                  : "bg-[#11141B] border-white/10 text-zinc-200 hover:bg-white/6"
              }`}
            >
              <Captions className="w-3.5 h-3.5" />
              <span>Caption ({video.captions.length})</span>
            </button>

            <button
              type="button"
              disabled={isExporting || vidClips.length === 0}
              onClick={handleExportVideo}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Film className="w-3.5 h-3.5" />
              )}
              <span>{isExporting ? "Mengekspor..." : "Ekspor MP4"}</span>
            </button>
          </div>
        </div>
        <div className="w-full text-[11px] text-amber-300/90 text-right">
          Biarkan tab ini terlihat sampai render selesai.
        </div>

        <div className="w-full flex justify-center bg-black rounded-lg border border-white/8 p-2">
          <canvas
            ref={canvasRef}
            className="max-h-[340px] w-auto max-w-full rounded object-contain"
          />
        </div>

        {/* Transport Bar */}
        <div className="w-full flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={togglePlay}
            disabled={totalDuration <= 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 text-white hover:bg-white/15 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? "Jeda" : "Putar"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (isPlaying) togglePlay();
              setCurrentTime(0);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-300 hover:bg-white/10 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Awal</span>
          </button>

          <input
            type="range"
            min={0}
            max={Math.max(1, totalDuration)}
            step={0.05}
            value={Math.min(currentTime, Math.max(1, totalDuration))}
            onChange={(e) => {
              if (isPlaying) togglePlay();
              setCurrentTime(Number(e.target.value));
            }}
            className="flex-1 min-w-[140px] accent-blue-500"
          />

          <span className="text-xs font-mono tabular-nums text-zinc-300 whitespace-nowrap shrink-0">
            {vidClips.length} klip · {currentTime.toFixed(1)} / {totalDuration.toFixed(1)} dtk
          </span>
        </div>
      </div>

      {/* Export progress & result */}
      {isExporting && exportProgress && (
        <div className="rounded-xl bg-[#11141B] border border-blue-500/30 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-zinc-100 font-medium">{exportProgress.stage}</span>
            <div className="flex items-center gap-3">
              <span className="font-mono tabular-nums text-zinc-300">
                {Math.round(exportProgress.progress * 100)}%
              </span>
              <button
                type="button"
                onClick={() => exportAbortRef.current?.abort()}
                className="px-2.5 py-1 rounded bg-rose-500/20 text-rose-300"
              >
                Batal
              </button>
            </div>
          </div>
          <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
            <div
              className="h-full bg-blue-500 transition-all"
              style={{ width: `${Math.round(exportProgress.progress * 100)}%` }}
            />
          </div>
          <p className="text-[11px] text-amber-300/90">
            Biarkan tab ini terlihat sampai render selesai. Render berjalan sekitar real-time dan otomatis disimpan ke Media proyek serta Pustaka.
          </p>
        </div>
      )}

      {(exportProgress?.tabInterrupted || exportResult?.tabInterrupted) && (
        <div className="rounded-xl bg-amber-500/15 border border-amber-500/40 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>Render sempat terhenti karena tab disembunyikan.</span>
        </div>
      )}

      {exportError && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-2.5">
          {exportError}
        </p>
      )}

      {exportResult && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-emerald-200 flex items-center gap-1.5">
                <Check className="w-4 h-4" />
                <span>Ekspor selesai ({exportResult.ext.toUpperCase()} · {exportResult.durationSec.toFixed(1)} dtk)</span>
              </p>
              <p className="text-xs text-emerald-300/80">
                Video tersimpan otomatis ke Media proyek dan Pustaka MotionKu.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const url = URL.createObjectURL(exportResult.blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `${(project.name || "motionku").toLowerCase().replace(/[^a-z0-9-_]+/gi, "-")}.${exportResult.ext}`;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh {exportResult.ext.toUpperCase()}</span>
              </button>
              {exportResult.ext === "webm" && !convertingMp4 && (
                <button
                  type="button"
                  onClick={handleConvertExportMp4}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-white/10 text-zinc-100 hover:bg-white/16 whitespace-nowrap shrink-0"
                >
                  <span>
                    Konversi ke MP4 (~{estimateMp4ConvertSeconds(exportResult.durationSec)} dtk)
                  </span>
                </button>
              )}
              {exportResult.ext === "webm" && convertingMp4 && (
                <>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/10 text-zinc-100 whitespace-nowrap shrink-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>MP4 ({convertPct}%)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => convertAbortRef.current?.abort()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 whitespace-nowrap shrink-0"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Batalkan konversi</span>
                  </button>
                </>
              )}
            </div>
          </div>
          {convertError && (
            <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
              {convertError}
            </p>
          )}
        </div>
      )}

      {autoCaptioning && (
        <div className="rounded-xl bg-blue-500/10 border border-blue-500/30 px-4 py-2.5 flex items-center gap-2.5 text-xs text-blue-200">
          <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0" />
          <span>Membuat caption otomatis dari trek VOI...</span>
        </div>
      )}

      {captionError && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 space-y-2">
          <div className="flex items-center justify-between gap-3 text-xs text-rose-300">
            <span>{captionError}</span>
            <div className="flex items-center gap-2 shrink-0">
              {video.clips.some((c) => c.track === "VOI") && (
                <button
                  type="button"
                  disabled={autoCaptioning}
                  onClick={handleAutoCaption}
                  className="px-2.5 py-1 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 disabled:opacity-50 whitespace-nowrap"
                >
                  {autoCaptioning ? "Mencoba..." : "Coba lagi"}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setCaptionError("");
                  setCaptionErrorDetail("");
                }}
                className="text-rose-200 underline"
              >
                Tutup
              </button>
            </div>
          </div>
          {captionErrorDetail && (
            <details className="text-xs text-rose-200/80">
              <summary className="cursor-pointer select-none">Detail teknis</summary>
              <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                {captionErrorDetail}
              </pre>
            </details>
          )}
        </div>
      )}

      {/* Multi-Track Timeline */}
      <div className="rounded-xl bg-[#11141B] border border-white/8 overflow-hidden">
        <div className="flex">
          {/* Left Track Headers */}
          <div className="w-28 shrink-0 border-r border-white/8 bg-[#0D1016]">
            <div className="h-7 border-b border-white/8 px-2.5 flex items-center text-[10px] font-mono text-zinc-500">
              Jalur
            </div>
            {TRACKS.map((tr) => (
              <div
                key={tr.id}
                className="h-14 border-b border-white/6 px-2.5 flex items-center justify-between gap-1"
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono font-semibold text-zinc-100">
                    {tr.label}
                  </div>
                  <div className="text-[10px] text-zinc-500 truncate">{tr.hint}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setPickerTrack(tr.id)}
                  title={`Tambah ke ${tr.label}`}
                  className="p-1 rounded bg-white/8 text-zinc-200 hover:bg-blue-600 hover:text-white transition-colors shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <div className="h-11 px-2.5 flex items-center justify-between gap-1">
              <div className="text-xs font-mono font-semibold text-zinc-300">Caption</div>
              <button
                type="button"
                disabled={autoCaptioning}
                onClick={handleAutoCaption}
                title="Auto-caption dari VOI"
                className="p-1 rounded bg-white/8 text-zinc-200 hover:bg-blue-600 hover:text-white disabled:opacity-50"
              >
                {autoCaptioning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Scrollable Track Grid */}
          <div className="flex-1 overflow-x-auto relative bg-[#090B0F]">
            <div style={{ width: `${timelineWidthPx}px` }} className="relative">
              {/* Time Ruler */}
              <div
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const sec = Math.max(0, (e.clientX - rect.left) / PX_PER_SEC);
                  setCurrentTime(Number(sec.toFixed(2)));
                }}
                className="h-7 border-b border-white/8 relative cursor-pointer select-none bg-[#0D1016]"
              >
                {rulerTicks.map((s) => (
                  <div
                    key={s}
                    style={{ left: `${s * PX_PER_SEC}px` }}
                    className="absolute top-0 bottom-0 border-l border-white/10 pl-1 text-[10px] font-mono tabular-nums text-zinc-500 flex items-center"
                  >
                    {s}s
                  </div>
                ))}
              </div>

              {/* Playhead vertical line */}
              <div
                style={{ left: `${currentTime * PX_PER_SEC}px` }}
                className="absolute top-0 bottom-0 w-px bg-rose-500 z-20 pointer-events-none"
              >
                <div className="w-2.5 h-2.5 -ml-[4px] bg-rose-500 rotate-45 -mt-1" />
              </div>

              {/* Track Rows */}
              {TRACKS.map((tr) => {
                const trackClips = video.clips
                  .filter((c) => c.track === tr.id)
                  .slice()
                  .sort((a, b) => a.startSec - b.startSec);

                return (
                  <div
                    key={tr.id}
                    className="h-14 border-b border-white/6 relative"
                  >
                    {trackClips.map((clip) => {
                      const asset = project.mediaAssets.find(
                        (a) => a.id === clip.mediaAssetId
                      );
                      const effDur = Math.max(0.4, clip.durationSec / (clip.speed || 1));
                      const widthPx = Math.max(42, effDur * PX_PER_SEC);
                      const leftPx = clip.startSec * PX_PER_SEC;
                      const isSel = selectedClipId === clip.id;

                      return (
                        <div
                          key={clip.id}
                          style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                          onPointerDown={(e) => handleClipPointerDown(e, clip, "move")}
                          className={`absolute top-1.5 bottom-1.5 rounded-lg border px-2 flex items-center justify-between gap-1 cursor-grab active:cursor-grabbing select-none overflow-hidden transition-shadow ${
                            tr.color
                          } ${isSel ? "ring-2 ring-white/80 z-10" : ""}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] font-medium truncate">
                              {clip.muted && "🔇 "}
                              {clip.loop && "🔁 "}
                              {asset?.name ?? "Klip"}
                            </div>
                            <div className="text-[10px] font-mono tabular-nums opacity-75">
                              {effDur.toFixed(1)}s
                              {clip.speed !== 1 ? ` · ${clip.speed}x` : ""}
                            </div>
                          </div>

                          {/* Right trim handle */}
                          <div
                            onPointerDown={(e) => handleClipPointerDown(e, clip, "trim-end")}
                            title="Seret untuk memangkas durasi"
                            className="w-2 h-full -mr-2 cursor-ew-resize bg-white/15 hover:bg-white/40 shrink-0"
                          />
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {/* Caption Track Row */}
              <div
                onClick={() => setCaptionPanelOpen(true)}
                className="h-11 relative cursor-pointer"
              >
                {video.captions.map((cap) => {
                  const leftPx = cap.startSec * PX_PER_SEC;
                  const widthPx = Math.max(28, (cap.endSec - cap.startSec) * PX_PER_SEC);
                  return (
                    <div
                      key={cap.id}
                      style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                      className="absolute top-1.5 bottom-1.5 rounded bg-zinc-700/60 border border-white/20 px-1.5 flex items-center text-[10px] text-zinc-100 truncate"
                      title={cap.text}
                    >
                      {cap.text}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Selected Clip Inspector */}
      {selectedClip && (
        <div className="rounded-xl bg-[#11141B] border border-white/10 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono font-semibold text-blue-300">
                {selectedClip.track}
              </span>
              <span className="text-sm font-semibold text-zinc-100">
                {project.mediaAssets.find((a) => a.id === selectedClip.mediaAssetId)?.name ??
                  "Klip Terpilih"}
              </span>
              {project.mediaAssets.find((a) => a.id === selectedClip.mediaAssetId)?.aspectNote && (
                <span className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-0.5">
                  {project.mediaAssets.find((a) => a.id === selectedClip.mediaAssetId)?.aspectNote}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onUpdateVideo((v) => ({
                    ...v,
                    clips: recomputeVidSequentialStarts(
                      v.clips.filter((c) => c.id !== selectedClip.id)
                    ),
                  }));
                  setSelectedClipId(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus klip</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedClipId(null)}
                className="p-1 rounded text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 text-xs">
            {selectedClip.track !== "VID" && (
              <div>
                <label className="block text-zinc-400 mb-1">Mulai (dtk)</label>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={selectedClip.startSec}
                  onChange={(e) =>
                    updateSelectedClip({ startSec: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </div>
            )}

            <div>
              <label className="block text-zinc-400 mb-1">Durasi (dtk)</label>
              <input
                type="number"
                min={0.4}
                step={0.2}
                value={selectedClip.durationSec}
                onChange={(e) =>
                  updateSelectedClip({ durationSec: Math.max(0.4, Number(e.target.value) || 1) })
                }
                className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 font-mono text-zinc-100"
              />
            </div>

            <div>
              <label className="block text-zinc-400 mb-1">Potong awal (dtk)</label>
              <input
                type="number"
                min={0}
                step={0.2}
                value={selectedClip.trimStartSec}
                onChange={(e) =>
                  updateSelectedClip({ trimStartSec: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 font-mono text-zinc-100"
              />
            </div>

            <div>
              <label className="block text-zinc-400 mb-1">
                Kecepatan ({selectedClip.speed}x)
              </label>
              <input
                type="range"
                min={0.25}
                max={4}
                step={0.25}
                value={selectedClip.speed}
                onChange={(e) => updateSelectedClip({ speed: Number(e.target.value) })}
                className="w-full accent-blue-500 mt-2"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-zinc-400">
                  Volume ({Math.round(selectedClip.volume * 100)}%)
                </label>
                <button
                  type="button"
                  onClick={() => updateSelectedClip({ muted: !selectedClip.muted })}
                  className="text-zinc-300 hover:text-white"
                  title={selectedClip.muted ? "Aktifkan suara" : "Bisukan"}
                >
                  {selectedClip.muted ? (
                    <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={selectedClip.volume}
                onChange={(e) =>
                  updateSelectedClip({ volume: Number(e.target.value), muted: false })
                }
                className="w-full accent-blue-500"
              />
            </div>

            {selectedClip.track === "VID" && (
              <>
                <div>
                  <label className="block text-zinc-400 mb-1">Transisi masuk</label>
                  <select
                    value={selectedClip.transition}
                    onChange={(e) =>
                      updateSelectedClip({ transition: e.target.value as TransitionType })
                    }
                    className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-zinc-100"
                  >
                    {TRANSITION_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-zinc-400 mb-1">Gerak gambar</label>
                  <select
                    value={selectedClip.motion}
                    onChange={(e) =>
                      updateSelectedClip({ motion: e.target.value as KenBurnsMotion })
                    }
                    className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-zinc-100"
                  >
                    {MOTION_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <div className="flex flex-col justify-end gap-1.5">
              <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedClip.loop}
                  onChange={(e) => updateSelectedClip({ loop: e.target.checked })}
                  className="rounded border-white/20 bg-[#090B0F] text-blue-600"
                />
                <span>Ulangi (loop)</span>
              </label>
              <button
                type="button"
                onClick={handleLoopUntilVoEnd}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-white/6 text-zinc-200 hover:bg-white/12 text-[11px]"
              >
                <Repeat className="w-3 h-3" />
                <span>Sampai akhir VOI</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Caption Panel */}
      {captionPanelOpen && (
        <div className="rounded-xl bg-[#11141B] border border-white/10 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-zinc-100">
                  Editor Caption & Subjudul
                </h3>
                {video.captionTimingMode === "estimated" && (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    perkiraan waktu
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                Buat otomatis dari jalur VOI, impor SRT/VTT, atau atur gaya tampilan.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Bahasa transkripsi"
                value={normalizeLanguageOption(video.transcriptionLanguage)}
                onChange={(e) =>
                  onUpdateVideo((v) => ({
                    ...v,
                    transcriptionLanguage: e.target.value,
                  }))
                }
                className="rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={autoCaptioning}
                onClick={handleAutoCaption}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {autoCaptioning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Auto-caption dari VOI</span>
              </button>

              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 cursor-pointer whitespace-nowrap shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>Impor SRT/VTT</span>
                <input
                  type="file"
                  accept=".srt,.vtt,text/plain"
                  className="hidden"
                  onChange={handleImportSrtVtt}
                />
              </label>

              {video.captions.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => handleDownloadCaptionFile("srt")}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 whitespace-nowrap shrink-0"
                  >
                    Ekspor SRT
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadCaptionFile("vtt")}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 whitespace-nowrap shrink-0"
                  >
                    Ekspor VTT
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setCaptionPanelOpen(false)}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {captionError && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/20 px-3 py-2 space-y-1.5 text-xs text-rose-300">
              <p>{captionError}</p>
              {captionErrorDetail && (
                <details className="text-rose-200/80">
                  <summary className="cursor-pointer select-none">Detail teknis</summary>
                  <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                    {captionErrorDetail}
                  </pre>
                </details>
              )}
            </div>
          )}

          {/* 6 Caption Styles */}
          <div>
            <span className="block text-xs text-zinc-400 mb-1.5">Gaya caption</span>
            <div className="flex flex-wrap gap-1.5">
              {CAPTION_STYLES.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onUpdateVideo((v) => ({ ...v, captionStyle: st.id }))}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                    video.captionStyle === st.id
                      ? "bg-blue-600/20 border-blue-500/60 text-blue-300"
                      : "bg-[#090B0F] border-white/8 text-zinc-300 hover:border-white/18"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* Caption list */}
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {video.captions.map((cap) => (
              <div
                key={cap.id}
                className="flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-lg bg-[#090B0F] border border-white/8 p-2"
              >
                <input
                  type="number"
                  step={0.1}
                  value={cap.startSec}
                  onChange={(e) =>
                    onUpdateVideo((v) => ({
                      ...v,
                      captions: v.captions.map((c) =>
                        c.id === cap.id
                          ? { ...c, startSec: Math.max(0, Number(e.target.value) || 0) }
                          : c
                      ),
                    }))
                  }
                  className="w-16 rounded bg-[#11141B] border border-white/10 px-2 py-1 text-xs font-mono text-zinc-200"
                />
                <span className="text-zinc-500 text-xs">→</span>
                <input
                  type="number"
                  step={0.1}
                  value={cap.endSec}
                  onChange={(e) =>
                    onUpdateVideo((v) => ({
                      ...v,
                      captions: v.captions.map((c) =>
                        c.id === cap.id
                          ? { ...c, endSec: Math.max(0.2, Number(e.target.value) || 1) }
                          : c
                      ),
                    }))
                  }
                  className="w-16 rounded bg-[#11141B] border border-white/10 px-2 py-1 text-xs font-mono text-zinc-200"
                />
                <input
                  type="text"
                  value={cap.text}
                  onChange={(e) =>
                    onUpdateVideo((v) => ({
                      ...v,
                      captions: v.captions.map((c) =>
                        c.id === cap.id ? { ...c, text: e.target.value } : c
                      ),
                    }))
                  }
                  className="flex-1 min-w-[160px] rounded bg-[#11141B] border border-white/10 px-2.5 py-1 text-xs text-zinc-100"
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdateVideo((v) => ({
                      ...v,
                      captions: v.captions.filter((c) => c.id !== cap.id),
                    }))
                  }
                  className="p-1 text-zinc-400 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            <button
              type="button"
              onClick={() => {
                const start = Number(currentTime.toFixed(2));
                onUpdateVideo((v) => ({
                  ...v,
                  captions: [
                    ...v.captions,
                    {
                      id: `cap_${crypto.randomUUID()}`,
                      startSec: start,
                      endSec: Number((start + 2).toFixed(2)),
                      text: "Teks caption baru",
                    },
                  ],
                }));
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah caption di {currentTime.toFixed(1)} dtk</span>
            </button>
          </div>
        </div>
      )}

      {/* Asset Picker Modal for + Track */}
      {pickerTrack && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setPickerTrack(null)}
        >
          <div
            className="max-w-lg w-full rounded-2xl bg-[#11141B] border border-white/12 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-100">
                Tambah aset ke jalur {pickerTrack}
              </h3>
              <button
                type="button"
                onClick={() => setPickerTrack(null)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {eligibleAssetsForPicker.length === 0 ? (
              <div className="rounded-xl bg-[#090B0F] border border-white/8 p-6 text-center space-y-2">
                <Music className="w-6 h-6 text-zinc-500 mx-auto" />
                <p className="text-xs text-zinc-400">
                  Belum ada aset {pickerTrack === "VID" ? "gambar atau video" : "audio"} di proyek ini. Unggah atau buat terlebih dahulu di tab Media, atau taruh file langsung ke jendela ini.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto">
                {eligibleAssetsForPicker.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => handleAddAssetToTrack(asset, pickerTrack)}
                    className="w-full text-left px-3 py-2.5 rounded-lg bg-[#090B0F] border border-white/8 hover:border-blue-500/50 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-zinc-100 truncate">
                        {asset.name}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500">
                        {asset.kind} · {asset.durationSec.toFixed(1)} dtk
                      </div>
                    </div>
                    <span className="text-xs font-medium text-blue-400 shrink-0">
                      Tambahkan
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
