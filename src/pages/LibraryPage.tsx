import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  BookOpen,
  CheckSquare,
  Download,
  Eye,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Music,
  Search,
  Square,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { BlobAudio, BlobImage, BlobVideo } from "../components/shared/BlobMedia";
import { BridgeMediaPayload } from "../lib/mediaStudioUtils";
import {
  AssetKind,
  deleteLibraryItem,
  getAsset,
  LibraryItem,
  listLibrary,
  ToolKind,
} from "../lib/store";

type FilterKind = "all" | AssetKind | "komik";
type FilterTool = "all" | ToolKind;

interface LibraryPageProps {
  onSendToMediaStudio?: (payload: BridgeMediaPayload) => Promise<void>;
}

const TOOL_NAMES: Record<ToolKind, string> = {
  "narrated-video": "Narrated video",
  storyboard: "Storyboard",
  comic: "Comic",
  series: "Series",
  "media-studio": "Media Studio",
};

export function LibraryPage({ onSendToMediaStudio }: LibraryPageProps) {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState<FilterKind>("all");
  const [toolFilter, setToolFilter] = useState<FilterTool>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [zipping, setZipping] = useState(false);
  const [openingStudioId, setOpeningStudioId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<LibraryItem | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<LibraryItem | null>(null);

  const loadItems = async () => {
    setLoading(true);
    try {
      const list = await listLibrary();
      setItems(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadItems();
  }, []);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (typeFilter === "komik") {
        if (item.tool !== "comic") return false;
      } else if (typeFilter !== "all") {
        if (item.kind !== typeFilter) return false;
      }
      if (toolFilter !== "all" && item.tool !== toolFilter) return false;
      if (q && !item.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, typeFilter, toolFilter, searchQuery]);

  const getExtFromMime = (mimeType: string) => {
    if (mimeType.includes("mp4")) return "mp4";
    if (mimeType.includes("webm")) return "webm";
    if (mimeType.includes("wav")) return "wav";
    if (mimeType.includes("mpeg")) return "mp3";
    return "png";
  };

  const handleDownload = async (item: LibraryItem) => {
    const asset = await getAsset(item.assetId);
    if (!asset?.blob) return;
    const ext = getExtFromMime(asset.mimeType);
    const url = URL.createObjectURL(asset.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${item.title.toLowerCase().replace(/[^a-z0-9-_]+/gi, "-") || "motionku"}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleBatchDownloadZip = async () => {
    const chosen = filtered.filter((i) => selectedIds.has(i.id));
    if (!chosen.length) return;
    setZipping(true);
    try {
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      for (let idx = 0; idx < chosen.length; idx++) {
        const item = chosen[idx];
        const asset = await getAsset(item.assetId);
        if (!asset?.blob) continue;
        const ext = getExtFromMime(asset.mimeType);
        const safeName =
          item.title.toLowerCase().replace(/[^a-z0-9-_]+/gi, "-") || `aset-${idx + 1}`;
        zip.file(`${String(idx + 1).padStart(2, "0")}-${safeName}.${ext}`, asset.blob);
      }
      const blob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pustaka-motionku-${chosen.length}-file.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } finally {
      setZipping(false);
    }
  };

  const handleOpenInMediaStudio = async (item: LibraryItem) => {
    if (!onSendToMediaStudio) return;
    setOpeningStudioId(item.id);
    try {
      const asset = await getAsset(item.assetId);
      if (!asset?.blob) return;
      const ext = getExtFromMime(asset.mimeType);
      const ar =
        item.aspectRatio === "9:16" ||
        item.aspectRatio === "16:9" ||
        item.aspectRatio === "1:1" ||
        item.aspectRatio === "4:5" ||
        item.aspectRatio === "4:3"
          ? item.aspectRatio
          : "16:9";
      await onSendToMediaStudio({
        title: item.title,
        aspectRatio: ar,
        clips: [
          {
            kind: item.kind,
            blob: asset.blob,
            durationSec: item.durationSec || (item.kind === "image" ? 4 : 5),
            name: `${item.title}.${ext}`,
            track: item.kind === "audio" ? "VOI" : "VID",
          },
        ],
      });
    } finally {
      setOpeningStudioId(null);
    }
  };

  const confirmDelete = async () => {
    if (!confirmDeleteItem) return;
    await deleteLibraryItem(confirmDeleteItem.id, confirmDeleteItem.assetId);
    if (previewItem?.id === confirmDeleteItem.id) setPreviewItem(null);
    setItems((prev) => prev.filter((i) => i.id !== confirmDeleteItem.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(confirmDeleteItem.id);
      return next;
    });
    setConfirmDeleteItem(null);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((item) => selectedIds.has(item.id));

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
            Pustaka
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Semua video, gambar, audio, dan komik tersimpan lokal di browser Anda.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.size > 0 && (
            <button
              type="button"
              disabled={zipping}
              onClick={handleBatchDownloadZip}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {zipping ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Archive className="w-3.5 h-3.5" />
              )}
              <span>Unduh dipilih ({selectedIds.size}) ZIP</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap p-1 rounded-xl bg-[#11141B] border border-white/8">
          {(
            [
              { id: "all", label: "Semua" },
              { id: "video", label: "Video" },
              { id: "image", label: "Gambar" },
              { id: "audio", label: "Audio" },
              { id: "komik", label: "Komik" },
            ] as Array<{ id: FilterKind; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                typeFilter === tab.id
                  ? "bg-blue-600 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative min-w-[180px] flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama hasil..."
              className="w-full rounded-lg bg-[#11141B] border border-white/10 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          <select
            value={toolFilter}
            onChange={(e) => setToolFilter(e.target.value as FilterTool)}
            aria-label="Filter tool asal"
            className="rounded-lg bg-[#11141B] border border-white/10 px-3 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
          >
            <option value="all">Semua tool asal</option>
            <option value="narrated-video">Narrated video</option>
            <option value="storyboard">Storyboard</option>
            <option value="comic">Comic</option>
            <option value="series">Series</option>
            <option value="media-studio">Media Studio</option>
          </select>

          {filtered.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (allFilteredSelected) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(filtered.map((f) => f.id)));
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#11141B] border border-white/10 text-zinc-300 hover:text-white whitespace-nowrap shrink-0"
            >
              {allFilteredSelected ? (
                <CheckSquare className="w-3.5 h-3.5 text-blue-400" />
              ) : (
                <Square className="w-3.5 h-3.5" />
              )}
              <span>{allFilteredSelected ? "Batal pilih" : "Pilih semua"}</span>
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-64 rounded-xl bg-[#11141B] border border-white/8 animate-pulse"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-[#11141B] border border-white/8 p-12 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-white/6 flex items-center justify-center mx-auto text-zinc-400">
            <FolderOpen className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold text-zinc-100">
            {items.length === 0 ? "Pustaka masih kosong" : "Tidak ada hasil yang cocok"}
          </h2>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            {items.length === 0
              ? 'Setelah selesai berkarya di tool mana pun, klik "Simpan ke Pustaka" agar muncul di sini.'
              : "Coba ubah filter tipe, tool asal, atau kata pencarian Anda."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((item) => {
            const Icon =
              item.tool === "comic"
                ? BookOpen
                : item.kind === "video"
                ? Film
                : item.kind === "audio"
                ? Music
                : ImageIcon;
            const isSelected = selectedIds.has(item.id);

            return (
              <div
                key={item.id}
                className={`rounded-xl bg-[#11141B] border overflow-hidden flex flex-col justify-between transition-colors ${
                  isSelected ? "border-blue-500/70" : "border-white/8"
                }`}
              >
                <div className="relative aspect-video bg-[#090B0F] border-b border-white/6 overflow-hidden flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => toggleSelect(item.id)}
                    aria-label={`Pilih ${item.title}`}
                    className="absolute top-2 left-2 z-10 p-1 rounded-md bg-black/70 text-zinc-200 hover:text-white"
                  >
                    {isSelected ? (
                      <CheckSquare className="w-4 h-4 text-blue-400" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>

                  {item.kind === "video" && (
                    <BlobVideo
                      assetId={item.assetId}
                      className="w-full h-full object-contain"
                    />
                  )}
                  {item.kind === "image" && (
                    <BlobImage
                      assetId={item.assetId}
                      alt={item.title}
                      className="w-full h-full object-cover"
                    />
                  )}
                  {item.kind === "audio" && (
                    <div className="p-4 w-full space-y-2">
                      <div className="flex items-center gap-2 text-xs text-zinc-400 pl-6">
                        <Music className="w-4 h-4 text-blue-400" />
                        <span>Audio tersimpan</span>
                      </div>
                      <BlobAudio assetId={item.assetId} />
                    </div>
                  )}
                </div>

                <div className="p-4 space-y-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <Icon className="w-3.5 h-3.5 text-zinc-400" />
                      <span>{TOOL_NAMES[item.tool] ?? item.tool}</span>
                      {typeof item.durationSec === "number" && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {item.durationSec.toFixed(1)} dtk
                          </span>
                        </>
                      )}
                      {item.aspectRatio && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{item.aspectRatio}</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 text-sm font-semibold text-zinc-100 truncate">
                      {item.title}
                    </h3>
                    <p className="text-xs text-zinc-500 font-mono mt-0.5">
                      {new Date(item.createdAt).toLocaleDateString("id-ID", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setPreviewItem(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 whitespace-nowrap shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Pratinjau</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-blue-600/20 text-blue-300 hover:bg-blue-600/30 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Unduh</span>
                    </button>
                    {onSendToMediaStudio && (
                      <button
                        type="button"
                        disabled={openingStudioId === item.id}
                        onClick={() => handleOpenInMediaStudio(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {openingStudioId === item.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5 text-blue-400" />
                        )}
                        <span>Media Studio</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteItem(item)}
                      title="Hapus dari Pustaka"
                      className="ml-auto p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="max-w-4xl w-full rounded-2xl bg-[#11141B] border border-white/12 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-zinc-100 truncate">
                {previewItem.title}
              </h2>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl overflow-hidden bg-black flex justify-center">
              {previewItem.kind === "video" && (
                <BlobVideo
                  assetId={previewItem.assetId}
                  className="max-h-[70vh] w-full object-contain"
                />
              )}
              {previewItem.kind === "image" && (
                <BlobImage
                  assetId={previewItem.assetId}
                  alt={previewItem.title}
                  className="max-h-[70vh] w-auto object-contain"
                />
              )}
              {previewItem.kind === "audio" && (
                <div className="p-6 w-full">
                  <BlobAudio assetId={previewItem.assetId} />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDeleteItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setConfirmDeleteItem(null)}
        >
          <div
            className="max-w-md w-full rounded-2xl bg-[#11141B] border border-white/12 p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-semibold text-zinc-100">
              Hapus dari Pustaka?
            </h2>
            <p className="text-sm text-zinc-400">
              Item &ldquo;<span className="text-zinc-200">{confirmDeleteItem.title}</span>&rdquo; akan dihapus permanen dari penyimpanan lokal browser Anda.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500"
              >
                Hapus permanen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
