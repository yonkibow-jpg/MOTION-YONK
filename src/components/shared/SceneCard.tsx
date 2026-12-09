import { ArrowDown, ArrowUp, Plus, RefreshCw, Trash2 } from "lucide-react";
import { BlobAudio, BlobImage } from "./BlobMedia";

export interface SceneCardProps {
  index: number;
  total: number;
  narration?: string;
  imagePrompt: string;
  durationSec?: number;
  imageAssetId?: string;
  audioAssetId?: string;
  isRegeneratingImage?: boolean;
  narrationReadOnly?: boolean;
  onChangeNarration?: (value: string) => void;
  onChangePrompt: (value: string) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onAddBelow: () => void;
  onDelete: () => void;
  onRegenerateImage?: () => void;
}

export function SceneCard({
  index,
  total,
  narration,
  imagePrompt,
  durationSec,
  imageAssetId,
  audioAssetId,
  isRegeneratingImage,
  narrationReadOnly,
  onChangeNarration,
  onChangePrompt,
  onMoveUp,
  onMoveDown,
  onAddBelow,
  onDelete,
  onRegenerateImage,
}: SceneCardProps) {
  return (
    <div className="rounded-xl bg-[#11141B] border border-white/8 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <span className="font-mono font-semibold text-zinc-100 tabular-nums">
            Adegan {index + 1}
          </span>
          {typeof durationSec === "number" && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {durationSec.toFixed(1)} dtk
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onMoveUp}
            disabled={index === 0}
            title="Geser ke atas"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/6 disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onMoveDown}
            disabled={index === total - 1}
            title="Geser ke bawah"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/6 disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <ArrowDown className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onAddBelow}
            title="Tambah adegan di bawah"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-300 hover:text-zinc-50 hover:bg-white/6 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah di bawah</span>
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={total <= 1}
            title="Hapus adegan"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className={imageAssetId ? "lg:col-span-8 space-y-3" : "lg:col-span-12 space-y-3"}>
          {typeof narration === "string" && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-zinc-400">
                  Teks narasi {narrationReadOnly ? "(sesuai naskah asli)" : ""}
                </label>
                <span className="text-xs text-zinc-500 font-mono tabular-nums">
                  {narration.trim() ? narration.trim().split(/\s+/).length : 0} kata
                </span>
              </div>
              <textarea
                rows={2}
                value={narration}
                readOnly={narrationReadOnly}
                onChange={(e) => onChangeNarration?.(e.target.value)}
                placeholder="Tulis kalimat narasi untuk adegan ini..."
                className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 read-only:opacity-80"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">
              Prompt gambar
            </label>
            <textarea
              rows={2}
              value={imagePrompt}
              onChange={(e) => onChangePrompt(e.target.value)}
              placeholder="Deskripsikan komposisi visual adegan ini..."
              className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          {audioAssetId && (
            <div className="pt-1">
              <BlobAudio assetId={audioAssetId} />
            </div>
          )}
        </div>

        {imageAssetId && (
          <div className="lg:col-span-4 flex flex-col gap-2">
            <div className="relative rounded-lg overflow-hidden border border-white/10 bg-[#090B0F] aspect-video">
              <BlobImage
                assetId={imageAssetId}
                alt={`Adegan ${index + 1}`}
                className="w-full h-full object-cover"
              />
            </div>
            {onRegenerateImage && (
              <button
                type="button"
                disabled={isRegeneratingImage}
                onClick={onRegenerateImage}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isRegeneratingImage ? "animate-spin" : ""}`}
                />
                <span>
                  {isRegeneratingImage ? "Membuat ulang..." : "Coba ulang gambar"}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
