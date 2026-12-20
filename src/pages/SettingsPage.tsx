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
  Loader2,
  MinusCircle,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import {
  DEEPINFRA_DEFAULT_ENDPOINT,
  DEEPINFRA_DEFAULT_MEGAPIXELS,
  DEEPINFRA_DEFAULT_MODE,
  DEEPINFRA_DEFAULT_MODEL,
  DEEPINFRA_DEFAULT_STT_MODEL,
  DEEPINFRA_DEFAULT_TTS_MODEL,
  DEEPINFRA_MEGAPIXELS_OPTIONS,
  DEEPINFRA_MODES,
  DEEPINFRA_TTS_MODEL_SUGGESTIONS,
  DeepInfraMegapixels,
  DeepInfraMode,
  estimateDeepInfraUnitUsd,
  formatDeepInfraUsd,
} from "../config/deepinfra";
import {
  loadDeepInfraSettings,
  saveDeepInfraSettings,
} from "../lib/imageProvider";
import {
  AGENT_DEFINITIONS,
  AgentId,
  defaultModelForAgentProvider,
  formatDeepInfraTextPriceNote,
} from "../config/agentModels";
import {
  loadAllAgentModelConfigs,
  saveAllAgentModelConfigs,
} from "../lib/agentModels";
import {
  AI_VIDEO_DISABLED_MESSAGE,
  ConnectionTestResult,
  generateImage,
  generateJsonText,
  generateTts,
  getErrorDetail,
  testAiConnections,
  transcribeAudioForCaptions,
} from "../lib/ai";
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

function createInitialAgentModels(): Record<AgentId, string> {
  const out = {} as Record<AgentId, string>;
  for (const agent of AGENT_DEFINITIONS) {
    out[agent.id] = defaultModelForAgentProvider("deepinfra", agent.id);
  }
  return out;
}

