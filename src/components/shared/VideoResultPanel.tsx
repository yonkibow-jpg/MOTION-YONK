import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Download,
  Film,
  Loader2,
  Wand2,
  XCircle,
} from "lucide-react";
import { BlobVideo } from "./BlobMedia";
import { convertWebmToMp4, estimateMp4ConvertSeconds } from "../../lib/assembler";

interface VideoResultPanelProps {
  title: string;
  videoBlob: Blob;
  extension: "mp4" | "webm";
  durationSec: number;
  aspectRatio: string;
  tabInterrupted?: boolean;
  alreadySaved?: boolean;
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
  tabInterrupted,
  alreadySaved,
  onSaveToLibrary,
  onConvertedMp4,
  onSendToMediaStudio,
}: VideoResultPanelProps) {
  const [converting, setConverting] = useState(false);
  const [convertPct, setConvertPct] = useState(0);
  const [convertError, setConvertError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(Boolean(alreadySaved));
  const [sendingStudio, setSendingStudio] = useState(false);
  const convertAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSaved(Boolean(alreadySaved));
  }, [videoBlob, alreadySaved]);

  const safeFileBase =
    (title || "motionku-video")
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-|-$/g, "") || "motionku-video";

  const estSeconds = estimateMp4ConvertSeconds(durationSec);

  const handleDownload = () => {
    const url = URL.createObjectURL(videoBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeFileBase}.${extension}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleConvert = async () => {
    const ctrl = new AbortController();
    convertAbortRef.current = ctrl;
    setConverting(true);
    setConvertPct(0);
    setConvertError("");
    try {
      const mp4 = await convertWebmToMp4(
        videoBlob,
        (r) => setConvertPct(Math.round(r * 100)),
        ctrl.signal
      );
      onConvertedMp4?.(mp4);
      setSaved(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setConvertError(
          "Konversi ke MP4 dibatalkan. Berkas WebM asli tetap bisa diunduh lewat tombol 'Unduh WEBM'."
        );
      } else {
        const msg = err instanceof Error ? err.message : "Gagal mengonversi WebM ke MP4.";
        setConvertError(
          `Gagal mengonversi ke MP4: ${msg}. Anda tetap bisa mengunduh berkas WebM asli.`
        );
      }
    } finally {
      convertAbortRef.current = null;
      setConverting(false);
    }
  };

  const handleCancelConvert = () => {
    convertAbortRef.current?.abort();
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
      {tabInterrupted && (
        <div className="rounded-xl bg-amber-500/15 border border-amber-500/40 px-4 py-3 flex items-start gap-2.5 text-sm text-amber-200">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Render sempat terhenti karena tab disembunyikan</p>
            <p className="text-xs text-amber-200/80 mt-0.5">
              Periksa pratinjau video di bawah. Jika ada bagian yang kurang pas, ulangi render dan biarkan tab ini tetap terlihat sampai selesai.
            </p>
          </div>
        </div>
      )}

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

          {extension === "webm" && !converting && (
            <button
              type="button"
              onClick={handleConvert}
              title={`Perkiraan waktu konversi: ~${estSeconds} detik`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-white/8 text-zinc-100 hover:bg-white/14 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Konversi ke MP4 (~{estSeconds} dtk)</span>
            </button>
          )}

          {extension === "webm" && converting && (
            <>
              <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-white/8 text-zinc-200 whitespace-nowrap shrink-0">
                <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                <span>Mengonversi MP4 ({convertPct}%)</span>
              </span>
              <button
                type="button"
                onClick={handleCancelConvert}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 transition-colors whitespace-nowrap shrink-0"
              >
                <XCircle className="w-4 h-4" />
                <span>Batalkan konversi</span>
              </button>
            </>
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
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <span>{convertError}</span>
          {extension === "webm" && (
            <button
              type="button"
              onClick={handleDownload}
              className="px-2.5 py-1 rounded bg-white/10 text-zinc-100 hover:bg-white/20 font-medium whitespace-nowrap"
            >
              Unduh WebM asli
            </button>
          )}
        </div>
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
