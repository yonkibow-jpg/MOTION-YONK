import assert from "node:assert/strict";
import {
  ConsistencyGuardAgent,
  extractPrimarySceneAction,
  PromptEngineerAgent,
  validateSceneFidelity,
  type AgentStoryBible,
} from "../src/lib/agents";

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

interface CapturedRequest {
  prompt: string;
  systemInstruction: string;
}

let capturedRequests: CapturedRequest[] = [];
let stubResponseText = "";

globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
  const body =
    typeof init?.body === "string" && init.body.trim()
      ? (JSON.parse(init.body) as Record<string, unknown>)
      : {};
  capturedRequests.push({
    prompt: String(body.prompt ?? ""),
    systemInstruction: String(body.systemInstruction ?? ""),
  });
  const parsed = { imagePrompt: stubResponseText };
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

const COFFEE_SHOP_BIBLE: AgentStoryBible = {
  title: "Kopi dan Kucing Hitam",
  location: "Warung kopi kayu",
  lighting: "Cahaya pagi hangat",
  characters: [
    {
      id: "char-raka",
      name: "Raka",
      face: "ekspresi prihatin",
      hair: "Rambut hitam pendek rapi",
      age: "25 tahun",
      outfit: "Celemek cokelat tua di atas kaos putih",
      signatureColors: "cokelat tua, putih, hitam",
    },
    {
      id: "char-kopi",
      name: "Kopi",
      face: "Wajah anak kucing bermata bulat kuning",
      hair: "Bulu hitam pendek halus",
      age: "Anak kucing",
      outfit: "Kalung merah kecil",
      signatureColors: "hitam, merah",
    },
  ],
  updatedAt: 0,
};

