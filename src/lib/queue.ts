export type QueueItemStatus = "waiting" | "running" | "done" | "error" | "cancelled";

export type QueueTaskKind = "image" | "video" | "tts" | "other";

export interface QueueTask<T> {
  id: string;
  label: string;
  taskKind?: QueueTaskKind;
  maxRetries?: number;
  noRetryOn429?: boolean;
  retryDelayMs?: number;
  run: (signal: AbortSignal) => Promise<T>;
}

export interface QueueItemState {
  id: string;
  label: string;
  status: QueueItemStatus;
  attempt: number;
  error?: string;
}

export interface QueueRunResult<T> {
  results: Map<string, T>;
  errors: Map<string, string>;
  cancelled: boolean;
  quotaStopped: boolean;
  quotaStoppedKinds: QueueTaskKind[];
  quotaMessage?: string;
}

function getStructuredStatus(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const anyErr = err as { status?: unknown; statusCode?: unknown; message?: unknown };
  if (typeof anyErr.status === "number") return anyErr.status;
  if (typeof anyErr.statusCode === "number") return anyErr.statusCode;
  const msg = String(anyErr.message ?? "");
  if (/\bRESOURCE_EXHAUSTED\b|\bstatus\s*[:=]?\s*429\b/i.test(msg)) return 429;
  if (/\bSERVICE_UNAVAILABLE\b|\bUNAVAILABLE\b|\bstatus\s*[:=]?\s*503\b/i.test(msg)) return 503;
  return null;
}

export function isQueueQuotaError(err: unknown): boolean {
  const status = getStructuredStatus(err);
  if (status === 429) return true;
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { code?: unknown; message?: unknown; detail?: unknown };
  const haystack = `${String(anyErr.code ?? "")} ${String(anyErr.message ?? "")} ${String(anyErr.detail ?? "")}`;
  return /RESOURCE_EXHAUSTED|quota|kuota|rate\s*limit|too\s*many\s*requests/i.test(haystack);
}

