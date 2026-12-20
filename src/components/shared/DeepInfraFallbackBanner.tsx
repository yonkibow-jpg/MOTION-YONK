import { AlertTriangle } from "lucide-react";
import { DEEPINFRA_MISSING_KEY_MESSAGE } from "../../config/deepinfra";

interface DeepInfraNoticeProps {
  missingKey?: boolean;
  className?: string;
}

export function DeepInfraMissingKeyNotice({
  missingKey,
  className = "",
}: DeepInfraNoticeProps) {
  if (!missingKey) return null;
  return (
    <div
      className={`rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 flex flex-wrap items-center gap-2 text-xs text-amber-200 ${className}`}
    >
      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
      <span>{DEEPINFRA_MISSING_KEY_MESSAGE}</span>
    </div>
  );
}
