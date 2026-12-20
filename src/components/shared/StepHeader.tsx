import { ArrowLeft, Check, Lock } from "lucide-react";

export interface StepItem {
  number: number;
  label: string;
  disabled?: boolean;
  disabledReason?: string;
}

interface StepHeaderProps {
  title: string;
  subtitle?: string;
  steps: StepItem[];
  currentStep: number;
  onStepClick?: (stepNumber: number) => void;
  maxReachableStep?: number;
  onBack?: () => void;
  backLabel?: string;
}

export function StepHeader({
  title,
  subtitle,
  steps,
  currentStep,
  onStepClick,
  maxReachableStep = currentStep,
  onBack,
  backLabel = "← Story Studio",
}: StepHeaderProps) {
  return (
    <div className="space-y-3 pb-6 border-b border-white/8">
      {onBack && (
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 bg-white/5 border border-white/8 hover:bg-white/10 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{backLabel.replace(/^←\s*/, "")}</span>
          </button>
        </div>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50 text-balance">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 text-sm text-zinc-400 max-w-2xl">{subtitle}</p>
          )}
        </div>

        <nav aria-label="Tahapan pengerjaan" className="flex flex-wrap items-center gap-2 shrink-0">
          {steps.map((step, idx) => {
            const isCurrent = step.number === currentStep;
            const isDone = step.number < currentStep;
            const isLocked = step.number > maxReachableStep || Boolean(step.disabled);
            const canClick = Boolean(onStepClick) && !isLocked;

            return (
              <div key={step.number} className="flex items-center gap-2">
                {idx > 0 && (
                  <span className="w-5 h-px bg-white/12 shrink-0" aria-hidden="true" />
                )}
                <button
                  type="button"
                  disabled={!canClick}
                  aria-disabled={isLocked}
                  title={
                    step.disabled
                      ? step.disabledReason || "Terkunci sementara."
                      : isLocked
                      ? "Terkunci — selesaikan langkah sebelumnya terlebih dahulu"
                      : undefined
                  }
                  onClick={() => canClick && onStepClick?.(step.number)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isCurrent
                      ? "bg-blue-600/20 text-blue-300 border border-blue-500/40"
                      : isDone
                      ? "bg-white/5 text-zinc-200 border border-white/10 hover:bg-white/8"
                      : canClick
                      ? "text-zinc-300 border border-white/10 hover:text-white hover:bg-white/5"
                      : "bg-white/[0.02] text-zinc-500 border border-white/6 opacity-60 cursor-not-allowed"
                  }`}
                >
                  <span
                    className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-xs font-mono tabular-nums ${
                      isCurrent
                        ? "bg-blue-500 text-white"
                        : isDone
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-white/8 text-zinc-400"
                    }`}
                  >
                    {isDone ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : isLocked ? (
                      <Lock className="w-3 h-3" />
                    ) : (
                      step.number
                    )}
                  </span>
                  <span>
                    {step.number} {step.label}
                  </span>
                </button>
              </div>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
