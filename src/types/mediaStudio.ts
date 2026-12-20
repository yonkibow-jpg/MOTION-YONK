import {
  AspectRatioOption,
  CaptionBlock,
  CaptionStyleId,
  KenBurnsMotion,
  TransitionType,
} from "../lib/assembler";

export type MediaTrackType = "VID" | "VOI" | "SFX" | "MUS";
export type AgentMode = "PLAN" | "RUN";

export interface MediaStudioAsset {
  id: string;
  name: string;
  kind: "image" | "audio" | "video";
  blobAssetId: string; // ID in IndexedDB 'assets' store
  mimeType: string;
  durationSec: number; // default 4s for images, measured for audio/video
  aspectNote?: string;
  createdAt: number;
}

export interface MediaTimelineClip {
  id: string;
  track: MediaTrackType;
  mediaAssetId: string; // references MediaStudioAsset.id
  startSec: number;
  durationSec: number;
  sourceDurationSec: number;
  trimStartSec: number;
  speed: number; // 0.25 .. 4
  volume: number; // 0 .. 2
  muted: boolean;
  loop: boolean;
  transition: TransitionType;
  transitionSec: number;
  motion: KenBurnsMotion;
}

export interface MediaAgentStepCard {
  id: string;
  toolName: string;
  argsSummary: string;
  resultSummary: string;
  ok: boolean;
  stepNumber?: number;
  videoAiCount?: number;
  mediaGenCount?: number;
}

export interface MediaChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  attachedAssetNames?: string[];
  steps?: MediaAgentStepCard[];
  showApproveBanner?: boolean;
  approved?: boolean;
  createdAt: number;
}

export interface MediaStudioVideo {
  id: string;
  name: string;
  mode: AgentMode;
  clips: MediaTimelineClip[];
  captions: CaptionBlock[];
  captionTimingMode?: "official" | "estimated";
  transcriptionLanguage?: string;
  captionStyle: CaptionStyleId;
  defaultTransition: TransitionType;
  chatMessages: MediaChatMessage[];
}

export interface MediaStudioProject {
  id: string;
  name: string;
  aspectRatio: AspectRatioOption;
  activeVideoId: string;
  videos: MediaStudioVideo[];
  mediaAssets: MediaStudioAsset[];
  context: {
    notes: string;
    directorStyleId: string;
  };
  updatedAt: number;
}
