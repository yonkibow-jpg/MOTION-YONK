export type UsageCategory = "text" | "image" | "tts" | "video";

export interface SessionUsageCounts {
  text: number;
  image: number;
  tts: number;
  video: number;
}

const counts: SessionUsageCounts = {
  text: 0,
  image: 0,
  tts: 0,
  video: 0,
};

const listeners = new Set<(snapshot: SessionUsageCounts) => void>();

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
