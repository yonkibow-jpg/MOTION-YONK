import { useState } from "react";
import { BookmarkPlus, Check, Download, Film, Loader2, Wand2 } from "lucide-react";
import { BlobVideo } from "./BlobMedia";
import { convertWebmToMp4 } from "../../lib/assembler";

interface VideoResultPanelProps {
  title: string;
  videoBlob: Blob;
  extension: "mp4" | "webm";
  durationSec: number;
  aspectRatio: string;
  onSaveToLibrary: (blob: Blob, ext: "mp4" | "webm") => Promise<void>;
  onConvertedMp4?: (mp4Blob: Blob) => void;
  onSendToMediaStudio?: () => Promise<void> | void;
}

export function VideoResultPanel({
  title,
  videoBlob,
  extension,
  durationSec,
  aspectRatio,
  onSaveToLibrary,
  onConvertedMp4,
  onSendToMediaStudio,
}: VideoResultPanelProps) {
  const [converting, setConverting] = useState(false);
  const [convertPct, setConvertPct] = useState(0);
  const [convertError, setConvertError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [sendingStudio, setSendingStudio] = useState(false);

  const safeFileBase =
    (title || "motionku-video")
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-|-$/g, "") || "motionku-video";

  const handleDownload = () => {
    const url = URL.createObjectURL(videoBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeFileBase}.${extension}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleConvert = async () => {
    setConverting(true);
    setConvertPct(0);
    setConvertError("");
    try {
      const mp4 = await convertWebmToMp4(videoBlob, (r) =>
        setConvertPct(Math.round(r * 100))
      );
      onConvertedMp4?.(mp4);
      setSaved(false);
    } catch (err) {
      setConvertError(
        err instanceof Error
          ? `Gagal mengonversi ke MP4: ${err.message}`
          : "Gagal mengonversi WebM ke MP4."
      );
    } finally {
      setConverting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveToLibrary(videoBlob, extension);
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl bg-[#11141B] border border-white/10 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-zinc-50 flex items-center gap-2">
            <Film className="w-4 h-4 text-blue-400" />
            <span>Hasil Video</span>
          </h3>
          <p className="text-xs text-zinc-400 font-mono tabular-nums mt-0.5">
            {extension.toUpperCase()} · {durationSec.toFixed(1)} dtk · {aspectRatio}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Unduh {extension.toUpperCase()}</span>
          </button>

          {extension === "webm" && (
            <button
              type="button"
              disabled={converting}
              onClick={handleConvert}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {converting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {converting
                  ? `Mengonversi MP4 (${convertPct}%)`
                  : "Konversi ke MP4"}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={saving || saved}
            onClick={handleSave}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              saved
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : "bg-white/8 text-zinc-100 hover:bg-white/14"
            }`}
          >
            {saved ? (
              <Check className="w-4 h-4" />
            ) : (
              <BookmarkPlus className="w-4 h-4" />
            )}
            <span>{saved ? "Tersimpan di Pustaka" : "Simpan ke Pustaka"}</span>
          </button>

          {onSendToMediaStudio && (
            <button
              type="button"
              disabled={sendingStudio}
              onClick={async () => {
                setSendingStudio(true);
                try {
                  await onSendToMediaStudio();
                } finally {
                  setSendingStudio(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {sendingStudio ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wand2 className="w-4 h-4 text-blue-400" />
              )}
              <span>Kirim ke Media Studio</span>
            </button>
          )}
        </div>
      </div>

      {convertError && (
        <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
          {convertError}
        </p>
      )}

      <div className="rounded-xl overflow-hidden bg-black border border-white/8 flex justify-center">
        <BlobVideo
          blob={videoBlob}
          className="max-h-[480px] w-full object-contain"
        />
      </div>
    </div>
  );
}
