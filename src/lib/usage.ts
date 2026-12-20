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

const USAGE_KEY_PREFIX = "motionku_usage_";

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getTodayUsageStorageKey(): string {
  return `${USAGE_KEY_PREFIX}${getTodayDateString()}`;
}

function emptyCounts(): SessionUsageCounts {
  return {
    text: 0,
    image: 0,
    tts: 0,
    transcribe: 0,
    video: 0,
  };
}

function sanitizeCount(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

function normalizeCounts(raw: unknown): SessionUsageCounts {
  if (!raw || typeof raw !== "object") return emptyCounts();
  const obj = raw as Partial<Record<UsageCategory, unknown>>;
  return {
    text: sanitizeCount(obj.text),
    image: sanitizeCount(obj.image),
    tts: sanitizeCount(obj.tts),
    transcribe: sanitizeCount(obj.transcribe),
    video: sanitizeCount(obj.video),
  };
}

function readUsageFromStorage(key: string): SessionUsageCounts {
  if (typeof window === "undefined") return emptyCounts();
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return emptyCounts();
    return normalizeCounts(JSON.parse(raw));
  } catch {
    return emptyCounts();
  }
}

function writeUsageToStorage(key: string, value: SessionUsageCounts) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Abaikan kuota/mode privat browser
  }
}

let activeDateKey = getTodayUsageStorageKey();
let counts: SessionUsageCounts = readUsageFromStorage(activeDateKey);

const listeners = new Set<(snapshot: SessionUsageCounts) => void>();

function syncDateRollover() {
  const todayKey = getTodayUsageStorageKey();
  if (todayKey !== activeDateKey) {
    activeDateKey = todayKey;
    counts = readUsageFromStorage(activeDateKey);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    const todayKey = getTodayUsageStorageKey();
    if (e.key === todayKey || e.key === null) {
      activeDateKey = todayKey;
      counts = readUsageFromStorage(todayKey);
      const snapshot = { ...counts };
      for (const listener of listeners) {
        listener(snapshot);
      }
    }
  });
}

const TENTHS_WEIGHTS: Record<UsageCategory, number> = {
  image: 10,
  tts: 10,
  text: 2,
  transcribe: 5,
  video: 150,
};

export function calculateCostScore(breakdown: Partial<Record<UsageCategory, number>>): number {
  const totalTenths =
    sanitizeCount(breakdown.image) * TENTHS_WEIGHTS.image +
    sanitizeCount(breakdown.tts) * TENTHS_WEIGHTS.tts +
    sanitizeCount(breakdown.text) * TENTHS_WEIGHTS.text +
    sanitizeCount(breakdown.transcribe) * TENTHS_WEIGHTS.transcribe +
    sanitizeCount(breakdown.video) * TENTHS_WEIGHTS.video;
  return totalTenths / 10;
}

export function formatCostScore(score: number): string {
  const rounded = Math.round(score * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(".", ",");
}

export function getTotalSessionCalls(snapshot?: SessionUsageCounts): number {
  const s = snapshot ?? getSessionUsage();
  return (
    sanitizeCount(s.text) +
    sanitizeCount(s.image) +
    sanitizeCount(s.tts) +
    sanitizeCount(s.transcribe) +
    sanitizeCount(s.video)
  );
}

export function getSessionCostScore(snapshot?: SessionUsageCounts): number {
  return calculateCostScore(snapshot ?? getSessionUsage());
}

export function incrementSessionUsage(category: UsageCategory, amount = 1) {
  syncDateRollover();
  const safeAmount = sanitizeCount(amount);
  if (safeAmount <= 0) return;
  counts[category] += safeAmount;
  writeUsageToStorage(activeDateKey, counts);
  const snapshot = { ...counts };
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function getSessionUsage(): SessionUsageCounts {
  syncDateRollover();
  return { ...counts };
}

export function resetSessionUsage() {
  activeDateKey = getTodayUsageStorageKey();
  counts = emptyCounts();
  writeUsageToStorage(activeDateKey, counts);
  const snapshot = { ...counts };
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function subscribeSessionUsage(
  listener: (snapshot: SessionUsageCounts) => void
): () => void {
  syncDateRollover();
  listeners.add(listener);
  listener({ ...counts });
  return () => {
    listeners.delete(listener);
  };
}
