import assert from "node:assert/strict";
import {
  PromptEngineerAgent,
  validateSceneFidelity,
  type AgentStoryBible,
} from "../src/lib/agents";
import { AiApiError } from "../src/lib/ai";

// ---------------------------------------------------------------------------
// Offline stubs (no real network, no real storage, no real API key)
// ---------------------------------------------------------------------------

const memoryLocalStorage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => memoryLocalStorage.get(key) ?? null,
    setItem: (key: string, value: string) => memoryLocalStorage.set(key, String(value)),
    removeItem: (key: string) => memoryLocalStorage.delete(key),
    clear: () => memoryLocalStorage.clear(),
    key: (i: number) => Array.from(memoryLocalStorage.keys())[i] ?? null,
    get length() {
      return memoryLocalStorage.size;
    },
  },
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
  } = { result: undefined, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => {
    req.result = getResult();
    req.onsuccess?.({} as Event);
  });
  return req;
}

const storeNames = new Set<string>(["settings", "projects", "assets", "library"]);
const fakeDb = {
  objectStoreNames: { contains: (name: string) => storeNames.has(name) },
  createObjectStore: (name: string) => {
    storeNames.add(name);
    return { createIndex: () => {} };
  },
  close: () => {},
  onversionchange: null,
  onclose: null,
  transaction: () => {
    const tx = {
      oncomplete: null as (() => void) | null,
      onerror: null,
      onabort: null,
      error: null,
      objectStore: (storeName: string) => ({
        get: (key: string) =>
          makeAsyncRequest(() => (storeName === "settings" ? memorySettings.get(key) : undefined)),
        getAllKeys: () =>
          makeAsyncRequest(() => (storeName === "settings" ? Array.from(memorySettings.keys()) : [])),
        put: (val: { key: string; value: string }) =>
          makeAsyncRequest(() => {
            if (storeName === "settings" && val?.key) memorySettings.set(val.key, val);
            return val?.key;
          }),
        delete: (key: string) =>
          makeAsyncRequest(() => {
            if (storeName === "settings") memorySettings.delete(key);
            return undefined;
          }),
      }),
    };
    queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.()));
    return tx;
  },
};

