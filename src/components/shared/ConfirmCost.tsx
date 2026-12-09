import { AlertTriangle } from "lucide-react";
import { CostEstimate } from "../../lib/cost";

interface ConfirmCostProps {
  open: boolean;
  estimate: CostEstimate | null;
  warningText?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmCost({
  open,
  estimate,
  warningText,
  onCancel,
  onConfirm,
}: ConfirmCostProps) {
  if (!open || !estimate) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-cost-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#131720] border border-white/12 p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-400 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h2
              id="confirm-cost-title"
              className="text-base font-semibold text-zinc-50"
            >
              {estimate.isHighCost
                ? "Konfirmasi penggunaan model berbiaya tinggi"
                : "Konfirmasi jumlah panggilan AI"}
            </h2>
            <p className="mt-1 text-sm text-zinc-300">{estimate.label}</p>
            <p className="mt-1 text-xs text-zinc-400">{estimate.detail}</p>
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
            className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            Ya, jalankan
          </button>
        </div>
      </div>
    </div>
  );
}
