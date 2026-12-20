import { ChangeEvent, useState } from "react";
import { AlertTriangle, FileText, Loader2, Upload } from "lucide-react";
import {
  parseUploadedScriptFileDetailed,
  SCRIPT_UPLOAD_ACCEPT,
  SCRIPT_UPLOAD_LIMIT_HINT,
} from "../../lib/scriptUpload";

interface ScriptUploadButtonProps {
  onExtracted: (text: string, fileName: string) => void;
  onError?: (message: string) => void;
  onWarning?: (message: string) => void;
  disabled?: boolean;
  showInlineError?: boolean;
}

export function ScriptUploadButton({
  onExtracted,
  onError,
  onWarning,
  disabled = false,
  showInlineError = false,
}: ScriptUploadButtonProps) {
  const [parsing, setParsing] = useState(false);
  const [localError, setLocalError] = useState("");
  const [localWarning, setLocalWarning] = useState("");
  const [uploadedFileName, setUploadedFileName] = useState("");

  const handleChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;

    setParsing(true);
    setLocalError("");
    setLocalWarning("");
    onError?.("");
    onWarning?.("");
    try {
      const result = await parseUploadedScriptFileDetailed(file);
      setUploadedFileName(file.name);
      if (result.warning) {
        setLocalWarning(result.warning);
        onWarning?.(result.warning);
      }
      onExtracted(result.text, file.name);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "File tidak dapat dibaca. Gunakan PDF, DOCX, FDX, Fountain, TXT, atau MD (maks. 10 MB).";
      setUploadedFileName("");
      setLocalWarning("");
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setParsing(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <div
          className={`relative overflow-hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/6 text-zinc-200 border border-white/10 hover:bg-white/10 focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-400 transition-colors whitespace-nowrap shrink-0 ${
            disabled || parsing ? "opacity-50 pointer-events-none" : "cursor-pointer"
          }`}
        >
          <span
            aria-hidden="true"
            className="inline-flex items-center gap-1.5 pointer-events-none select-none"
          >
            {parsing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>{parsing ? "Membaca file..." : "Upload a script"}</span>
          </span>
          <input
            type="file"
            aria-label="Upload a script"
            title="Upload a script"
            accept={SCRIPT_UPLOAD_ACCEPT}
            disabled={disabled || parsing}
            onClick={(e) => {
              e.currentTarget.value = "";
            }}
            onChange={handleChange}
            className="absolute inset-0 z-10 w-full h-full min-w-0 opacity-0 cursor-pointer disabled:cursor-not-allowed text-[0px] file:cursor-pointer"
          />
        </div>
        <span className="text-[11px] text-zinc-400">
          {SCRIPT_UPLOAD_LIMIT_HINT}
        </span>
        {uploadedFileName && (
          <span
            className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-md px-2 py-0.5 max-w-[240px]"
            title={uploadedFileName}
          >
            <FileText className="w-3 h-3 shrink-0" />
            <span className="truncate">{uploadedFileName}</span>
          </span>
        )}
      </div>
      {localWarning && (
        <p className="inline-flex items-start gap-1.5 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span>{localWarning}</span>
        </p>
      )}
      {showInlineError && localError && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-2.5 py-1.5">
          {localError}
        </p>
      )}
    </div>
  );
}
