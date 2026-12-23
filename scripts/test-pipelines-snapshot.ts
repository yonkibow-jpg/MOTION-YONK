import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  runNarratedAgentsPlan,
  runStoryboardAgentsPlan,
  runComicAgentsPlan,
  runSeriesAgentsPlan,
  type SharedStoryBible,
} from "../src/lib/agents";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SNAPSHOT_PATH = path.join(__dirname, "pipelines-snapshot.json");

// ---------------------------------------------------------------------------
// Offline stubs (no real network, no real storage, no real API key)
// ---------------------------------------------------------------------------

const memoryLocalStorage = new Map<string, string>();
const localStorageStub = {
  getItem: (key: string) => memoryLocalStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memoryLocalStorage.set(key, String(value));
  },
  removeItem: (key: string) => {
    memoryLocalStorage.delete(key);
  },
  clear: () => {
    memoryLocalStorage.clear();
  },
  key: (index: number) => Array.from(memoryLocalStorage.keys())[index] ?? null,
  get length() {
    return memoryLocalStorage.size;
  },
};
Object.defineProperty(globalThis, "localStorage", {
  value: localStorageStub,
  configurable: true,
  writable: true,
});

const memorySettings = new Map<string, { key: string; value: string }>([
  ["deepinfraApiKey", { key: "deepinfraApiKey", value: "stub-offline-test-key" }],
]);

function makeAsyncRequest<T>(getResult: () => T) {
  const req: {
    result: T | undefined;
    error: unknown;
    onsuccess: ((ev: Event) => void) | null;
    onerror: ((ev: Event) => void) | null;
  } = {
    result: undefined,
    error: null,
    onsuccess: null,
    onerror: null,
  };
  queueMicrotask(() => {
    req.result = getResult();
    req.onsuccess?.({} as Event);
  });
  return req;
}

function createFakeIndexedDb() {
  const storeNames = new Set<string>(["settings", "projects", "assets", "library"]);
  const fakeDb = {
    objectStoreNames: {
      contains: (name: string) => storeNames.has(name),
    },
    createObjectStore: (name: string) => {
      storeNames.add(name);
      return { createIndex: () => {} };
    },
    close: () => {},
    onversionchange: null as (() => void) | null,
    onclose: null as (() => void) | null,
    transaction: (_name: string, _mode?: string) => {
      const tx = {
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        error: null,
        objectStore: (storeName: string) => ({
          get: (key: string) =>
            makeAsyncRequest(() => (storeName === "settings" ? memorySettings.get(key) : undefined)),
          getAllKeys: () =>
            makeAsyncRequest(() =>
              storeName === "settings" ? Array.from(memorySettings.keys()) : []
            ),
          put: (val: { key: string; value: string }) =>
            makeAsyncRequest(() => {
              if (storeName === "settings" && val && typeof val.key === "string") {
                memorySettings.set(val.key, val);
              }
              return val?.key;
            }),
          delete: (key: string) =>
            makeAsyncRequest(() => {
              if (storeName === "settings") memorySettings.delete(key);
              return undefined;
            }),
        }),
      };
      queueMicrotask(() => {
        queueMicrotask(() => {
          tx.oncomplete?.();
        });
      });
      return tx;
    },
  };

  return {
    open: () => {
      const req: {
        result: typeof fakeDb;
        error: unknown;
        transaction: null;
        onupgradeneeded: ((ev: { oldVersion: number; newVersion: number }) => void) | null;
        onblocked: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
      } = {
        result: fakeDb,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onblocked: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        req.onsuccess?.();
      });
      return req;
    },
  };
}

Object.defineProperty(globalThis, "indexedDB", {
  value: createFakeIndexedDb(),
  configurable: true,
  writable: true,
});

// ---------------------------------------------------------------------------
// Recording & deterministic fetch stub
// ---------------------------------------------------------------------------

interface RecordedRequest {
  url: string;
  method: string;
  model: string | null;
  agentId: string | null;
  expectJson: boolean | null;
  requiredKeys: string[];
  systemInstruction: string | null;
  prompt: string | null;
}

type FetchHandler = (
  req: RecordedRequest,
  callIndex: number
) =>
  | { kind: "json"; parsed: Record<string, unknown>; status?: number; modelUsed?: string }
  | { kind: "http-error"; status: number; error: string; code: string }
  | { kind: "network-error"; message: string };

