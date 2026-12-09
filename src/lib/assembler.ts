import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";

export type KenBurnsMotion =
  | "zoom-in"
  | "zoom-out"
  | "pan-left"
  | "pan-right"
  | "pan-up";

export type TransitionType =
  | "fade"
  | "dissolve"
  | "wipe"
  | "slide"
  | "circle-open";

export type CaptionStyleId =
  | "tiktok"
  | "classic"
  | "bold"
  | "minimal"
  | "black-on-white"
  | "white-on-black";

export type AspectRatioOption = "16:9" | "9:16" | "1:1" | "4:5" | "4:3";

export interface TimelineClip {
  id: string;
  kind: "image" | "video";
  blob: Blob;
  durationSec: number;
  motion?: KenBurnsMotion;
  audioBlob?: Blob;
  audioDurationSec?: number;
  captionText?: string;
  trimStartSec?: number;
  speed?: number;
  volume?: number;
  muted?: boolean;
  loop?: boolean;
  transition?: TransitionType;
  transitionSec?: number;
}

export interface AudioTrackClip {
  id: string;
  track: "VOI" | "SFX" | "MUS";
  blob: Blob;
  startSec: number;
  durationSec: number;
  trimStartSec?: number;
  speed?: number;
  volume: number; // 0..2
  muted?: boolean;
  loop?: boolean;
}

export interface CaptionBlock {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface VideoTimeline {
  clips: TimelineClip[];
  aspectRatio: AspectRatioOption;
  crossfadeSec?: number;
  defaultTransition?: TransitionType;
  captionsEnabled?: boolean;
  captionBlocks?: CaptionBlock[];
  captionStyle?: CaptionStyleId;
  audioTracks?: AudioTrackClip[];
  backgroundMusic?: {
    blob: Blob;
    volume: number;
  };
  fps?: number;
}

export interface RenderProgress {
  progress: number;
  elapsedSec: number;
  totalSec: number;
  stage: string;
}

export interface RenderOutput {
  blob: Blob;
  mimeType: string;
  extension: "mp4" | "webm";
  durationSec: number;
}

const MOTIONS: KenBurnsMotion[] = [
  "zoom-in",
  "zoom-out",
  "pan-left",
  "pan-right",
  "pan-up",
];

export function pickRandomMotion(index: number): KenBurnsMotion {
  const offset = Math.floor(Math.random() * MOTIONS.length);
  return MOTIONS[(index + offset) % MOTIONS.length];
}

export function getCanvasSize(ratio: AspectRatioOption): { width: number; height: number } {
  switch (ratio) {
    case "9:16":
      return { width: 720, height: 1280 };
    case "1:1":
      return { width: 960, height: 960 };
    case "4:5":
      return { width: 864, height: 1080 };
    case "4:3":
      return { width: 1024, height: 768 };
    default:
      return { width: 1280, height: 720 };
  }
}

function pickSupportedRecorderMime(): { mimeType: string; extension: "mp4" | "webm" } {
  const candidates: Array<{ mime: string; ext: "mp4" | "webm" }> = [
    { mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4" },
    { mime: "video/mp4;codecs=avc1", ext: "mp4" },
    { mime: "video/mp4", ext: "mp4" },
    { mime: "video/webm;codecs=vp9,opus", ext: "webm" },
    { mime: "video/webm;codecs=vp8,opus", ext: "webm" },
    { mime: "video/webm", ext: "webm" },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c.mime)) {
      return { mimeType: c.mime, extension: c.ext };
    }
  }
  return { mimeType: "video/webm", extension: "webm" };
}

interface CaptionSegment {
  text: string;
  startSec: number;
  endSec: number;
}

function buildCaptionSegments(captionText: string, durationSec: number): CaptionSegment[] {
  const words = captionText.trim().split(/\s+/).filter(Boolean);
  if (!words.length || durationSec <= 0) return [];

  const chunks: string[][] = [];
  let cursor = 0;
  while (cursor < words.length) {
    const remaining = words.length - cursor;
    const take = remaining <= 5 ? remaining : remaining <= 7 ? Math.ceil(remaining / 2) : 4;
    chunks.push(words.slice(cursor, cursor + take));
    cursor += take;
  }

  const totalWords = words.length;
  const segments: CaptionSegment[] = [];
  let t = 0;
  for (const chunk of chunks) {
    const chunkDur = (chunk.length / totalWords) * durationSec;
    segments.push({
      text: chunk.join(" "),
      startSec: t,
      endSec: t + chunkDur,
    });
    t += chunkDur;
  }
  return segments;
}

