import { AlertCircle, CheckCircle2, Clock, Loader2, RefreshCw, XCircle } from "lucide-react";
import { QueueItemState } from "../../lib/queue";

interface ProgressListProps {
  title: string;
  items: QueueItemState[];
  running: boolean;
  onCancel?: () => void;
  onRetryItem?: (id: string) => void;
  onRetryAllFailed?: () => void;
}

export function ProgressList({
  title,
  items,
  running,
  onCancel,
  onRetryItem,
  onRetryAllFailed,
}: ProgressListProps) {
  if (!items.length) return null;

  const doneCount = items.filter((i) => i.status === "done").length;
  const errorCount = items.filter((i) => i.status === "error").length;

  return (
    <div className="rounded-xl bg-[#11141B] border border-white/10 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
          <p className="text-xs text-zinc-400 font-mono tabular-nums mt-0.5">
            {doneCount}/{items.length} selesai
            {errorCount > 0 ? ` · ${errorCount} gagal` : ""}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {errorCount > 0 && !running && onRetryAllFailed && (
            <button
              type="button"
              onClick={onRetryAllFailed}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Coba lagi yang gagal</span>
            </button>
          )}
          {running && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 transition-colors whitespace-nowrap shrink-0"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Batalkan</span>
            </button>
          )}
        </div>
      </div>

      <div className="h-1.5 w-full rounded-full bg-white/8 overflow-hidden">
        <div
          className="h-full bg-blue-500 transition-all duration-300"
          style={{ width: `${Math.round((doneCount / items.length) * 100)}%` }}
        />
      </div>

      <div className="divide-y divide-white/6 max-h-64 overflow-y-auto pr-1">
        {items.map((item) => (
          <div
            key={item.id}
            className="py-2 flex items-center justify-between gap-3 text-sm"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {item.status === "waiting" && (
                <Clock className="w-4 h-4 text-zinc-500 shrink-0" />
              )}
              {item.status === "running" && (
                <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
              )}
              {item.status === "done" && (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              {item.status === "error" && (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              {item.status === "cancelled" && (
                <XCircle className="w-4 h-4 text-zinc-500 shrink-0" />
              )}

              <div className="min-w-0">
                <p className="text-zinc-200 truncate">{item.label}</p>
                {item.error && (
                  <p className="text-xs text-rose-400 mt-0.5">{item.error}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`text-xs font-medium ${
                  item.status === "done"
                    ? "text-emerald-400"
                    : item.status === "running"
                    ? "text-blue-400"
                    : item.status === "error"
                    ? "text-rose-400"
                    : "text-zinc-500"
                }`}
              >
                {item.status === "waiting"
                  ? "Menunggu"
                  : item.status === "running"
                  ? item.attempt > 1
                    ? `Jalan (coba ${item.attempt})`
                    : "Jalan"
                  : item.status === "done"
                  ? "Selesai"
                  : item.status === "error"
                  ? "Gagal"
                  : "Dibatalkan"}
              </span>

              {item.status === "error" && !running && onRetryItem && (
                <button
                  type="button"
                  onClick={() => onRetryItem(item.id)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14 transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Coba lagi</span>
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