let currentRequests: RecordedRequest[] = [];
let currentCallIndex = 0;
let currentFetchHandler: FetchHandler = () => {
  throw new Error("Unexpected fetch call without scenario handler.");
};

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const method = (init?.method || "GET").toUpperCase();
  let parsedBody: Record<string, unknown> = {};
  if (typeof init?.body === "string" && init.body.trim()) {
    parsedBody = JSON.parse(init.body) as Record<string, unknown>;
  }

  const recorded: RecordedRequest = {
    url,
    method,
    model: typeof parsedBody.model === "string" ? parsedBody.model : null,
    agentId: typeof parsedBody.agentId === "string" ? parsedBody.agentId : null,
    expectJson: typeof parsedBody.expectJson === "boolean" ? parsedBody.expectJson : null,
    requiredKeys: Array.isArray(parsedBody.requiredKeys)
      ? parsedBody.requiredKeys.map((k) => String(k))
      : [],
    systemInstruction:
      typeof parsedBody.systemInstruction === "string" ? parsedBody.systemInstruction : null,
    prompt: typeof parsedBody.prompt === "string" ? parsedBody.prompt : null,
  };
  currentRequests.push(recorded);

  const callIdx = currentCallIndex++;
  const action = currentFetchHandler(recorded, callIdx);

  if (action.kind === "network-error") {
    throw new Error(action.message);
  }
  if (action.kind === "http-error") {
    return new Response(
      JSON.stringify({
        error: action.error,
        code: action.code,
        agentId: recorded.agentId,
      }),
      {
        status: action.status,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  const status = action.status ?? 200;
  return new Response(
    JSON.stringify({
      text: JSON.stringify(action.parsed),
      parsed: action.parsed,
      modelUsed: action.modelUsed ?? recorded.model ?? "stub-model",
      provider: "deepinfra",
      agentId: recorded.agentId,
    }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    }
  );
}) as typeof fetch;

// ---------------------------------------------------------------------------
// Normalization & snapshot diff helpers
// ---------------------------------------------------------------------------

const TIMESTAMP_KEYS = new Set(["checkedAt", "updatedAt", "createdAt"]);
const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function normalizeForSnapshot(value: unknown, uuidMap: Map<string, string>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.replace(UUID_REGEX, (match) => {
      const lower = match.toLowerCase();
      let token = uuidMap.get(lower);
      if (!token) {
        token = `<uuid-${uuidMap.size + 1}>`;
        uuidMap.set(lower, token);
      }
      return token;
    });
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForSnapshot(item, uuidMap));
  }
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) {
    const rawVal = obj[key];
    if (TIMESTAMP_KEYS.has(key) && typeof rawVal === "number" && Number.isFinite(rawVal)) {
      out[key] = "<timestamp>";
    } else {
      out[key] = normalizeForSnapshot(rawVal, uuidMap);
    }
  }
  return out;
}

