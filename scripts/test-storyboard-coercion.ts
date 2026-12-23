import assert from "node:assert/strict";
import { runStoryboardAgentsPlan } from "../src/lib/agents";
import { toText } from "../src/lib/agents/text";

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

async function main() {
  // 1. Direct unit checks for toText
  assert.equal(toText("  Mochi oren  "), "  Mochi oren  ");
  assert.equal(toText(42), "42");
  assert.equal(toText(true), "true");
  assert.equal(toText(false), "false");
  assert.equal(toText(null), "");
  assert.equal(toText(undefined), "");
  assert.equal(toText(["Oren", "", null, "   ", "putih", undefined, "coklat muda"]), "Oren, putih, coklat muda");
  assert.equal(
    toText({ a: "Mochi berjalan", b: "", c: null, d: ["ke dapur", "pelan"] }),
    "Mochi berjalan, ke dapur, pelan"
  );

  // 2. Scenario A: detailedScenes contains objects, signatureColors is an array
  memoryLocalStorage.clear();
  callIndex = 0;
  activeHandler = (body, idx) => {
    if (body.agentId === "prompt_engineer") {
      const m = String(body.prompt || "").match(/Frame\s+(\d+)\s+dari\s+\d+/i);
      const frameNum = m ? Number(m[1]) : 1;
      if (frameNum === 1) {
        return {
          imagePrompt:
            "Mochi menguap lebar dengan mulut terbuka santai di atas kasur krem kamar tidur pagi hari, bulu oren pendek halus, kalung merah kecil, warna oren putih coklat muda di bawah cahaya matahari pagi lembut.",
        };
      }
      return {
        imagePrompt:
          "Mochi berjalan melangkah pelan dengan empat kaki di lantai ubin dapur, satu kaki depan terangkat di tengah langkah, bulu oren pendek halus, kalung merah kecil, warna oren putih coklat muda, sementara mangkuk putih kosong terlihat di latar dapur.",
      };
    }
    if (idx === 0) {
      return {
        title: ["Mochi", "Bangun"],
        detailedStory: {
          opening: "Pagi cerah di rumah kayu hangat.",
          action: "Mochi menguap lebar di kasur lalu berjalan pelan ke dapur.",
        },
        detailedScenes: [
          {
            subject: "Mochi menguap lebar saat baru bangun tidur",
            setting: "di atas kasur krem kamar tidur pagi hari",
          },
          {
            subject: "Mochi berjalan dengan empat kaki melangkah pelan ke dapur",
            prop: "menuju mangkuk putih kosong di lantai ubin",
          },
        ],
      };
    }
    return {
      title: { main: "Mochi Bangun" },
      location: ["Rumah kayu", "hangat"],
      lighting: { source: "Cahaya matahari pagi lembut dari jendela" },
      characters: [
        {
          name: ["Mochi"],
          face: { expr: "Wajah kucing oren bermata bulat" },
          hair: ["Bulu oren pendek halus"],
          age: 2,
          outfit: ["Kalung merah kecil"],
          signatureColors: ["Oren", "", null, "putih", "coklat muda"],
        },
      ],
      frames: [
        {
          prompt: { scene: "Mochi menguap lebar di atas kasur krem kamar tidur pagi hari" },
          narration: ["Matahari pagi membangunkan Mochi."],
          location: ["Kamar tidur"],
          cameraAngle: "Wide establishing shot",
          cameraMotion: "Slow push-in",
          tempo: "lambat",
          voiceEmotion: "hangat tenang",
          voicePace: "lambat",
          durationSec: 6,
        },
        {
          prompt: "Mochi berjalan.",
          narration: { text: "Mochi melangkah pelan mencari sarapan." },
          location: "Dapur",
          cameraAngle: "Medium close-up",
          cameraMotion: "Gentle tracking",
          tempo: "sedang",
          continuityNote: ["Pindah lokasi ke dapur"],
          voiceEmotion: "penasaran hangat",
          voicePace: "normal",
          voicePauseCue: 0.3,
          durationSec: 7,
        },
      ],
    };
  };

  const resA = await runStoryboardAgentsPlan({
    tab: "auto",
    storyDescription:
      "Kucing oren muda bernama Mochi bangun tidur di kasur krem kamar tidur lalu berjalan pelan ke dapur menuju mangkuk putih kosong.",
    manualScenes: [],
    frameCount: 2,
    defaultDurationSec: 5,
    styleName: "Cinematic Realism",
    styleSentence: "Cinematic realism movie frame, 35mm film grain, no text or watermarks",
    presetName: "Film",
    presetDescription: "Classic narrative cinema shot progression",
    presetRule: "Vary camera angles naturally.",
    format: "16:9",
    language: "Indonesian",
  });

  assert.equal(resA.title, "Mochi Bangun");
  assert.equal(
    resA.detailedStory,
    "Pagi cerah di rumah kayu hangat., Mochi menguap lebar di kasur lalu berjalan pelan ke dapur."
  );
  assert.equal(resA.bible.characters[0].signatureColors, "Oren, putih, coklat muda");
  assert.equal(resA.bible.characters[0].age, "2");
  assert.equal(resA.bible.location, "Rumah kayu, hangat");
  assert.equal(resA.frames.length, 2);
  assert.equal(resA.frames[0].durationSec, 6);
  assert.equal(resA.frames[1].durationSec, 7);
  assert.ok(resA.frames[0].prompt.includes("Mochi menguap lebar"));
  assert.ok(resA.frames[1].prompt.includes("Mochi berjalan"));
  assert.ok(resA.frames[1].prompt.includes("mangkuk putih kosong"));
  assert.equal(resA.frames[1].narration, "Mochi melangkah pelan mencari sarapan");

  // 3. Scenario B: non-array frames triggers Kritikus retry, retry also has array signatureColors
  memoryLocalStorage.clear();
  callIndex = 0;
  activeHandler = (body, idx) => {
    if (body.agentId === "prompt_engineer") {
      return {
        imagePrompt:
          "Mochi berlari cepat di taman hijau pagi hari, bulu oren pendek, warna oren putih, kalung merah kecil di bawah sinar matahari pagi cerah.",
      };
    }
    if (idx === 0) {
      return {
        title: "Mochi di Taman",
        detailedStory: "Mochi berlari ceria di taman hijau.",
        detailedScenes: [{ line: "Mochi berlari cepat di taman hijau pagi hari." }],
      };
    }
    if (idx === 1) {
      // Non-array frames & characters -> must coerce to [] without TypeError, triggering Kritikus retry
      return {
        title: "Mochi di Taman",
        location: "Taman hijau",
        lighting: "Cahaya pagi cerah",
        characters: "bukan-array",
        frames: { invalid: true },
      };
    }
    return {
      title: "Mochi di Taman",
      location: "Taman hijau",
      lighting: "Cahaya pagi cerah",
      characters: [
        {
          name: "Mochi",
          face: "Wajah kucing oren ceria",
          hair: "Bulu oren pendek",
          age: "Kucing muda",
          outfit: "Kalung merah kecil",
          signatureColors: ["Oren", "putih"],
        },
      ],
      frames: [
        {
          prompt: "Mochi berlari cepat di taman hijau pagi hari.",
          narration: "Mochi berlari gembira menyambut pagi.",
          location: "Taman hijau",
          cameraAngle: "Wide establishing shot",
          cameraMotion: "Fast tracking",
          tempo: "cepat",
          continuityNote: "",
          voiceEmotion: "ceria",
          voicePace: "cepat",
          durationSec: 5,
        },
      ],
    };
  };

  const resB = await runStoryboardAgentsPlan({
    tab: "auto",
    storyDescription: "Mochi berlari cepat di taman hijau pagi hari.",
    manualScenes: [],
    frameCount: 1,
    defaultDurationSec: 5,
    styleName: "Cinematic Realism",
    styleSentence: "Cinematic realism movie frame, no text or watermarks",
    presetName: "Film",
    presetDescription: "Dynamic action progression",
    presetRule: "Start wide.",
    format: "16:9",
    language: "Indonesian",
  });

  assert.equal(resB.criticReport.repairedOnce, true);
  assert.equal(resB.bible.characters[0].signatureColors, "Oren, putih");
  assert.equal(resB.frames[0].durationSec, 5);
  assert.ok(resB.frames[0].prompt.includes("Mochi berlari"));

  console.log("STORYBOARD_COERCION_PASSED");
  console.log("  scenarioA.title =", JSON.stringify(resA.title));
  console.log("  scenarioA.detailedStory =", JSON.stringify(resA.detailedStory));
  console.log("  scenarioA.signatureColors =", JSON.stringify(resA.bible.characters[0].signatureColors));
  console.log("  scenarioA.frame0.durationSec =", resA.frames[0].durationSec);
  console.log("  scenarioA.frame0.prompt =", JSON.stringify(resA.frames[0].prompt));
  console.log("  scenarioB.repairedOnce =", resB.criticReport.repairedOnce);
  console.log("  scenarioB.signatureColors =", JSON.stringify(resB.bible.characters[0].signatureColors));
  console.log("  scenarioB.frame0.durationSec =", resB.frames[0].durationSec);
}

main().catch((err) => {
  console.error("STORYBOARD_COERCION_FAILED:", err);
  process.exit(1);
});
