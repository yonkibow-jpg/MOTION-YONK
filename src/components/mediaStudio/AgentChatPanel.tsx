import { ChangeEvent, useRef, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  Send,
  ShieldCheck,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  AgentMode,
  MediaChatMessage,
  MediaStudioAsset,
} from "../../types/mediaStudio";

interface AgentChatPanelProps {
  mode: AgentMode;
  messages: MediaChatMessage[];
  assets: MediaStudioAsset[];
  sending: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onChangeMode: (mode: AgentMode) => void;
  onSendMessage: (text: string) => void;
  onApprovePlan: (messageId: string) => void;
  onAttachFiles: (files: File[]) => void;
}

const QUICK_PROMPTS = [
  "Iklan UGC 3 adegan",
  "Produk sinematik",
  "Hook + reveal",
  "Animasikan gambar",
  "Voice-over adegan 1",
  "Tambah suara latar",
];

export function AgentChatPanel({
  mode,
  messages,
  assets,
  sending,
  expanded,
  onToggleExpand,
  onChangeMode,
  onSendMessage,
  onApprovePlan,
  onAttachFiles,
}: AgentChatPanelProps) {
  const [input, setInput] = useState("");
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const handleInputChange = (val: string) => {
    setInput(val);
    const match = val.match(/@([^\s@]*)$/);
    if (match) {
      setMentionQuery(match[1].toLowerCase());
    } else {
      setMentionQuery(null);
    }
  };

  const handlePickMention = (asset: MediaStudioAsset) => {
    const replaced = input.replace(/@([^\s@]*)$/, `@${asset.name} `);
    setInput(replaced);
    setMentionQuery(null);
    inputRef.current?.focus();
  };

  const handleSubmit = () => {
    if (!input.trim() || sending) return;
    const msg = input.trim();
    setInput("");
    setMentionQuery(null);
    onSendMessage(msg);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length) onAttachFiles(files);
    e.target.value = "";
  };

  const filteredMentions =
    mentionQuery !== null
      ? assets.filter((a) => a.name.toLowerCase().includes(mentionQuery))
      : [];

  return (
    <aside
      className={`border-l border-white/8 bg-[#0D1016] flex flex-col shrink-0 transition-all ${
        expanded ? "w-full lg:w-[480px]" : "w-full lg:w-[360px]"
      }`}
    >
      {/* Chat header */}
      <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between gap-2">
        <div className="inline-flex p-0.5 rounded-lg bg-[#090B0F] border border-white/10">
          <button
            type="button"
            onClick={() => onChangeMode("PLAN")}
            className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
              mode === "PLAN"
                ? "bg-blue-600 text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            PLAN
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("RUN")}
            className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
              mode === "RUN"
                ? "bg-emerald-600 text-white"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            RUN
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleExpand}
          title={expanded ? "Perkecil panel chat" : "Perlebar panel chat"}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/6"
        >
          {expanded ? (
            <Minimize2 className="w-4 h-4" />
          ) : (
            <Maximize2 className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Quick prompts */}
      <div className="px-3 py-2.5 border-b border-white/6 flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={sending}
            onClick={() => onSendMessage(q)}
            className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#141821] border border-white/8 text-zinc-300 hover:border-blue-500/40 hover:text-white disabled:opacity-50 transition-colors"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Chat messages */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 min-h-[260px] max-h-[calc(100vh-290px)]">
        {messages.length === 0 && (
          <div className="rounded-xl bg-[#11141B] border border-white/8 p-4 text-xs text-zinc-400 leading-relaxed space-y-1.5">
            <p className="font-medium text-zinc-200">
              {mode === "PLAN"
                ? "Mode PLAN aktif (default)"
                : "Mode RUN aktif"}
            </p>
            <p>
              Ceritakan video yang ingin dibuat atau ketik perintah edit timeline seperti &ldquo;buat klip kedua 3 detik&rdquo; atau &ldquo;bisukan video dan sisakan musik&rdquo;.
            </p>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`space-y-2 ${
              msg.role === "user" ? "pl-6" : "pr-2"
            }`}
          >
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                msg.role === "user"
                  ? "bg-blue-600 text-white ml-auto"
                  : "bg-[#141821] border border-white/8 text-zinc-200"
              }`}
            >
              {msg.text}
            </div>

            {msg.steps && msg.steps.length > 0 && (
              <div className="space-y-1.5">
                {msg.steps.map((st) => (
                  <div
                    key={st.id}
                    className="rounded-lg bg-[#090B0F] border border-white/8 px-3 py-2 text-[11px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-mono text-zinc-200">
                        <Wrench className="w-3 h-3 text-blue-400" />
                        <span>
                          {typeof st.stepNumber === "number" ? `#${st.stepNumber} ` : ""}
                          {st.toolName}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {(typeof st.videoAiCount === "number" ||
                          typeof st.mediaGenCount === "number") && (
                          <span className="text-[10px] font-mono text-zinc-500">
                            V:{st.videoAiCount ?? 0}/4 · M:{st.mediaGenCount ?? 0}/12
                          </span>
                        )}
                        {st.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        )}
                      </div>
                    </div>
                    <p className="text-zinc-400">{st.resultSummary}</p>
                  </div>
                ))}
              </div>
            )}

            {msg.showApproveBanner && !msg.approved && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-emerald-200">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Siap mengeksekusi rencana ini?</span>
                </div>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => onApprovePlan(msg.id)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  Setujui
                </button>
              </div>
            )}
          </div>
        ))}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-zinc-400 px-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
            <span>Agen sedang bekerja...</span>
          </div>
        )}
      </div>

      {/* Input box with @mention popover */}
      <div className="p-3 border-t border-white/8 relative">
        {mentionQuery !== null && filteredMentions.length > 0 && (
          <div className="absolute bottom-full left-3 right-3 mb-1 rounded-xl bg-[#151923] border border-white/12 p-1.5 max-h-40 overflow-y-auto shadow-lg z-30">
            <div className="px-2 py-1 text-[10px] font-medium text-zinc-400">
              Pilih aset media (@)
            </div>
            {filteredMentions.map((asset) => (
              <button
                key={asset.id}
                type="button"
                onClick={() => handlePickMention(asset)}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-blue-600/20 flex items-center justify-between gap-2"
              >
                <span className="truncate">{asset.name}</span>
                <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                  {asset.kind}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="rounded-xl bg-[#090B0F] border border-white/10 p-2 space-y-2 focus-within:border-blue-500">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => handleInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder="Ceritakan apa yang mau dibuat… ketik @ untuk menyebut aset"
            className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none resize-none px-1"
          />

          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-zinc-400 hover:text-zinc-200 hover:bg-white/6 cursor-pointer">
              <Paperclip className="w-3.5 h-3.5" />
              <span>Lampirkan</span>
              <input
                type="file"
                multiple
                accept="image/*,audio/*,video/*"
                className="hidden"
                onChange={handleFileChange}
              />
            </label>

            <button
              type="button"
              disabled={!input.trim() || sending}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Kirim</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
