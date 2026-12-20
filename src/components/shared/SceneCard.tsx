import { ArrowDown, ArrowUp, Loader2, Plus, RefreshCw, Trash2, Volume2 } from "lucide-react";
import { BlobAudio, BlobImage } from "./BlobMedia";
import { PromptPreviewPanel } from "./AgentInspector";
import { AgentTempo, AgentVoiceDirection } from "../../lib/agents";

export interface SceneCardProps {
  index: number;
  total: number;
  narration?: string;
  imagePrompt: string;
  cameraAngle?: string;
  cameraMotion?: string;
  tempo?: AgentTempo;
  transitionNote?: string;
  voiceDirection?: AgentVoiceDirection;
  assembledPrompt?: string;
  customPrompt?: string;
  videoPrompt?: string;
  ttsStylePrompt?: string;
  consistencyInjected?: string[];
  durationSec?: number;
  imageAssetId?: string;
  audioAssetId?: string;
  isRegeneratingImage?: boolean;
  isRenderingAudio?: boolean;
  narrationReadOnly?: boolean;
  criticError?: string;
  onChangeNarration?: (value: string) => void;
  onChangePrompt: (value: string) => void;
  onChangeCustomPrompt?: (value: string | undefined) => void;
  onChangeDirector?: (patch: {
    cameraAngle?: string;
    cameraMotion?: string;
    tempo?: AgentTempo;
    transitionNote?: string;
  }) => void;
  onChangeVoiceDirection?: (dir: AgentVoiceDirection) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onAddBelow: () => void;
  onDelete: () => void;
  onRegenerateImage?: () => void;
  onRenderAudioOnly?: () => void;
}

export function SceneCard({
  index,
  total,
  narration,
  imagePrompt,
  cameraAngle,
  cameraMotion,
  tempo,
  transitionNote,
  voiceDirection,
  assembledPrompt,
  customPrompt,
  videoPrompt,
  ttsStylePrompt,
  consistencyInjected,
  durationSec,
  imageAssetId,
  audioAssetId,
  isRegeneratingImage,
  isRenderingAudio,
  narrationReadOnly,
  criticError,
  onChangeNarration,
  onChangePrompt,
  onChangeCustomPrompt,
  onChangeDirector,
  onChangeVoiceDirection,
  onMoveUp,
  onMoveDown,
  onAddBelow,
  onDelete,
  onRegenerateImage,
  onRenderAudioOnly,
}: SceneCardProps) {
  return (
    <div className="rounded-xl bg-[#11141B] border border-white/8 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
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
          {cameraAngle && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-zinc-300">{cameraAngle}</span>
            </>
          )}
          {tempo && (
            <>
              <span aria-hidden="true">·</span>
              <span>Tempo {tempo}</span>
            </>
          )}
          {voiceDirection && (
            <>
              <span aria-hidden="true">·</span>
              <span>Suara: {voiceDirection.emotion}</span>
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
              Deskripsi visual adegan (Prompt dasar)
            </label>
            <textarea
              rows={2}
              value={imagePrompt}
              onChange={(e) => onChangePrompt(e.target.value)}
              placeholder="Deskripsikan komposisi visual adegan ini..."
              className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
            />
            {criticError && (
              <p className="mt-1.5 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                {criticError}
              </p>
            )}
          </div>

          {(onChangeDirector || onChangeVoiceDirection) && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
              {onChangeDirector && (
                <>
                  <div>
                    <label className="block text-[11px] text-zinc-500 mb-1">
                      Kamera (Sutradara)
                    </label>
                    <input
                      type="text"
                      value={cameraAngle ?? ""}
                      onChange={(e) => onChangeDirector({ cameraAngle: e.target.value })}
                      className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-500 mb-1">
                      Tempo adegan
                    </label>
                    <select
                      value={tempo ?? "sedang"}
                      onChange={(e) =>
                        onChangeDirector({ tempo: e.target.value as AgentTempo })
                      }
                      className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                    >
                      <option value="lambat">Lambat</option>
                      <option value="sedang">Sedang</option>
                      <option value="cepat">Cepat</option>
                    </select>
                  </div>
                </>
              )}
              {onChangeVoiceDirection && voiceDirection && (
                <>
                  <div>
                    <label className="block text-[11px] text-zinc-500 mb-1">
                      Emosi suara
                    </label>
                    <input
                      type="text"
                      value={voiceDirection.emotion}
                      onChange={(e) =>
                        onChangeVoiceDirection({ ...voiceDirection, emotion: e.target.value })
                      }
                      className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-500 mb-1">
                      Kecepatan & jeda suara
                    </label>
                    <select
                      value={voiceDirection.pace}
                      onChange={(e) =>
                        onChangeVoiceDirection({
                          ...voiceDirection,
                          pace: e.target.value as AgentVoiceDirection["pace"],
                        })
                      }
                      className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
                    >
                      <option value="lambat">Lambat</option>
                      <option value="normal">Normal</option>
                      <option value="cepat">Cepat</option>
                    </select>
                  </div>
                </>
              )}
            </div>
          )}

          {onChangeCustomPrompt && (
            <PromptPreviewPanel
              assembledImagePrompt={assembledPrompt ?? ""}
              customImagePrompt={customPrompt}
              onChangeCustomPrompt={onChangeCustomPrompt}
              videoPrompt={videoPrompt}
              ttsStylePrompt={ttsStylePrompt}
              consistencyInjected={consistencyInjected}
              cameraAngle={cameraAngle}
              cameraMotion={cameraMotion}
              tempo={tempo}
              transitionNote={transitionNote}
              voiceDirection={voiceDirection}
            />
          )}

          {(onRenderAudioOnly || audioAssetId) && (
            <div className="pt-1 flex flex-wrap items-center gap-3">
              {onRenderAudioOnly && (
                <button
                  type="button"
                  disabled={isRenderingAudio}
                  onClick={onRenderAudioOnly}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600/20 text-blue-300 border border-blue-500/30 hover:bg-blue-600/30 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  {isRenderingAudio ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isRenderingAudio
                      ? "Merender suara..."
                      : "Render suara adegan ini saja"}
                  </span>
                </button>
              )}
              {audioAssetId && (
                <div className="flex-1 min-w-[220px]">
                  <BlobAudio assetId={audioAssetId} />
                </div>
              )}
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