export function drawStyledCaption(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
  styleId: CaptionStyleId = "classic"
) {
  if (!text.trim()) return;
  const isVertical = height > width;
  const baseFont = isVertical ? 34 : 38;
  ctx.save();

  let fontStr = `700 ${baseFont}px "Plus Jakarta Sans", system-ui, sans-serif`;
  if (styleId === "tiktok") {
    fontStr = `800 ${baseFont + 4}px "Plus Jakarta Sans", system-ui, sans-serif`;
  } else if (styleId === "bold") {
    fontStr = `800 ${baseFont + 8}px "Bricolage Grotesque", system-ui, sans-serif`;
  } else if (styleId === "minimal") {
    fontStr = `500 ${baseFont - 6}px "Plus Jakarta Sans", system-ui, sans-serif`;
  }

  ctx.font = fontStr;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";

  const maxTextWidth = width * 0.86;
  const displayStr = styleId === "bold" ? text.toUpperCase() : text;
  const words = displayStr.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxTextWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);

  const fontSizeNum = styleId === "bold" ? baseFont + 8 : styleId === "minimal" ? baseFont - 6 : baseFont;
  const lineHeight = fontSizeNum * 1.28;
  const bottomY = height - (isVertical ? 110 : 52);

  if (styleId === "black-on-white" || styleId === "white-on-black") {
    const padX = 18;
    const padY = 10;
    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const boxW = maxLineW + padX * 2;
    const boxH = lines.length * lineHeight + padY * 1.4;
    const boxX = width / 2 - boxW / 2;
    const boxY = bottomY - boxH + padY * 0.5;

    ctx.fillStyle = styleId === "black-on-white" ? "#FFFFFF" : "rgba(10, 12, 16, 0.88)";
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 12);
    ctx.fill();

    ctx.fillStyle = styleId === "black-on-white" ? "#090B0F" : "#FFFFFF";
    for (let i = 0; i < lines.length; i++) {
      const y = bottomY - (lines.length - 1 - i) * lineHeight;
      ctx.fillText(lines[i], width / 2, y);
    }
    ctx.restore();
    return;
  }

  if (styleId === "tiktok") {
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = 9;
    ctx.strokeStyle = "#000000";
    ctx.fillStyle = "#FACC15";
    ctx.shadowColor = "rgba(0,0,0,0.75)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
  } else if (styleId === "minimal") {
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.fillStyle = "#F4F4F5";
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = 6;
  } else {
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#000000";
    ctx.fillStyle = "#FFFFFF";
    ctx.shadowColor = "rgba(0,0,0,0.65)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 2;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const y = bottomY - (lines.length - 1 - i) * lineHeight;
    ctx.strokeText(line, width / 2, y);
    ctx.fillText(line, width / 2, y);
  }
  ctx.restore();
}

export function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  motion: KenBurnsMotion,
  progress: number,
  alpha: number
) {
  if (alpha <= 0) return;
  const clamped = Math.max(0, Math.min(1, progress));
  const eased = clamped < 0.5 ? 2 * clamped * clamped : 1 - Math.pow(-2 * clamped + 2, 2) / 2;

  const baseScale = Math.max(canvasW / srcW, canvasH / srcH);
  let zoom = 1.0;
  let panX = 0;
  let panY = 0;

  switch (motion) {
    case "zoom-in":
      zoom = 1.0 + 0.1 * eased;
      break;
    case "zoom-out":
      zoom = 1.1 - 0.1 * eased;
      break;
    case "pan-left":
      zoom = 1.08;
      panX = (0.5 - eased) * 0.06 * canvasW;
      break;
    case "pan-right":
      zoom = 1.08;
      panX = (eased - 0.5) * 0.06 * canvasW;
      break;
    case "pan-up":
      zoom = 1.08;
      panY = (0.5 - eased) * 0.05 * canvasH;
      break;
  }

  const drawW = srcW * baseScale * zoom;
  const drawH = srcH * baseScale * zoom;
  const drawX = (canvasW - drawW) / 2 + panX;
  const drawY = (canvasH - drawH) / 2 + panY;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.drawImage(source, drawX, drawY, drawW, drawH);
  ctx.restore();
}

