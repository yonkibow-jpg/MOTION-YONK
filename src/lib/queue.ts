export type QueueItemStatus = "waiting" | "running" | "done" | "error" | "cancelled";

export interface QueueTask<T> {
  id: string;
  label: string;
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
}

function isRetryableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; message?: string };
  if (anyErr.status === 429 || anyErr.status === 503) return true;
  const msg = String(anyErr.message ?? "");
  return msg.includes("429") || msg.includes("503") || msg.includes("sibuk");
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
    signal?: AbortSignal;
    onStateChange?: (states: QueueItemState[]) => void;
  } = {}
): Promise<QueueRunResult<T>> {
  const concurrency = Math.min(2, Math.max(1, options.concurrency ?? 2));
  const maxRetries = options.maxRetries ?? 3;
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
  let nextIndex = 0;

  async function worker() {
    while (true) {
      if (externalSignal?.aborted) return;
      const idx = nextIndex++;
      if (idx >= tasks.length) return;

      const task = tasks[idx];
      const state = states[idx];

      let completed = false;
      for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        if (externalSignal?.aborted) {
          state.status = "cancelled";
          emit();
          return;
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

          if (attempt <= maxRetries && isRetryableError(err)) {
            const backoffMs = 1500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 500);
            state.error = `Menunggu coba ulang (${attempt}/${maxRetries})...`;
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
  };
}
