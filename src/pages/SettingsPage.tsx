import { FormEvent, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { GEMINI_MODELS, MODEL_CHOICES } from "../config/models";
import { ConnectionTestResult, getAiStatus, testAiConnections } from "../lib/ai";
import { clearAllLocalData, getSetting, saveSetting } from "../lib/store";
import { resetSessionUsage } from "../lib/usage";

export function SettingsPage() {
  const [hasEnvKey, setHasEnvKey] = useState<boolean | null>(null);
  const [backupKey, setBackupKey] = useState("");
  const [showKey, setShowKey] = useState(false);

  const [textModel, setTextModel] = useState<string>(GEMINI_MODELS.text);
  const [imageModel, setImageModel] = useState<string>(GEMINI_MODELS.image);
  const [ttsModel, setTtsModel] = useState<string>(GEMINI_MODELS.tts);
  const [videoModel, setVideoModel] = useState<string>(GEMINI_MODELS.video);

  const [savedNotice, setSavedNotice] = useState(false);
  const [modelNotice, setModelNotice] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState("");
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const [clearedNotice, setClearedNotice] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const [status, storedKey, mText, mImg, mTts, mVid] = await Promise.all([
        getAiStatus().catch(() => ({ hasEnvKey: false })),
        getSetting("backupApiKey"),
        getSetting("model_text"),
        getSetting("model_image"),
        getSetting("model_tts"),
        getSetting("model_video"),
      ]);
      if (!active) return;
      setHasEnvKey(status.hasEnvKey);
      setBackupKey(storedKey);
      if (mText) setTextModel(mText);
      if (mImg) setImageModel(mImg);
      if (mTts) setTtsModel(mTts);
      if (mVid) setVideoModel(mVid);
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const handleSaveKey = async (e: FormEvent) => {
    e.preventDefault();
    await saveSetting("backupApiKey", backupKey.trim());
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  const handleClearKey = async () => {
    setBackupKey("");
    await saveSetting("backupApiKey", "");
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  const handleSaveModels = async (e: FormEvent) => {
    e.preventDefault();
    await Promise.all([
      saveSetting("model_text", textModel),
      saveSetting("model_image", imageModel),
      saveSetting("model_tts", ttsModel),
      saveSetting("model_video", videoModel),
    ]);
    setModelNotice(true);
    setTimeout(() => setModelNotice(false), 2500);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestError("");
    try {
      await Promise.all([
        saveSetting("backupApiKey", backupKey.trim()),
        saveSetting("model_text", textModel),
        saveSetting("model_image", imageModel),
        saveSetting("model_tts", ttsModel),
        saveSetting("model_video", videoModel),
      ]);
      const res = await testAiConnections();
      setTestResult(res);
    } catch (err) {
      setTestError(
        err instanceof Error ? err.message : "Gagal melakukan tes koneksi AI."
      );
    } finally {
      setTesting(false);
    }
  };

  const handleClearAllLocalData = async () => {
    setClearingData(true);
    try {
      await clearAllLocalData();
      resetSessionUsage();
      setBackupKey("");
      setTextModel(GEMINI_MODELS.text);
      setImageModel(GEMINI_MODELS.image);
      setTtsModel(GEMINI_MODELS.tts);
      setVideoModel(GEMINI_MODELS.video);
      setTestResult(null);
      setConfirmClearOpen(false);
      setClearedNotice(true);
      setTimeout(() => setClearedNotice(false), 3500);
    } finally {
      setClearingData(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-12">
      <div className="pb-5 border-b border-white/8">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
          Pengaturan
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Kelola kunci API, pilihan model Gemini per kategori, uji koneksi akun, dan data penyimpanan lokal.
        </p>
      </div>

      {/* Environment key */}
      <section className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-white/6 text-zinc-200 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-zinc-100">
              Kunci API Environment AI Studio
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              MotionKu memprioritaskan kunci <span className="font-mono text-zinc-300">GEMINI_API_KEY</span> dari environment server AI Studio.
            </p>
            <p className="text-xs pt-1">
              Status:{" "}
              {hasEnvKey === null ? (
                <span className="text-zinc-400">Memeriksa...</span>
              ) : hasEnvKey ? (
                <span className="text-emerald-400 font-medium">
                  Aktif dari environment AI Studio
                </span>
              ) : (
                <span className="text-amber-400 font-medium">
                  Belum terdeteksi di environment server — atur di Secrets AI Studio atau isi key cadangan di bawah
                </span>
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Backup API Key */}
      <form
        onSubmit={handleSaveKey}
        className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-white/6 text-zinc-200 shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Gemini API Key Cadangan (Lokal)
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              Disimpan hanya di IndexedDB browser Anda dan otomatis digunakan bila key environment belum ada atau kuota sedang habis.
            </p>
          </div>
        </div>

        <div className="relative">
          <input
            type={showKey ? "text" : "password"}
            value={backupKey}
            onChange={(e) => setBackupKey(e.target.value)}
            placeholder="Tempel Gemini API key cadangan Anda di sini..."
            autoComplete="off"
            className="w-full rounded-lg bg-[#090B0F] border border-white/10 pl-3.5 pr-10 py-2.5 text-sm font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-200"
            aria-label={showKey ? "Sembunyikan key" : "Tampilkan key"}
          >
            {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-xs text-emerald-400 flex items-center gap-1.5">
            {savedNotice && (
              <>
                <Check className="w-4 h-4" />
                <span>API key cadangan disimpan ke IndexedDB.</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {backupKey && (
              <button
                type="button"
                onClick={handleClearKey}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus key</span>
              </button>
            )}
            <button
              type="submit"
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              Simpan key cadangan
            </button>
          </div>
        </div>
      </form>

      {/* Model Selector + Connection Test */}
      <form
        onSubmit={handleSaveModels}
        className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-white/6 text-zinc-200 shrink-0">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Pilihan Model Gemini & Tes Koneksi
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              Pilih model default dari konfigurasi untuk masing-masing tahap produksi, lalu uji koneksinya pada akun Anda.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-medium text-zinc-300 mb-1.5">Model Teks (Perencanaan)</label>
            <select
              value={textModel}
              onChange={(e) => setTextModel(e.target.value)}
              className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-zinc-100 focus:outline-none focus:border-blue-500"
            >
              {MODEL_CHOICES.text.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-zinc-500 mt-1">
              {MODEL_CHOICES.text.find((m) => m.id === textModel)?.note}
            </p>
          </div>

          <div>
            <label className="block font-medium text-zinc-300 mb-1.5">Model Gambar</label>
            <select
              value={imageModel}
              onChange={(e) => setImageModel(e.target.value)}
              className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-zinc-100 focus:outline-none focus:border-blue-500"
            >
              {MODEL_CHOICES.image.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-zinc-500 mt-1">
              {MODEL_CHOICES.image.find((m) => m.id === imageModel)?.note}
            </p>
          </div>

          <div>
            <label className="block font-medium text-zinc-300 mb-1.5">Model Suara (TTS)</label>
            <select
              value={ttsModel}
              onChange={(e) => setTtsModel(e.target.value)}
              className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-zinc-100 focus:outline-none focus:border-blue-500"
            >
              {MODEL_CHOICES.tts.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-zinc-500 mt-1">
              {MODEL_CHOICES.tts.find((m) => m.id === ttsModel)?.note}
            </p>
          </div>

          <div>
            <label className="block font-medium text-zinc-300 mb-1.5">Model Video AI</label>
            <select
              value={videoModel}
              onChange={(e) => setVideoModel(e.target.value)}
              className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-2 text-zinc-100 focus:outline-none focus:border-blue-500"
            >
              {MODEL_CHOICES.video.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-zinc-500 mt-1">
              {MODEL_CHOICES.video.find((m) => m.id === videoModel)?.note}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/6">
          <div className="text-xs text-emerald-400 flex items-center gap-1.5">
            {modelNotice && (
              <>
                <Check className="w-4 h-4" />
                <span>Pilihan model disimpan.</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={testing}
              onClick={handleTestConnection}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {testing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Activity className="w-3.5 h-3.5 text-blue-400" />
              )}
              <span>{testing ? "Menguji 4 model..." : "Tes koneksi"}</span>
            </button>

            <button
              type="submit"
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              Simpan model
            </button>
          </div>
        </div>

        {testError && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
            {testError}
          </p>
        )}

        {testResult && (
          <div className="rounded-xl bg-[#090B0F] border border-white/8 p-4 space-y-2.5">
            <div className="text-xs font-semibold text-zinc-200">
              Hasil Tes Koneksi Model
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  { key: "text", label: "Teks" },
                  { key: "image", label: "Gambar" },
                  { key: "tts", label: "Suara (TTS)" },
                  { key: "video", label: "Video AI" },
                ] as const
              ).map(({ key, label }) => {
                const entry = testResult.results[key];
                return (
                  <div
                    key={key}
                    className={`rounded-lg border p-3 space-y-1 text-xs ${
                      entry.ok
                        ? "bg-emerald-500/8 border-emerald-500/25"
                        : "bg-rose-500/8 border-rose-500/25"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-100">{label}</span>
                      {entry.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-zinc-400">
                      {entry.model}
                    </div>
                    <p className={entry.ok ? "text-emerald-300" : "text-rose-300"}>
                      {entry.message}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </form>

      {/* Danger zone: Clear all local data */}
      <section className="rounded-xl bg-[#11141B] border border-rose-500/25 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-md">
          <h2 className="text-sm font-semibold text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400" />
            <span>Hapus Semua Data Lokal</span>
          </h2>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Menghapus seluruh proyek, gambar, audio, video, Pustaka, dan key cadangan yang tersimpan di IndexedDB browser ini.
          </p>
          {clearedNotice && (
            <p className="text-xs text-emerald-400 pt-1">
              Seluruh data lokal berhasil dihapus.
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setConfirmClearOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600/20 text-rose-300 border border-rose-500/40 hover:bg-rose-600/30 whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Hapus semua data lokal</span>
        </button>
      </section>

      {confirmClearOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setConfirmClearOpen(false)}
        >
          <div
            className="max-w-md w-full rounded-2xl bg-[#11141B] border border-white/12 p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-zinc-50">
              Konfirmasi Hapus Semua Data
            </h3>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Semua proyek (Narrated video, Storyboard, Comic, Series, Media Studio), file Pustaka, serta pengaturan lokal akan dihapus permanen dan tidak bisa dikembalikan.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-200 hover:bg-white/14"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={clearingData}
                onClick={handleClearAllLocalData}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {clearingData && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Ya, hapus semua data</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