export function renderTransitionPair(
  ctx: CanvasRenderingContext2D,
  prevSource: { el: CanvasImageSource; w: number; h: number; motion: KenBurnsMotion } | null,
  currSource: { el: CanvasImageSource; w: number; h: number; motion: KenBurnsMotion },
  canvasW: number,
  canvasH: number,
  clipProgress: number,
  transition: TransitionType,
  fadeT: number // 0..1 during transition, >=1 when finished
) {
  if (!prevSource || fadeT >= 1) {
    drawCoverImage(
      ctx,
      currSource.el,
      currSource.w,
      currSource.h,
      canvasW,
      canvasH,
      currSource.motion,
      clipProgress,
      1
    );
    return;
  }

  const t = Math.max(0, Math.min(1, fadeT));

  if (transition === "wipe") {
    drawCoverImage(ctx, prevSource.el, prevSource.w, prevSource.h, canvasW, canvasH, prevSource.motion, 1, 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, canvasW * t, canvasH);
    ctx.clip();
    drawCoverImage(ctx, currSource.el, currSource.w, currSource.h, canvasW, canvasH, currSource.motion, clipProgress, 1);
    ctx.restore();
  } else if (transition === "slide") {
    ctx.save();
    ctx.translate(-canvasW * t, 0);
    drawCoverImage(ctx, prevSource.el, prevSource.w, prevSource.h, canvasW, canvasH, prevSource.motion, 1, 1);
    ctx.restore();
    ctx.save();
    ctx.translate(canvasW * (1 - t), 0);
    drawCoverImage(ctx, currSource.el, currSource.w, currSource.h, canvasW, canvasH, currSource.motion, clipProgress, 1);
    ctx.restore();
  } else if (transition === "circle-open") {
    drawCoverImage(ctx, prevSource.el, prevSource.w, prevSource.h, canvasW, canvasH, prevSource.motion, 1, 1);
    const maxR = Math.hypot(canvasW / 2, canvasH / 2);
    ctx.save();
    ctx.beginPath();
    ctx.arc(canvasW / 2, canvasH / 2, maxR * t, 0, Math.PI * 2);
    ctx.clip();
    drawCoverImage(ctx, currSource.el, currSource.w, currSource.h, canvasW, canvasH, currSource.motion, clipProgress, 1);
    ctx.restore();
  } else if (transition === "fade") {
    // Dip-to-black fade
    if (t < 0.5) {
      drawCoverImage(ctx, prevSource.el, prevSource.w, prevSource.h, canvasW, canvasH, prevSource.motion, 1, 1 - t * 2);
    } else {
      drawCoverImage(ctx, currSource.el, currSource.w, currSource.h, canvasW, canvasH, currSource.motion, clipProgress, (t - 0.5) * 2);
    }
  } else {
    // dissolve (crossfade)
    drawCoverImage(ctx, prevSource.el, prevSource.w, prevSource.h, canvasW, canvasH, prevSource.motion, 1, 1 - t);
    drawCoverImage(ctx, currSource.el, currSource.w, currSource.h, canvasW, canvasH, currSource.motion, clipProgress, t);
  }
}

interface LoadedClip {
  clip: TimelineClip;
  startSec: number;
  endSec: number;
  imgSource?: { el: CanvasImageSource; w: number; h: number };
  video?: HTMLVideoElement;
  captions: CaptionSegment[];
  objectUrl: string;
}

const MAX_IMAGE_SIDE_PX = 1920;

function loadImageElement(
  url: string
): Promise<{ el: CanvasImageSource; w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const nw = img.naturalWidth || 1280;
      const nh = img.naturalHeight || 720;
      const maxSide = Math.max(nw, nh);
      if (maxSide <= MAX_IMAGE_SIDE_PX) {
        resolve({ el: img, w: nw, h: nh });
        return;
      }
      const scale = MAX_IMAGE_SIDE_PX / maxSide;
      const targetW = Math.round(nw * scale);
      const targetH = Math.round(nh * scale);
      const offscreen = document.createElement("canvas");
      offscreen.width = targetW;
      offscreen.height = targetH;
      const octx = offscreen.getContext("2d");
      if (octx) {
        octx.drawImage(img, 0, 0, targetW, targetH);
        resolve({ el: offscreen, w: targetW, h: targetH });
      } else {
        resolve({ el: img, w: nw, h: nh });
      }
    };
    img.onerror = () => reject(new Error("Gagal memuat aset gambar untuk render video."));
    img.src = url;
  });
}