function buildFirstDiff(expected: unknown, actual: unknown, currentPath = "$"): string | null {
  if (Object.is(expected, actual)) return null;
  if (
    typeof expected !== "object" ||
    expected === null ||
    typeof actual !== "object" ||
    actual === null
  ) {
    return `${currentPath}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
  }
  if (Array.isArray(expected) !== Array.isArray(actual)) {
    return `${currentPath}: type mismatch (expected ${Array.isArray(expected) ? "array" : "object"}, got ${Array.isArray(actual) ? "array" : "object"})`;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) {
      return `${currentPath}.length: expected ${expected.length}, got ${actual.length}`;
    }
    for (let i = 0; i < expected.length; i++) {
      const diff = buildFirstDiff(expected[i], actual[i], `${currentPath}[${i}]`);
      if (diff) return diff;
    }
    return null;
  }

  const expRec = expected as Record<string, unknown>;
  const actRec = actual as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(expRec), ...Object.keys(actRec)])).sort();
  for (const key of keys) {
    if (!(key in expRec)) {
      return `${currentPath}.${key}: unexpected key with value ${JSON.stringify(actRec[key])}`;
    }
    if (!(key in actRec)) {
      return `${currentPath}.${key}: missing key (expected ${JSON.stringify(expRec[key])})`;
    }
    const diff = buildFirstDiff(expRec[key], actRec[key], `${currentPath}.${key}`);
    if (diff) return diff;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Scenario runner & fixtures
// ---------------------------------------------------------------------------

interface ScenarioOutput {
  outcome: "success" | "error";
  requestCount: number;
  requests: RecordedRequest[];
  result?: unknown;
  error?: {
    name: string;
    message: string;
    code?: string;
    status?: number;
    agentId?: string;
  };
}

async function runScenario(
  handler: FetchHandler,
  fn: () => Promise<unknown>
): Promise<ScenarioOutput> {
  memoryLocalStorage.clear();
  currentRequests = [];
  currentCallIndex = 0;
  currentFetchHandler = handler;
  const uuidMap = new Map<string, string>();

  try {
    const res = await fn();
    return {
      outcome: "success",
      requestCount: currentRequests.length,
      requests: currentRequests,
      result: normalizeForSnapshot(res, uuidMap),
    };
  } catch (err) {
    const anyErr = err as {
      name?: string;
      message?: string;
      code?: string;
      status?: number;
      agentId?: string;
    };
    return {
      outcome: "error",
      requestCount: currentRequests.length,
      requests: currentRequests,
      error: {
        name: anyErr?.name || "Error",
        message: anyErr?.message || String(err),
        code: anyErr?.code,
        status: anyErr?.status,
        agentId: anyErr?.agentId,
      },
    };
  }
}

const SHARED_MOCHI_BIBLE: SharedStoryBible = {
  title: "Mochi Bangun",
  location: "Rumah kayu hangat",
  characters: [
    {
      id: "ch_mochi",
      name: "Mochi",
      face: "Wajah kucing oren bermata bulat besar",
      hair: "Bulu oren pendek halus dengan bercak putih",
      age: "Kucing muda",
      outfit: "Kalung merah kecil",
      signatureColors: "Oren, putih, coklat muda",
      voiceTraits: "Ceria dan manja",
    },
  ],
  locations: [
    {
      id: "loc_kamar",
      name: "Kamar tidur",
      visualDescription: "Kasur lembut berseprai krem di samping jendela kayu",
    },
    {
      id: "loc_dapur",
      name: "Dapur",
      visualDescription: "Lantai ubin hangat dengan meja kayu dan mangkuk keramik putih",
    },
  ],
  sourceTool: "storyboard",
  updatedAt: 1700000000000,
};

async function computeSnapshot() {
  const scenarios: Record<string, ScenarioOutput> = {};

  // ---- 1. runNarratedAgentsPlan ----
  scenarios.narrated_id_valid = await runScenario(
    () => ({
      kind: "json",
      parsed: {
        title: "Pagi Seru Mochi",
        location: "Rumah kayu hangat",
        lighting: "Cahaya matahari pagi lembut dari jendela",
        characters: [
          {
            name: "Mochi",
            face: "Wajah kucing oren bermata bulat",
            hair: "Bulu oren pendek halus putih",
            age: "Kucing muda",
            outfit: "Kalung merah kecil",
            signatureColors: "Oren, putih",
          },
        ],
        scenes: [
          {
            narration: "Matahari pagi masuk perlahan dan Mochi mulai menguap lebar di kasur.",
            imagePrompt: "Mochi menguap lebar di atas kasur lembut di kamar tidur pagi hari",
            cameraAngle: "Wide establishing shot",
            cameraMotion: "Slow push-in",
            tempo: "lambat",
            transitionNote: "",
            voiceEmotion: "hangat lembut",
            voicePace: "lambat",
            voicePauseCue: "jeda 0.5 detik",
            estimatedSec: 5,
          },
          {
            narration: "Mochi berjalan pelan ke dapur mencari sarapan ikan segar favoritnya.",
            imagePrompt: "Mochi berjalan melangkah pelan di lantai ubin dapur menuju mangkuk keramik putih",
            cameraAngle: "Medium close-up",
            cameraMotion: "Gentle tracking",
            tempo: "sedang",
            transitionNote: "Pindah lokasi ke dapur",
            voiceEmotion: "penasaran ceria",
            voicePace: "normal",
            voicePauseCue: "jeda 0.3 detik",
            estimatedSec: 5,
          },
        ],
      },
    }),
    () =>
      runNarratedAgentsPlan({
        mode: "topic",
        topicOrScript: "Kucing oren bernama Mochi bangun tidur pagi hari lalu berjalan ke dapur mencari sarapan.",
        narrationStyle: "Storytelling Hangat",
        narrationToneHint: "Ramah, akrab, dan ringan",
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, 35mm film grain, natural textures, no text or watermarks",
        durationSec: 20,
        suggestedScenes: 2,
        orientation: "9:16",
        language: "Indonesian",
        visualDirection: "Hangat pagi hari alami",
      })
  );

  scenarios.narrated_en_stickman_repair_valid = await runScenario(
    (_req, callIndex) => {
      // First call returns empty scenes to exercise Kritikus 1x retry path.
      if (callIndex === 0) {
        return {
          kind: "json",
          parsed: {
            title: "Stickman Morning",
            location: "City park",
            lighting: "Bright clear daylight",
            characters: [],
            scenes: [],
          },
        };
      }
      return {
        kind: "json",
        parsed: {
          title: "Stickman Morning Sprint",
          location: "City park",
          lighting: "Bright clear daylight",
          characters: [
            {
              name: "Budi",
              face: "Simple smiling line face",
              hair: "None",
              age: "Teen",
              outfit: "Black stickman figure with red scarf",
              signatureColors: "Black, red",
            },
          ],
          scenes: [
            {
              narration: "Budi grabs his red scarf and sprints across the sunny park path.",
              imagePrompt: "Budi stickman running happily across a flat 2D park path in daylight",
              cameraAngle: "Wide establishing shot",
              cameraMotion: "Quick tracking",
              tempo: "cepat",
              transitionNote: "",
              voiceEmotion: "energetic bright",
              voicePace: "cepat",
              voicePauseCue: "0.2s pause",
              estimatedSec: 4,
            },
          ],
        },
      };
    },
    () =>
      runNarratedAgentsPlan({
        mode: "script",
        topicOrScript: "Budi stickman runs through the park with a red scarf every bright morning.",
        narrationStyle: "Energetic Explainer",
        narrationToneHint: "Upbeat and crisp",
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, 35mm film grain, photorealistic, no text or watermarks",
        durationSec: 10,
        suggestedScenes: 1,
        orientation: "16:9",
        language: "English",
        sharedBible: SHARED_MOCHI_BIBLE,
      })
  );

  scenarios.narrated_fetch_fail = await runScenario(
    () => ({ kind: "network-error", message: "Stubbed network failure for narrated" }),
    () =>
      runNarratedAgentsPlan({
        mode: "topic",
        topicOrScript: "Petualangan singkat pagi hari di desa pegunungan berkabut.",
        narrationStyle: "Dokumenter Santai",
        narrationToneHint: "Tenang dan reflektif",
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, no text or watermarks",
        durationSec: 15,
        suggestedScenes: 2,
        orientation: "16:9",
        language: "Indonesian",
      })
  );

  // ---- 2. runStoryboardAgentsPlan ----
  scenarios.storyboard_auto_id_valid = await runScenario(
    (req, callIndex) => {
      if (req.agentId === "prompt_engineer") {
        const frameMatch = (req.prompt || "").match(/Frame\s+(\d+)\s+dari\s+\d+/i);
        const frameNum = frameMatch ? Number(frameMatch[1]) : 1;
        if (frameNum === 1) {
          return {
            kind: "json",
            parsed: {
              imagePrompt:
                "Mochi menguap lebar dengan mulut terbuka santai dan mata setengah terpejam mengantuk di atas kasur krem lembut di samping jendela kayu kamar tidur pagi hari, bulu oren pendek halus putih dan kalung merah kecil terlihat jelas diterpa cahaya matahari pagi lembut.",
            },
          };
        }
        if (frameNum === 2) {
          return {
            kind: "json",
            parsed: {
              imagePrompt:
                "Mochi berjalan melangkah pelan dengan empat kaki di lantai ubin dapur, satu kaki depan terangkat di tengah langkah dan tubuh kucing oren bergerak maju aktif dengan bulu oren pendek halus putih dan kalung merah kecil, sementara mangkuk keramik putih kosong terlihat di latar dapur.",
            },
          };
        }
        return {
          kind: "json",
          parsed: {
            imagePrompt:
              "Mochi melompat senang ke udara dengan tubuh kucing oren terangkat penuh semangat berbulu oren pendek halus putih dan kalung merah kecil di dapur saat Rina berambut hitam sebahu mengenakan sweter krem tersenyum membawa sepiring ikan segar di bawah cahaya matahari pagi lembut.",
          },
        };
      }
      if (callIndex === 0) {
        return {
          kind: "json",
          parsed: {
            title: "Mochi Bangun",
            detailedStory:
              "Pagi cerah menyinari rumah kayu hangat. Mochi si kucing oren muda menguap lebar di atas kasur krem, lalu berjalan pelan ke dapur menuju mangkuk keramik putih, hingga akhirnya melompat gembira saat Rina membawa ikan segar.",
            detailedScenes: [
              "Mochi menguap lebar saat baru bangun tidur di kasur krem di samping jendela kayu pagi hari.",
              "Mochi berjalan dengan empat kaki melangkah pelan di lantai ubin dapur menuju mangkuk keramik putih kosong.",
              "Mochi melompat senang ke udara saat Rina datang membawa sepiring ikan segar di dapur.",
            ],
          },
        };
      }
      return {
        kind: "json",
        parsed: {
          title: "Mochi Bangun",
          location: "Rumah kayu hangat",
          lighting: "Cahaya matahari pagi lembut dari jendela",
          characters: [
            {
              name: "Mochi",
              face: "Wajah kucing oren bermata bulat",
              hair: "Bulu oren pendek halus putih",
              age: "Kucing muda",
              outfit: "Kalung merah kecil",
              signatureColors: "Oren, putih, coklat muda",
            },
            {
              name: "Rina",
              face: "Wajah ramah tersenyum",
              hair: "Rambut hitam sebahu",
              age: "Dewasa muda",
              outfit: "Sweter krem santai",
              signatureColors: "Krem, hitam",
            },
          ],
          frames: [
            {
              prompt: "Mochi menguap lebar saat baru bangun tidur di kasur krem kamar tidur pagi hari.",
              narration: "Matahari pagi membangunkan Mochi dari tidur nyenyaknya.",
              location: "Kamar tidur",
              cameraAngle: "Wide establishing shot",
              cameraMotion: "Slow push-in",
              tempo: "lambat",
              continuityNote: "",
              voiceEmotion: "hangat tenang",
              voicePace: "lambat",
              voicePauseCue: "jeda 0.5 detik",
              durationSec: 5,
            },
            {
              prompt: "Mochi berjalan dengan empat kaki melangkah pelan di lantai ubin dapur menuju mangkuk keramik putih.",
              narration: "Perut keroncongan membuat Mochi langsung melangkah ke dapur.",
              location: "Dapur",
              cameraAngle: "Medium close-up",
              cameraMotion: "Gentle tracking",
              tempo: "sedang",
              continuityNote: "Pindah lokasi ke dapur",
              voiceEmotion: "penasaran hangat",
              voicePace: "normal",
              voicePauseCue: "jeda 0.3 detik",
              durationSec: 5,
            },
            {
              prompt: "Mochi melompat senang ke udara saat Rina datang membawa sepiring ikan segar.",
              narration: "Wah, ikan segar akhirnya tiba untuk sarapan Mochi!",
              location: "Dapur",
              cameraAngle: "Low-angle medium shot",
              cameraMotion: "Quick tilt up",
              tempo: "cepat",
              continuityNote: "",
              voiceEmotion: "ceria antusias",
              voicePace: "cepat",
              voicePauseCue: "jeda 0.2 detik",
              durationSec: 5,
            },
          ],
        },
      };
    },
    () =>
      runStoryboardAgentsPlan({
        tab: "auto",
        storyDescription:
          "Kucing oren muda bernama Mochi baru bangun tidur di kasur krem kamar tidur, menguap lebar terkena sinar pagi. Ia lalu berjalan pelan ke dapur menghampiri mangkuk keramik putih kosong. Tak lama, pemiliknya Rina datang membawa sepiring ikan segar dan Mochi melompat gembira.",
        manualScenes: [],
        frameCount: 3,
        defaultDurationSec: 5,
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, 35mm film grain, natural textures, no text or watermarks",
        presetName: "Film",
        presetDescription: "Classic narrative cinema shot progression",
        presetRule: "Establish geography with wide/medium shots, move closer for emotion.",
        format: "16:9",
        language: "Indonesian",
        visualDirection: "Hangat pagi hari",
      })
  );

  scenarios.storyboard_manual_en_anime_valid = await runScenario(
    (req, callIndex) => {
      if (req.agentId === "prompt_engineer") {
        const frameMatch = (req.prompt || "").match(/Frame\s+(\d+)\s+dari\s+\d+/i);
        const frameNum = frameMatch ? Number(frameMatch[1]) : 1;
        if (frameNum === 1) {
          return {
            kind: "json",
            parsed: {
              imagePrompt:
                "Mochi watches raindrops fall outside the wooden window sill in 2D anime illustration style, young orange cat with short soft orange fur with white patches, big round eyes, and small red collar illuminated by soft overcast daylight.",
            },
          };
        }
        return {
          kind: "json",
          parsed: {
            imagePrompt:
              "Mochi stretches both front paws forward across the warm wooden floor of the cozy living room in 2D anime illustration style, orange cat with short soft orange fur with white patches, big round eyes, and small red collar under soft overcast daylight.",
          },
        };
      }
      if (callIndex === 0) {
        return {
          kind: "json",
          parsed: {
            title: "Mochi Rainy Window",
            detailedStory:
              "Mochi the young orange cat watches rain droplets from the wooden window sill, then stretches happily inside the cozy room.",
            detailedScenes: [
              "Mochi watches raindrops fall outside by the wooden window.",
              "Mochi stretches both front paws forward on the warm wooden floor.",
            ],
          },
        };
      }
      return {
        kind: "json",
        parsed: {
          title: "Mochi Rainy Window",
          location: "Cozy wooden house",
          lighting: "Soft overcast daylight through window",
          characters: [
            {
              name: "Mochi",
              face: "Cute orange cat face with big round eyes",
              hair: "Short soft orange fur with white patches",
              age: "Young cat",
              outfit: "Small red collar",
              signatureColors: "Orange, white, light brown",
            },
          ],
          frames: [
            {
              prompt: "Mochi watches raindrops fall outside by the wooden window.",
              narration: "Rain taps gently against the glass as Mochi watches.",
              location: "Bedroom",
              cameraAngle: "Medium shot",
              cameraMotion: "Static",
              tempo: "lambat",
              continuityNote: "",
              voiceEmotion: "calm gentle",
              voicePace: "lambat",
              voicePauseCue: "0.5s pause",
              durationSec: 6,
            },
            {
              prompt: "Mochi stretches both front paws forward on the warm wooden floor.",
              narration: "A big cozy stretch makes the rainy afternoon feel brighter.",
              location: "Living room",
              cameraAngle: "Close-up shot",
              cameraMotion: "Slow pan",
              tempo: "sedang",
              continuityNote: "Move to living room",
              voiceEmotion: "warm cozy",
              voicePace: "normal",
              voicePauseCue: "0.3s pause",
              durationSec: 5,
            },
          ],
        },
      };
    },
    () =>
      runStoryboardAgentsPlan({
        tab: "manual",
        storyDescription: "A quiet rainy afternoon with Mochi the orange cat indoors.",
        manualScenes: [
          "Mochi watches rain at the window",
          "Mochi stretches on the wooden floor",
        ],
        frameCount: 2,
        defaultDurationSec: 5,
        styleName: "Anime Illustration",
        styleSentence: "2D anime illustration, clean line art, cel shading, no text or watermarks",
        presetName: "Storybook",
        presetDescription: "Gentle illustrated beat pacing",
        presetRule: "Keep each frame clear and expressive.",
        format: "16:9",
        language: "English",
        sharedBible: SHARED_MOCHI_BIBLE,
      })
  );

  scenarios.storyboard_fetch_fail = await runScenario(
    () => ({
      kind: "http-error",
      status: 500,
      error: "Internal stub failure",
      code: "STUB_500",
    }),
    () =>
      runStoryboardAgentsPlan({
        tab: "auto",
        storyDescription: "Kucing oren berlari di taman pagi.",
        manualScenes: [],
        frameCount: 2,
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, no text or watermarks",
        presetName: "Film",
        presetDescription: "Classic progression",
        presetRule: "Vary camera angles.",
        format: "16:9",
        language: "Indonesian",
      })
  );

  // ---- 3. runComicAgentsPlan ----
  scenarios.comic_idea_id_valid = await runScenario(
    () => ({
      kind: "json",
      parsed: {
        title: "Misi Sarapan Mochi",
        location: "Warm wooden kitchen",
        lighting: "Soft morning window light",
        characters: [
          {
            name: "Mochi",
            face: "Orange cat face with wide expressive eyes",
            hair: "Short soft orange and white fur",
            age: "Young cat",
            outfit: "Small red collar",
            signatureColors: "Orange, white",
          },
        ],
        pages: [
          {
            layoutId: "grid-3",
            panels: [
              {
                imagePrompt: "Mochi opening wide eyes on a cream bed in a cozy bedroom, no speech bubbles",
                cameraAngle: "Wide establishing shot",
                tempo: "lambat",
                poseAndExpression: "Wide-eyed waking up expression",
                dialogs: [
                  { speaker: "Mochi", text: "Bau ikan goreng dari dapur!", type: "thought" },
                ],
                sfxText: "SNIFF",
              },
              {
                imagePrompt: "Mochi walking briskly across kitchen tiles toward an empty white bowl",
                cameraAngle: "Medium shot",
                tempo: "sedang",
                poseAndExpression: "Eager stepping pose, ears perked",
                dialogs: [
                  { speaker: "Mochi", text: "Kok mangkukku masih kosong banget ya?", type: "speech" },
                ],
                sfxText: "TAP TAP",
              },
              {
                imagePrompt: "Mochi leaping joyfully toward a plate of grilled fish on a wooden table",
                cameraAngle: "Low-angle medium shot",
                tempo: "cepat",
                poseAndExpression: "High joyful leap, sparkling eyes",
                dialogs: [
                  {
                    speaker: "Mochi",
                    text: "Wah ini dia sarapan ikan segar yang paling kutunggu setiap pagi hari sekali!",
                    type: "speech",
                  },
                ],
                sfxText: "BOING",
              },
            ],
          },
        ],
      },
    }),
    () =>
      runComicAgentsPlan({
        tab: "idea",
        ideaOrScript: "Mochi kucing oren terbangun mencium bau ikan, berjalan ke dapur, lalu melompat senang saat sarapan tiba.",
        pageCount: 1,
        styleName: "Full-Color Manga",
        styleSentence: "Full-color Japanese manga illustration, crisp ink lines, vibrant cel shading, no speech bubbles, no text",
        format: "3:4",
        language: "Indonesian",
        layoutDescriptions: "grid-3 (3 panels), grid-2 (2 panels)",
        layoutCounts: { "grid-3": 3, "grid-2": 2 },
        fallbackLayoutId: "grid-2",
      })
  );

  scenarios.comic_script_auto_webtoon_valid = await runScenario(
    () => ({
      kind: "json",
      parsed: {
        title: "Morning Tea",
        location: "Small cozy cafe",
        lighting: "Warm golden morning light",
        characters: [
          {
            name: "Mochi",
            face: "Orange cat face with curious eyes",
            hair: "Short soft orange and white fur",
            age: "Young cat",
            outfit: "Small red collar",
            signatureColors: "Orange, white, light brown",
          },
        ],
        pages: [
          {
            layoutId: "grid-2",
            panels: [
              {
                imagePrompt: "Mochi peeking over a wooden cafe counter with speech bubbles",
                cameraAngle: "Medium close-up",
                tempo: "sedang",
                poseAndExpression: "Curious ears forward",
                dialogs: [
                  { speaker: "Mochi", text: "Any fresh snacks left?", type: "speech" },
                ],
              },
              {
                imagePrompt: "Mochi happily carrying a tiny cookie parcel outside the cafe door",
                cameraAngle: "Wide shot",
                tempo: "cepat",
                poseAndExpression: "Proud trotting walk",
                dialogs: [
                  { speaker: "Narator", text: "Morning mission accomplished!", type: "narration" },
                ],
              },
            ],
          },
        ],
      },
    }),
    () =>
      runComicAgentsPlan({
        tab: "script",
        ideaOrScript: "Page 1: Mochi peeks over the cafe counter asking for snacks, then trots outside with a parcel.",
        pageCount: 1,
        styleName: "Webtoon",
        styleSentence: "2D webtoon digital illustration, smooth line art, soft cel shading, no text",
        format: "9:16",
        language: "Auto-detect",
        layoutDescriptions: "grid-2 (2 panels)",
        layoutCounts: { "grid-2": 2 },
        fallbackLayoutId: "grid-2",
        sharedBible: SHARED_MOCHI_BIBLE,
      })
  );

  scenarios.comic_fetch_fail = await runScenario(
    () => ({ kind: "network-error", message: "Stubbed network failure for comic" }),
    () =>
      runComicAgentsPlan({
        tab: "idea",
        ideaOrScript: "Komik pendek dua panel tentang hujan di halte bus.",
        pageCount: 1,
        styleName: "Comic Book",
        styleSentence: "2D comic book illustration, bold ink lines, no speech bubbles",
        format: "3:4",
        language: "Indonesian",
        layoutDescriptions: "grid-2 (2 panels)",
        layoutCounts: { "grid-2": 2 },
        fallbackLayoutId: "grid-2",
      })
  );

  // ---- 4. runSeriesAgentsPlan ----
  scenarios.series_id_valid = await runScenario(
    () => ({
      kind: "json",
      parsed: {
        title: "Catatan Pagi Mochi",
        characters: [
          {
            name: "Mochi",
            age: "Kucing muda",
            face: "Wajah kucing oren bermata bulat",
            hair: "Bulu oren pendek halus putih",
            outfit: "Kalung merah kecil",
            signatureColors: "Oren, putih",
            voiceTraits: "Ceria dan manja",
            suggestedVoice: "Puck",
          },
          {
            name: "Rina",
            age: "Dewasa muda",
            face: "Wajah ramah tersenyum",
            hair: "Rambut hitam sebahu",
            outfit: "Sweter krem santai",
            signatureColors: "Krem, hitam",
            voiceTraits: "Lembut dan hangat",
            suggestedVoice: "Kore",
          },
        ],
        locations: [
          {
            name: "Dapur",
            visualDescription: "Dapur rumah kayu dengan lantai ubin hangat dan meja kayu",
            lighting: "Cahaya matahari pagi lembut dari jendela",
          },
        ],
        episodes: [
          {
            episodeNumber: 1,
            title: "Sarapan Pertama",
            synopsis: "Mochi menagih sarapan ikan segar dari Rina di dapur.",
            scenes: [
              {
                sceneTitle: "Pagi di Dapur",
                locationName: "Dapur",
                shots: [
                  {
                    visualDescription: "Mochi berjalan pelan di lantai ubin dapur menghampiri mangkuk keramik putih",
                    cameraAngle: "Wide establishing shot",
                    cameraMotion: "Slow push-in",
                    tempo: "sedang",
                    transitionNote: "",
                    voiceEmotion: "penasaran hangat",
                    voicePace: "normal",
                    voicePauseCue: "jeda 0.3 detik",
                    speaker: "Mochi",
                    dialogue: "Mangkukku masih kosong nih pagi ini.",
                    durationSec: 5,
                  },
                  {
                    visualDescription: "Rina tersenyum ramah membawa piring ikan segar sementara Mochi melompat senang",
                    cameraAngle: "Medium close-up",
                    cameraMotion: "Gentle tilt",
                    tempo: "cepat",
                    transitionNote: "",
                    voiceEmotion: "ceria antusias",
                    voicePace: "cepat",
                    voicePauseCue: "jeda 0.2 detik",
                    speaker: "Rina",
                    dialogue: "Ini ikan segar spesial buat kamu, ayo makan sekarang sebelum dingin ya!",
                    durationSec: 12,
                  },
                ],
              },
            ],
          },
        ],
      },
    }),
    () =>
      runSeriesAgentsPlan({
        scriptText:
          "EPISODE 1: Mochi masuk dapur mencari sarapan. Rina datang membawa ikan segar dan menyapa Mochi.",
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, 35mm film grain, no text or watermarks",
        format: "9:16",
        language: "Indonesian",
        visualDirection: "Hangat pagi hari alami",
        validVoices: ["Kore", "Puck", "Zephyr"],
      })
  );

  scenarios.series_en_3d_valid = await runScenario(
    () => ({
      kind: "json",
      parsed: {
        title: "Mochi 3D Shorts",
        characters: [
          {
            name: "Mochi",
            age: "Young cat",
            face: "Stylized 3D orange cat face with big glossy eyes",
            hair: "Short soft orange and white fur",
            outfit: "Small red collar",
            signatureColors: "Orange, white, light brown",
            voiceTraits: "Playful bright tone",
            suggestedVoice: "InvalidVoiceName",
          },
        ],
        locations: [
          {
            name: "Living Room",
            visualDescription: "Cozy sunlit wooden living room",
            lighting: "Warm afternoon daylight",
          },
        ],
        episodes: [
          {
            episodeNumber: 1,
            title: "The Paper Ball",
            synopsis: "Mochi chases a bouncing paper ball.",
            scenes: [
              {
                sceneTitle: "Chase",
                locationName: "Living Room",
                shots: [
                  {
                    visualDescription: "Mochi 3D animated cat sprinting playfully after a crumpled paper ball",
                    cameraAngle: "Low-angle medium shot",
                    cameraMotion: "Fast tracking",
                    tempo: "cepat",
                    transitionNote: "",
                    voiceEmotion: "playful excited",
                    voicePace: "cepat",
                    voicePauseCue: "0.2s pause",
                    speaker: "Mochi",
                    dialogue: "Gotcha, bouncy paper ball!",
                    durationSec: 4,
                  },
                ],
              },
            ],
          },
        ],
      },
    }),
    () =>
      runSeriesAgentsPlan({
        scriptText: "Mochi the 3D stylized orange cat chases a crumpled paper ball across the sunlit living room.",
        styleName: "Pixar 3D",
        styleSentence: "Stylized 3D animated illustration, smooth matte surfaces, no text or watermarks",
        format: "16:9",
        language: "English",
        validVoices: ["Kore", "Zephyr"],
        sharedBible: SHARED_MOCHI_BIBLE,
      })
  );

  scenarios.series_fetch_fail = await runScenario(
    () => ({
      kind: "http-error",
      status: 500,
      error: "Series stub server error",
      code: "STUB_SERIES_500",
    }),
    () =>
      runSeriesAgentsPlan({
        scriptText: "EPISODE 1: Dua sahabat bertemu di stasiun kereta senja.",
        styleName: "Cinematic Realism",
        styleSentence: "Cinematic realism movie frame, no text or watermarks",
        format: "16:9",
        language: "Indonesian",
        validVoices: ["Kore", "Puck"],
      })
  );

  return { scenarios };
}

async function main() {
  const isUpdate = process.argv.includes("--update");
  const snapshot = await computeSnapshot();
  const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;

  for (const [name, data] of Object.entries(snapshot.scenarios)) {
    const status = data.outcome === "success" ? "SUCCESS" : `ERROR (${data.error?.code || data.error?.name})`;
    console.log(`[SCENARIO] ${name}: ${status} | requests=${data.requestCount}`);
  }

  if (isUpdate) {
    fs.writeFileSync(SNAPSHOT_PATH, serialized, "utf8");
    console.log(`SNAPSHOT_UPDATED: ${path.relative(process.cwd(), SNAPSHOT_PATH)}`);
    return;
  }

  if (!fs.existsSync(SNAPSHOT_PATH)) {
    console.error(`SNAPSHOT_MISSING: ${path.relative(process.cwd(), SNAPSHOT_PATH)}`);
    process.exit(1);
  }

  const expected = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf8")) as unknown;
  const actual = JSON.parse(serialized) as unknown;
  const diff = buildFirstDiff(expected, actual);
  if (diff) {
    console.error(`SNAPSHOT_MISMATCH: ${diff}`);
    process.exit(1);
  }

  console.log(`SNAPSHOT_MATCHED: ${path.relative(process.cwd(), SNAPSHOT_PATH)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
