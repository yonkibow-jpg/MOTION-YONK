import { CaptionBlock, pickRandomMotion } from "./assembler";
import { DEFAULT_LANGUAGE, normalizeLanguageOption } from "../config/languages";
import { measureAudioDuration } from "./audio";
import { saveAssetBlob, saveProject } from "./store";
import {
  MediaStudioAsset,
  MediaStudioProject,
  MediaStudioVideo,
  MediaTimelineClip,
  MediaTrackType,
} from "../types/mediaStudio";

export function defaultVolumeForTrack(track: MediaTrackType): number {
  if (track === "VOI") return 1.0;
  if (track === "SFX") return 0.6;
  if (track === "MUS") return 0.3;
  return 1.0;
}

export function createEmptyVideo(name = "Video utama"): MediaStudioVideo {
  return {
    id: `vid_${crypto.randomUUID()}`,
    name,
    mode: "PLAN",
    clips: [],
    captions: [],
    transcriptionLanguage: DEFAULT_LANGUAGE,
    captionStyle: "tiktok",
    defaultTransition: "dissolve",
    chatMessages: [],
  };
}

export function createEmptyMediaStudioProject(
  name = "Proyek Studio Baru",
  aspectRatio: MediaStudioProject["aspectRatio"] = "9:16"
): MediaStudioProject {
  const mainVideo = createEmptyVideo("Video utama");
  return {
    id: `ms_${crypto.randomUUID()}`,
    name,
    aspectRatio,
    activeVideoId: mainVideo.id,
    videos: [mainVideo],
    mediaAssets: [],
    context: {
      notes: "",
      directorStyleId: "",
    },
    updatedAt: Date.now(),
  };
}

export function recomputeVidSequentialStarts(
  clips: MediaTimelineClip[]
): MediaTimelineClip[] {
  let cursor = 0;
  return clips.map((clip) => {
    if (clip.track !== "VID") return clip;
    const effectiveDur = Math.max(0.4, clip.durationSec / (clip.speed || 1));
    const updated = { ...clip, startSec: Number(cursor.toFixed(2)) };
    cursor += effectiveDur;
    return updated;
  });
}

export function getTimelineTotalDuration(
  clips: MediaTimelineClip[],
  captions: CaptionBlock[]
): number {
  let maxEnd = 0;
  for (const c of clips) {
    const dur = Math.max(0.2, c.durationSec / (c.speed || 1));
    maxEnd = Math.max(maxEnd, c.startSec + dur);
  }
  for (const cap of captions) {
    maxEnd = Math.max(maxEnd, cap.endSec);
  }
  return maxEnd;
}

export async function measureMediaBlobDuration(
  blob: Blob,
  kind: "image" | "audio" | "video"
): Promise<number> {
  if (kind === "image") return 4;
  if (kind === "audio") {
    return Math.max(0.5, await measureAudioDuration(blob).catch(() => 5));
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 5;
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(5);
    };
    v.src = url;
  });
}

export async function ingestMediaBlobToProject(
  blob: Blob,
  name: string,
  kind?: "image" | "audio" | "video"
): Promise<MediaStudioAsset> {
  const detectedKind: "image" | "audio" | "video" =
    kind ??
    (blob.type.startsWith("video/")
      ? "video"
      : blob.type.startsWith("audio/")
      ? "audio"
      : "image");

  const [blobAssetId, durationSec] = await Promise.all([
    saveAssetBlob(blob, detectedKind),
    measureMediaBlobDuration(blob, detectedKind),
  ]);

  return {
    id: `ma_${crypto.randomUUID()}`,
    name,
    kind: detectedKind,
    blobAssetId,
    mimeType:
      blob.type ||
      (detectedKind === "video"
        ? "video/mp4"
        : detectedKind === "audio"
        ? "audio/wav"
        : "image/png"),
    durationSec: Number(durationSec.toFixed(2)),
    createdAt: Date.now(),
  };
}

export interface BridgeMediaPayload {
  title: string;
  aspectRatio: MediaStudioProject["aspectRatio"];
  transcriptionLanguage?: string;
  clips: Array<{
    kind: "image" | "video" | "audio";
    blob: Blob;
    durationSec: number;
    name: string;
    track?: MediaTrackType;
  }>;
}

export async function createMediaStudioProjectFromBridge(
  payload: BridgeMediaPayload
): Promise<string> {
  const project = createEmptyMediaStudioProject(
    payload.title || "Proyek Impor",
    payload.aspectRatio
  );
  const video = project.videos[0];
  if (payload.transcriptionLanguage) {
    video.transcriptionLanguage = normalizeLanguageOption(payload.transcriptionLanguage);
  }
  let vidCursor = 0;

  for (let i = 0; i < payload.clips.length; i++) {
    const item = payload.clips[i];
    const asset = await ingestMediaBlobToProject(item.blob, item.name, item.kind);
    project.mediaAssets.push(asset);

    const track: MediaTrackType =
      item.track ?? (item.kind === "audio" ? "VOI" : "VID");
    const dur = item.durationSec || asset.durationSec;

    video.clips.push({
      id: `cl_${crypto.randomUUID()}`,
      track,
      mediaAssetId: asset.id,
      startSec: track === "VID" ? vidCursor : 0,
      durationSec: dur,
      sourceDurationSec: asset.durationSec,
      trimStartSec: 0,
      speed: 1,
      volume: defaultVolumeForTrack(track),
      muted: false,
      loop: false,
      transition: "dissolve",
      transitionSec: 0.4,
      motion: pickRandomMotion(i),
    });

    if (track === "VID") {
      vidCursor += dur;
    }
  }

  await saveProject({
    id: project.id,
    tool: "media-studio",
    title: project.name,
    updatedAt: Date.now(),
    data: project,
  });

  return project.id;
}

function formatTimeSrt(sec: number, sep = ","): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(
    s
  ).padStart(2, "0")}${sep}${String(ms).padStart(3, "0")}`;
}

export function exportCaptionsSrt(captions: CaptionBlock[]): string {
  return captions
    .slice()
    .sort((a, b) => a.startSec - b.startSec)
    .map(
      (c, i) =>
        `${i + 1}\n${formatTimeSrt(c.startSec, ",")} --> ${formatTimeSrt(
          c.endSec,
          ","
        )}\n${c.text}\n`
    )
    .join("\n");
}

export function exportCaptionsVtt(captions: CaptionBlock[]): string {
  const body = captions
    .slice()
    .sort((a, b) => a.startSec - b.startSec)
    .map(
      (c) =>
        `${formatTimeSrt(c.startSec, ".")} --> ${formatTimeSrt(
          c.endSec,
          "."
        )}\n${c.text}\n`
    )
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

function parseTimestampToSec(raw: string): number {
  const clean = raw.trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(clean) || 0;
}

export function parseSrtOrVtt(content: string): CaptionBlock[] {
  const normalized = content.replace(/\r\n/g, "\n").replace(/^WEBVTT[^\n]*\n*/i, "");
  const blocks = normalized.split(/\n{2,}/);
  const parsed: CaptionBlock[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx < 0) continue;
    const [startRaw, endRaw] = lines[timeLineIdx].split("-->");
    const startSec = parseTimestampToSec(startRaw);
    const endSec = parseTimestampToSec((endRaw || "").split(/\s+/)[0]);
    const text = lines.slice(timeLineIdx + 1).join(" ").trim();
    if (text && endSec > startSec) {
      parsed.push({
        id: `cap_${crypto.randomUUID()}`,
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        text,
      });
    }
  }
  return parsed;
}
