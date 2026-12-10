export type UsageCategory = "text" | "image" | "tts" | "transcribe" | "video";

export const COST_WEIGHTS: Record<UsageCategory, number> = {
  image: 1,
  tts: 1,
  text: 0.2,
  transcribe: 0.5,
  video: 15,
};

export const DEFAULT_SESSION_COST_LIMIT = 150;

export interface SessionUsageCounts {
  text: number;
  image: number;
  tts: number;
  transcribe: number;
  video: number;
}

const counts: SessionUsageCounts = {
  text: 0,
  image: 0,
  tts: 0,
  transcribe: 0,
  video: 0,
};

const listeners = new Set<(snapshot: SessionUsageCounts) => void>();

export function calculateCostScore(breakdown: Partial<Record<UsageCategory, number>>): number {
  const raw =
    (breakdown.image ?? 0) * COST_WEIGHTS.image +
    (breakdown.tts ?? 0) * COST_WEIGHTS.tts +
    (breakdown.text ?? 0) * COST_WEIGHTS.text +
    (breakdown.transcribe ?? 0) * COST_WEIGHTS.transcribe +
    (breakdown.video ?? 0) * COST_WEIGHTS.video;
  return Math.round(raw * 10) / 10;
}

export function formatCostScore(score: number): string {
  const rounded = Math.round(score * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(".", ",");
}

export function getTotalSessionCalls(snapshot: SessionUsageCounts = counts): number {
  return (
    snapshot.text +
    snapshot.image +
    snapshot.tts +
    snapshot.transcribe +
    snapshot.video
  );
}

export function getSessionCostScore(snapshot: SessionUsageCounts = counts): number {
  return calculateCostScore(snapshot);
}

export function incrementSessionUsage(category: UsageCategory, amount = 1) {
  counts[category] += amount;
  const snapshot = { ...counts };
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function getSessionUsage(): SessionUsageCounts {
  return { ...counts };
}

export function resetSessionUsage() {
  counts.text = 0;
  counts.image = 0;
  counts.tts = 0;
  counts.transcribe = 0;
  counts.video = 0;
  const snapshot = { ...counts };
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function subscribeSessionUsage(
  listener: (snapshot: SessionUsageCounts) => void
): () => void {
  listeners.add(listener);
  listener({ ...counts });
  return () => {
    listeners.delete(listener);
  };
}
