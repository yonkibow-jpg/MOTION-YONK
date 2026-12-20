import { ChangeEvent, useEffect, useState } from "react";
import {
  Film,
  FolderOpen,
  Grid,
  Image as ImageIcon,
  List,
  Loader2,
  Lock,
  Music,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { BlobAudio, BlobImage, BlobVideo } from "../shared/BlobMedia";
import { DIRECTOR_STYLES } from "../../config/styles";
import { TTS_VOICES } from "../../config/models";
import {
  AI_VIDEO_DISABLED_MESSAGE,
  AI_VIDEO_ENABLED,
  AiApiError,
  generateImage,
  generateTts,
  generateVideoFromImage,
} from "../../lib/ai";
import { DEEPINFRA_MISSING_KEY_MESSAGE } from "../../config/deepinfra";
import { useImageProviderStatus } from "../../lib/imageProvider";
import { DeepInfraMissingKeyNotice } from "../shared/DeepInfraFallbackBanner";
import { getAsset, LibraryItem, listLibrary } from "../../lib/store";
import { ingestMediaBlobToProject } from "../../lib/mediaStudioUtils";
import { MediaStudioAsset, MediaTrackType } from "../../types/mediaStudio";

interface MediaTabProps {
  assets: MediaStudioAsset[];
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5" | "4:3";
  directorStyleId: string;
  onAddAssets: (newAssets: MediaStudioAsset[]) => void;
  onRemoveAsset: (id: string) => void;
  onAddToTimeline: (asset: MediaStudioAsset, track: MediaTrackType) => void;
}

export function MediaTab({
  assets,
  aspectRatio,
  directorStyleId,
  onAddAssets,
  onRemoveAsset,
  onAddToTimeline,
}: MediaTabProps) {
  const imageProviderStatus = useImageProviderStatus();
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createKind, setCreateKind] = useState<"image" | "voice" | "video">("image");
  const [createPrompt, setCreatePrompt] = useState("");
  const [createName, setCreateName] = useState("");
  const [createVoice, setCreateVoice] = useState("Kore");
  const [createRefImgId, setCreateRefImgId] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    if (libraryOpen) {
      listLibrary().then(setLibraryItems).catch(() => {});
    }
  }, [libraryOpen]);

  const handleUploadFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    const added: MediaStudioAsset[] = [];
    for (const file of files) {
      const asset = await ingestMediaBlobToProject(file, file.name);
      added.push(asset);
    }
    onAddAssets(added);
    e.target.value = "";
  };

  const handleImportFromLibrary = async (item: LibraryItem) => {
    const stored = await getAsset(item.assetId);
    if (!stored?.blob) return;
    const asset = await ingestMediaBlobToProject(stored.blob, item.title, item.kind);
    onAddAssets([asset]);
    setLibraryOpen(false);
  };

  const handleGenerateMedia = async () => {
    if (createKind === "video" && !AI_VIDEO_ENABLED) {
      setCreateError(AI_VIDEO_DISABLED_MESSAGE);
      return;
    }
    if (createKind === "image" && imageProviderStatus.missingDeepInfraKey) {
      setCreateError(DEEPINFRA_MISSING_KEY_MESSAGE);
      return;
    }
    if (!createPrompt.trim()) {
      setCreateError("Isi deskripsi atau teks terlebih dahulu.");
      return;
    }
    setCreateError("");
    setCreating(true);
    const preset = DIRECTOR_STYLES.find((d) => d.id === directorStyleId);
    try {
      if (createKind === "image") {
        const prompt = preset
          ? `${createPrompt.trim()}. Style: ${preset.styleSentence}`
          : createPrompt.trim();
        const ratio =
          aspectRatio === "4:5" ? "3:4" : aspectRatio === "4:3" ? "4:3" : aspectRatio;
        const { blob } = await generateImage({ prompt, aspectRatio: ratio });
        const asset = await ingestMediaBlobToProject(
          blob,
          createName.trim() || `Gambar ${assets.length + 1}.png`,
          "image"
        );
        onAddAssets([asset]);
      } else if (createKind === "voice") {
        const { wavBlob, durationSec } = await generateTts({
          text: createPrompt.trim(),
          voiceName: createVoice,
        });
        const asset = await ingestMediaBlobToProject(
          wavBlob,
          createName.trim() || `Suara ${assets.length + 1}.wav`,
          "audio"
        );
        asset.durationSec = Number(durationSec.toFixed(2));
        onAddAssets([asset]);
      } else {
        let refBlob: Blob | undefined;
        if (createRefImgId) {
          const found = assets.find((a) => a.id === createRefImgId);
          if (found) {
            const st = await getAsset(found.blobAssetId);
            refBlob = st?.blob;
          }
        }
        const prompt = preset
          ? `${createPrompt.trim()}. Style: ${preset.styleSentence}`
          : createPrompt.trim();
        const { blob, usedAspectRatio } = await generateVideoFromImage({
          prompt,
          imageBlob: refBlob,
          aspectRatio,
          durationSeconds: 5,
        });
        const asset = await ingestMediaBlobToProject(
          blob,
          createName.trim() || `Video ${assets.length + 1}.mp4`,
          "video"
        );
        if (usedAspectRatio !== aspectRatio) {
          asset.aspectNote = `Klip dibuat ${usedAspectRatio} lalu dipotong/dipas ke kanvas`;
        }
        onAddAssets([asset]);
      }
      setCreateOpen(false);
      setCreatePrompt("");
      setCreateName("");
    } catch (err) {
      if (err instanceof AiApiError) {
        setCreateError(err.message);
      } else {
        setCreateError(err instanceof Error ? err.message : "Gagal membuat media.");
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-zinc-50">Media proyek</h2>
          <p className="text-xs text-zinc-400">
            Taruh file di mana saja untuk mengunggah. Efek suara dan musik latar ditambahkan lewat unggahan atau Pustaka.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 cursor-pointer whitespace-nowrap shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>Unggah</span>
            <input
              type="file"
              multiple
              accept="image/*,audio/*,video/*"
              className="hidden"
              onChange={handleUploadFiles}
            />
          </label>

          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Dari Pustaka</span>
          </button>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Buat</span>
          </button>

          <div className="inline-flex p-0.5 rounded-lg bg-[#090B0F] border border-white/10">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`p-1.5 rounded-md ${
                viewMode === "grid" ? "bg-white/12 text-white" : "text-zinc-400"
              }`}
              title="Tampilan Grid"
            >
              <Grid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`p-1.5 rounded-md ${
                viewMode === "list" ? "bg-white/12 text-white" : "text-zinc-400"
              }`}
              title="Tampilan List"
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {assets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/14 bg-[#11141B]/60 p-10 text-center space-y-2">
          <p className="text-sm font-medium text-zinc-200">
            Belum ada aset di proyek ini
          </p>
          <p className="text-xs text-zinc-400">
            Taruh file gambar, video, atau audio di mana saja, ambil dari Pustaka, atau klik Buat untuk membuat aset AI.
          </p>
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {assets.map((asset) => (
            <div
              key={asset.id}
              className="rounded-xl bg-[#11141B] border border-white/8 overflow-hidden flex flex-col justify-between"
            >
              <div className="aspect-video bg-[#090B0F] border-b border-white/6 flex items-center justify-center overflow-hidden">
                {asset.kind === "image" && (
                  <BlobImage
                    assetId={asset.blobAssetId}
                    alt={asset.name}
                    className="w-full h-full object-cover"
                  />
                )}
                {asset.kind === "video" && (
                  <BlobVideo
                    assetId={asset.blobAssetId}
                    className="w-full h-full object-contain"
                  />
                )}
                {asset.kind === "audio" && (
                  <div className="p-3 w-full space-y-2">
                    <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                      <Music className="w-3.5 h-3.5 text-blue-400" />
                      <span className="truncate">{asset.name}</span>
                    </div>
                    <BlobAudio assetId={asset.blobAssetId} />
                  </div>
                )}
              </div>

              <div className="p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-100 truncate">
                    {asset.name}
                  </span>
                  <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                    {asset.durationSec.toFixed(1)}s
                  </span>
                </div>
                {asset.aspectNote && (
                  <p className="text-[10px] text-amber-300/90 leading-snug">
                    {asset.aspectNote}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  {asset.kind !== "audio" ? (
                    <button
                      type="button"
                      onClick={() => onAddToTimeline(asset, "VID")}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-blue-600/20 text-blue-300 hover:bg-blue-600/30"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Ke VID</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onAddToTimeline(asset, "VOI")}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-blue-600/20 text-blue-300 hover:bg-blue-600/30"
                      >
                        <Plus className="w-3 h-3" />
                        <span>VOI</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddToTimeline(asset, "SFX")}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                      >
                        <Plus className="w-3 h-3" />
                        <span>SFX</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddToTimeline(asset, "MUS")}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                      >
                        <Plus className="w-3 h-3" />
                        <span>MUS</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveAsset(asset.id)}
                    className="ml-auto p-1 rounded text-zinc-500 hover:text-rose-400"
                    title="Hapus aset dari proyek"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl bg-[#11141B] border border-white/8 divide-y divide-white/6">
          {assets.map((asset) => {
            const Icon =
              asset.kind === "video"
                ? Film
                : asset.kind === "audio"
                ? Music
                : ImageIcon;
            return (
              <div
                key={asset.id}
                className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 text-zinc-400 shrink-0" />
                  <span className="text-zinc-100 truncate">{asset.name}</span>
                  <span className="text-xs font-mono text-zinc-500 shrink-0">
                    {asset.kind.toUpperCase()} · {asset.durationSec.toFixed(1)} dtk
                  </span>
                  {asset.aspectNote && (
                    <span className="text-[10px] text-amber-300/90 truncate">
                      ({asset.aspectNote})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {asset.kind !== "audio" ? (
                    <button
                      type="button"
                      onClick={() => onAddToTimeline(asset, "VID")}
                      className="px-2.5 py-1 rounded text-xs bg-blue-600/20 text-blue-300 hover:bg-blue-600/30"
                    >
                      + VID
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onAddToTimeline(asset, "VOI")}
                        className="px-2 py-1 rounded text-xs bg-blue-600/20 text-blue-300"
                      >
                        + VOI
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddToTimeline(asset, "SFX")}
                        className="px-2 py-1 rounded text-xs bg-amber-500/20 text-amber-300"
                      >
                        + SFX
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddToTimeline(asset, "MUS")}
                        className="px-2 py-1 rounded text-xs bg-emerald-500/20 text-emerald-300"
                      >
                        + MUS
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveAsset(asset.id)}
                    className="p-1 text-zinc-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Dari Pustaka */}
      {libraryOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setLibraryOpen(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-[#11141B] border border-white/12 p-5 space-y-4 max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-100">
                Ambil dari Pustaka
              </h3>
              <button
                type="button"
                onClick={() => setLibraryOpen(false)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-white/8 flex-1">
              {libraryItems.length === 0 ? (
                <p className="text-sm text-zinc-400 py-8 text-center">
                  Pustaka belum memiliki item tersimpan.
                </p>
              ) : (
                libraryItems.map((item) => (
                  <div
                    key={item.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-100 truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-zinc-400 font-mono">
                        {item.tool} · {item.kind}
                        {typeof item.durationSec === "number"
                          ? ` · ${item.durationSec.toFixed(1)}s`
                          : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleImportFromLibrary(item)}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
                    >
                      Tambahkan
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Buat Media AI */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setCreateOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[#11141B] border border-white/12 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-100">
                Buat Media AI (~1 panggilan AI)
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "image", label: "Gambar" },
                    { id: "voice", label: "Suara (TTS)" },
                    { id: "video", label: "Video AI" },
                  ] as const
                ).map((k) => {
                  const isDisabled = k.id === "video" && !AI_VIDEO_ENABLED;
                  return (
                    <button
                      key={k.id}
                      type="button"
                      disabled={isDisabled}
                      title={isDisabled ? AI_VIDEO_DISABLED_MESSAGE : undefined}
                      onClick={() => {
                        if (isDisabled) return;
                        setCreateKind(k.id);
                      }}
                      className={`inline-flex items-center justify-center gap-1 py-2 rounded-lg text-xs font-medium border ${
                        isDisabled
                          ? "bg-[#090B0F] border-white/8 text-zinc-500 opacity-60 cursor-not-allowed"
                          : createKind === k.id
                          ? "bg-blue-600 text-white border-blue-500"
                          : "bg-[#090B0F] border-white/8 text-zinc-300"
                      }`}
                    >
                      {isDisabled && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
                      <span>{k.label}</span>
                    </button>
                  );
                })}
              </div>
              {!AI_VIDEO_ENABLED && (
                <p className="text-[11px] text-amber-200/90 flex items-center gap-1.5">
                  <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>{AI_VIDEO_DISABLED_MESSAGE}</span>
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Nama aset (opsional)
              </label>
              <input
                type="text"
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder="Mis. Adegan pembuka"
                className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100"
              />
            </div>

            {createKind === "voice" && (
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Suara narator
                </label>
                <select
                  value={createVoice}
                  onChange={(e) => setCreateVoice(e.target.value)}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} — {v.description}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {createKind === "video" && (
              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Gambar awal (opsional)
                </label>
                <select
                  value={createRefImgId}
                  onChange={(e) => setCreateRefImgId(e.target.value)}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100"
                >
                  <option value="">Tanpa gambar (Text-to-Video)</option>
                  {assets
                    .filter((a) => a.kind === "image")
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                {createKind === "voice" ? "Teks narasi" : "Deskripsi visual"}
              </label>
              <textarea
                rows={3}
                value={createPrompt}
                onChange={(e) => setCreatePrompt(e.target.value)}
                placeholder={
                  createKind === "voice"
                    ? "Tulis kalimat yang akan dibacakan..."
                    : "Deskripsikan adegan..."
                }
                className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100"
              />
            </div>

            <DeepInfraMissingKeyNotice
              missingKey={createKind === "image" && imageProviderStatus.missingDeepInfraKey}
            />

            {createError && (
              <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span>{createError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={
                  creating ||
                  (createKind === "image" && imageProviderStatus.missingDeepInfraKey)
                }
                title={
                  createKind === "image" && imageProviderStatus.missingDeepInfraKey
                    ? DEEPINFRA_MISSING_KEY_MESSAGE
                    : undefined
                }
                onClick={handleGenerateMedia}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {creating
                    ? "Membuat..."
                    : createKind === "image" && imageProviderStatus.isDeepInfra
                    ? `Buat 1 gambar ${imageProviderStatus.costSuffix(1)}`
                    : `Buat sekarang (skor biaya ${createKind === "video" ? 15 : 1})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
