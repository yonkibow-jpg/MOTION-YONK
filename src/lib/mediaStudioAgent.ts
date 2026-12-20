import { DIRECTOR_STYLES } from "../config/styles";
import {
  AI_VIDEO_DISABLED_MESSAGE,
  AI_VIDEO_ENABLED,
  callAgentStep,
  generateImage,
  generateTts,
  generateVideoFromImage,
  importUrlAsset,
  transcribeAudioForCaptions,
} from "./ai";
import {
  CaptionBlock,
  pickRandomMotion,
  TransitionType,
} from "./assembler";
import { getAsset } from "./store";
import {
  defaultVolumeForTrack,
  getTimelineTotalDuration,
  ingestMediaBlobToProject,
  recomputeVidSequentialStarts,
} from "./mediaStudioUtils";
import {
  AgentMode,
  MediaAgentStepCard,
  MediaStudioProject,
  MediaTimelineClip,
  MediaTrackType,
} from "../types/mediaStudio";

const ALL_TOOL_DECLARATIONS = [
  {
    name: "list_media",
    description: "Membaca daftar semua aset media yang tersedia di proyek saat ini.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
  {
    name: "generate_image",
    description:
      "Membuat gambar baru memakai AI dan menyimpannya ke Media proyek. Gaya sutradara di Konteks otomatis ditambahkan.",
    parameters: {
      type: "OBJECT",
      properties: {
        prompt: { type: "STRING", description: "Deskripsi visual gambar dalam bahasa Inggris." },
        name: { type: "STRING", description: "Nama singkat file aset gambar." },
        add_to_vid: {
          type: "BOOLEAN",
          description: "Jika true, langsung masukkan sebagai klip di jalur VID.",
        },
        duration_sec: {
          type: "NUMBER",
          description: "Durasi tampil gambar bila ditambahkan ke VID (default 4).",
        },
      },
      required: ["prompt", "name"],
    },
  },
  {
    name: "generate_voice",
    description: "Membuat audio voice-over (TTS) dan menyimpannya ke Media proyek.",
    parameters: {
      type: "OBJECT",
      properties: {
        text: { type: "STRING", description: "Teks yang diucapkan narator." },
        voice_name: {
          type: "STRING",
          description: "Pilih salah satu: Kore, Puck, Charon, Fenrir, Zephyr.",
        },
        name: { type: "STRING", description: "Nama file audio voice-over." },
        add_to_voi: {
          type: "BOOLEAN",
          description: "Jika true, langsung masukkan ke jalur VOI.",
        },
        start_sec: { type: "NUMBER", description: "Posisi waktu mulai di jalur VOI (detik)." },
      },
      required: ["text", "name"],
    },
  },
  {
    name: "generate_video",
    description:
      "Membuat klip video AI (opsional dari gambar acuan di Media proyek) dan menyimpannya ke Media proyek.",
    parameters: {
      type: "OBJECT",
      properties: {
        prompt: { type: "STRING", description: "Deskripsi gerakan dan adegan video dalam bahasa Inggris." },
        image_asset_id: {
          type: "STRING",
          description: "Opsional ID aset gambar dari Media proyek untuk dianimasikan.",
        },
        duration_sec: { type: "NUMBER", description: "Durasi klip 4 sampai 8 detik." },
        name: { type: "STRING", description: "Nama file video." },
        add_to_vid: { type: "BOOLEAN", description: "Jika true, langsung masukkan ke jalur VID." },
      },
      required: ["prompt", "name"],
    },
  },
  {
    name: "import_url_asset",
    description: "Mengimpor aset gambar/audio/video dari URL publik HTTP/HTTPS ke Media proyek.",
    parameters: {
      type: "OBJECT",
      properties: {
        url: { type: "STRING", description: "URL lengkap aset media." },
        name: { type: "STRING", description: "Nama opsional aset." },
      },
      required: ["url"],
    },
  },
  {
    name: "add_clip",
    description: "Menambahkan aset dari Media proyek ke jalur timeline (VID, VOI, SFX, atau MUS).",
    parameters: {
      type: "OBJECT",
      properties: {
        media_asset_id: { type: "STRING", description: "ID aset dari daftar media proyek." },
        track: { type: "STRING", description: "Jalur target: VID, VOI, SFX, atau MUS." },
        start_sec: { type: "NUMBER", description: "Waktu mulai (untuk jalur audio; VID berurutan)." },
        duration_sec: { type: "NUMBER", description: "Durasi klip di timeline." },
        volume: { type: "NUMBER", description: "Volume 0 sampai 2 (default sesuai jalur)." },
        loop: { type: "BOOLEAN", description: "Ulangi klip bila durasi diperpanjang." },
      },
      required: ["media_asset_id", "track"],
    },
  },
  {
    name: "move_clip",
    description: "Memindahkan posisi urutan klip di VID atau waktu mulai klip di jalur audio.",
    parameters: {
      type: "OBJECT",
      properties: {
        clip_id: { type: "STRING", description: "ID klip di timeline." },
        new_index: { type: "NUMBER", description: "Indeks urutan baru (berbasis 0) untuk klip VID." },
        new_start_sec: { type: "NUMBER", description: "Waktu mulai baru (detik) untuk jalur audio." },
      },
      required: ["clip_id"],
    },
  },
  {
    name: "trim_clip",
    description: "Memotong awal atau mengubah durasi klip di timeline.",
    parameters: {
      type: "OBJECT",
      properties: {
        clip_id: { type: "STRING", description: "ID klip." },
        trim_start_sec: { type: "NUMBER", description: "Potong mulai dari detik ke-berapa di sumber." },
        duration_sec: { type: "NUMBER", description: "Durasi baru klip di timeline (detik)." },
      },
      required: ["clip_id", "duration_sec"],
    },
  },
  {
    name: "set_speed",
    description: "Mengatur kecepatan putar klip dari 0.25x sampai 4x.",
    parameters: {
      type: "OBJECT",
      properties: {
        clip_id: { type: "STRING" },
        speed: { type: "NUMBER", description: "Kecepatan antara 0.25 dan 4." },
      },
      required: ["clip_id", "speed"],
    },
  },
  {
    name: "set_volume",
    description: "Mengatur volume klip (0 sampai 2) atau membisukan (muted=true).",
    parameters: {
      type: "OBJECT",
      properties: {
        clip_id: { type: "STRING" },
        volume: { type: "NUMBER", description: "Level volume 0 sampai 2." },
        muted: { type: "BOOLEAN", description: "True untuk membisukan klip." },
      },
      required: ["clip_id"],
    },
  },
  {
    name: "loop_clip",
    description:
      "Mengulangi klip. Bisa memakai target_end_sec atau mode='until_vo_end' agar shot/musik mengulang sampai voice-over selesai.",
    parameters: {
      type: "OBJECT",
      properties: {
        clip_id: { type: "STRING" },
        loop: { type: "BOOLEAN" },
        duration_sec: { type: "NUMBER", description: "Durasi total baru setelah diulang." },
        until_vo_end: {
          type: "BOOLEAN",
          description: "Jika true, perpanjang durasi klip dengan loop hingga akhir jalur VOI.",
        },
      },
      required: ["clip_id"],
    },
  },
  {
    name: "remove_clip",
    description: "Menghapus klip dari timeline (aset tetap aman di Media proyek).",
    parameters: {
      type: "OBJECT",
      properties: {
        clip_id: { type: "STRING", description: "ID klip yang dihapus." },
      },
      required: ["clip_id"],
    },
  },
  {
    name: "set_transition",
    description: "Mengatur jenis transisi dan durasinya pada klip VID.",
    parameters: {
      type: "OBJECT",
      properties: {
        clip_id: { type: "STRING" },
        transition: {
          type: "STRING",
          description: "Salah satu: fade, dissolve, wipe, slide, circle-open.",
        },
        duration_sec: { type: "NUMBER", description: "Durasi transisi (default 0.4)." },
      },
      required: ["clip_id", "transition"],
    },
  },
  {
    name: "add_caption",
    description: "Menambahkan blok caption manual pada rentang waktu tertentu.",
    parameters: {
      type: "OBJECT",
      properties: {
        start_sec: { type: "NUMBER" },
        end_sec: { type: "NUMBER" },
        text: { type: "STRING" },
      },
      required: ["start_sec", "end_sec", "text"],
    },
  },
  {
    name: "auto_caption",
    description: "Mentranskripsi jalur suara VOI menggunakan model transkripsi DeepInfra untuk membuat caption otomatis.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
  {
    name: "set_context",
    description: "Memperbarui catatan konteks proyek atau memilih preset gaya sutradara.",
    parameters: {
      type: "OBJECT",
      properties: {
        notes: { type: "STRING", description: "Catatan karakter, nada merek, aturan visual." },
        director_style_id: {
          type: "STRING",
          description: `ID preset gaya sutradara: ${DIRECTOR_STYLES.map((d) => d.id).join(", ")}`,
        },
      },
    },
  },
  {
    name: "export_video",
    description: "Memicu ekspor video akhir dari timeline saat ini.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
];

const PLAN_MODE_TOOLS = ALL_TOOL_DECLARATIONS.filter(
  (t) => t.name === "list_media" || t.name === "set_context"
);

function buildStateSummaryJson(project: MediaStudioProject): string {
  const video =
    project.videos.find((v) => v.id === project.activeVideoId) ?? project.videos[0];
  const director = DIRECTOR_STYLES.find(
    (d) => d.id === project.context.directorStyleId
  );

  const clipsSummary = (video?.clips ?? []).map((c, idx) => {
    const asset = project.mediaAssets.find((a) => a.id === c.mediaAssetId);
    return {
      index_in_timeline: idx,
      clip_id: c.id,
      track: c.track,
      asset_id: c.mediaAssetId,
      asset_name: asset?.name ?? "aset",
      asset_kind: asset?.kind ?? "image",
      start_sec: c.startSec,
      duration_sec: c.durationSec,
      trim_start_sec: c.trimStartSec,
      speed: c.speed,
      volume: c.volume,
      muted: c.muted,
      loop: c.loop,
      transition: c.transition,
    };
  });

  const assetsSummary = project.mediaAssets.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    duration_sec: a.durationSec,
  }));

  return JSON.stringify(
    {
      project_name: project.name,
      aspect_ratio: project.aspectRatio,
      active_video_name: video?.name,
      mode: video?.mode ?? "PLAN",
      total_duration_sec: getTimelineTotalDuration(
        video?.clips ?? [],
        video?.captions ?? []
      ),
      context: {
        notes: project.context.notes,
        director_style_id: project.context.directorStyleId,
        director_style_name: director?.name ?? "",
      },
      media_assets: assetsSummary,
      timeline_clips: clipsSummary,
      captions_count: video?.captions.length ?? 0,
    },
    null,
    2
  );
}