function loadVideoElement(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const onLoaded = () => {
      cleanup();
      resolve(video);
    };
    const onErr = () => {
      cleanup();
      reject(new Error("Gagal memuat aset video untuk render."));
    };
    const cleanup = () => {
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("error", onErr);
    };
    video.addEventListener("loadeddata", onLoaded);
    video.addEventListener("error", onErr);
    video.src = url;
    video.load();
  });
}

export async function renderVideo(
  timeline: VideoTimeline,
  onProgress?: (info: RenderProgress) => void,
  signal?: AbortSignal
): Promise<RenderOutput> {
  if (!timeline.clips.length) {
    throw new Error("Tidak ada klip atau adegan untuk dirakit.");
  }

  const { width, height } = getCanvasSize(timeline.aspectRatio);
  const fps = timeline.fps ?? 30;
  const defaultCrossfade = timeline.crossfadeSec ?? 0.4;
  const defaultTransition = timeline.defaultTransition ?? "dissolve";
  const captionStyle = timeline.captionStyle ?? "classic";

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Browser tidak mendukung Canvas 2D.");
  }

  onProgress?.({
    progress: 0,
    elapsedSec: 0,
    totalSec: 0,
    stage: "Memuat gambar, klip, dan audio...",
  });

  const loadedClips: LoadedClip[] = [];
  let cumulative = 0;

  try {
    for (let i = 0; i < timeline.clips.length; i++) {
      if (signal?.aborted) {
        throw new DOMException("Dibatalkan", "AbortError");
      }
      const clip = timeline.clips[i];
      const objectUrl = URL.createObjectURL(clip.blob);
      const speed = Math.max(0.25, Math.min(4, clip.speed ?? 1));
      const dur = Math.max(0.4, clip.durationSec / speed);
      const startSec = cumulative;
      const endSec = startSec + dur;
      cumulative = endSec;

      const captionDuration = clip.audioDurationSec ?? Math.max(0.5, dur - 0.3);
      const captions =
        timeline.captionsEnabled && clip.captionText && !timeline.captionBlocks?.length
          ? buildCaptionSegments(clip.captionText, captionDuration)
          : [];

      if (clip.kind === "video") {
        const video = await loadVideoElement(objectUrl);
        video.playbackRate = speed;
        video.loop = Boolean(clip.loop);
        loadedClips.push({
          clip,
          startSec,
          endSec,
          video,
          captions,
          objectUrl,
        });
      } else {
        const imgSource = await loadImageElement(objectUrl);
        loadedClips.push({
          clip,
          startSec,
          endSec,
          imgSource,
          captions,
          objectUrl,
        });
      }
    }

    const totalSec = cumulative;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AudioCtx();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }
    const audioDest = audioCtx.createMediaStreamDestination();

    const keepAliveGain = audioCtx.createGain();
    keepAliveGain.gain.value = 0.0001;
    const keepAliveOsc = audioCtx.createOscillator();
    keepAliveOsc.frequency.value = 20;
    keepAliveOsc.connect(keepAliveGain);
    keepAliveGain.connect(audioDest);

    const scheduledAudio: Array<{
      buffer: AudioBuffer;
      startOffset: number;
      trimStart: number;
      duration: number;
      volume: number;
      speed: number;
      loop: boolean;
    }> = [];

    // Per-clip audio (Narrated Video / embedded video audio)
    for (const lc of loadedClips) {
      if (lc.clip.audioBlob) {
        const arr = await lc.clip.audioBlob.arrayBuffer();
        const decoded = await audioCtx.decodeAudioData(arr);
        scheduledAudio.push({
          buffer: decoded,
          startOffset: lc.startSec,
          trimStart: 0,
          duration: decoded.duration,
          volume: lc.clip.muted ? 0 : lc.clip.volume ?? 1,
          speed: 1,
          loop: false,
        });
      } else if (lc.clip.kind === "video" && !lc.clip.muted && (lc.clip.volume ?? 1) > 0) {
        try {
          const arr = await lc.clip.blob.arrayBuffer();
          const decoded = await audioCtx.decodeAudioData(arr);
          scheduledAudio.push({
            buffer: decoded,
            startOffset: lc.startSec,
            trimStart: lc.clip.trimStartSec ?? 0,
            duration: lc.endSec - lc.startSec,
            volume: lc.clip.volume ?? 1,
            speed: lc.clip.speed ?? 1,
            loop: Boolean(lc.clip.loop),
          });
        } catch {
          // Video might not have an audio track
        }
      }
    }

    // Extra audio tracks (VOI, SFX, MUS from Media Studio)
    if (timeline.audioTracks?.length) {
      for (const tr of timeline.audioTracks) {
        if (tr.muted || tr.volume <= 0) continue;
        try {
          const arr = await tr.blob.arrayBuffer();
          const decoded = await audioCtx.decodeAudioData(arr);
          scheduledAudio.push({
            buffer: decoded,
            startOffset: Math.max(0, tr.startSec),
            trimStart: Math.max(0, tr.trimStartSec ?? 0),
            duration: Math.max(0.2, tr.durationSec),
            volume: Math.max(0, Math.min(2, tr.volume)),
            speed: Math.max(0.25, Math.min(4, tr.speed ?? 1)),
            loop: Boolean(tr.loop),
          });
        } catch {
          // Ignore undecodable audio segment
        }
      }
    }

    let bgMusicBuffer: AudioBuffer | null = null;
    if (timeline.backgroundMusic?.blob) {
      const bgArr = await timeline.backgroundMusic.blob.arrayBuffer();
      bgMusicBuffer = await audioCtx.decodeAudioData(bgArr);
    }

    const canvasStream = canvas.captureStream(fps);
    const combinedStream = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...audioDest.stream.getAudioTracks(),
    ]);

    const { mimeType, extension } = pickSupportedRecorderMime();
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: 4_500_000,
      audioBitsPerSecond: 128_000,
    });

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    const recorderStopped = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => reject(new Error("Perekaman MediaRecorder gagal."));
    });

    const baseAudioTime = audioCtx.currentTime + 0.08;
    keepAliveOsc.start(baseAudioTime);
    keepAliveOsc.stop(baseAudioTime + totalSec + 0.15);

    const activeSources: AudioBufferSourceNode[] = [];
    for (const item of scheduledAudio) {
      if (item.startOffset >= totalSec) continue;
      const src = audioCtx.createBufferSource();
      src.buffer = item.buffer;
      src.playbackRate.value = item.speed;
      src.loop = item.loop;
      const gain = audioCtx.createGain();
      gain.gain.value = item.volume;
      src.connect(gain);
      gain.connect(audioDest);
      const maxPlay = Math.min(item.duration, totalSec - item.startOffset);
      if (item.loop) {
        src.start(baseAudioTime + item.startOffset, item.trimStart);
        src.stop(baseAudioTime + item.startOffset + maxPlay);
      } else {
        src.start(baseAudioTime + item.startOffset, item.trimStart, maxPlay * item.speed);
      }
      activeSources.push(src);
    }

    if (bgMusicBuffer && timeline.backgroundMusic) {
      const bgSrc = audioCtx.createBufferSource();
      bgSrc.buffer = bgMusicBuffer;
      bgSrc.loop = true;
      const bgGain = audioCtx.createGain();
      bgGain.gain.value = Math.max(0, Math.min(2, timeline.backgroundMusic.volume));
      bgSrc.connect(bgGain);
      bgGain.connect(audioDest);
      bgSrc.start(baseAudioTime);
      bgSrc.stop(baseAudioTime + totalSec + 0.05);
      activeSources.push(bgSrc);
    }

    recorder.start(250);

    let lastPlayingVideoId: string | null = null;

    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if (signal?.aborted) {
          for (const s of activeSources) {
            try {
              s.stop();
            } catch {
              // ignore
            }
          }
          if (recorder.state !== "inactive") {
            recorder.stop();
          }
          reject(new DOMException("Dibatalkan", "AbortError"));
          return;
        }

        const elapsed = Math.max(0, audioCtx.currentTime - baseAudioTime);
        if (elapsed >= totalSec) {
          onProgress?.({
            progress: 1,
            elapsedSec: totalSec,
            totalSec,
            stage: "Menyelesaikan berkas video...",
          });
          resolve();
          return;
        }

        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, width, height);

        const activeIndex = loadedClips.findIndex(
          (lc) => elapsed >= lc.startSec && elapsed < lc.endSec
        );
        const currentIdx = activeIndex >= 0 ? activeIndex : loadedClips.length - 1;
        const current = loadedClips[currentIdx];
        const prev = currentIdx > 0 ? loadedClips[currentIdx - 1] : null;

        const localElapsed = elapsed - current.startSec;
        const clipDur = current.endSec - current.startSec;
        const clipProgress = Math.min(1, Math.max(0, localElapsed / clipDur));

        if (current.video && lastPlayingVideoId !== current.clip.id) {
          lastPlayingVideoId = current.clip.id;
          current.video.currentTime = current.clip.trimStartSec ?? 0;
          current.video.play().catch(() => {});
        }

        const transSec = current.clip.transitionSec ?? defaultCrossfade;
        const transType = current.clip.transition ?? defaultTransition;
        const fadeT = prev && transSec > 0 ? localElapsed / transSec : 1;

        const currPayload = current.imgSource
          ? {
              el: current.imgSource.el,
              w: current.imgSource.w,
              h: current.imgSource.h,
              motion: current.clip.motion ?? "zoom-in",
            }
          : {
              el: current.video!,
              w: current.video!.videoWidth || width,
              h: current.video!.videoHeight || height,
              motion: "zoom-in" as KenBurnsMotion,
            };

        const prevPayload = prev
          ? prev.imgSource
            ? {
                el: prev.imgSource.el,
                w: prev.imgSource.w,
                h: prev.imgSource.h,
                motion: prev.clip.motion ?? "zoom-in",
              }
            : {
                el: prev.video!,
                w: prev.video!.videoWidth || width,
                h: prev.video!.videoHeight || height,
                motion: "zoom-in" as KenBurnsMotion,
              }
          : null;

        renderTransitionPair(
          ctx,
          prevPayload,
          currPayload,
          width,
          height,
          clipProgress,
          transType,
          fadeT
        );

        // Captions: explicit captionBlocks OR per-clip captions
        if (timeline.captionBlocks?.length) {
          const block = timeline.captionBlocks.find(
            (b) => elapsed >= b.startSec && elapsed <= b.endSec
          );
          if (block) {
            drawStyledCaption(ctx, block.text, width, height, captionStyle);
          }
        } else if (timeline.captionsEnabled && current.captions.length) {
          const activeCap = current.captions.find(
            (c) => localElapsed >= c.startSec && localElapsed <= c.endSec
          );
          if (activeCap) {
            drawStyledCaption(ctx, activeCap.text, width, height, captionStyle);
          }
        }

        onProgress?.({
          progress: Math.min(0.99, elapsed / totalSec),
          elapsedSec: elapsed,
          totalSec,
          stage: `Merender adegan ${currentIdx + 1}/${loadedClips.length}`,
        });

        setTimeout(tick, Math.round(1000 / fps));
      };

      tick();
    });

    if (recorder.state !== "inactive") {
      recorder.stop();
    }
    await recorderStopped;
    await audioCtx.close().catch(() => {});

    const blob = new Blob(chunks, { type: mimeType });
    return {
      blob,
      mimeType,
      extension,
      durationSec: totalSec,
    };
  } finally {
    for (const lc of loadedClips) {
      lc.video?.pause();
      URL.revokeObjectURL(lc.objectUrl);
    }
  }
}