export function SettingsPage() {
  const [sessionCostLimitInput, setSessionCostLimitInput] = useState(
    String(DEFAULT_SESSION_COST_LIMIT)
  );
  const [limitNotice, setLimitNotice] = useState(false);

  const [deepinfraKey, setDeepinfraKey] = useState("");
  const [showDeepinfraKey, setShowDeepinfraKey] = useState(false);
  const [deepinfraEndpoint, setDeepinfraEndpoint] = useState(DEEPINFRA_DEFAULT_ENDPOINT);
  const [deepinfraModel, setDeepinfraModel] = useState(DEEPINFRA_DEFAULT_MODEL);
  const [deepinfraTtsModel, setDeepinfraTtsModel] = useState(DEEPINFRA_DEFAULT_TTS_MODEL);
  const [deepinfraSttModel, setDeepinfraSttModel] = useState(DEEPINFRA_DEFAULT_STT_MODEL);
  const [deepinfraMode, setDeepinfraMode] = useState<DeepInfraMode>(DEEPINFRA_DEFAULT_MODE);
  const [deepinfraMegapixels, setDeepinfraMegapixels] = useState<DeepInfraMegapixels>(
    DEEPINFRA_DEFAULT_MEGAPIXELS
  );
  const [agentModels, setAgentModels] = useState<Record<AgentId, string>>(() =>
    createInitialAgentModels()
  );

  const [modelNotice, setModelNotice] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState("");
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  type MiniStepStatus = "idle" | "running" | "ok" | "error" | "skipped";
  const [systemTesting, setSystemTesting] = useState(false);
  const [systemTestState, setSystemTestState] = useState<{
    text: {
      status: MiniStepStatus;
      message: string;
      detail?: string;
      preview?: { title: string; items: string[] };
    };
    image: {
      status: MiniStepStatus;
      message: string;
      detail?: string;
      imageUrl?: string;
    };
    tts: {
      status: MiniStepStatus;
      message: string;
      detail?: string;
      audioUrl?: string;
      durationSec?: number;
    };
    transcribe: {
      status: MiniStepStatus;
      message: string;
      detail?: string;
      rawText?: string;
      modelUsed?: string;
      routeUsed?: string;
      durationMs?: number;
    };
  } | null>(null);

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
      const [storedLimit, diSettings, storedAgents] = await Promise.all([
        getSetting("sessionCostLimit"),
        loadDeepInfraSettings(),
        loadAllAgentModelConfigs(),
      ]);
      if (!active) return;
      if (storedLimit === "unlimited") {
        setSessionCostLimitInput("");
      } else if (storedLimit) {
        setSessionCostLimitInput(storedLimit);
      } else {
        setSessionCostLimitInput(String(DEFAULT_SESSION_COST_LIMIT));
      }
      setDeepinfraKey(diSettings.apiKey);
      setDeepinfraEndpoint(diSettings.endpoint);
      setDeepinfraModel(diSettings.model);
      setDeepinfraTtsModel(diSettings.ttsModel);
      setDeepinfraSttModel(diSettings.sttModel);
      setDeepinfraMode(diSettings.mode);
      setDeepinfraMegapixels(diSettings.megapixels);

      const nextModels = createInitialAgentModels();
      for (const agent of AGENT_DEFINITIONS) {
        nextModels[agent.id] =
          storedAgents[agent.id]?.model || defaultModelForAgentProvider("deepinfra", agent.id);
      }
      setAgentModels(nextModels);
    }
    load();
    refreshStorageEstimate();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (systemTestState?.image.imageUrl) {
        URL.revokeObjectURL(systemTestState.image.imageUrl);
      }
      if (systemTestState?.tts.audioUrl) {
        URL.revokeObjectURL(systemTestState.tts.audioUrl);
      }
    };
  }, [systemTestState?.image.imageUrl, systemTestState?.tts.audioUrl]);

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
    const cleanedEndpoint =
      deepinfraEndpoint.trim().replace(/\/+$/, "") || DEEPINFRA_DEFAULT_ENDPOINT;
    const cleanedModel =
      deepinfraModel.trim().replace(/^\/+|\/+$/g, "") || DEEPINFRA_DEFAULT_MODEL;
    const cleanedTtsModel =
      deepinfraTtsModel.trim().replace(/^\/+|\/+$/g, "") || DEEPINFRA_DEFAULT_TTS_MODEL;
    const cleanedSttModel =
      deepinfraSttModel.trim().replace(/^\/+|\/+$/g, "") || DEEPINFRA_DEFAULT_STT_MODEL;

    const normalizedAgents = createInitialAgentModels();
    for (const agent of AGENT_DEFINITIONS) {
      const candidate = (agentModels[agent.id] ?? "").trim();
      normalizedAgents[agent.id] = candidate.includes("/")
        ? candidate
        : defaultModelForAgentProvider("deepinfra", agent.id);
    }

    setDeepinfraEndpoint(cleanedEndpoint);
    setDeepinfraModel(cleanedModel);
    setDeepinfraTtsModel(cleanedTtsModel);
    setDeepinfraSttModel(cleanedSttModel);
    setAgentModels(normalizedAgents);

    await Promise.all([
      saveDeepInfraSettings({
        apiKey: deepinfraKey.trim(),
        endpoint: cleanedEndpoint,
        model: cleanedModel,
        ttsModel: cleanedTtsModel,
        sttModel: cleanedSttModel,
        mode: deepinfraMode,
        megapixels: deepinfraMegapixels,
      }),
      saveAllAgentModelConfigs(normalizedAgents),
    ]);
    setModelNotice(true);
    setTimeout(() => setModelNotice(false), 2500);
  };

  const handleClearDeepInfraKey = async () => {
    setDeepinfraKey("");
    await saveDeepInfraSettings({
      apiKey: "",
      endpoint: deepinfraEndpoint,
      model: deepinfraModel,
      ttsModel: deepinfraTtsModel,
      sttModel: deepinfraSttModel,
      mode: deepinfraMode,
      megapixels: deepinfraMegapixels,
    });
    setModelNotice(true);
    setTimeout(() => setModelNotice(false), 2500);
  };

  const handleResetAgentDefaults = () => {
    setAgentModels(createInitialAgentModels());
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestError("");
    try {
      const res = await testAiConnections();
      setTestResult(res);
    } catch (err) {
      setTestError(
        err instanceof Error ? err.message : "Gagal melakukan tes koneksi DeepInfra."
      );
    } finally {
      setTesting(false);
    }
  };

  const handleRunSystemMiniTest = async () => {
    if (systemTestState?.image.imageUrl) {
      URL.revokeObjectURL(systemTestState.image.imageUrl);
    }
    if (systemTestState?.tts.audioUrl) {
      URL.revokeObjectURL(systemTestState.tts.audioUrl);
    }

    setSystemTesting(true);
    setSystemTestState({
      text: { status: "running", message: "Menguji JSON teks terstruktur..." },
      image: { status: "idle", message: "Menunggu giliran..." },
      tts: { status: "idle", message: "Menunggu giliran..." },
      transcribe: { status: "idle", message: "Menunggu hasil audio TTS..." },
    });

    try {
      // (a) 1 small JSON text call with responseSchema
      try {
        const parsed = await generateJsonText<{ title?: string; items?: unknown[] }>({
          prompt: "Buat judul pendek dan 2 item tentang kopi",
          agentId: "penulis_cerita",
          responseSchema: {
            type: "OBJECT",
            properties: {
              title: { type: "STRING" },
              items: {
                type: "ARRAY",
                items: { type: "STRING" },
              },
            },
            required: ["title", "items"],
          },
          requiredKeys: ["title", "items"],
        });
        const items = Array.isArray(parsed.items)
          ? parsed.items.map((x) => String(x)).filter(Boolean)
          : [];
        const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
        if (!title || items.length === 0) {
          throw new Error("Respons JSON tidak memuat title dan items yang valid.");
        }
        setSystemTestState((prev) =>
          prev
            ? {
                ...prev,
                text: {
                  status: "ok",
                  message: "Berhasil menerima objek JSON sesuai skema.",
                  preview: { title, items },
                },
                image: { status: "running", message: "Membuat gambar 1:1..." },
              }
            : prev
        );
      } catch (err) {
        setSystemTestState((prev) =>
          prev
            ? {
                ...prev,
                text: {
                  status: "error",
                  message: err instanceof Error ? err.message : "Tes teks JSON gagal.",
                  detail: getErrorDetail(err),
                },
                image: { status: "running", message: "Membuat gambar 1:1..." },
              }
            : prev
        );
      }

      // (b) 1 small 1:1 image call with thumbnail
      try {
        const { blob } = await generateImage({
          prompt: "Minimalist coffee cup icon, flat vector illustration on warm cream background, no text",
          aspectRatio: "1:1",
        });
        const imageUrl = URL.createObjectURL(blob);
        setSystemTestState((prev) =>
          prev
            ? {
                ...prev,
                image: {
                  status: "ok",
                  message: `Berhasil membuat gambar 1:1 (${Math.round(blob.size / 1024)} KB).`,
                  imageUrl,
                },
                tts: { status: "running", message: "Membuat suara TTS..." },
              }
            : prev
        );
      } catch (err) {
        setSystemTestState((prev) =>
          prev
            ? {
                ...prev,
                image: {
                  status: "error",
                  message: err instanceof Error ? err.message : "Tes gambar gagal.",
                  detail: getErrorDetail(err),
                },
                tts: { status: "running", message: "Membuat suara TTS..." },
              }
            : prev
        );
      }

      // (c) 1 short TTS call with audio playback
      let ttsWavBlob: Blob | null = null;
      let ttsDurationSec = 1;
      try {
        const { wavBlob, durationSec } = await generateTts({
          text: "Tes suara MotionKu",
          voiceName: "Kore",
          stylePrompt: "Speak clearly and naturally in Bahasa Indonesia.",
        });
        ttsWavBlob = wavBlob;
        ttsDurationSec = durationSec;
        const audioUrl = URL.createObjectURL(wavBlob);
        setSystemTestState((prev) =>
          prev
            ? {
                ...prev,
                tts: {
                  status: "ok",
                  message: `Berhasil membuat audio TTS (${durationSec.toFixed(1)} detik).`,
                  audioUrl,
                  durationSec,
                },
                transcribe: {
                  status: "running",
                  message: "Mentranskripsikan audio hasil TTS...",
                },
              }
            : prev
        );
      } catch (err) {
        setSystemTestState((prev) =>
          prev
            ? {
                ...prev,
                tts: {
                  status: "error",
                  message: err instanceof Error ? err.message : "Tes TTS gagal.",
                  detail: getErrorDetail(err),
                },
                transcribe: {
                  status: "skipped",
                  message:
                    "Dilewati: langkah 3 (TTS) gagal sehingga tidak ada audio untuk ditranskripsi.",
                },
              }
            : prev
        );
      }

      // (d) Transcribe the TTS audio generated in step (c)
      if (ttsWavBlob) {
        const tStart = performance.now();
        try {
          const tr = await transcribeAudioForCaptions({
            audioBlob: ttsWavBlob,
            durationSec: ttsDurationSec,
            language: "Bahasa Indonesia",
          });
          const durationMs = Math.round(performance.now() - tStart);
          setSystemTestState((prev) =>
            prev
              ? {
                  ...prev,
                  transcribe: {
                    status: "ok",
                    message: `Berhasil mentranskripsikan audio TTS (${tr.segments.length} segmen, timing ${tr.timingMode}).`,
                    rawText: tr.rawText,
                    modelUsed: tr.modelUsed,
                    routeUsed: tr.routeUsed,
                    durationMs,
                  },
                }
              : prev
          );
        } catch (err) {
          const durationMs = Math.round(performance.now() - tStart);
          setSystemTestState((prev) =>
            prev
              ? {
                  ...prev,
                  transcribe: {
                    status: "error",
                    message: err instanceof Error ? err.message : "Tes transkripsi gagal.",
                    detail: getErrorDetail(err),
                    durationMs,
                  },
                }
              : prev
          );
        }
      }
    } finally {
      setSystemTesting(false);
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
      setSessionCostLimitInput(String(DEFAULT_SESSION_COST_LIMIT));
      setDeepinfraKey("");
      setDeepinfraEndpoint(DEEPINFRA_DEFAULT_ENDPOINT);
      setDeepinfraModel(DEEPINFRA_DEFAULT_MODEL);
      setDeepinfraTtsModel(DEEPINFRA_DEFAULT_TTS_MODEL);
      setDeepinfraSttModel(DEEPINFRA_DEFAULT_STT_MODEL);
      setDeepinfraMode(DEEPINFRA_DEFAULT_MODE);
      setDeepinfraMegapixels(DEEPINFRA_DEFAULT_MEGAPIXELS);
      setAgentModels(createInitialAgentModels());
      setTestResult(null);
      setSystemTestState(null);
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
          Kelola API Key DeepInfra, model teks, gambar, suara, dan transkripsi, batas biaya sesi, uji sistem, cadangan ZIP, serta data penyimpanan lokal.
        </p>
      </div>

      {/* Model DeepInfra */}
      <form
        onSubmit={handleSaveModels}
        className="rounded-xl bg-[#11141B] border border-white/8 p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-white/6 text-zinc-200 shrink-0">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Model (DeepInfra)
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Semua fitur teks, gambar, suara (TTS), dan transkripsi (STT) dijalankan lewat DeepInfra. {AI_VIDEO_DISABLED_MESSAGE}
              </p>
            </div>
          </div>
        </div>

        {/* API Key DeepInfra */}
        <div className="space-y-3 text-xs">
          <div>
            <label
              htmlFor="deepinfra-api-key"
              className="block font-medium text-zinc-300 mb-1"
            >
              API Key DeepInfra
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  id="deepinfra-api-key"
                  type={showDeepinfraKey ? "text" : "password"}
                  value={deepinfraKey}
                  onChange={(e) => setDeepinfraKey(e.target.value)}
                  placeholder="Isi API Key DeepInfra Anda sendiri"
                  autoComplete="off"
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 pl-3 pr-9 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowDeepinfraKey((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-200"
                  aria-label={showDeepinfraKey ? "Sembunyikan key DeepInfra" : "Tampilkan key DeepInfra"}
                >
                  {showDeepinfraKey ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
              {deepinfraKey && (
                <button
                  type="button"
                  onClick={handleClearDeepInfraKey}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus key</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">
              Disimpan lokal di IndexedDB browser Anda dan dikirim melalui header permintaan ke proxy server.
            </p>
          </div>

          {/* Endpoint + Gambar */}
          <div className="pt-3 border-t border-white/8 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-zinc-200">Gambar & Endpoint</span>
              <span className="text-[11px] text-zinc-400 font-mono">
                ~{formatDeepInfraUsd(estimateDeepInfraUnitUsd(deepinfraMode, deepinfraMegapixels))} / gambar ({deepinfraMode}, {deepinfraMegapixels} MP)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="deepinfra-endpoint"
                  className="block font-medium text-zinc-300 mb-1"
                >
                  Endpoint DeepInfra
                </label>
                <input
                  id="deepinfra-endpoint"
                  type="url"
                  value={deepinfraEndpoint}
                  onChange={(e) => setDeepinfraEndpoint(e.target.value)}
                  placeholder={DEEPINFRA_DEFAULT_ENDPOINT}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label
                  htmlFor="deepinfra-model"
                  className="block font-medium text-zinc-300 mb-1"
                >
                  Model gambar
                </label>
                <input
                  id="deepinfra-model"
                  type="text"
                  value={deepinfraModel}
                  onChange={(e) => setDeepinfraModel(e.target.value)}
                  placeholder={DEEPINFRA_DEFAULT_MODEL}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label
                  htmlFor="deepinfra-mode"
                  className="block font-medium text-zinc-300 mb-1"
                >
                  Mode gambar
                </label>
                <select
                  id="deepinfra-mode"
                  value={deepinfraMode}
                  onChange={(e) => setDeepinfraMode(e.target.value as DeepInfraMode)}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
                >
                  {DEEPINFRA_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="deepinfra-megapixels"
                  className="block font-medium text-zinc-300 mb-1"
                >
                  Ukuran (megapixels)
                </label>
                <select
                  id="deepinfra-megapixels"
                  value={deepinfraMegapixels}
                  onChange={(e) =>
                    setDeepinfraMegapixels(e.target.value as DeepInfraMegapixels)
                  }
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-blue-500"
                >
                  {DEEPINFRA_MEGAPIXELS_OPTIONS.map((mp) => (
                    <option key={mp} value={mp}>
                      {mp}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Suara (TTS) & Transkripsi (STT) */}
          <div className="pt-3 border-t border-white/8 space-y-3">
            <span className="block font-semibold text-zinc-200">
              Suara (TTS) & Transkripsi (STT)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="deepinfra-tts-model"
                  className="block font-medium text-zinc-300 mb-1"
                >
                  Model suara (TTS)
                </label>
                <input
                  id="deepinfra-tts-model"
                  type="text"
                  list="deepinfra-tts-suggestions"
                  value={deepinfraTtsModel}
                  onChange={(e) => setDeepinfraTtsModel(e.target.value)}
                  placeholder={DEEPINFRA_DEFAULT_TTS_MODEL}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-blue-500"
                />
                <datalist id="deepinfra-tts-suggestions">
                  {DEEPINFRA_TTS_MODEL_SUGGESTIONS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>

              <div>
                <label
                  htmlFor="deepinfra-stt-model"
                  className="block font-medium text-zinc-300 mb-1"
                >
                  Model transkripsi (STT)
                </label>
                <input
                  id="deepinfra-stt-model"
                  type="text"
                  value={deepinfraSttModel}
                  onChange={(e) => setDeepinfraSttModel(e.target.value)}
                  placeholder={DEEPINFRA_DEFAULT_STT_MODEL}
                  className="w-full rounded-lg bg-[#090B0F] border border-white/10 px-3 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Model teks per agen */}
          <div className="pt-3 border-t border-white/8 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-zinc-200">
                Model teks per agen (7 agen)
              </span>
              <button
                type="button"
                onClick={handleResetAgentDefaults}
                className="text-[11px] font-medium text-zinc-400 hover:text-zinc-200 underline underline-offset-2"
              >
                Reset ke default agen
              </button>
            </div>

            <div className="space-y-2">
              {AGENT_DEFINITIONS.map((agent) => {
                const value = agentModels[agent.id] ?? "";
                return (
                  <div
                    key={agent.id}
                    className="grid grid-cols-1 sm:grid-cols-[170px_1fr] items-start sm:items-center gap-1.5 sm:gap-3 rounded-lg bg-[#090B0F] border border-white/8 px-3 py-2"
                  >
                    <label
                      htmlFor={`agent-model-${agent.id}`}
                      className="text-xs font-medium text-zinc-200"
                    >
                      {agent.name}
                    </label>
                    <div className="space-y-1">
                      <input
                        id={`agent-model-${agent.id}`}
                        type="text"
                        value={value}
                        onChange={(e) =>
                          setAgentModels((prev) => ({
                            ...prev,
                            [agent.id]: e.target.value,
                          }))
                        }
                        placeholder={defaultModelForAgentProvider("deepinfra", agent.id)}
                        className="w-full rounded-md bg-[#11141B] border border-white/10 px-2.5 py-1.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-blue-500"
                      />
                      <p className="text-[11px] text-zinc-500 font-mono">
                        {formatDeepInfraTextPriceNote(value)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="text-xs text-emerald-400 flex items-center gap-1.5">
              {modelNotice && (
                <>
                  <Check className="w-4 h-4" />
                  <span>Pengaturan DeepInfra disimpan.</span>
                </>
              )}
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              Simpan pengaturan DeepInfra
            </button>
          </div>
        </div>

        {/* Tes koneksi & Uji sistem */}
        <div className="pt-4 border-t border-white/8 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={testing || systemTesting}
            onClick={handleTestConnection}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {testing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Activity className="w-3.5 h-3.5 text-blue-400" />
            )}
            <span>{testing ? "Menguji DeepInfra..." : "Tes koneksi"}</span>
          </button>

          <button
            type="button"
            disabled={testing || systemTesting}
            onClick={handleRunSystemMiniTest}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white/8 text-zinc-100 hover:bg-white/14 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {systemTesting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span>{systemTesting ? "Menguji sistem..." : "Uji sistem (kecil)"}</span>
          </button>
        </div>

        {testError && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
            {testError}
          </p>
        )}

        {testResult && (
          <div className="rounded-xl bg-[#090B0F] border border-white/8 p-4 space-y-2.5">
            <div className="text-xs font-semibold text-zinc-200">
              Hasil Tes Koneksi DeepInfra
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  { key: "text", label: "Teks" },
                  { key: "image", label: "Gambar" },
                  { key: "tts", label: "Suara (TTS)" },
                  { key: "transcribe", label: "Transkripsi (STT)" },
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
                    <div className="font-mono text-[11px] text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{entry.model}</span>
                      {entry.routeUsed && (
                        <span className="text-amber-300">
                          rute: {entry.routeUsed}
                        </span>
                      )}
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

        {systemTestState && (
          <div className="rounded-xl bg-[#090B0F] border border-white/8 p-4 space-y-3">
            <div className="text-xs font-semibold text-zinc-200">
              Hasil Uji Sistem Kecil (End-to-End DeepInfra)
            </div>

            <div className="space-y-2.5 text-xs">
              {/* Step (a): JSON Text */}
              <div className="rounded-lg border border-white/8 bg-[#11141B] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-100">
                    1. Teks JSON + responseSchema
                  </span>
                  {systemTestState.text.status === "running" ? (
                    <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0" />
                  ) : systemTestState.text.status === "ok" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : systemTestState.text.status === "error" ? (
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  ) : (
                    <MinusCircle className="w-4 h-4 text-zinc-500 shrink-0" />
                  )}
                </div>
                <p
                  className={
                    systemTestState.text.status === "ok"
                      ? "text-emerald-300"
                      : systemTestState.text.status === "error"
                      ? "text-rose-300"
                      : "text-zinc-400"
                  }
                >
                  {systemTestState.text.message}
                </p>
                {systemTestState.text.preview && (
                  <div className="rounded bg-[#090B0F] border border-white/8 p-2.5 space-y-1 text-zinc-200">
                    <div className="font-semibold">
                      {systemTestState.text.preview.title}
                    </div>
                    <ul className="list-disc list-inside text-zinc-400 space-y-0.5">
                      {systemTestState.text.preview.items.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {systemTestState.text.detail && (
                  <details className="text-rose-200/80">
                    <summary className="cursor-pointer select-none">Detail teknis</summary>
                    <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                      {systemTestState.text.detail}
                    </pre>
                  </details>
                )}
              </div>

              {/* Step (b): Small 1:1 Image */}
              <div className="rounded-lg border border-white/8 bg-[#11141B] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-100">2. Gambar 1:1</span>
                  {systemTestState.image.status === "running" ? (
                    <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0" />
                  ) : systemTestState.image.status === "ok" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : systemTestState.image.status === "error" ? (
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  ) : (
                    <MinusCircle className="w-4 h-4 text-zinc-500 shrink-0" />
                  )}
                </div>
                <p
                  className={
                    systemTestState.image.status === "ok"
                      ? "text-emerald-300"
                      : systemTestState.image.status === "error"
                      ? "text-rose-300"
                      : "text-zinc-400"
                  }
                >
                  {systemTestState.image.message}
                </p>
                {systemTestState.image.imageUrl && (
                  <img
                    src={systemTestState.image.imageUrl}
                    alt="Pratinjau gambar uji sistem"
                    className="w-24 h-24 rounded-lg border border-white/10 object-cover bg-black"
                  />
                )}
                {systemTestState.image.detail && (
                  <details className="text-rose-200/80">
                    <summary className="cursor-pointer select-none">Detail teknis</summary>
                    <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                      {systemTestState.image.detail}
                    </pre>
                  </details>
                )}
              </div>

              {/* Step (c): Short TTS */}
              <div className="rounded-lg border border-white/8 bg-[#11141B] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-100">
                    3. Suara TTS (&ldquo;Tes suara MotionKu&rdquo;)
                  </span>
                  {systemTestState.tts.status === "running" ? (
                    <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0" />
                  ) : systemTestState.tts.status === "ok" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : systemTestState.tts.status === "error" ? (
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  ) : (
                    <MinusCircle className="w-4 h-4 text-zinc-500 shrink-0" />
                  )}
                </div>
                <p
                  className={
                    systemTestState.tts.status === "ok"
                      ? "text-emerald-300"
                      : systemTestState.tts.status === "error"
                      ? "text-rose-300"
                      : "text-zinc-400"
                  }
                >
                  {systemTestState.tts.message}
                </p>
                {systemTestState.tts.audioUrl && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <audio
                      controls
                      src={systemTestState.tts.audioUrl}
                      className="h-8 max-w-full"
                    />
                    {typeof systemTestState.tts.durationSec === "number" && (
                      <span className="font-mono text-zinc-300">
                        Durasi: {systemTestState.tts.durationSec.toFixed(1)} dtk
                      </span>
                    )}
                  </div>
                )}
                {systemTestState.tts.detail && (
                  <details className="text-rose-200/80">
                    <summary className="cursor-pointer select-none">Detail teknis</summary>
                    <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                      {systemTestState.tts.detail}
                    </pre>
                  </details>
                )}
              </div>

              {/* Step (d): Transcription from step (c) TTS audio */}
              <div
                className={`rounded-lg border p-3 space-y-1.5 ${
                  systemTestState.transcribe.status === "ok"
                    ? "bg-emerald-500/8 border-emerald-500/30"
                    : systemTestState.transcribe.status === "error"
                    ? "bg-rose-500/8 border-rose-500/30"
                    : "bg-[#11141B] border-white/8"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-100">
                    4. Transkripsi audio hasil TTS
                  </span>
                  <div className="flex items-center gap-2">
                    {systemTestState.transcribe.status === "skipped" && (
                      <span className="text-[11px] font-medium text-amber-300">
                        Dilewati
                      </span>
                    )}
                    {systemTestState.transcribe.status === "running" ? (
                      <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0" />
                    ) : systemTestState.transcribe.status === "ok" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : systemTestState.transcribe.status === "error" ? (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    ) : (
                      <MinusCircle className="w-4 h-4 text-zinc-500 shrink-0" />
                    )}
                  </div>
                </div>
                {(systemTestState.transcribe.modelUsed ||
                  systemTestState.transcribe.routeUsed ||
                  typeof systemTestState.transcribe.durationMs === "number") && (
                  <div className="font-mono text-[11px] text-zinc-400 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    {systemTestState.transcribe.modelUsed && (
                      <span>model: {systemTestState.transcribe.modelUsed}</span>
                    )}
                    {systemTestState.transcribe.routeUsed && (
                      <span className="text-amber-300">
                        jalur: {systemTestState.transcribe.routeUsed}
                      </span>
                    )}
                    {typeof systemTestState.transcribe.durationMs === "number" && (
                      <span>durasi: {systemTestState.transcribe.durationMs} ms</span>
                    )}
                  </div>
                )}
                <p
                  className={
                    systemTestState.transcribe.status === "ok"
                      ? "text-emerald-300"
                      : systemTestState.transcribe.status === "error"
                      ? "text-rose-300"
                      : systemTestState.transcribe.status === "skipped"
                      ? "text-amber-200"
                      : "text-zinc-400"
                  }
                >
                  {systemTestState.transcribe.message}
                </p>
                {systemTestState.transcribe.rawText && (
                  <div className="rounded bg-[#090B0F] border border-white/8 px-2.5 py-2 text-zinc-200">
                    Hasil teks: &ldquo;{systemTestState.transcribe.rawText}&rdquo;
                  </div>
                )}
                {systemTestState.transcribe.detail && (
                  <details className="text-rose-200/80">
                    <summary className="cursor-pointer select-none">Detail teknis</summary>
                    <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] bg-black/30 rounded p-2 overflow-x-auto">
                      {systemTestState.transcribe.detail}
                    </pre>
                  </details>
                )}
              </div>
            </div>
          </div>
        )}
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
            Menghapus seluruh proyek, gambar, audio, video, Pustaka, dan pengaturan serta API Key DeepInfra yang tersimpan di IndexedDB browser ini.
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