function isRetryableForTask(err: unknown, _task: QueueTask<unknown>): boolean {
  // Penjaga Biaya: never retry 429 / quota exhausted for ANY modality (image, video, tts, other)
  if (isQueueQuotaError(err)) return false;
  const status = getStructuredStatus(err);
  return status === 503;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Dibatalkan", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Dibatalkan", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runQueue<T>(
  tasks: QueueTask<T>[],
  options: {
    concurrency?: number;
    maxRetries?: number;
    stopOnQuota?: boolean;
    signal?: AbortSignal;
    onStateChange?: (states: QueueItemState[]) => void;
  } = {}
): Promise<QueueRunResult<T>> {
  const concurrency = Math.min(2, Math.max(1, options.concurrency ?? 2));
  const defaultMaxRetries = options.maxRetries ?? 3;
  const stopOnQuota = options.stopOnQuota ?? true;
  const externalSignal = options.signal;

  const states: QueueItemState[] = tasks.map((t) => ({
    id: t.id,
    label: t.label,
    status: "waiting",
    attempt: 0,
  }));

  const emit = () => {
    options.onStateChange?.(states.map((s) => ({ ...s })));
  };
  emit();

  const results = new Map<string, T>();
  const errors = new Map<string, string>();
  const quotaStoppedKinds = new Set<QueueTaskKind>();
  let quotaMessage: string | undefined;
  let nextIndex = 0;

  async function worker() {
    while (true) {
      if (externalSignal?.aborted) return;
      const idx = nextIndex++;
      if (idx >= tasks.length) return;

      const task = tasks[idx];
      const state = states[idx];
      const kind: QueueTaskKind = task.taskKind ?? "other";

      if (stopOnQuota && quotaStoppedKinds.has(kind)) {
        state.status = "cancelled";
        state.error =
          kind === "image"
            ? "Dihentikan otomatis: kuota gambar habis."
            : kind === "video"
            ? "Dihentikan otomatis: kuota video habis."
            : kind === "tts"
            ? "Dihentikan otomatis: kuota suara habis."
            : "Dihentikan otomatis: kuota layanan habis.";
        emit();
        continue;
      }

      const taskMaxRetries =
        typeof task.maxRetries === "number" ? Math.max(0, task.maxRetries) : defaultMaxRetries;

      let completed = false;
      for (let attempt = 1; attempt <= taskMaxRetries + 1; attempt++) {
        if (externalSignal?.aborted) {
          state.status = "cancelled";
          emit();
          return;
        }
        if (stopOnQuota && quotaStoppedKinds.has(kind)) {
          state.status = "cancelled";
          state.error =
            kind === "image"
              ? "Dihentikan otomatis: kuota gambar habis."
              : kind === "video"
              ? "Dihentikan otomatis: kuota video habis."
              : kind === "tts"
              ? "Dihentikan otomatis: kuota suara habis."
              : "Dihentikan otomatis: kuota layanan habis.";
          emit();
          completed = true;
          break;
        }

        state.status = "running";
        state.attempt = attempt;
        state.error = undefined;
        emit();

        try {
          const controller = new AbortController();
          const onExternalAbort = () => controller.abort();
          externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

          try {
            const value = await task.run(controller.signal);
            results.set(task.id, value);
            state.status = "done";
            emit();
            completed = true;
            break;
          } finally {
            externalSignal?.removeEventListener("abort", onExternalAbort);
          }
        } catch (err) {
          if (externalSignal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
            state.status = "cancelled";
            emit();
            return;
          }

          if (stopOnQuota && isQueueQuotaError(err)) {
            quotaStoppedKinds.add(kind);
            const rawMsg = err instanceof Error ? err.message : "Kuota AI habis.";
            quotaMessage =
              kind === "image"
                ? "Kuota pembuatan gambar habis atau mencapai batas. Proses gambar dihentikan otomatis tanpa mengulang panggilan gagal; hasil media lain yang berhasil tetap tersimpan."
                : kind === "video"
                ? "Kuota pembuatan video AI habis atau mencapai batas. Proses video dihentikan otomatis tanpa mengulang panggilan gagal."
                : kind === "tts"
                ? "Kuota suara AI habis atau mencapai batas. Proses suara dihentikan otomatis tanpa mengulang panggilan gagal."
                : `Kuota layanan habis: ${rawMsg}`;
            state.status = "error";
            state.error = quotaMessage;
            errors.set(task.id, quotaMessage);
            // Cancel remaining waiting tasks of the same exhausted modality immediately
            for (let j = 0; j < tasks.length; j++) {
              const otherKind: QueueTaskKind = tasks[j].taskKind ?? "other";
              if (otherKind === kind && states[j].status === "waiting") {
                states[j].status = "cancelled";
                states[j].error =
                  kind === "image"
                    ? "Dihentikan otomatis: kuota gambar habis."
                    : kind === "video"
                    ? "Dihentikan otomatis: kuota video habis."
                    : kind === "tts"
                    ? "Dihentikan otomatis: kuota suara habis."
                    : "Dihentikan otomatis: kuota habis.";
              }
            }
            emit();
            completed = true;
            break;
          }

          if (attempt <= taskMaxRetries && isRetryableForTask(err, task)) {
            const backoffMs =
              typeof task.retryDelayMs === "number"
                ? task.retryDelayMs
                : 1500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 500);
            state.error = `Menunggu coba ulang (${attempt}/${taskMaxRetries})...`;
            emit();
            try {
              await sleepWithAbort(backoffMs, externalSignal ?? new AbortController().signal);
              continue;
            } catch {
              state.status = "cancelled";
              emit();
              return;
            }
          }

          const message = err instanceof Error ? err.message : "Gagal memproses item.";
          state.status = "error";
          state.error = message;
          errors.set(task.id, message);
          emit();
          completed = true;
          break;
        }
      }

      if (!completed && state.status !== "done" && state.status !== "error") {
        state.status = "cancelled";
        emit();
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
  await Promise.all(workers);

  if (externalSignal?.aborted) {
    for (const st of states) {
      if (st.status === "waiting" || st.status === "running") {
        st.status = "cancelled";
      }
    }
    emit();
  }

  return {
    results,
    errors,
    cancelled: Boolean(externalSignal?.aborted),
    quotaStopped: quotaStoppedKinds.size > 0,
    quotaStoppedKinds: Array.from(quotaStoppedKinds),
    quotaMessage,
  };
}
