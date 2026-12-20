import { AlertTriangle, ShieldAlert } from "lucide-react";
import { CostEstimate, SessionCostLimitCheck } from "../../lib/cost";
import { formatCostScore } from "../../lib/usage";

interface ConfirmCostProps {
  open: boolean;
  estimate: CostEstimate | null;
  limitCheck?: SessionCostLimitCheck | null;
  warningText?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmCost({
  open,
  estimate,
  limitCheck,
  warningText,
  onCancel,
  onConfirm,
}: ConfirmCostProps) {
  if (!open || !estimate) return null;

  const isLimitExceeded = Boolean(limitCheck?.exceeded);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-cost-title"
    >
      <div
        className={`w-full max-w-md rounded-2xl bg-[#131720] p-6 space-y-4 border ${
          isLimitExceeded ? "border-rose-500/50" : "border-white/12"
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`p-2.5 rounded-xl shrink-0 ${
              isLimitExceeded
                ? "bg-rose-500/15 text-rose-400"
                : "bg-amber-500/15 text-amber-400"
            }`}
          >
            {isLimitExceeded ? (
              <ShieldAlert className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
          </div>
          <div>
            <h2
              id="confirm-cost-title"
              className="text-base font-semibold text-zinc-50"
            >
              {isLimitExceeded
                ? "Batas skor biaya hari ini terlampaui"
                : estimate.isHighCost
                ? "Konfirmasi penggunaan model berbiaya tinggi"
                : "Konfirmasi jumlah panggilan AI"}
            </h2>
            <p className="mt-1 text-sm text-zinc-300">{estimate.label}</p>
            <p className="mt-1 text-xs text-zinc-400">{estimate.detail}</p>
            <p className="mt-1.5 text-xs font-mono tabular-nums text-blue-300">
              Estimasi skor biaya: {formatCostScore(estimate.score)}
            </p>

            {isLimitExceeded && limitCheck && limitCheck.limit !== null && (
              <div className="mt-3 rounded-xl bg-rose-500/15 border border-rose-500/35 px-3 py-2.5 text-xs text-rose-200 leading-relaxed">
                Skor biaya hari ini saat ini ({formatCostScore(limitCheck.currentScore)}) + estimasi langkah ini ({formatCostScore(limitCheck.estimateScore)}) ={" "}
                <strong className="font-mono">{formatCostScore(limitCheck.projectedScore)}</strong>, melebihi batas Anda ({formatCostScore(limitCheck.limit)}).
              </div>
            )}

            {warningText && (
              <p className="mt-2 text-xs text-amber-300 leading-relaxed">
                {warningText}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg text-sm font-medium text-zinc-300 bg-white/6 hover:bg-white/12 transition-colors whitespace-nowrap shrink-0"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 rounded-lg text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 ${
              isLimitExceeded
                ? "bg-rose-600 hover:bg-rose-500"
                : "bg-blue-600 hover:bg-blue-500"
            }`}
          >
            {isLimitExceeded ? "Tetap lanjutkan" : "Ya, jalankan"}
          </button>
        </div>
      </div>
    </div>
  );
}
