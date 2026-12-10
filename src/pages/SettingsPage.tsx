import { ChangeEvent, FormEvent, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Gauge,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  MinusCircle,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { GEMINI_MODELS, MODEL_CHOICES } from "../config/models";
import { ConnectionTestResult, getAiStatus, testAiConnections } from "../lib/ai";
import {
  BackupInspection,
  clearAllLocalData,
  exportAllBackupZip,
  getSetting,
  inspectBackupZip,
  restoreBackupFromZip,
  RestoreBackupResult,
  saveSetting,
} from "../lib/store";
import { DEFAULT_SESSION_COST_LIMIT, resetSessionUsage } from "../lib/usage";

export function SettingsPage() {
  const [hasEnvKey, setHasEnvKey] = useState<boolean | null>(null);
  const [requiresPin, setRequiresPin] = useState(false);

  const [appPin, setAppPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [pinSavedNotice, setPinSavedNotice] = useState(false);

  const [backupKey, setBackupKey] = useState("");
  const [showKey, setShowKey] = useState(false);

  const [sessionCostLimitInput, setSessionCostLimitInput] = useState(
    String(DEFAULT_SESSION_COST_LIMIT)
  );
  const [limitNotice, setLimitNotice] = useState(false);

  const [textModel, setTextModel] = useState<string>(GEMINI_MODELS.text);
  const [imageModel, setImageModel] = useState<string>(GEMINI_MODELS.image);
  const [ttsModel, setTtsModel] = useState<string>(GEMINI_MODELS.tts);
  const [videoModel, setVideoModel] = useState<string>(GEMINI_MODELS.video);

  const [savedNotice, setSavedNotice] = useState(false);
  const [modelNotice, setModelNotice] = useState(false);

  const [includeVideoTest, setIncludeVideoTest] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState("");
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const [storageInfo, setStorageInfo] = useState<{
    usedMb: number;
    quotaMb: number | null;
  } | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [backupNotice, setBackupNotice] = useState("");
  const [backupError, setBackupError] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    file: File;
    info: BackupInspection;
  } | null>(null);
  const [restoreResult, setRestoreResult] = useState<RestoreBackupResult | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const [clearedNotice, setClearedNotice] = useState(false);

  const refreshStorageEstimate = async () => {
    if (!navigator.storage?.estimate) return;
    try {
      const est = await navigator.storage.estimate();
      const usedMb = Math.round(((est.usage ?? 0) / (1024 * 1024)) * 10) / 10;
      const quotaMb =
        typeof est.quota === "number" && est.quota > 0
          ? Math.round((est.quota / (1024 * 1024)) * 10) / 10
          : null;
      setStorageInfo({ usedMb, quotaMb });
    } catch {
      // ignore unsupported storage estimate
    }
  };

  useEffect(() => {
    let active = true;
    async function load() {
      const [status, storedPin, storedKey, storedLimit, mText, mImg, mTts, mVid] =
        await Promise.all([
          getAiStatus().catch(() => ({ hasEnvKey: false, requiresPin: false })),
          getSetting("appAccessPin"),
          getSetting("backupApiKey"),
          getSetting("sessionCostLimit"),
          getSetting("model_text"),
          getSetting("model_image"),
          getSetting("model_tts"),
          getSetting("model_video"),
        ]);
      if (!active) return;
      setHasEnvKey(status.hasEnvKey);
      setRequiresPin(Boolean(status.requiresPin));
      setAppPin(storedPin);
      setBackupKey(storedKey);
      if (storedLimit === "unlimited") {
        setSessionCostLimitInput("");
      } else if (storedLimit) {
        setSessionCostLimitInput(storedLimit);
      } else {
        setSessionCostLimitInput(String(DEFAULT_SESSION_COST_LIMIT));
      }
      if (mText) setTextModel(mText);
      if (mImg) setImageModel(mImg);
      if (mTts) setTtsModel(mTts);
      if (mVid) setVideoModel(mVid);
    }
    load();
    refreshStorageEstimate();
    return () => {
      active = false;
    };
  }, []);

  const handleSavePin = async (e: FormEvent) => {
    e.preventDefault();
    await saveSetting("appAccessPin", appPin.trim());
    setPinSavedNotice(true);
    setTimeout(() => setPinSavedNotice(false), 2500);
  };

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

  const handleSaveCostLimit = async (e: FormEvent) => {
    e.preventDefault();
    const raw = sessionCostLimitInput.trim();
    if (!raw) {
      await saveSetting("sessionCostLimit", "unlimited");
    } else {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        await saveSetting("sessionCostLimit", "unlimited");
        setSessionCostLimitInput("");
      } else {
        await saveSetting("sessionCostLimit", String(Math.round(parsed * 10) / 10));
        setSessionCostLimitInput(String(Math.round(parsed * 10) / 10));
      }
    }
    setLimitNotice(true);
    setTimeout(() => setLimitNotice(false), 2500);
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
        saveSetting("appAccessPin", appPin.trim()),
        saveSetting("backupApiKey", backupKey.trim()),
        saveSetting("model_text", textModel),
        saveSetting("model_image", imageModel),
        saveSetting("model_tts", ttsModel),
        saveSetting("model_video", videoModel),
      ]);
      const res = await testAiConnections(includeVideoTest);
      setTestResult(res);
    } catch (err) {
      setTestError(
        err instanceof Error ? err.message : "Gagal melakukan tes koneksi AI."
      );
    } finally {
      setTesting(false);
    }
  };

  const handleBackupAll = async () => {
    setBackingUp(true);
    setBackupError("");
    setBackupNotice("");
    try {
      const { blob, filename, counts } = await exportAllBackupZip();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setBackupNotice(
        `Cadangan selesai (${counts.projects} proyek, ${counts.library} item Pustaka, ${counts.assets} aset media).`
      );
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : "Gagal membuat file cadangan ZIP."
      );
    } finally {
      setBackingUp(false);
    }
  };

  const runRestore = async (file: File, overwriteExisting: boolean) => {
    setRestoring(true);
    setBackupError("");
    setRestoreResult(null);
    try {
      const result = await restoreBackupFromZip(file, { overwriteExisting });
      setRestoreResult(result);
      setPendingRestore(null);
      await refreshStorageEstimate();
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : "Gagal memulihkan data dari cadangan."
      );
    } finally {
      setRestoring(false);
    }
  };

  const handleRestoreFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBackupError("");
    setRestoreResult(null);
    setRestoring(true);
    try {
      const info = await inspectBackupZip(file);
      if (
        info.conflictingProjectIds.length > 0 ||
        info.conflictingLibraryIds.length > 0
      ) {
        setPendingRestore({ file, info });
        setRestoring(false);
      } else {
        await runRestore(file, false);
      }
    } catch (err) {
      setBackupError(
        err instanceof Error
          ? err.message
          : "Berkas cadangan tidak valid atau rusak."
      );
      setRestoring(false);
    }
  };

  const handleClearAllLocalData = async () => {
    setClearingData(true);
    try {
      await clearAllLocalData();
      resetSessionUsage();
      setAppPin("");
      setBackupKey("");
      setSessionCostLimitInput(String(DEFAULT_SESSION_COST_LIMIT));
      setTextModel(GEMINI_MODELS.text);
      setImageModel(GEMINI_MODELS.image);
      setTtsModel(GEMINI_MODELS.tts);
      setVideoModel(GEMINI_MODELS.video);
      setTestResult(null);
      setRestoreResult(null);
      setBackupNotice("");
      setConfirmClearOpen(false);
      setClearedNotice(true);
      await refreshStorageEstimate();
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
          Kelola keamanan PIN akses, kunci API, batas biaya sesi, pilihan model Gemini, cadangan ZIP, dan data penyimpanan lokal.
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
              MotionKu memprioritaskan kunci{" "}
              <span className="font-mono text-zinc-300">GEMINI_API_KEY</span> dari
              environment server AI Studio.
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

      {/* PIN Akses */}
      <form
        onSubmit={handleSavePin}
        className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-white/6 text-zinc-200 shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">
                PIN akses server
              </h2>
              {requiresPin && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[11px] font-medium text-amber-300">
                  Wajib diisi (APP_ACCESS_PIN aktif di server)
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              Disimpan di IndexedDB browser ini dan otomatis dikirim lewat header{" "}
              <span className="font-mono text-zinc-300">X-App-Pin</span> ke semua endpoint AI bila server mengaktifkan <span className="font-mono text-zinc-300">APP_ACCESS_PIN</span>.
            </p>
          </div>
        </div>

        <div className="relative">
          <input
            type={showPin ? "text" : "password"}
            value={appPin}
            onChange={(e) => setAppPin(e.target.value)}
            placeholder={
              requiresPin
                ? "Masukkan PIN akses yang cocok dengan APP_ACCESS_PIN..."
                : "Kosongkan bila mode pribadi (tanpa APP_ACCESS_PIN)..."
            }
            autoComplete="off"
            className="w-full rounded-lg bg-[#090B0F] border border-white/10 pl-3.5 pr-10 py-2.5 text-sm font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
          />
          <button
            type="button"
            onClick={() => setShowPin((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-200"
            aria-label={showPin ? "Sembunyikan PIN" : "Tampilkan PIN"}
          >
            {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        {!requiresPin && (
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-200/90 leading-relaxed">
            PIN akses belum aktif. Siapa pun yang tahu alamat app ini bisa memakai API key Anda.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-xs text-emerald-400 flex items-center gap-1.5">
            {pinSavedNotice && (
              <>
                <Check className="w-4 h-4" />
                <span>PIN akses disimpan ke IndexedDB.</span>
              </>
            )}
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            Simpan PIN akses
          </button>
        </div>
      </form>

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

      {/* Batas skor biaya sesi */}
      <form
        onSubmit={handleSaveCostLimit}
        className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-white/6 text-zinc-200 shrink-0">
            <Gauge className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Batas skor biaya per sesi
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              Bobot: teks = 0,2 · transkripsi = 0,5 · gambar = 1 · suara = 1 · video AI = 15. Bila pemakaian sesi + estimasi melampaui batas, konfirmasi merah wajib diklik sebelum lanjut. Kosongkan kolom untuk menonaktifkan batas.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="number"
            min={1}
            step={1}
            value={sessionCostLimitInput}
            onChange={(e) => setSessionCostLimitInput(e.target.value)}
            placeholder="Kosongkan untuk tanpa batas (default: 150)"
            className="flex-1 min-w-[220px] rounded-lg bg-[#090B0F] border border-white/10 px-3.5 py-2 text-sm font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
          />
          <button
            type="button"
            onClick={() => setSessionCostLimitInput(String(DEFAULT_SESSION_COST_LIMIT))}
            className="px-3 py-2 rounded-lg text-xs font-medium bg-white/6 text-zinc-300 hover:bg-white/12 whitespace-nowrap shrink-0"
          >
            Reset default (150)
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            Simpan batas
          </button>
        </div>

        {limitNotice && (
          <div className="text-xs text-emerald-400 flex items-center gap-1.5">
            <Check className="w-4 h-4" />
            <span>
              {sessionCostLimitInput.trim()
                ? `Batas skor biaya sesi diatur ke ${sessionCostLimitInput.trim()}.`
                : "Batas skor biaya sesi dinonaktifkan (tanpa batas)."}
            </span>
          </div>
        )}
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
            <label className="block font-medium text-zinc-300 mb-1.5">
              Model Teks (Perencanaan)
            </label>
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
            <label className="block font-medium text-zinc-300 mb-1.5">
              Model Gambar
            </label>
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
            <label className="block font-medium text-zinc-300 mb-1.5">
              Model Suara (TTS)
            </label>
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
            <label className="block font-medium text-zinc-300 mb-1.5">
              Model Video AI
            </label>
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

        <div className="pt-2 border-t border-white/6 space-y-3">
          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeVideoTest}
              onChange={(e) => setIncludeVideoTest(e.target.checked)}
              className="rounded border-white/20 bg-[#090B0F] text-blue-600 focus:ring-blue-500"
            />
            <span>
              Sertakan tes Video AI (secara default dilewati untuk menghemat kuota Video AI)
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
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
                <span>
                  {testing
                    ? includeVideoTest
                      ? "Menguji 5 model..."
                      : "Menguji 4 model..."
                    : "Tes koneksi"}
                </span>
              </button>

              <button
                type="submit"
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
              >
                Simpan model
              </button>
            </div>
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
                  { key: "transcribe", label: "Transkripsi" },
                  { key: "video", label: "Video AI" },
                ] as const
              ).map(({ key, label }) => {
                const entry = testResult.results[key];
                if (!entry) return null;
                const isSkipped = entry.ok === null;
                return (
                  <div
                    key={key}
                    className={`rounded-lg border p-3 space-y-1 text-xs ${
                      isSkipped
                        ? "bg-white/4 border-white/10"
                        : entry.ok
                        ? "bg-emerald-500/8 border-emerald-500/25"
                        : "bg-rose-500/8 border-rose-500/25"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-100">{label}</span>
                      {isSkipped ? (
                        <MinusCircle className="w-4 h-4 text-zinc-400 shrink-0" />
                      ) : entry.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-zinc-400">
                      {entry.model}
                    </div>
                    <p
                      className={
                        isSkipped
                          ? "text-zinc-400"
                          : entry.ok
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }
                    >
                      {entry.message}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </form>

      {/* Cadangan & Pemulihan ZIP + Kuota Penyimpanan */}
      <section className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-white/6 text-zinc-200 shrink-0">
            <Archive className="w-5 h-5" />
          </div>
          <div className="flex-1 space-y-1">
            <h2 className="text-sm font-semibold text-zinc-100">
              Cadangan & Pemulihan Data (ZIP)
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Ekspor seluruh proyek, item Pustaka, aset media, dan pengaturan ke dalam satu arsip ZIP, atau pulihkan dari arsip cadangan sebelumnya.
            </p>
            {storageInfo && (
              <p className="text-xs text-zinc-300 pt-1 flex items-center gap-1.5 font-mono">
                <HardDrive className="w-3.5 h-3.5 text-blue-400" />
                <span>
                  Pemakaian penyimpanan browser: {storageInfo.usedMb} MB
                  {storageInfo.quotaMb !== null
                    ? ` dari ~${storageInfo.quotaMb} MB kuota`
                    : ""}
                </span>
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={backingUp || restoring}
            onClick={handleBackupAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {backingUp ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{backingUp ? "Mengemas ZIP..." : "Cadangkan semua proyek"}</span>
          </button>

          <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 cursor-pointer whitespace-nowrap shrink-0">
            {restoring ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>{restoring ? "Memulihkan..." : "Pulihkan dari cadangan"}</span>
            <input
              type="file"
              accept=".zip,application/zip"
              disabled={restoring || backingUp}
              onChange={handleRestoreFileSelected}
              className="hidden"
            />
          </label>
        </div>

        {pendingRestore && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-4 space-y-3 text-xs">
            <div className="flex items-start gap-2 text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Ditemukan ID yang sudah ada saat ini
                </p>
                <p className="text-amber-200/85 leading-relaxed">
                  Arsip cadangan berisi {pendingRestore.info.projects.length} proyek dan{" "}
                  {pendingRestore.info.library.length} item Pustaka. Ada{" "}
                  {pendingRestore.info.conflictingProjectIds.length} proyek dan{" "}
                  {pendingRestore.info.conflictingLibraryIds.length} item Pustaka yang
                  sudah tersimpan dengan ID sama.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={() => runRestore(pendingRestore.file, false)}
                className="px-3.5 py-1.5 rounded-lg font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50"
              >
                Gabung aman (lewati yang sudah ada)
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => runRestore(pendingRestore.file, true)}
                className="px-3.5 py-1.5 rounded-lg font-medium bg-amber-500/25 text-amber-100 border border-amber-500/40 hover:bg-amber-500/35 disabled:opacity-50"
              >
                Timpa data dengan ID sama
              </button>
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                className="px-3 py-1.5 rounded-lg font-medium bg-white/8 text-zinc-300 hover:bg-white/14"
              >
                Batal
              </button>
            </div>
          </div>
        )}

        {backupNotice && (
          <p className="text-xs text-emerald-400">{backupNotice}</p>
        )}

        {restoreResult && (
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-300">
            Pemulihan selesai: {restoreResult.importedProjects} proyek dipulihkan
            {restoreResult.skippedProjects > 0
              ? ` (${restoreResult.skippedProjects} dilewati)`
              : ""}
            , {restoreResult.importedLibrary} item Pustaka, {restoreResult.importedAssets} aset media, {restoreResult.importedSettings} pengaturan.
          </div>
        )}

        {backupError && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
            {backupError}
          </p>
        )}
      </section>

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
