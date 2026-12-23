import { generateJsonText } from "../../ai";
import { normalizeLanguageOption } from "../../../config/languages";
import type {
  AgentBibleCharacter,
  AgentStoryBible,
  AgentVoiceDirection,
  PlannedStoryboardFrame,
  SharedStoryBible,
  StoryboardAgentPlanResult,
} from "../types";
import { cleanPunctuationSpacing, sanitizeImageOnlySubject, toText } from "../text";
import {
  detectSceneLocationFromText,
  resolveEffectiveStyleSentence,
  shouldAllowPhotorealistic,
  stripPhotorealisticTerms,
} from "../visual";
import { formatSharedBiblePromptContext, saveSharedStoryBible } from "../storyBible";
import { ConsistencyGuardAgent } from "../roles/consistencyGuard";
import { DEFAULT_FRAME_DURATION, DirectorAgent } from "../roles/director";
import { VoiceDirectorAgent } from "../roles/voiceDirector";
import { PromptEngineerAgent } from "../roles/promptEngineer";
import { pickExpectedCharacterTraits, QualityCriticAgent } from "../roles/qualityCritic";
import { CostGuardAgent } from "../roles/costGuard";

// ---------- STORYBOARD PIPELINE ----------

export async function runStoryboardAgentsPlan(params: {
  tab: "auto" | "manual";
  storyDescription: string;
  manualScenes: string[];
  frameCount: number;
  defaultDurationSec?: number;
  styleName: string;
  styleSentence: string;
  presetName: string;
  presetDescription: string;
  presetRule: string;
  format: string;
  language: string;
  visualDirection?: string;
  sharedBible?: SharedStoryBible | null;
  onFallbackModelUsed?: (info: { modelUsed: string }) => void;
}): Promise<StoryboardAgentPlanResult> {
  const targetDefaultDuration = Number.isFinite(Number(params.defaultDurationSec))
    ? Math.min(8, Math.max(5, Number(params.defaultDurationSec)))
    : DEFAULT_FRAME_DURATION;
  const activeLang = normalizeLanguageOption(params.language);
  const langNote =
    activeLang === "Auto-detect"
      ? `deteksi otomatis bahasa dari cerita pengguna dan tulis "title", "continuityNote" (catatan narasi/transisi), serta "prompt" setiap adegan dalam bahasa tersebut`
      : `tulis "title", "continuityNote" (catatan narasi/transisi), serta "prompt" setiap adegan dalam bahasa ${activeLang}`;
  const langLabel =
    activeLang === "Auto-detect"
      ? "Auto-detect (ikuti bahasa cerita pengguna)"
      : activeLang;
  const sharedBibleContext = formatSharedBiblePromptContext(params.sharedBible ?? null);

  const planAllowPhoto = shouldAllowPhotorealistic({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.storyDescription,
      ...params.manualScenes,
      params.visualDirection,
      ...(params.sharedBible?.characters ?? []).map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ],
  });
  const activeStyleSentence = resolveEffectiveStyleSentence({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.storyDescription,
      ...params.manualScenes,
      params.visualDirection,
      ...(params.sharedBible?.characters ?? []).map(
        (c) => `${c.name} ${c.face} ${c.hair} ${c.outfit} ${c.signatureColors}`
      ),
    ],
  });

  // TAHAP 1A: CERITA DETAIL DULU, BARU FRAME (Penulis Cerita)
  // Mengembangkan premis/input pengguna menjadi cerita detail utuh + daftar adegan detail
  // per momen (siapa, berbuat apa, bagaimana geraknya, di mana) sebelum frame dibentuk.
  const detailedStorySchema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      detailedStory: { type: "STRING" },
      detailedScenes: {
        type: "ARRAY",
        items: { type: "STRING" },
      },
    },
    required: ["title", "detailedStory", "detailedScenes"],
  };

  const writerSystemInstruction = `Kamu adalah Penulis Cerita AI untuk Storyboard.
TUGAS UTAMA (TAHAP 1 — CERITA DETAIL DULU, BARU FRAME):
1. Kembangkan masukan pengguna menjadi "detailedStory" (cerita detail yang utuh dan runtut) TERLEBIH DAHULU sebelum adegan frame disusun.
2. Baru pecah cerita detail tersebut menjadi tepat ${params.frameCount} elemen "detailedScenes[]" yang akan menjadi SATU-SATUNYA SUMBER ADEGAN bagi frame.
3. Setiap elemen "detailedScenes[i]" WAJIB ditulis lengkap dengan aksi eksplisit (SIAPA pelakunya dengan warna/ciri fisik persis dari input pengguna bila ada, BERBUAT APA sebagai SATU aksi utama tunggal di awal kalimat, BAGAIMANA gerakan tubuh/kaki/tangan/ekor/ekspresinya secara konkret, DI MANA lokasinya, serta objek/suasana sekitar). DILARANG menulis judul atau ringkasan 1 kalimat pendek seperti "Kucing berjalan ke dapur" — tulis lengkap misalnya: "Mochi berjalan dengan empat kaki melangkah pelan menyusuri lantai menuju dapur, ekor terangkat seimbang, sementara mangkuk putih kosong terlihat di kejauhan lantai dapur."
4. ATURAN SATU MOMEN, SATU AKSI PER ADEGAN: Setiap elemen "detailedScenes[i]" harus fokus pada SATU momen aksi tunggal saja (JANGAN menggabungkan dua pose bertentangan seperti berjalan sambil duduk atau diam menatap mangkuk).
5. POSE WAJIB MASUK AKAL SECARA FISIK: Pastikan hubungan posisi tubuh antar tokoh/hewan benar-benar mungkin terjadi secara fisik (contoh: seekor kucing tidak bisa tidur di pangkuan orang yang sedang berdiri — jika orangnya berdiri, tulis kucing digendong/didekap di lengannya; jika kucing tidur di pangkuan, orangnya harus sedang duduk).
6. SETIA PADA MASUKAN PENGGUNA (DILARANG MENGARANG FAKTA BARU): Kembangkan kejelasan aksi, gerak tubuh, dan latar dari cerita pengguna apa adanya; bila pengguna sudah menulis cerita detail, pertahankan seluruh tokoh, warna ciri khas (mis. kata "oren" persis), lokasi, objek, dan urutan peristiwanya. DILARANG mengarang tokoh baru, plot baru, atau fakta cerita yang bertentangan dengan input pengguna.${
    planAllowPhoto
      ? ""
      : ' DILARANG menulis kata "photorealistic", "photorealism", "realistic photo", "cinematic realism", "35mm film grain", atau "authentic textures".'
  }
Bahasa cerita dan seluruh adegan detail: ${langLabel}.
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}`;

  const writerUserPrompt =
    params.tab === "auto"
      ? `Masukan cerita pengguna (kembangkan menjadi cerita detail terlebih dahulu lalu pecah menjadi tepat ${params.frameCount} adegan detail):\n${params.storyDescription.trim()}\n\n${
          params.visualDirection?.trim() ? `Catatan nuansa visual: ${params.visualDirection.trim()}\n\n` : ""
        }Balas HANYA JSON {"title": "...", "detailedStory": "...", "detailedScenes": [${params.frameCount} adegan detail lengkap]}.`
      : `Masukan adegan manual pengguna (pertahankan urutan & isi tiap frame persis, lengkapi gerak tubuh, siapa, bagaimana, di mana tanpa menambah kejadian baru di luar daftar):\n${params.manualScenes
          .slice(0, params.frameCount)
          .map((s, i) => `Frame ${i + 1}: ${s.trim() || "(lanjutan aksi alami)"}`)
          .join("\n")}\n\nBalas HANYA JSON {"title": "...", "detailedStory": "...", "detailedScenes": [${params.frameCount} adegan detail lengkap]}.`;

  type RawDetailedStoryJson = {
    title?: string;
    detailedStory?: string;
    detailedScenes?: string[];
  };

  const optText = (value: unknown): string | undefined =>
    value === undefined ? undefined : toText(value);

  const normalizeDetailedStory = (input: unknown): RawDetailedStoryJson => {
    const obj =
      input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    return {
      title: optText(obj.title),
      detailedStory: optText(obj.detailedStory),
      detailedScenes: Array.isArray(obj.detailedScenes)
        ? obj.detailedScenes.map((item) => toText(item))
        : [],
    };
  };

  let textCallsUsed = 1;
  const writerRaw = normalizeDetailedStory(
    await generateJsonText<RawDetailedStoryJson>({
      prompt: writerUserPrompt,
      systemInstruction: writerSystemInstruction,
      responseSchema: detailedStorySchema,
      requiredKeys: ["detailedStory", "detailedScenes"],
      agentId: "penulis_cerita",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    })
  );

  const detailedStoryText = cleanPunctuationSpacing(writerRaw.detailedStory || "").trim();
  const detailedScenes: string[] = Array.from({ length: params.frameCount }, (_, i) => {
    const candidate = cleanPunctuationSpacing(writerRaw.detailedScenes?.[i] || "").trim();
    if (candidate) return candidate;
    if (params.tab === "manual") {
      return cleanPunctuationSpacing(params.manualScenes[i] || "").trim();
    }
    return "";
  });

  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      location: { type: "STRING" },
      lighting: { type: "STRING" },
      characters: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            face: { type: "STRING" },
            hair: { type: "STRING" },
            age: { type: "STRING" },
            outfit: { type: "STRING" },
            signatureColors: { type: "STRING" },
          },
          required: ["name", "face", "hair", "age", "outfit", "signatureColors"],
        },
      },
      frames: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            prompt: { type: "STRING" },
            narration: { type: "STRING" },
            location: { type: "STRING" },
            cameraAngle: { type: "STRING" },
            cameraMotion: { type: "STRING" },
            tempo: { type: "STRING" },
            continuityNote: { type: "STRING" },
            voiceEmotion: { type: "STRING" },
            voicePace: { type: "STRING" },
            voicePauseCue: { type: "STRING" },
            durationSec: { type: "NUMBER" },
          },
          required: [
            "prompt",
            "narration",
            "location",
            "cameraAngle",
            "cameraMotion",
            "tempo",
            "continuityNote",
            "voiceEmotion",
            "voicePace",
            "durationSec",
          ],
        },
      },
    },
    required: ["title", "location", "lighting", "characters", "frames"],
  };

  const presetRuleLine =
    params.tab === "auto"
      ? `Preset gaya (mode Auto): ${params.presetName} (${params.presetDescription}). ${params.presetRule}`
      : `Preset gaya (${params.presetName} — ${params.presetDescription}): ${params.presetRule} Mode Manual: urutan adegan dan isi cerita WAJIB mengikuti daftar adegan pengguna persis untuk masing-masing frame.`;

  const systemInstruction = `Kamu adalah mesin agen kreatif terpadu (Penjaga Konsistensi, Sutradara, Pengarah Suara, Kritikus) untuk Storyboard.
Buat "Buku karakter" detail (HANYA tokoh/objek yang benar-benar ada di cerita detail di bawah — DILARANG mengarang fakta atau karakter baru) dan tepat ${params.frameCount} frame berkesinambungan dari ADEGAN DETAIL yang sudah ditulis Penulis Cerita.
Gaya visual: ${params.styleName} (${activeStyleSentence}). Rasio: ${params.format}.
Bahasa proyek: ${langLabel}.
${presetRuleLine}
${params.visualDirection?.trim() ? `Visual direction: ${params.visualDirection.trim()}` : ""}
${sharedBibleContext ? `\n${sharedBibleContext}\n` : ""}
ATURAN:
1. Sumber Tunggal Adegan Frame: Adegan detail hasil Penulis Cerita adalah SATU-SATUNYA sumber isi cerita tiap frame. Di setiap "frames[i].prompt", pertahankan adegan detail Frame ke-(i+1) secara utuh lengkap (siapa, aksi utama, bagaimana geraknya, di mana) tanpa memendekkannya menjadi kalimat ringkas dan tanpa menambah fakta/aksi baru di luar cerita detail.
2. Penjaga Konsistensi:
   - Di Buku karakter ("characters[]"), WAJIB buat 1 entri terpisah untuk SETIAP karakter hidup yang muncul di cerita, termasuk hewan dan hewan peliharaan (DILARANG menggabungkan dua karakter atau mengarang karakter baru yang tidak ada di cerita). Untuk hewan, cantumkan spesies/jenisnya secara jelas dalam deskripsi (mis. "anak kucing", "anjing") beserta warna dan aksesoris persis dari cerita.
   - Pembagian isi field di setiap entri "characters[]" WAJIB ketat sesuai fungsinya:
     * "face" = HANYA fitur wajah permanen (bentuk wajah, mata, hidung, warna kulit/tanda permanen; untuk hewan sertakan jenis/spesiesnya, mis. wajah anak kucing bermata bulat). DILARANG diisi emosi atau ekspresi sesaat (seperti "ekspresi prihatin", "senang", "sedih").
     * "hair" = HANYA rambut atau bulu (DILARANG diisi pakaian, celemek, atau aksesoris).
     * "outfit" = pakaian atau aksesoris yang dikenakan (mis. celemek, baju, atau kalung merah pada hewan).
     * "signatureColors" = HANYA warna-warna ciri khas karakter persis dari cerita.
   - POSE WAJIB MASUK AKAL SECARA FISIK: Setiap "frames[].prompt" harus menggambarkan posisi tubuh yang mungkin secara fisik (contoh: kucing tidak bisa tidur di pangkuan orang yang berdiri; gunakan digendong di lengannya saat berdiri, atau duduk bila di pangkuan).
   - Di Buku karakter ("characters[]"), salin PERSIS setiap warna dan ciri fisik dari cerita (contoh: jika cerita menyebut kucing "oren", tulis "oren" persis di "signatureColors" dan "hair" — DILARANG menggantinya dengan warna generik lain seperti "coklat" atau menghilangkannya!).
   - WAJIB ulangi nama dan ciri kunci karakter dari Buku karakter di SETIAP "frames[].prompt" bila relevan.
   - Tulis lokasi utama proyek ("location" ringkas), lokasi SPESIFIK tiap frame di "frames[].location" (WAJIB sesuai adegan frame itu sendiri — mis. jika Frame 2 di dapur, tulis dapur, JANGAN salin kamar dari Frame 1!), pencahayaan ("lighting" HANYA sumber/arah/nuansa cahaya — JANGAN ulang furnitur/properti ruangan di lighting), dan "frames[].prompt" tanpa kata pengisi generik (no masterpiece/8k/ultra-detailed), tanpa tag gaya/larangan ("35mm film grain", "authentic textures", "no text or watermarks"), serta tanpa arahan gerak kamera. Wajib ${langNote}.${
    planAllowPhoto
      ? ""
      : ' PENTING: karena gaya/karakter ini adalah ilustrasi/gambar datar/stickman, DILARANG menulis kata "photorealistic", "photorealism", "realistic photo", "cinematic realism", "35mm film grain", atau "authentic textures" di mana pun.'
  }
3. Sutradara & Pengarah Suara: variasikan "cameraAngle" antar frame (Wide establishing shot, Medium shot, Medium close-up, Close-up shot, Low-angle) sesuai momen — jangan mengulang kamera yang sama terus-menerus. Isi "cameraMotion", "tempo" ("lambat" untuk suasana, "sedang", "cepat" untuk aksi), "continuityNote" HANYA saat pindah adegan/lokasi/waktu (kosongkan "" jika adegan berlanjut), "durationSec" target ${targetDefaultDuration} detik (rentang 5–8 detik, maks 8 detik), serta "narration" (1 kalimat narasi singkat siap dibacakan dalam bahasa ${langLabel} sesuai isi adegan), "voiceEmotion" (emosi vokal spesifik sesuai adegan), "voicePace" ("lambat"/"normal"/"cepat"), dan "voicePauseCue" (mis. "jeda 0.5 detik").
4. Jika cerita hanya berfokus pada objek/produk tanpa manusia, buat 1 entri karakter yang mendeskripsikan objek/produk utama secara detail.`;

  const detailedSceneListBlock = detailedScenes
    .map((sc, idx) => `Frame ${idx + 1}: ${sc || "(kembangkan dari cerita detail di atas)"}`)
    .join("\n");

  const userPrompt = `Bahasa keluaran (judul, narasi/catatan transisi, dan prompt adegan): ${langLabel}

Judul awal: ${writerRaw.title?.trim() || "Storyboard"}

CERITA DETAIL UTUH (hasil Penulis Cerita — setia pada masukan pengguna):
${detailedStoryText || params.storyDescription.trim()}

ADEGAN DETAIL PER FRAME (SATU-SATUNYA SUMBER ADEGAN FRAME — tepat ${params.frameCount} frame):
${detailedSceneListBlock}

Susun Buku karakter dan tepat ${params.frameCount} frame yang mempertahankan adegan detail masing-masing frame di atas secara utuh (siapa, aksi, bagaimana, di mana), lengkap dengan narasi dan arahan suara per frame.`;

  type RawStoryboardJson = {
    title?: string;
    location?: string;
    lighting?: string;
    characters?: Array<Partial<AgentBibleCharacter>>;
    frames?: Array<{
      prompt?: string;
      narration?: string;
      location?: string;
      cameraAngle?: string;
      cameraMotion?: string;
      tempo?: string;
      continuityNote?: string;
      voiceEmotion?: string;
      voicePace?: string;
      voicePauseCue?: string;
      durationSec?: number;
    }>;
  };

  const normalizeStoryboardJson = (input: unknown): RawStoryboardJson => {
    const obj =
      input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    return {
      title: optText(obj.title),
      location: optText(obj.location),
      lighting: optText(obj.lighting),
      characters: Array.isArray(obj.characters)
        ? obj.characters.map((ch) => {
            const c =
              ch && typeof ch === "object" && !Array.isArray(ch)
                ? (ch as Record<string, unknown>)
                : {};
            return {
              ...(c.id === undefined ? {} : { id: toText(c.id) }),
              ...(c.name === undefined ? {} : { name: toText(c.name) }),
              ...(c.face === undefined ? {} : { face: toText(c.face) }),
              ...(c.hair === undefined ? {} : { hair: toText(c.hair) }),
              ...(c.age === undefined ? {} : { age: toText(c.age) }),
              ...(c.outfit === undefined ? {} : { outfit: toText(c.outfit) }),
              ...(c.signatureColors === undefined
                ? {}
                : { signatureColors: toText(c.signatureColors) }),
              ...(c.voiceTraits === undefined ? {} : { voiceTraits: toText(c.voiceTraits) }),
            };
          })
        : [],
      frames: Array.isArray(obj.frames)
        ? obj.frames.map((fr) => {
            const f =
              fr && typeof fr === "object" && !Array.isArray(fr)
                ? (fr as Record<string, unknown>)
                : {};
            return {
              ...(f.prompt === undefined ? {} : { prompt: toText(f.prompt) }),
              ...(f.narration === undefined ? {} : { narration: toText(f.narration) }),
              ...(f.location === undefined ? {} : { location: toText(f.location) }),
              ...(f.cameraAngle === undefined ? {} : { cameraAngle: toText(f.cameraAngle) }),
              ...(f.cameraMotion === undefined ? {} : { cameraMotion: toText(f.cameraMotion) }),
              ...(f.tempo === undefined ? {} : { tempo: toText(f.tempo) }),
              ...(f.continuityNote === undefined
                ? {}
                : { continuityNote: toText(f.continuityNote) }),
              ...(f.voiceEmotion === undefined ? {} : { voiceEmotion: toText(f.voiceEmotion) }),
              ...(f.voicePace === undefined ? {} : { voicePace: toText(f.voicePace) }),
              ...(f.voicePauseCue === undefined ? {} : { voicePauseCue: toText(f.voicePauseCue) }),
              ...(f.durationSec === undefined ? {} : { durationSec: f.durationSec as number }),
            };
          })
        : [],
    };
  };

  textCallsUsed += 1;
  let raw = normalizeStoryboardJson(
    await generateJsonText<RawStoryboardJson>({
      prompt: userPrompt,
      systemInstruction,
      responseSchema: schema,
      requiredKeys: ["characters", "frames"],
      agentId: "penulis_cerita",
      onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
    })
  );

  const structuralIssues: string[] = [];
  if (!raw.frames || raw.frames.length !== params.frameCount) {
    structuralIssues.push(
      `Jumlah frame (${raw.frames?.length ?? 0}) tidak sama dengan permintaan (${params.frameCount})`
    );
  }
  if (!raw.characters || raw.characters.length === 0) {
    structuralIssues.push("Buku karakter belum terisi");
  }

  let repairedOnce = false;
  const repairReasons: string[] = [];

  if (!raw.frames || raw.frames.length === 0) {
    repairedOnce = true;
    textCallsUsed += 1;
    repairReasons.push(`Kritikus mengulang 1x penyusunan JSON karena: ${structuralIssues.join("; ")}`);
    raw = normalizeStoryboardJson(
      await generateJsonText<RawStoryboardJson>({
        prompt: `${userPrompt}\n\nPERBAIKAN WAJIB KRITIKUS: Hasilkan tepat ${params.frameCount} frame (pertahankan adegan detailnya) dan minimal 1 karakter/objek konsisten.`,
        systemInstruction,
        responseSchema: schema,
        requiredKeys: ["characters", "frames"],
        agentId: "kritikus",
        onFallbackModelUsed: ({ modelUsed }) => params.onFallbackModelUsed?.({ modelUsed }),
      })
    );
  }

  const rawCharsTexts = (raw.characters ?? []).map(
    (c) => `${c?.name ?? ""} ${c?.face ?? ""} ${c?.hair ?? ""} ${c?.outfit ?? ""} ${c?.signatureColors ?? ""}`
  );
  const finalAllowPhoto =
    planAllowPhoto &&
    shouldAllowPhotorealistic({
      styleName: params.styleName,
      styleSentence: activeStyleSentence,
      contextTexts: [
        params.storyDescription,
        ...params.manualScenes,
        params.visualDirection,
        ...rawCharsTexts,
      ],
    });
  const scrubField = (val: string) => {
    const cleaned = cleanPunctuationSpacing(val).replace(/[.]+$/, "").trim();
    return finalAllowPhoto ? cleaned : stripPhotorealisticTerms(cleaned);
  };

  const characters: AgentBibleCharacter[] =
    (raw.characters ?? []).length > 0
      ? (raw.characters ?? []).map((c, idx) => ({
          id: `ch_${crypto.randomUUID()}`,
          name: c?.name?.trim() || `Karakter ${idx + 1}`,
          face: scrubField(c?.face || "Consistent facial features"),
          hair: scrubField(c?.hair || "Neat consistent hair"),
          age: c?.age?.trim() || "Adult",
          outfit: scrubField(c?.outfit || "Signature outfit"),
          signatureColors: scrubField(c?.signatureColors || "Consistent color palette"),
        }))
      : [
          {
            id: `ch_${crypto.randomUUID()}`,
            name: "Main Subject",
            face: "Distinctive clear expression",
            hair: "Neat hairstyle",
            age: "Adult",
            outfit: "Characteristic attire",
            signatureColors: "Warm natural tones",
          },
        ];

  const location = scrubField(raw.location?.trim() || params.sharedBible?.location || "Story main setting");
  // Pencahayaan khusus proyek ini saja; tidak membaca atau menimpa Buku Bersama.
  const lighting = scrubField(
    raw.lighting?.trim() ||
      params.visualDirection?.trim() ||
      "Natural atmospheric lighting"
  );

  const savedShared = saveSharedStoryBible({
    title: raw.title?.trim() || "Storyboard",
    location,
    characters,
    sourceTool: "storyboard",
    updatedAt: Date.now(),
  });
  const bible: AgentStoryBible = {
    ...savedShared,
    locations: savedShared.locations?.map((l) => ({ ...l, lighting })),
    lighting,
  };

  const rawFrames = raw.frames ?? [];
  let clampedDur = 0;
  let adjustedFrameCount = false;
  let prevAngle = "";
  let prevEmotion = "";
  let prevPromptText = "";

  let prevFrameLocation = "";
  const frames: PlannedStoryboardFrame[] = [];
  for (let i = 0; i < params.frameCount; i++) {
    const f = rawFrames[i];
    if (!f) adjustedFrameCount = true;
    const rawFramePromptCandidate = f?.prompt?.trim() || "";
    const detailSourceCandidate = detailedScenes[i]?.trim() || "";
    const rawFrameWordCount = rawFramePromptCandidate.split(/\s+/).filter(Boolean).length;
    const detailWordCount = detailSourceCandidate.split(/\s+/).filter(Boolean).length;
    // Pastikan adegan detail dari Penulis Cerita tetap menjadi sumber tunggal (tidak menyusut jadi 1 kalimat pendek).
    const chosenSceneSource =
      detailSourceCandidate &&
      (!rawFramePromptCandidate ||
        (detailWordCount >= 8 && rawFrameWordCount < Math.max(8, Math.floor(detailWordCount * 0.6))))
        ? detailSourceCandidate
        : rawFramePromptCandidate || detailSourceCandidate || params.manualScenes[i]?.trim() || "";

    const sanitizedPrompt = sanitizeImageOnlySubject(chosenSceneSource, false);
    const rawPromptText = finalAllowPhoto
      ? sanitizedPrompt
      : stripPhotorealisticTerms(sanitizedPrompt);
    const tempo = DirectorAgent.inferTempo(rawPromptText, f?.tempo);
    const rawDur = Number(f?.durationSec);
    if (rawDur > 8 || (f && (!Number.isFinite(rawDur) || rawDur < 2))) clampedDur++;
    const cameraAngle = DirectorAgent.pickVariedCameraAngle({
      raw: f?.cameraAngle,
      sceneText: rawPromptText,
      index: i,
      prevAngle,
    });
    const continuityNote = DirectorAgent.normalizeTransitionNote(f?.continuityNote, i, {
      prevSceneText: prevPromptText,
      currentSceneText: rawPromptText,
    });
    const voiceDirection = VoiceDirectorAgent.normalizeDirection(
      {
        emotion: f?.voiceEmotion,
        pace: f?.voicePace as AgentVoiceDirection["pace"],
        pauseCue: f?.voicePauseCue,
      },
      tempo,
      { sceneIndex: i, prevEmotion, text: f?.narration || rawPromptText }
    );

    prevAngle = cameraAngle;
    prevEmotion = voiceDirection.emotion;
    prevPromptText = rawPromptText;

    const detectedLoc = detectSceneLocationFromText(rawPromptText, location);
    const rawModelLoc = scrubField(f?.location || "");
    const frameLocation =
      detectedLoc ||
      (rawModelLoc && rawModelLoc.toLowerCase() !== location.toLowerCase()
        ? rawModelLoc
        : prevFrameLocation || rawModelLoc || location);
    prevFrameLocation = frameLocation;

    frames.push({
      prompt: rawPromptText,
      narration: scrubField(f?.narration || ""),
      location: frameLocation,
      cameraAngle,
      cameraMotion: DirectorAgent.normalizeCameraMotion(f?.cameraMotion, tempo),
      tempo,
      continuityNote,
      voiceDirection,
      durationSec: DirectorAgent.clampShotDuration(
        Number.isFinite(rawDur) && rawDur >= 2 ? rawDur : targetDefaultDuration,
        targetDefaultDuration
      ),
    });
  }

  if (adjustedFrameCount) {
    repairedOnce = true;
    repairReasons.push(
      `Kritikus menyesuaikan daftar frame agar tepat ${params.frameCount} frame sesuai pilihan Anda.`
    );
  }
  if (clampedDur > 0) {
    repairedOnce = true;
    repairReasons.push(
      `Sutradara & Kritikus: ${clampedDur} frame durasi melebihi 8 detik — dijepit ke 8 detik.`
    );
  }

  const effectiveStyleForCritic = resolveEffectiveStyleSentence({
    styleName: params.styleName,
    styleSentence: params.styleSentence,
    contextTexts: [
      params.storyDescription,
      ...params.manualScenes,
      params.visualDirection,
      ...rawCharsTexts,
    ],
  });

  // Agen AI ke-2: Prompt Engineer mendapat 1 panggilan LLM per frame untuk menyusun
  // prompt gambar final yang detail khusus adegan frame itu sendiri (tanpa bocor aksi frame lain).
  for (let i = 0; i < frames.length; i++) {
    const fr = frames[i];
    if (!fr.prompt.trim()) continue;
    const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
      fr.prompt,
      fr.narration,
    ]);
    const peRes = await PromptEngineerAgent.composeDetailedImagePrompt({
      frameIndex: i,
      totalFrames: frames.length,
      scenePrompt: fr.prompt,
      narration: fr.narration,
      location: fr.location || location,
      lighting,
      cameraAngle: fr.cameraAngle,
      tempo: fr.tempo,
      continuityNote: fr.continuityNote,
      styleName: params.styleName,
      styleSentence: effectiveStyleForCritic,
      presetName: params.presetName,
      presetDescription: params.presetDescription,
      presetRule: params.presetRule,
      aspectRatio: params.format,
      visualDirection: params.visualDirection,
      bible,
      relevantCharacterNames: relevantChars,
      otherFrameScenes: frames.filter((_, idx) => idx !== i).map((other) => other.prompt),
      language: activeLang,
      allowPhotorealistic: finalAllowPhoto,
      onFallbackModelUsed: params.onFallbackModelUsed,
    });
    textCallsUsed += peRes.callsUsed;
    fr.engineeredPrompt = peRes.imagePrompt;
    fr.engineeredForScenePrompt = fr.prompt;
  }

  const liveReport = QualityCriticAgent.evaluatePlan({
    items: frames.map((fr, idx) => {
      const relevantChars = ConsistencyGuardAgent.detectRelevantCharacters(bible, [
        fr.prompt,
        fr.narration,
      ]);
      const bundle = PromptEngineerAgent.buildBundle({
        mode: "image",
        subjectAndAction: fr.prompt,
        engineeredImagePrompt: fr.engineeredPrompt,
        compositionOrCamera: fr.cameraAngle,
        cameraMotion: fr.cameraMotion,
        tempo: fr.tempo,
        transitionNote: fr.continuityNote,
        styleName: params.styleName,
        styleSentence: effectiveStyleForCritic,
        aspectRatio: params.format,
        visualDirection: params.visualDirection,
        bible,
        projectLighting: lighting,
        focusCharacterNames: relevantChars,
        focusLocationName: fr.location,
        voiceDirection: fr.voiceDirection,
        language: activeLang,
      });
      fr.finalPrompt = bundle.imagePrompt;
      return {
        label: `Frame ${idx + 1}`,
        scenePrompt: fr.prompt,
        imagePrompt: bundle.imagePrompt,
        styleSentence: bundle.effectiveStyleSentence || effectiveStyleForCritic,
        aspectRatio: params.format,
        durationSec: fr.durationSec,
        expectedCharacterNames: relevantChars,
        expectedCharacterTraits: pickExpectedCharacterTraits(bible, relevantChars),
      };
    }),
    priorReport: {
      checkedAt: Date.now(),
      passed: true,
      repairedOnce,
      issues: [],
      repairReasons,
      summary: "",
    },
  });

  return {
    title: bible.title || writerRaw.title?.trim() || "Storyboard",
    detailedStory: detailedStoryText || undefined,
    bible,
    frames,
    criticReport: liveReport,
    textCallsUsed,
    costSummary: CostGuardAgent.summarizePlanCost({
      textCalls: textCallsUsed,
      images: characters.length + frames.length,
    }),
  };
}