let ffmpegInstance: FFmpeg | null = null;

export async function convertWebmToMp4(
  webmBlob: Blob,
  onProgress?: (ratio: number) => void
): Promise<Blob> {
  if (!ffmpegInstance) {
    const ffmpeg = new FFmpeg();
    const baseURL = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm";
    await ffmpeg.load({
      coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, "application/wasm"),
    });
    ffmpegInstance = ffmpeg;
  }

  const ffmpeg = ffmpegInstance;
  const progressHandler = ({ progress }: { progress: number }) => {
    onProgress?.(Math.max(0, Math.min(1, progress)));
  };
  ffmpeg.on("progress", progressHandler);

  try {
    await ffmpeg.writeFile("input.webm", await fetchFile(webmBlob));
    await ffmpeg.exec([
      "-i",
      "input.webm",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      "output.mp4",
    ]);
    const data = await ffmpeg.readFile("output.mp4");
    const uint8 = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    const bufferCopy = new Uint8Array(uint8.byteLength);
    bufferCopy.set(uint8);
    return new Blob([bufferCopy.buffer], { type: "video/mp4" });
  } finally {
    ffmpeg.off("progress", progressHandler);
    await ffmpeg.deleteFile("input.webm").catch(() => {});
    await ffmpeg.deleteFile("output.mp4").catch(() => {});
  }
}
