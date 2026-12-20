import { useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  RotateCcw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import {
  AgentCostSummary,
  AgentCriticReport,
  AgentPromptCheckResult,
  AgentStoryBible,
  AgentTempo,
  AgentVoiceDirection,
  formatVoiceDirectionLabel,
  SharedStoryBible,
} from "../../lib/agents";

interface AgentPlanSummaryCardProps {
  toolLabel: string;
  bible: AgentStoryBible;
  sharedBible?: SharedStoryBible | null;
  projectLighting?: string;
  criticReport?: AgentCriticReport | null;
  preGenCheck?: AgentPromptCheckResult | null;
  costSummary: AgentCostSummary;
  onSyncSharedBible?: () => void;
  sharedSyncedNotice?: string;
  criticNoteExtra?: string;
  costNoteExtra?: string;
  promptEngineerIsAi?: boolean;
}

export function AgentPlanSummaryCard({
  toolLabel,
  bible,
  sharedBible,
  projectLighting,
  criticReport,
  preGenCheck,
  costSummary,
  onSyncSharedBible,
  sharedSyncedNotice,
  criticNoteExtra,
  costNoteExtra,
  promptEngineerIsAi = false,
}: AgentPlanSummaryCardProps) {
  const [expanded, setExpanded] = useState(true);

  const mergedIssues: string[] = [];
  for (const iss of criticReport?.issues ?? []) {
    if (iss && !mergedIssues.includes(iss)) mergedIssues.push(iss);
  }
  for (const w of preGenCheck?.warnings ?? []) {
    if (w && !mergedIssues.includes(w)) mergedIssues.push(w);
  }

  const isRejected =
    mergedIssues.length > 0 ||
    (criticReport ? !criticReport.passed : false) ||
    (preGenCheck ? !preGenCheck.passed : false);
  const isRepaired =
    !isRejected &&
    (Boolean(criticReport?.repairedOnce) ||
      Boolean(criticReport && criticReport.repairReasons.length > 0));
  const activeLighting = (projectLighting ?? bible.lighting ?? "").trim();
  const sharedCharCount = sharedBible?.characters.length ?? bible.characters.length;
  const sharedLocation = sharedBible?.location || bible.location || "-";

  const planTitle = promptEngineerIsAi
    ? "Rencana 2 Agen AI + 5 Pemeriksa"
    : "Rencana 1 Agen AI + 6 Pemeriksa";

  return (
    <section
      aria-label={`Ringkasan ${planTitle} MotionKu`}
      className="rounded-xl bg-[#11141B] border border-white/10 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
          <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="font-semibold text-zinc-100">
            {planTitle} · {toolLabel}
          </span>
          <span aria-hidden="true" className="text-zinc-600">
            ·
          </span>
          <span className="font-mono tabular-nums text-blue-300">
            {costSummary.label}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {onSyncSharedBible && (
            <button
              type="button"
              onClick={onSyncSharedBible}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 hover:bg-white/12 transition-colors whitespace-nowrap shrink-0"
            >
              <BookOpen className="w-3.5 h-3.5 text-blue-400" />
              <span>{sharedSyncedNotice || "Simpan ke Buku Bersama"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:bg-white/6 transition-colors whitespace-nowrap shrink-0"
          >
            <span>{expanded ? "Ringkas" : "Detail pemeriksa"}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-3 pt-1">
          {/* Daftar ringkas 1 Agen AI + 6 Pemeriksa lokal (ketujuh nama ditampilkan jujur) */}
          <div className="rounded-lg bg-[#090B0F] border border-white/8 p-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2 text-[11px]">
              <div className="space-y-0.5">
                <div className="font-semibold text-zinc-100">Penulis Cerita</div>
                <div className="text-blue-300">Agen AI · 1 panggilan LLM</div>
              </div>
              <div className="space-y-0.5">
                <div className="font-semibold text-zinc-100">Sutradara</div>
                <div className="text-zinc-400">Pemeriksa lokal (bukan AI)</div>
              </div>
              <div className="space-y-0.5">
                <div className="font-semibold text-zinc-100">Pengarah Suara</div>
                <div className="text-zinc-400">Pemeriksa lokal (bukan AI)</div>
              </div>
              <div className="space-y-0.5">
                <div className="font-semibold text-zinc-100">Penjaga Konsistensi</div>
                <div className="text-zinc-400">Pemeriksa lokal (bukan AI)</div>
              </div>
              <div className="space-y-0.5">
                <div className="font-semibold text-zinc-100">Prompt Engineer</div>
                <div className={promptEngineerIsAi ? "text-blue-300" : "text-zinc-400"}>
                  {promptEngineerIsAi
                    ? "Agen AI · 1 panggilan LLM / frame"
                    : "Pemeriksa lokal (bukan AI)"}
                </div>
              </div>
              <div className="space-y-0.5">
                <div className="font-semibold text-zinc-100">Kritikus</div>
                <div className="text-zinc-400">
                  Pemeriksa lokal (bukan AI) · ulang LLM hanya jika frame kosong
                </div>
              </div>
              <div className="space-y-0.5">
                <div className="font-semibold text-zinc-100">Penjaga Biaya</div>
                <div className="text-zinc-400">Pemeriksa lokal (bukan AI)</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Penjaga Konsistensi */}
            <div className="rounded-lg bg-[#090B0F] border border-white/8 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                <BookOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span>Penjaga Konsistensi (Buku Bersama)</span>
              </div>
              <p className="text-[10px] text-zinc-500">Pemeriksa lokal (bukan AI)</p>
              <p className="text-xs text-zinc-300 font-mono tabular-nums">
                {sharedCharCount} karakter · Lokasi tetap: {sharedLocation}
              </p>
              <p className="text-[11px] text-zinc-400 line-clamp-2">
                Cahaya proyek ini (per proyek): {activeLighting || "Belum ditentukan"}
              </p>
              <p className="text-[10px] text-zinc-500">
                Buku bersama hanya menyimpan karakter &amp; lokasi tetap; cahaya proyek lain tidak menimpa proyek ini.
              </p>
            </div>

            {/* Kritikus / Pengecek Kualitas */}
            <div
              className={`rounded-lg bg-[#090B0F] border p-3 space-y-1.5 ${
                isRejected
                  ? "border-rose-500/45"
                  : isRepaired
                  ? "border-amber-500/35"
                  : "border-emerald-500/25"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                {isRejected ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                ) : isRepaired ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                )}
                <span>Kritikus / Pengecek Kualitas</span>
              </div>
              <p className="text-[10px] text-zinc-500">
                Pemeriksa lokal (bukan AI) · ulang LLM hanya jika frame kosong
              </p>
              <p
                className={`text-xs leading-relaxed ${
                  isRejected ? "text-rose-200 font-medium" : "text-zinc-200"
                }`}
              >
                {isRejected
                  ? criticReport?.summary ||
                    `Ditolak Kritikus (${mergedIssues.length} masalah): perbaiki sebelum generate.`
                  : criticReport?.summary ||
                    "Lolos cek Kritikus (konsistensi, durasi ≤ 8 dtk, gaya & rasio)."}
              </p>
              {mergedIssues.length > 0 && (
                <ul className="space-y-0.5 text-[11px] text-rose-300 list-disc pl-4">
                  {mergedIssues.map((issue, i) => (
                    <li key={i}>{issue}</li>
                  ))}
                </ul>
              )}
              {criticReport && criticReport.repairReasons.length > 0 && (
                <ul className="space-y-0.5 text-[11px] text-amber-300/90 list-disc pl-4">
                  {criticReport.repairReasons.map((reason, i) => (
                    <li key={i}>{reason}</li>
                  ))}
                </ul>
              )}
              {isRejected ? (
                <p className="text-[11px] text-rose-300/90 font-medium">
                  Tombol generate ditahan Kritikus sampai masalah di atas diperbaiki.
                </p>
              ) : preGenCheck ? (
                <p className="text-[11px] text-emerald-300">
                  Cek pra-generate lolos ({preGenCheck.checkedItems} item siap).
                </p>
              ) : null}
              {criticNoteExtra && (
                <p className="text-[10px] text-zinc-400 leading-relaxed pt-1 border-t border-white/6">
                  {criticNoteExtra}
                </p>
              )}
            </div>

            {/* Penjaga Biaya */}
            <div className="rounded-lg bg-[#090B0F] border border-white/8 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                <Wallet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Penjaga Biaya</span>
              </div>
              <p className="text-[10px] text-zinc-500">Pemeriksa lokal (bukan AI)</p>
              <p className="text-xs text-zinc-200 font-mono tabular-nums">
                {costSummary.label}
              </p>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Pengaman kuota aktif: jika kuota gambar habis, proses gambar langsung dihentikan tanpa mengulang panggilan gagal.
              </p>
              {costNoteExtra && (
                <p className="text-[10px] text-amber-200/90 leading-relaxed pt-1 border-t border-white/6">
                  {costNoteExtra}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

interface PromptPreviewPanelProps {
  label?: string;
  assembledImagePrompt: string;
  customImagePrompt?: string;
  onChangeCustomPrompt: (value: string | undefined) => void;
  videoPrompt?: string;
  ttsStylePrompt?: string;
  consistencyInjected?: string[];
  cameraAngle?: string;
  cameraMotion?: string;
  tempo?: AgentTempo;
  transitionNote?: string;
  voiceDirection?: AgentVoiceDirection;
  targetVideoModel?: string;
  modelFormulaLabel?: string;
  negativePrompt?: string;
  supportsNegativePrompt?: boolean;
  negativePromptNote?: string;
  modelDurationRatioNote?: string;
  modelCostNote?: string;
  onRewritePromptWithAi?: () => void;
  rewritingPrompt?: boolean;
}

export function PromptPreviewPanel({
  label = "Lihat prompt",
  assembledImagePrompt,
  customImagePrompt,
  onChangeCustomPrompt,
  videoPrompt,
  ttsStylePrompt,
  consistencyInjected = [],
  cameraAngle,
  cameraMotion,
  tempo,
  transitionNote,
  voiceDirection,
  targetVideoModel,
  modelFormulaLabel,
  negativePrompt,
  supportsNegativePrompt,
  negativePromptNote,
  modelDurationRatioNote,
  modelCostNote,
  onRewritePromptWithAi,
  rewritingPrompt = false,
}: PromptPreviewPanelProps) {
  const [open, setOpen] = useState(false);
  const isCustom = customImagePrompt !== undefined;
  const displayedPrompt = isCustom ? (customImagePrompt ?? "") : assembledImagePrompt;

  return (
    <div className="rounded-lg bg-[#090B0F] border border-white/8 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-300 hover:text-blue-200 transition-colors whitespace-nowrap shrink-0"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>{label}</span>
          {open ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
          {cameraAngle && <span>Kamera: {cameraAngle}</span>}
          {tempo && (
            <>
              <span aria-hidden="true">·</span>
              <span>Tempo: {tempo}</span>
            </>
          )}
          {isCustom && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-300">Diedit manual</span>
            </>
          )}
        </div>
      </div>

      {open && (
        <div className="px-3 pb-3 pt-2 border-t border-white/8 space-y-2.5 text-xs">
          {(cameraMotion || transitionNote) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-zinc-300 bg-[#11141B] rounded-lg p-2.5 border border-white/6">
              {cameraMotion && (
                <div>
                  <span className="text-zinc-500 block">Gerak kamera (Sutradara):</span>
                  <span>{cameraMotion}</span>
                </div>
              )}
              {transitionNote && (
                <div>
                  <span className="text-zinc-500 block">Sambungan adegan:</span>
                  <span>{transitionNote}</span>
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-[11px] font-medium text-zinc-300">
                Prompt gambar final (Prompt Engineer + Penjaga Konsistensi — bisa diedit)
              </label>
              <div className="flex items-center gap-2">
                {onRewritePromptWithAi && (
                  <button
                    type="button"
                    disabled={rewritingPrompt}
                    onClick={onRewritePromptWithAi}
                    className="inline-flex items-center gap-1 text-[11px] text-blue-300 hover:text-blue-200 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <span>
                      {rewritingPrompt
                        ? "Menulis prompt..."
                        : "Tulis ulang AI (1 pgl teks)"}
                    </span>
                  </button>
                )}
                {isCustom && (
                  <button
                    type="button"
                    onClick={() => onChangeCustomPrompt(undefined)}
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-100 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset otomatis</span>
                  </button>
                )}
              </div>
            </div>
            <textarea
              rows={4}
              value={displayedPrompt}
              onChange={(e) => onChangeCustomPrompt(e.target.value)}
              placeholder="Prompt gambar final kosong — isi prompt atau klik Reset otomatis"
              className="w-full rounded-lg bg-[#11141B] border border-white/12 px-2.5 py-2 text-xs text-zinc-100 font-mono leading-relaxed focus:outline-none focus:border-blue-500"
            />
            {!displayedPrompt.trim() && (
              <p className="mt-1 text-[11px] text-rose-300">
                Prompt gambar final kosong — Kritikus menolak generate sampai diisi atau klik Reset otomatis.
              </p>
            )}
            {consistencyInjected.length > 0 && (
              <p className="mt-1 text-[11px] text-emerald-300">
                Penjaga Konsistensi menyertakan: {consistencyInjected.join(", ")}.
              </p>
            )}
          </div>

          {voiceDirection && (
            <div className="rounded-lg bg-[#11141B] border border-white/6 p-2.5 space-y-1">
              <div className="text-[11px] font-medium text-zinc-200">
                Arahan suara:{" "}
                <span className="font-normal text-zinc-300">
                  {formatVoiceDirectionLabel(voiceDirection)}
                </span>
              </div>
              {ttsStylePrompt && (
                <p className="text-[11px] font-mono text-zinc-400 break-words">
                  stylePrompt: {ttsStylePrompt}
                </p>
              )}
            </div>
          )}

          {(videoPrompt || targetVideoModel) && (
            <div className="rounded-lg bg-[#11141B] border border-white/6 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-medium text-zinc-200">
                  {targetVideoModel
                    ? `Prompt gerak video — ${targetVideoModel}`
                    : "Prompt gerak video (Sutradara + Prompt Engineer)"}
                </div>
                {modelFormulaLabel && (
                  <span className="text-[10px] font-mono text-blue-300">
                    {modelFormulaLabel}
                  </span>
                )}
              </div>

              {videoPrompt ? (
                <p className="text-[11px] font-mono text-zinc-300 whitespace-pre-wrap break-words leading-relaxed">
                  {videoPrompt}
                </p>
              ) : (
                <p className="text-[11px] text-rose-300">
                  Prompt gerak video kosong karena deskripsi adegan belum diisi.
                </p>
              )}

              {targetVideoModel && (
                <div className="pt-2 border-t border-white/6 space-y-1.5">
                  <div>
                    <div className="text-[11px] font-medium text-zinc-300">
                      Yang tidak boleh muncul (negative prompt)
                    </div>
                    {supportsNegativePrompt ? (
                      <p className="mt-1 rounded bg-[#090B0F] border border-white/6 px-2 py-1.5 text-[11px] font-mono text-zinc-300 whitespace-pre-wrap break-words leading-relaxed">
                        {negativePrompt?.trim() ||
                          "blurry, distorted limbs, flickering, warped face, sudden outfit change, extra fingers, text, subtitles, watermark"}
                      </p>
                    ) : (
                      <p className="mt-0.5 text-[11px] text-zinc-500 italic">
                        {negativePromptNote ||
                          "Model ini tidak memakai kolom negative prompt terpisah (dikosongkan)."}
                      </p>
                    )}
                  </div>

                  {modelDurationRatioNote && (
                    <p className="text-[10px] text-zinc-400 leading-relaxed">
                      <span className="text-zinc-300 font-medium">Batas durasi/rasio:</span>{" "}
                      {modelDurationRatioNote}
                    </p>
                  )}

                  {modelCostNote && (
                    <p className="text-[10px] text-amber-200/90 leading-relaxed">
                      <span className="font-medium">Catatan biaya:</span> {modelCostNote}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
