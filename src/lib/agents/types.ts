// ============================================================================
// SHARED TYPES — ONE CENTRAL ENGINE FOR ALL 5 MOTIONKU TABS
// ============================================================================

export type AgentTabTool =
  | "story-studio"
  | "narrated-video"
  | "storyboard"
  | "comic"
  | "series";

export type AgentTempo = "lambat" | "sedang" | "cepat";

export interface AgentBibleCharacter {
  id: string;
  name: string;
  face: string;
  hair: string;
  age: string;
  outfit: string;
  signatureColors: string;
  voiceTraits?: string;
}

export interface SharedBibleLocation {
  id: string;
  name: string;
  visualDescription: string;
}

export interface AgentBibleLocation extends SharedBibleLocation {
  lighting: string;
}

/**
 * Satu Buku Karakter + Lokasi Bersama lintas semua tab.
 * HANYA menyimpan ciri tetap karakter & lokasi. Cahaya/pencahayaan disimpan terpisah per proyek.
 */
export interface SharedStoryBible {
  title: string;
  location: string;
  characters: AgentBibleCharacter[];
  locations?: SharedBibleLocation[];
  sourceTool?: AgentTabTool;
  updatedAt: number;
}

/**
 * Buku Cerita aktif milik satu proyek (memuat karakter + lokasi + pencahayaan khusus proyek itu).
 */
export interface AgentStoryBible extends SharedStoryBible {
  lighting: string;
  locations?: AgentBibleLocation[];
}

export interface AgentVoiceDirection {
  emotion: string;
  pace: "lambat" | "normal" | "cepat";
  pauseCue: string;
  pitchHint?: string;
  rateMultiplier?: number;
  pauseSec?: number;
}

export interface AgentCriticReport {
  checkedAt: number;
  passed: boolean;
  repairedOnce: boolean;
  issues: string[];
  repairReasons: string[];
  summary: string;
}

export interface AgentPromptCheckResult {
  passed: boolean;
  warnings: string[];
  checkedItems: number;
}

export interface AgentCostSummary {
  images: number;
  tts: number;
  videos: number;
  textCalls: number;
  totalCalls: number;
  score: number;
  label: string;
}

export interface BuiltPromptBundle {
  imagePrompt: string;
  videoPrompt: string;
  negativePrompt?: string;
  ttsStylePrompt: string;
  consistencyInjected: string[];
  effectiveStyleSentence?: string;
  resolvedLocation?: string;
}

export interface PrimarySceneAction {
  canonical: string;
  acceptedForms: string[];
  isDynamicMotion: boolean;
  dynamicPoseGuidance: string;
  conflictingActions: string[];
  conflictingPhrases: RegExp[];
  backgroundObjectRule: string;
  priority: number;
}

export interface ExpectedCharacterTraitCheck {
  name: string;
  age?: string;
  face?: string;
  hair?: string;
  outfit?: string;
  signatureColors?: string;
}

export interface LiveCriticItemInput {
  label: string;
  scenePrompt: string;
  imagePrompt: string;
  styleSentence: string;
  aspectRatio: string;
  requireNoTextRule?: boolean;
  ttsStylePrompt?: string;
  durationSec?: number;
  narration?: string;
  requireNarration?: boolean;
  expectedCharacterNames?: string[];
  expectedCharacterTraits?: ExpectedCharacterTraitCheck[];
  dialogs?: string[];
  maxDialogWords?: number;
}

export interface PlannedNarratedScene {
  narration: string;
  imagePrompt: string;
  cameraAngle: string;
  cameraMotion: string;
  tempo: AgentTempo;
  transitionNote: string;
  voiceDirection: AgentVoiceDirection;
  estimatedSec: number;
}

export interface NarratedAgentPlanResult {
  title: string;
  bible: AgentStoryBible;
  scenes: PlannedNarratedScene[];
  criticReport: AgentCriticReport;
  costSummary: AgentCostSummary;
}

export interface PlannedStoryboardFrame {
  prompt: string;
  engineeredPrompt?: string;
  engineeredForScenePrompt?: string;
  finalPrompt?: string;
  narration?: string;
  location?: string;
  cameraAngle: string;
  cameraMotion: string;
  tempo: AgentTempo;
  continuityNote: string;
  voiceDirection: AgentVoiceDirection;
  durationSec: number;
}

export interface StoryboardAgentPlanResult {
  title: string;
  detailedStory?: string;
  bible: AgentStoryBible;
  frames: PlannedStoryboardFrame[];
  criticReport: AgentCriticReport;
  costSummary: AgentCostSummary;
  textCallsUsed: number;
}

export interface PlannedComicPanel {
  imagePrompt: string;
  cameraAngle: string;
  tempo: AgentTempo;
  poseAndExpression: string;
  dialogs: Array<{ speaker: string; text: string; type: "speech" | "thought" | "narration" }>;
  sfxText: string;
}

export interface PlannedComicPage {
  layoutId: string;
  panels: PlannedComicPanel[];
}

export interface ComicAgentPlanResult {
  title: string;
  bible: AgentStoryBible;
  pages: PlannedComicPage[];
  criticReport: AgentCriticReport;
  costSummary: AgentCostSummary;
}

export interface PlannedSeriesCharacter extends AgentBibleCharacter {
  voiceTraits: string;
  suggestedVoice: string;
}

export interface PlannedSeriesShot {
  sceneTitle: string;
  locationName: string;
  visualDescription: string;
  cameraAngle: string;
  cameraMotion: string;
  tempo: AgentTempo;
  transitionNote: string;
  voiceDirection: AgentVoiceDirection;
  speaker: string;
  dialogue: string;
  durationSec: number;
}

export interface PlannedSeriesEpisode {
  title: string;
  summary: string;
  shots: PlannedSeriesShot[];
}

export interface SeriesAgentPlanResult {
  title: string;
  bible: AgentStoryBible;
  characters: PlannedSeriesCharacter[];
  locations: AgentBibleLocation[];
  episodes: PlannedSeriesEpisode[];
  criticReport: AgentCriticReport;
  costSummary: AgentCostSummary;
}