Object.defineProperty(globalThis, "indexedDB", {
  value: {
    open: () => {
      const req: {
        result: typeof fakeDb;
        error: unknown;
        transaction: null;
        onupgradeneeded: null;
        onblocked: null;
        onsuccess: (() => void) | null;
        onerror: null;
      } = {
        result: fakeDb,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onblocked: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  },
  configurable: true,
  writable: true,
});

type FetchHandler = (body: Record<string, unknown>, callIndex: number) => Record<string, unknown>;
let activeHandler: FetchHandler = () => {
  throw new Error("No fetch handler configured");
};
let callIndex = 0;

globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
  const body =
    typeof init?.body === "string" && init.body.trim()
      ? (JSON.parse(init.body) as Record<string, unknown>)
      : {};
  const parsed = activeHandler(body, callIndex++);
  return new Response(
    JSON.stringify({
      text: JSON.stringify(parsed),
      parsed,
      modelUsed: typeof body.model === "string" ? body.model : "stub-model",
      provider: "deepinfra",
      agentId: body.agentId,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}) as typeof fetch;

const TEST_BIBLE: AgentStoryBible = {
  title: "Petualangan Mochi",
  location: "Rumah kayu hangat",
  lighting: "Cahaya matahari pagi lembut",
  characters: [
    {
      id: "char-mochi",
      name: "Mochi",
      face: "Wajah kucing oren bermata bulat",
      hair: "Bulu oren pendek halus",
      age: "Kucing muda",
      outfit: "Kalung merah kecil",
      signatureColors: "oren, putih",
    },
  ],
  updatedAt: 0,
};

function baseComposeParams(overrides?: Partial<Parameters<typeof PromptEngineerAgent.composeDetailedImagePrompt>[0]>) {
  return {
    frameIndex: 1,
    totalFrames: 3,
    scenePrompt: "Mochi berjalan pelan melintasi koridor dapur menuju mangkuk putih",
    narration: "Mochi melangkah mencari sarapan.",
    location: "Koridor dapur",
    lighting: "Cahaya matahari pagi lembut",
    cameraAngle: "Medium tracking shot",
    tempo: "sedang" as const,
    styleName: "Cinematic Realism",
    styleSentence: "Cinematic realism movie frame, no text or watermarks",
    presetName: "Film",
    presetDescription: "Classic narrative cinema shot progression",
    presetRule: "Vary camera angles naturally.",
    aspectRatio: "16:9",
    bible: TEST_BIBLE,
    relevantCharacterNames: ["Mochi"],
    otherFrameScenes: ["Mochi mengibaskan ekor di dekat sepeda tua di teras"],
    language: "Indonesian",
    allowPhotorealistic: true,
    ...overrides,
  };
}

async function runWithCapturedWarn<T>(fn: () => Promise<T>): Promise<{ result?: T; error?: unknown; warns: string[] }> {
  const warns: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warns.push(args.map((a) => String(a)).join(" "));
  };
  try {
    const result = await fn();
    return { result, warns };
  } catch (error) {
    return { error, warns };
  } finally {
    console.warn = origWarn;
  }
}

async function main() {
  const layoutWords = [
    "kanan",
    "kiri",
    "depan",
    "belakang",
    "atas",
    "bawah",
    "tengah",
    "dalam",
    "luar",
    "sudut",
    "samping",
    "dekat",
    "jauh",
    "bingkai",
    "kamera",
  ];

  // 1. All 15 layout words must NOT trigger false bleed rejections
  for (const word of layoutWords) {
    const res = validateSceneFidelity({
      generatedPrompt: `Mochi berjalan pelan melintasi koridor dapur menuju mangkuk putih dengan tubuh berada di sisi ${word} gambar di bawah cahaya matahari pagi lembut.`,
      scenePrompt: "Mochi berjalan pelan melintasi koridor dapur menuju mangkuk putih",
      narration: "Mochi berjalan mencari sarapan.",
      location: "Koridor dapur",
      bible: TEST_BIBLE,
      otherFrameScenes: [`Mochi tidur nyenyak di area ${word} ruangan lain`],
    });
    assert.equal(res.ok, true, `Layout word "${word}" falsely failed validateSceneFidelity: ${res.reason}`);
    assert.equal(
      res.bleedWordsFound.length,
      0,
      `Layout word "${word}" was falsely reported as bleed: ${res.bleedWordsFound.join(", ")}`
    );
  }

  // Sanity check: a real non-generic prop from another frame is still detected as bleed
  const realBleedCheck = validateSceneFidelity({
    generatedPrompt:
      "Mochi berjalan pelan melintasi koridor dapur menuju mangkuk putih sementara sepeda tua terlihat di latar di bawah cahaya pagi lembut.",
    scenePrompt: "Mochi berjalan pelan melintasi koridor dapur menuju mangkuk putih",
    location: "Koridor dapur",
    bible: TEST_BIBLE,
    otherFrameScenes: ["Mochi mengibaskan ekor di dekat sepeda tua di teras"],
  });
  assert.equal(realBleedCheck.ok, false);
  assert.ok(realBleedCheck.bleedWordsFound.includes("sepeda"));

  // 2. Bleed-only failure on 12+ word response: skips strict retry (1 LLM call), keeps prompt, logs console.warn
  callIndex = 0;
  const bleedOnlyPrompt =
    "Mochi berjalan pelan melintasi koridor dapur menuju mangkuk putih dengan bulu oren pendek halus dan kalung merah kecil sementara sepeda terlihat sangat kecil di halaman luar.";
  activeHandler = () => ({ imagePrompt: bleedOnlyPrompt });

  const bleedRun = await runWithCapturedWarn(() =>
    PromptEngineerAgent.composeDetailedImagePrompt(baseComposeParams())
  );
  assert.equal(bleedRun.error, undefined, `Bleed-only failure must not throw, got: ${String(bleedRun.error)}`);
  assert.ok(bleedRun.result, "Expected composeDetailedImagePrompt result");
  assert.equal(bleedRun.result.callsUsed, 1, "Expected exactly 1 LLM call (no strict retry for bleed-only)");
  assert.equal(callIndex, 1, "Expected fetch to be called exactly once for bleed-only");
  assert.equal(bleedRun.result.imagePrompt, bleedOnlyPrompt, "Expected prompt to be preserved");
  assert.ok(
    bleedRun.warns.some((w) => w.includes("sepeda")),
    `Expected console.warn mentioning bleed word "sepeda", got: ${JSON.stringify(bleedRun.warns)}`
  );

  // 3a. Wrong first verb (fails firstVerbOk), even with bleed word present -> MUST throw
  callIndex = 0;
  activeHandler = () => ({
    imagePrompt:
      "Koridor dapur yang hangat dipenuhi sinar pagi lembut memperlihatkan Mochi berjalan pelan menuju mangkuk putih dan sebuah sepeda di halaman.",
  });
  const badVerbRun = await runWithCapturedWarn(() =>
    PromptEngineerAgent.composeDetailedImagePrompt(baseComposeParams())
  );
  assert.ok(badVerbRun.error instanceof AiApiError, "Wrong first verb must throw AiApiError");
  const badVerbErr = badVerbRun.error as AiApiError;
  assert.equal(badVerbErr.code, "PROMPT_ENGINEER_SCENE_DRIFT");

  // 3b. Conflicting action (frame berjalan, prompt mentions duduk), even with bleed word present -> MUST throw
  callIndex = 0;
  activeHandler = () => ({
    imagePrompt:
      "Mochi berjalan pelan melintasi koridor dapur menuju mangkuk putih lalu duduk santai di dekat sepeda dengan cahaya pagi lembut.",
  });
  const conflictRun = await runWithCapturedWarn(() =>
    PromptEngineerAgent.composeDetailedImagePrompt(baseComposeParams())
  );
  assert.ok(conflictRun.error instanceof AiApiError, "Conflicting action must throw AiApiError");
  const conflictErr = conflictRun.error as AiApiError;
  assert.equal(conflictErr.code, "PROMPT_ENGINEER_SCENE_DRIFT");

  // 3c. Missing distinctive keywords (missingSceneMatch) with firstVerbOk true and no conflicting action -> MUST throw
  callIndex = 0;
  activeHandler = () => ({
    imagePrompt:
      "Mochi berjalan santai di bawah langit cerah dengan bulu oren pendek halus dan kalung merah kecil menatap dedaunan hijau segar.",
  });
  const missingMatchRun = await runWithCapturedWarn(() =>
    PromptEngineerAgent.composeDetailedImagePrompt(baseComposeParams())
  );
  assert.ok(missingMatchRun.error instanceof AiApiError, "Missing distinctive keywords must throw AiApiError");
  const missingMatchErr = missingMatchRun.error as AiApiError;
  assert.equal(missingMatchErr.code, "PROMPT_ENGINEER_SCENE_DRIFT");

  console.log("BLEED_WORDS_TESTS_PASSED");
  console.log(`  layoutWordsChecked = ${layoutWords.length}`);
  console.log(`  bleedOnly.callsUsed = ${bleedRun.result.callsUsed}`);
  console.log(`  bleedOnly.warnCount = ${bleedRun.warns.length}`);
  console.log(`  bleedOnly.warn = ${JSON.stringify(bleedRun.warns[0])}`);
  console.log(`  badVerb.code = ${badVerbErr.code}`);
  console.log(`  conflictAction.code = ${conflictErr.code}`);
  console.log(`  missingKeywords.code = ${missingMatchErr.code}`);
}

main().catch((err) => {
  console.error("BLEED_WORDS_TESTS_FAILED:", err);
  process.exit(1);
});