export async function runMediaStudioAgentTurn(params: {
  initialProject: MediaStudioProject;
  userMessage: string;
  mode: AgentMode;
  onProjectChange: (updated: MediaStudioProject) => void;
  onTriggerExport: () => void;
  signal?: AbortSignal;
}): Promise<{
  project: MediaStudioProject;
  replyText: string;
  steps: MediaAgentStepCard[];
  showApproveBanner: boolean;
}> {
  let proj: MediaStudioProject = structuredClone(params.initialProject);
  const steps: MediaAgentStepCard[] = [];

  const getActiveVideo = () =>
    proj.videos.find((v) => v.id === proj.activeVideoId) ?? proj.videos[0];

  const stylePreset = DIRECTOR_STYLES.find(
    (d) => d.id === proj.context.directorStyleId
  );

  const systemInstruction = `Kamu adalah asisten sutradara dan editor AI di MotionKu Media Studio. Berkomunikasilah dalam Bahasa Indonesia yang ringkas, jelas, dan membantu.

ATURAN PENTING:
1. Efek suara (SFX) dan musik latar (MUS) TIDAK BISA dibuat oleh AI—hanya bisa ditambahkan dari unggahan pengguna atau Pustaka. Jika pengguna meminta membuat musik atau efek suara baru, jelaskan dengan sopan bahwa musik/SFX hanya lewat unggahan dan minta pengguna mengunggah file audio (drag & drop di mana saja atau tab Media -> Unggah).
2. Jika pengguna meminta menggunakan aset tertentu dengan @nama_aset, cocokkan dengan media_assets di ringkasan JSON.
3. MODE SAAT INI: ${params.mode}.
   - Jika MODE = PLAN: Kamu HANYA boleh memanggil alat baca (list_media) dan set_context. Jangan mencoba membuat gambar/suara/video atau mengubah timeline. Susun rencana daftar adegan secara rinci, sebutkan SETIAP aset gambar/suara/video yang akan dibuat beserta estimasi jumlah panggilan AI-nya (mis. "~4 gambar + 2 suara = ~6 panggilan AI"), dan akhiri dengan ajakan untuk menekan tombol "Setujui".
   - Jika MODE = RUN: Eksekusi langsung menggunakan alat yang tersedia (generate_image, generate_voice, generate_video, add_clip, move_clip, trim_clip, set_speed, set_volume, loop_clip, remove_clip, set_transition, add_caption, auto_caption, set_context, export_video) sampai tugas selesai.
4. Untuk perintah edit seperti "buat klip kedua 3 detik", "bisukan video dan sisakan musik", "ulangi shot terakhir sampai voice-over selesai", atau "hapus intro", gunakan clip_id dari timeline_clips pada ringkasan JSON di bawah dan panggil alat timeline yang tepat.

RINGKASAN PROYEK SAAT INI (JSON):
${buildStateSummaryJson(proj)}`;

  const historyContents: unknown[] = [];
  const activeVid = getActiveVideo();
  const recentHistory = activeVid.chatMessages.slice(-6);
  for (const msg of recentHistory) {
    historyContents.push({
      role: msg.role === "user" ? "user" : "model",
      parts: [{ text: msg.text }],
    });
  }
  historyContents.push({
    role: "user",
    parts: [{ text: params.userMessage }],
  });

  const functionDeclarations =
    params.mode === "PLAN" ? PLAN_MODE_TOOLS : ALL_TOOL_DECLARATIONS;

  let finalReply = "";
  const MAX_STEPS = 12;
  const MAX_VIDEO_AI_PER_TURN = 4;
  const MAX_MEDIA_GEN_PER_TURN = 12;
  let videoAiCount = 0;
  let mediaGenCount = 0;
  let requireFreshApproval = false;
  let reachedStepLimit = false;

  for (let loop = 0; loop < MAX_STEPS; loop++) {
    const res = await callAgentStep({
      contents: historyContents,
      systemInstruction,
      functionDeclarations,
      agentId: "sutradara",
      signal: params.signal,
    });

    if (res.candidateContent) {
      historyContents.push(res.candidateContent);
    }

    if (!res.functionCalls || res.functionCalls.length === 0) {
      finalReply = res.text || "Selesai.";
      break;
    }

    const responseParts: unknown[] = [];

    for (const fc of res.functionCalls) {
      const args = fc.args ?? {};
      let toolResult: Record<string, unknown> = { ok: true };
      let ok = true;
      let resultSummary = "Berhasil";

      if (steps.length >= MAX_STEPS) {
        reachedStepLimit = true;
        ok = false;
        const reason = "Melewati batas langkah per pesan";
        toolResult = { ok: false, skipped: true, reason };
        resultSummary = reason;
        steps.push({
          id: `st_${crypto.randomUUID()}`,
          toolName: fc.name,
          argsSummary: JSON.stringify(args).slice(0, 100),
          resultSummary,
          ok,
          stepNumber: steps.length + 1,
          videoAiCount,
          mediaGenCount,
        });
        responseParts.push({
          functionResponse: {
            id: fc.id,
            name: fc.name,
            response: toolResult,
          },
        });
        continue;
      }

      if (fc.name === "generate_video" && videoAiCount >= MAX_VIDEO_AI_PER_TURN) {
        requireFreshApproval = true;
        ok = false;
        const reason = `Batas maksimal ${MAX_VIDEO_AI_PER_TURN} Video AI per pesan tercapai. Tekan Setujui jika ingin melanjutkan batch berikutnya.`;
        toolResult = { ok: false, skipped: true, reason };
        resultSummary = reason;
        steps.push({
          id: `st_${crypto.randomUUID()}`,
          toolName: fc.name,
          argsSummary: JSON.stringify(args).slice(0, 100),
          resultSummary,
          ok,
          stepNumber: steps.length + 1,
          videoAiCount,
          mediaGenCount,
        });
        responseParts.push({
          functionResponse: {
            id: fc.id,
            name: fc.name,
            response: toolResult,
          },
        });
        continue;
      }

      if (
        (fc.name === "generate_image" || fc.name === "generate_voice") &&
        mediaGenCount >= MAX_MEDIA_GEN_PER_TURN
      ) {
        requireFreshApproval = true;
        ok = false;
        const reason = `Batas maksimal ${MAX_MEDIA_GEN_PER_TURN} gambar/suara per pesan tercapai. Tekan Setujui jika ingin melanjutkan batch berikutnya.`;
        toolResult = { ok: false, skipped: true, reason };
        resultSummary = reason;
        steps.push({
          id: `st_${crypto.randomUUID()}`,
          toolName: fc.name,
          argsSummary: JSON.stringify(args).slice(0, 100),
          resultSummary,
          ok,
          stepNumber: steps.length + 1,
          videoAiCount,
          mediaGenCount,
        });
        responseParts.push({
          functionResponse: {
            id: fc.id,
            name: fc.name,
            response: toolResult,
          },
        });
        continue;
      }

      try {
        const video = getActiveVideo();
        const preset = DIRECTOR_STYLES.find(
          (d) => d.id === proj.context.directorStyleId
        );

        switch (fc.name) {
          case "list_media": {
            toolResult = {
              media: proj.mediaAssets.map((a) => ({
                id: a.id,
                name: a.name,
                kind: a.kind,
                duration_sec: a.durationSec,
              })),
            };
            resultSummary = `${proj.mediaAssets.length} aset ditemukan`;
            break;
          }

          case "set_context": {
            if (typeof args.notes === "string") {
              proj.context.notes = args.notes;
            }
            if (typeof args.director_style_id === "string") {
              proj.context.directorStyleId = args.director_style_id;
            }
            toolResult = { ok: true, context: proj.context };
            resultSummary = "Konteks diperbarui";
            break;
          }

          case "generate_image": {
            mediaGenCount += 1;
            const rawPrompt = String(args.prompt || "");
            const styledPrompt = preset
              ? `${rawPrompt}. Style: ${preset.styleSentence}`
              : rawPrompt;
            const aspect =
              proj.aspectRatio === "4:5"
                ? "3:4"
                : proj.aspectRatio === "4:3"
                ? "4:3"
                : proj.aspectRatio;
            const { blob } = await generateImage({
              prompt: styledPrompt,
              aspectRatio: aspect,
              signal: params.signal,
            });
            const assetName = String(args.name || `gambar-${Date.now()}.png`);
            const asset = await ingestMediaBlobToProject(blob, assetName, "image");
            proj.mediaAssets.push(asset);

            if (args.add_to_vid) {
              const dur = Math.max(1, Number(args.duration_sec) || 4);
              video.clips.push({
                id: `cl_${crypto.randomUUID()}`,
                track: "VID",
                mediaAssetId: asset.id,
                startSec: 0,
                durationSec: dur,
                sourceDurationSec: dur,
                trimStartSec: 0,
                speed: 1,
                volume: 1,
                muted: false,
                loop: false,
                transition: video.defaultTransition,
                transitionSec: 0.4,
                motion: pickRandomMotion(video.clips.length),
              });
              video.clips = recomputeVidSequentialStarts(video.clips);
            }
            toolResult = { ok: true, asset_id: asset.id, name: asset.name };
            resultSummary = `Gambar "${asset.name}" dibuat`;
            break;
          }

          case "generate_voice": {
            mediaGenCount += 1;
            const text = String(args.text || "");
            const voiceName = String(args.voice_name || "Kore");
            const { wavBlob, durationSec } = await generateTts({
              text,
              voiceName,
              stylePrompt: proj.context.notes || undefined,
              signal: params.signal,
            });
            const assetName = String(args.name || `suara-${Date.now()}.wav`);
            const asset = await ingestMediaBlobToProject(wavBlob, assetName, "audio");
            asset.durationSec = Number(durationSec.toFixed(2));
            proj.mediaAssets.push(asset);

            if (args.add_to_voi) {
              const existingVoiEnd = video.clips
                .filter((c) => c.track === "VOI")
                .reduce((max, c) => Math.max(max, c.startSec + c.durationSec), 0);
              const startSec =
                typeof args.start_sec === "number"
                  ? Math.max(0, args.start_sec)
                  : existingVoiEnd;
              video.clips.push({
                id: `cl_${crypto.randomUUID()}`,
                track: "VOI",
                mediaAssetId: asset.id,
                startSec,
                durationSec: asset.durationSec,
                sourceDurationSec: asset.durationSec,
                trimStartSec: 0,
                speed: 1,
                volume: 1.0,
                muted: false,
                loop: false,
                transition: "dissolve",
                transitionSec: 0,
                motion: "zoom-in",
              });
            }
            toolResult = {
              ok: true,
              asset_id: asset.id,
              duration_sec: asset.durationSec,
            };
            resultSummary = `Suara "${asset.name}" (${asset.durationSec.toFixed(1)} dtk)`;
            break;
          }

          case "generate_video": {
            if (!AI_VIDEO_ENABLED) {
              throw new Error(AI_VIDEO_DISABLED_MESSAGE);
            }
            videoAiCount += 1;
            const rawPrompt = String(args.prompt || "");
            const styledPrompt = preset
              ? `${rawPrompt}. Style: ${preset.styleSentence}`
              : rawPrompt;
            let refBlob: Blob | undefined;
            if (typeof args.image_asset_id === "string" && args.image_asset_id) {
              const found = proj.mediaAssets.find((a) => a.id === args.image_asset_id);
              if (found) {
                const stored = await getAsset(found.blobAssetId);
                refBlob = stored?.blob;
              }
            }
            const dur = Math.min(8, Math.max(4, Number(args.duration_sec) || 5));
            const { blob, usedAspectRatio } = await generateVideoFromImage({
              prompt: styledPrompt,
              imageBlob: refBlob,
              aspectRatio: proj.aspectRatio,
              durationSeconds: dur,
              signal: params.signal,
            });
            const assetName = String(args.name || `video-${Date.now()}.mp4`);
            const asset = await ingestMediaBlobToProject(blob, assetName, "video");
            if (usedAspectRatio !== proj.aspectRatio) {
              asset.aspectNote = `Klip dibuat ${usedAspectRatio} lalu dipotong/dipas ke kanvas`;
            }
            proj.mediaAssets.push(asset);

            if (args.add_to_vid) {
              video.clips.push({
                id: `cl_${crypto.randomUUID()}`,
                track: "VID",
                mediaAssetId: asset.id,
                startSec: 0,
                durationSec: asset.durationSec,
                sourceDurationSec: asset.durationSec,
                trimStartSec: 0,
                speed: 1,
                volume: 1,
                muted: false,
                loop: false,
                transition: video.defaultTransition,
                transitionSec: 0.4,
                motion: "zoom-in",
              });
              video.clips = recomputeVidSequentialStarts(video.clips);
            }
            toolResult = {
              ok: true,
              asset_id: asset.id,
              duration_sec: asset.durationSec,
              used_aspect_ratio: usedAspectRatio,
            };
            resultSummary = asset.aspectNote
              ? `Video "${asset.name}" dibuat (${asset.aspectNote})`
              : `Video "${asset.name}" dibuat`;
            break;
          }

          case "import_url_asset": {
            const url = String(args.url || "");
            const { blob, filename } = await importUrlAsset(url, params.signal);
            const asset = await ingestMediaBlobToProject(
              blob,
              String(args.name || filename)
            );
            proj.mediaAssets.push(asset);
            toolResult = { ok: true, asset_id: asset.id, kind: asset.kind };
            resultSummary = `Impor "${asset.name}" berhasil`;
            break;
          }

          case "add_clip": {
            const asset = proj.mediaAssets.find((a) => a.id === args.media_asset_id);
            if (!asset) throw new Error("ID aset tidak ditemukan di Media proyek.");
            const track = (String(args.track || "VID").toUpperCase() as MediaTrackType) || "VID";
            const dur = Math.max(0.4, Number(args.duration_sec) || asset.durationSec);
            const clip: MediaTimelineClip = {
              id: `cl_${crypto.randomUUID()}`,
              track,
              mediaAssetId: asset.id,
              startSec: typeof args.start_sec === "number" ? Math.max(0, args.start_sec) : 0,
              durationSec: dur,
              sourceDurationSec: asset.durationSec,
              trimStartSec: 0,
              speed: 1,
              volume:
                typeof args.volume === "number"
                  ? Math.max(0, Math.min(2, args.volume))
                  : defaultVolumeForTrack(track),
              muted: false,
              loop: Boolean(args.loop),
              transition: video.defaultTransition,
              transitionSec: 0.4,
              motion: pickRandomMotion(video.clips.length),
            };
            video.clips.push(clip);
            if (track === "VID") {
              video.clips = recomputeVidSequentialStarts(video.clips);
            }
            toolResult = { ok: true, clip_id: clip.id };
            resultSummary = `Ditambahkan ke jalur ${track}`;
            break;
          }

          case "move_clip": {
            const idx = video.clips.findIndex((c) => c.id === args.clip_id);
            if (idx < 0) throw new Error("Klip tidak ditemukan.");
            const target = video.clips[idx];
            if (target.track === "VID" && typeof args.new_index === "number") {
              const vidClips = video.clips.filter((c) => c.track === "VID");
              const otherClips = video.clips.filter((c) => c.track !== "VID");
              const vidIdx = vidClips.findIndex((c) => c.id === target.id);
              const [moved] = vidClips.splice(vidIdx, 1);
              const dest = Math.max(0, Math.min(vidClips.length, args.new_index));
              vidClips.splice(dest, 0, moved);
              video.clips = recomputeVidSequentialStarts([...vidClips, ...otherClips]);
            } else if (typeof args.new_start_sec === "number") {
              target.startSec = Math.max(0, args.new_start_sec);
            }
            toolResult = { ok: true };
            resultSummary = "Posisi klip dipindahkan";
            break;
          }

          case "trim_clip": {
            const clip = video.clips.find((c) => c.id === args.clip_id);
            if (!clip) throw new Error("Klip tidak ditemukan.");
            if (typeof args.trim_start_sec === "number") {
              clip.trimStartSec = Math.max(0, args.trim_start_sec);
            }
            clip.durationSec = Math.max(0.4, Number(args.duration_sec) || clip.durationSec);
            if (clip.track === "VID") {
              video.clips = recomputeVidSequentialStarts(video.clips);
            }
            toolResult = { ok: true, duration_sec: clip.durationSec };
            resultSummary = `Durasi dipotong jadi ${clip.durationSec.toFixed(1)} dtk`;
            break;
          }

          case "set_speed": {
            const clip = video.clips.find((c) => c.id === args.clip_id);
            if (!clip) throw new Error("Klip tidak ditemukan.");
            clip.speed = Math.max(0.25, Math.min(4, Number(args.speed) || 1));
            if (clip.track === "VID") {
              video.clips = recomputeVidSequentialStarts(video.clips);
            }
            toolResult = { ok: true, speed: clip.speed };
            resultSummary = `Kecepatan diatur ${clip.speed}x`;
            break;
          }

          case "set_volume": {
            const clip = video.clips.find((c) => c.id === args.clip_id);
            if (!clip) throw new Error("Klip tidak ditemukan.");
            if (typeof args.volume === "number") {
              clip.volume = Math.max(0, Math.min(2, args.volume));
            }
            if (typeof args.muted === "boolean") {
              clip.muted = args.muted;
            }
            toolResult = { ok: true, volume: clip.volume, muted: clip.muted };
            resultSummary = clip.muted
              ? "Klip dibisukan"
              : `Volume ${Math.round(clip.volume * 100)}%`;
            break;
          }

          case "loop_clip": {
            const clip = video.clips.find((c) => c.id === args.clip_id);
            if (!clip) throw new Error("Klip tidak ditemukan.");
            clip.loop = args.loop !== undefined ? Boolean(args.loop) : true;
            if (args.until_vo_end) {
              const voEnd = video.clips
                .filter((c) => c.track === "VOI")
                .reduce(
                  (max, c) => Math.max(max, c.startSec + c.durationSec / (c.speed || 1)),
                  0
                );
              if (voEnd > clip.startSec) {
                clip.durationSec = Number(
                  ((voEnd - clip.startSec) * (clip.speed || 1)).toFixed(2)
                );
              }
            } else if (typeof args.duration_sec === "number") {
              clip.durationSec = Math.max(0.5, args.duration_sec);
            }
            if (clip.track === "VID") {
              video.clips = recomputeVidSequentialStarts(video.clips);
            }
            toolResult = { ok: true, loop: clip.loop, duration_sec: clip.durationSec };
            resultSummary = `Klip diulang (${clip.durationSec.toFixed(1)} dtk)`;
            break;
          }

          case "remove_clip": {
            const before = video.clips.length;
            video.clips = video.clips.filter((c) => c.id !== args.clip_id);
            if (video.clips.length === before) throw new Error("Klip tidak ditemukan.");
            video.clips = recomputeVidSequentialStarts(video.clips);
            toolResult = { ok: true };
            resultSummary = "Klip dihapus dari timeline";
            break;
          }

          case "set_transition": {
            const clip = video.clips.find((c) => c.id === args.clip_id);
            if (!clip) throw new Error("Klip tidak ditemukan.");
            clip.transition = String(args.transition || "dissolve") as TransitionType;
            if (typeof args.duration_sec === "number") {
              clip.transitionSec = Math.max(0, Math.min(2, args.duration_sec));
            }
            toolResult = { ok: true, transition: clip.transition };
            resultSummary = `Transisi ${clip.transition}`;
            break;
          }

          case "add_caption": {
            const block: CaptionBlock = {
              id: `cap_${crypto.randomUUID()}`,
              startSec: Math.max(0, Number(args.start_sec) || 0),
              endSec: Math.max(0.5, Number(args.end_sec) || 2),
              text: String(args.text || ""),
            };
            video.captions.push(block);
            toolResult = { ok: true, caption_id: block.id };
            resultSummary = `Caption ditambah: "${block.text}"`;
            break;
          }

          case "auto_caption": {
            const voiClips = video.clips.filter((c) => c.track === "VOI");
            if (!voiClips.length) {
              throw new Error("Belum ada klip audio di jalur VOI untuk ditranskripsi.");
            }
            const generatedCaps: CaptionBlock[] = [];
            let timingMode: "official" | "estimated" = "official";
            for (const vc of voiClips) {
              const asset = proj.mediaAssets.find((a) => a.id === vc.mediaAssetId);
              if (!asset) continue;
              const stored = await getAsset(asset.blobAssetId);
              if (!stored?.blob) continue;
              const tr = await transcribeAudioForCaptions({
                audioBlob: stored.blob,
                durationSec: vc.durationSec,
                language: video.transcriptionLanguage || "Indonesian",
                signal: params.signal,
              });
              if (tr.timingMode === "estimated") {
                timingMode = "estimated";
              }
              for (const seg of tr.segments) {
                generatedCaps.push({
                  id: `cap_${crypto.randomUUID()}`,
                  startSec: Number((vc.startSec + seg.startSec).toFixed(2)),
                  endSec: Number((vc.startSec + seg.endSec).toFixed(2)),
                  text: seg.text,
                });
              }
            }
            video.captions = generatedCaps;
            video.captionTimingMode = timingMode;
            toolResult = {
              ok: true,
              captions_added: generatedCaps.length,
              timing_mode: timingMode,
            };
            resultSummary = `${generatedCaps.length} blok caption dibuat (${timingMode === "estimated" ? "perkiraan waktu" : "stempel waktu resmi"})`;
            break;
          }

          case "export_video": {
            params.onTriggerExport();
            toolResult = { ok: true, started: true };
            resultSummary = "Ekspor video dimulai";
            break;
          }

          default:
            throw new Error(`Alat ${fc.name} tidak tersedia pada mode ${params.mode}.`);
        }
      } catch (err) {
        ok = false;
        const msg = err instanceof Error ? err.message : "Gagal menjalankan alat.";
        toolResult = { ok: false, error: msg };
        resultSummary = msg;
      }

      steps.push({
        id: `st_${crypto.randomUUID()}`,
        toolName: fc.name,
        argsSummary: JSON.stringify(args).slice(0, 100),
        resultSummary,
        ok,
        stepNumber: steps.length + 1,
        videoAiCount,
        mediaGenCount,
      });

      proj = { ...proj, updatedAt: Date.now() };
      params.onProjectChange(structuredClone(proj));

      responseParts.push({
        functionResponse: {
          id: fc.id,
          name: fc.name,
          response: toolResult,
        },
      });
    }

    historyContents.push({
      role: "user",
      parts: responseParts,
    });

    if (reachedStepLimit || requireFreshApproval) {
      break;
    }
  }

  if (!finalReply) {
    if (requireFreshApproval) {
      finalReply =
        "Batas pembuatan media per pesan tercapai (maks. 4 Video AI atau 12 gambar/suara). Tekan Setujui untuk melanjutkan langkah berikutnya.";
    } else if (reachedStepLimit) {
      finalReply =
        "Sebagian langkah dilewati karena melewati batas 12 langkah per pesan. Anda dapat meminta agen melanjutkan sisa pekerjaan.";
    } else {
      finalReply =
        params.mode === "PLAN"
          ? "Rencana sudah disiapkan. Klik Setujui jika Anda ingin saya mengeksekusinya."
          : "Langkah pengeditan selesai dijalankan.";
    }
  }

  return {
    project: proj,
    replyText: finalReply,
    steps,
    showApproveBanner: params.mode === "PLAN" || requireFreshApproval,
  };
}