async function main() {
  const failures: string[] = [];
  const check = async (name: string, fn: () => void | Promise<void>) => {
    try {
      await fn();
      console.log(`PASS: ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failures.push(`${name}: ${msg}`);
      console.error(`FAIL: ${name} -> ${msg}`);
    }
  };

  // --- CASE A: Relative clause 'yang ...' & lead subject order ---
  const frame5Scene =
    "Kucing hitam berkalung merah menutup mata, tidur nyenyak di pangkuan Raka yang berdiri di depan mesin kopi.";

  await check("A1_primary_action_ignores_yang_clause", () => {
    const action = extractPrimarySceneAction(frame5Scene);
    assert.ok(action, "Expected a primary action for frame 5 scene");
    assert.equal(
      action.canonical,
      "tidur",
      `Expected 'tidur' outside 'yang ...', got '${action.canonical}'`
    );
    assert.ok(
      !action.conflictingActions.includes("berdiri"),
      `Expected 'berdiri' (attributed to Raka in 'yang berdiri') NOT to be forbidden, got: ${action.conflictingActions.join(", ")}`
    );
  });

  await check("A2_fallback_when_only_action_in_yang_clause", () => {
    const onlyYang = "Kucing hitam yang berlari kencang di halaman.";
    const action = extractPrimarySceneAction(onlyYang);
    assert.ok(action, "Expected fallback to full text when no action outside 'yang ...'");
    assert.equal(action.canonical, "berlari");
  });

  await check("A3_fidelity_accepts_other_subject_verb_in_scene", () => {
    const prompt =
      "Kopi tidur nyenyak dengan mata tertutup, bulu hitam pendek halus dan kalung merah kecil di pangkuan Raka yang berdiri di depan mesin kopi di bawah cahaya pagi hangat.";
    const res = validateSceneFidelity({
      generatedPrompt: prompt,
      scenePrompt: frame5Scene,
      location: "Warung kopi kayu",
      bible: COFFEE_SHOP_BIBLE,
    });
    assert.equal(
      res.ok,
      true,
      `Expected fidelity OK when 'berdiri' belongs to Raka in scene text, got: ${res.reason}`
    );
  });

  await check("A4_lead_subject_is_first_character_mentioned_in_scene", async () => {
    capturedRequests = [];
    stubResponseText =
      "Kopi tidur nyenyak dengan mata tertutup di pangkuan Raka yang berdiri di depan mesin kopi, bulu hitam pendek halus dan kalung merah kecil di bawah cahaya pagi hangat.";
    await PromptEngineerAgent.composeDetailedImagePrompt({
      frameIndex: 4,
      totalFrames: 5,
      scenePrompt: frame5Scene,
      location: "Warung kopi kayu",
      lighting: "Cahaya pagi hangat",
      cameraAngle: "Medium shot",
      tempo: "lambat",
      styleName: "Cinematic Realism",
      styleSentence: "Cinematic realism movie frame, no text or watermarks",
      presetName: "Film",
      presetDescription: "Classic narrative cinema",
      presetRule: "Vary camera angles.",
      aspectRatio: "16:9",
      bible: COFFEE_SHOP_BIBLE,
      relevantCharacterNames: ["Raka", "Kopi"],
      language: "Indonesian",
      allowPhotorealistic: true,
    });
    assert.ok(capturedRequests.length >= 1, "Expected at least 1 captured request");
    const sent = `${capturedRequests[0].systemInstruction}\n${capturedRequests[0].prompt}`;
    assert.ok(
      sent.includes("Kopi tidur"),
      `Expected opener example to lead with 'Kopi tidur' (first mentioned in scene), not Raka`
    );
    assert.ok(
      !sent.includes("Raka berdiri"),
      `Did not expect 'Raka berdiri' as opener example`
    );
  });

  // --- CASE B: No catalog verb match -> no placeholder wording & deterministic guard ---
  const frame2Scene = "Raka membuka pintu warung kayu saat fajar menyingsing.";

  await check("B1_no_placeholder_in_instructions_and_output_guard", async () => {
    assert.equal(extractPrimarySceneAction(frame2Scene), null);
    capturedRequests = [];
    stubResponseText =
      "Raka melakukan aksi utama adegan membuka pintu warung kayu saat fajar menyingsing dengan rambut hitam pendek rapi dan celemek cokelat tua di bawah cahaya pagi hangat.";
    const res = await PromptEngineerAgent.composeDetailedImagePrompt({
      frameIndex: 1,
      totalFrames: 5,
      scenePrompt: frame2Scene,
      location: "Warung kopi kayu",
      lighting: "Cahaya pagi hangat",
      cameraAngle: "Medium shot",
      tempo: "sedang",
      styleName: "Cinematic Realism",
      styleSentence: "Cinematic realism movie frame, no text or watermarks",
      presetName: "Film",
      presetDescription: "Classic narrative cinema",
      presetRule: "Vary camera angles.",
      aspectRatio: "16:9",
      bible: COFFEE_SHOP_BIBLE,
      relevantCharacterNames: ["Raka"],
      language: "Indonesian",
      allowPhotorealistic: true,
    });
    const sent = `${capturedRequests[0].systemInstruction}\n${capturedRequests[0].prompt}`;
    assert.ok(
      !sent.toLowerCase().includes("melakukan aksi utama adegan"),
      "Instructions sent to LLM must NOT contain placeholder 'melakukan aksi utama adegan'"
    );
    assert.ok(
      !res.imagePrompt.toLowerCase().includes("melakukan aksi utama adegan"),
      `Final imagePrompt must strip placeholder 'melakukan aksi utama adegan', got: ${res.imagePrompt}`
    );
  });

  // --- CASE C: Expression-only face traits skipped when appending traits ---
  await check("C1_consistency_guard_skips_ekspresi_face_trait", () => {
    const out = ConsistencyGuardAgent.enforcePromptConsistency({
      basePrompt: "Raka membuka pintu warung kayu saat fajar menyingsing.",
      bible: COFFEE_SHOP_BIBLE,
      focusCharacterNames: ["Raka"],
    });
    assert.ok(
      !out.prompt.toLowerCase().includes("ekspresi prihatin"),
      `Expected 'ekspresi prihatin' to be skipped by ConsistencyGuard, got: ${out.prompt}`
    );
  });

  await check("C2_build_bundle_skips_expression_and_keeps_permanent_face", () => {
    const bibleMixed: AgentStoryBible = {
      ...COFFEE_SHOP_BIBLE,
      characters: [
        {
          ...COFFEE_SHOP_BIBLE.characters[0],
          face: "expression: worried",
        },
        {
          ...COFFEE_SHOP_BIBLE.characters[1],
          face: "rahang mungil bermata kuning bulat",
        },
      ],
    };
    const bundle = PromptEngineerAgent.buildBundle({
      mode: "image",
      subjectAndAction: "Raka menatap Kopi di warung kopi kayu.",
      styleSentence: "Cinematic realism movie frame, no text or watermarks",
      aspectRatio: "16:9",
      bible: bibleMixed,
      focusCharacterNames: ["Raka", "Kopi"],
    });
    assert.ok(
      !bundle.imagePrompt.toLowerCase().includes("expression: worried"),
      `Expected 'expression: worried' to be skipped in buildBundle, got: ${bundle.imagePrompt}`
    );
    assert.ok(
      bundle.imagePrompt.toLowerCase().includes("rahang mungil bermata kuning bulat"),
      `Expected permanent face feature to be kept in buildBundle, got: ${bundle.imagePrompt}`
    );
  });

  if (failures.length > 0) {
    console.error(`\nPROMPT_ENGINE_TESTS_FAILED (${failures.length} failure(s))`);
    process.exit(1);
  }
  console.log("\nPROMPT_ENGINE_TESTS_PASSED");
}

main().catch((err) => {
  console.error("PROMPT_ENGINE_TESTS_ERROR:", err);
  process.exit(1);
});
