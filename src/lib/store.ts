import { ALL_AGENT_SETTING_KEYS } from "../config/agentModels";

const DB_NAME = "motionku_studio_db";
const DB_VERSION = 1;

export type ToolKind = "narrated-video" | "storyboard" | "comic" | "series" | "media-studio";
export type AssetKind = "image" | "audio" | "video";

export interface StoredAsset {
  id: string;
  kind: AssetKind;
  mimeType: string;
  blob: Blob;
  createdAt: number;
}

export interface StoredProject<T = unknown> {
  id: string;
  tool: ToolKind;
  title: string;
  updatedAt: number;
  data: T;
}

export interface LibraryItem {
  id: string;
  title: string;
  tool: ToolKind;
  kind: AssetKind;
  assetId: string;
  createdAt: number;
  durationSec?: number;
  aspectRatio?: string;
}

export interface BackupInspection {
  manifest: { version: number; exportedAt: number; app: string };
  settings: Array<{ key: string; value: string }>;
  projects: StoredProject<unknown>[];
  library: LibraryItem[];
  assetEntries: Array<{ id: string; kind: AssetKind; mimeType: string; createdAt: number; file: string }>;
  conflictingProjectIds: string[];
  conflictingLibraryIds: string[];
}

export interface RestoreBackupResult {
  importedProjects: number;
  skippedProjects: number;
  importedLibrary: number;
  skippedLibrary: number;
  importedAssets: number;
  importedSettings: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function mapStorageError(err: unknown): Error {
  if (err && typeof err === "object") {
    const anyErr = err as { name?: string; code?: number; message?: string };
    if (
      anyErr.name === "QuotaExceededError" ||
      anyErr.code === 22 ||
      (typeof anyErr.message === "string" && anyErr.message.includes("QuotaExceeded"))
    ) {
      return new Error("Penyimpanan browser penuh. Hapus proyek lama atau ekspor cadangan.");
    }
    if (err instanceof Error) return err;
  }
  return new Error("Operasi penyimpanan IndexedDB gagal.");
}

function migrate(
  db: IDBDatabase,
  oldVersion: number,
  _newVersion: number | null,
  _tx: IDBTransaction | null
) {
  if (oldVersion < 1) {
    if (!db.objectStoreNames.contains("settings")) {
      db.createObjectStore("settings", { keyPath: "key" });
    }
    if (!db.objectStoreNames.contains("projects")) {
      const store = db.createObjectStore("projects", { keyPath: "id" });
      store.createIndex("by_tool", "tool", { unique: false });
      store.createIndex("by_updated", "updatedAt", { unique: false });
    }
    if (!db.objectStoreNames.contains("assets")) {
      db.createObjectStore("assets", { keyPath: "id" });
    }
    if (!db.objectStoreNames.contains("library")) {
      const lib = db.createObjectStore("library", { keyPath: "id" });
      lib.createIndex("by_created", "createdAt", { unique: false });
    }
  }
}

const ACTIVE_SETTING_KEYS = new Set([
  "sessionCostLimit",
  "deepinfraApiKey",
  "deepinfraEndpoint",
  "deepinfraModel",
  "deepinfraTtsModel",
  "deepinfraSttModel",
  "deepinfraMode",
  "deepinfraMegapixels",
  ...ALL_AGENT_SETTING_KEYS,
]);

function cleanupDeprecatedSettingsOnOpen(db: IDBDatabase): Promise<void> {
  if (!db.objectStoreNames.contains("settings")) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("settings", "readwrite");
      const store = tx.objectStore("settings");
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
        for (const k of keys) {
          if (!ACTIVE_SETTING_KEYS.has(String(k))) {
            store.delete(k);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      migrate(db, event.oldVersion, event.newVersion, req.transaction);
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(
        new Error(
          "Penyimpanan lokal sedang terkunci oleh tab lain. Tutup tab lain atau muat ulang halaman."
        )
      );
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      void cleanupDeprecatedSettingsOnOpen(db).then(() => resolve(db));
    };
    req.onerror = () => {
      dbPromise = null;
      reject(mapStorageError(req.error));
    };
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(mapStorageError(req.error));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(mapStorageError(tx.error));
    tx.onabort = () =>
      reject(mapStorageError(tx.error ?? new Error("Transaksi penyimpanan dibatalkan.")));
  });
}

export async function saveSetting(key: string, value: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("settings", "readwrite");
  const done = txDone(tx);
  tx.objectStore("settings").put({ key, value });
  await done;
}

export async function getSetting(key: string): Promise<string> {
  const db = await openDb();
  const tx = db.transaction("settings", "readonly");
  const row = await reqToPromise(tx.objectStore("settings").get(key));
  return typeof row?.value === "string" ? row.value : "";
}

export async function saveAssetBlob(
  blob: Blob,
  kind: AssetKind,
  customId?: string
): Promise<string> {
  const id = customId ?? `${kind}_${crypto.randomUUID()}`;
  const db = await openDb();
  const tx = db.transaction("assets", "readwrite");
  const done = txDone(tx);
  const record: StoredAsset = {
    id,
    kind,
    mimeType:
      blob.type ||
      (kind === "image" ? "image/png" : kind === "audio" ? "audio/wav" : "video/mp4"),
    blob,
    createdAt: Date.now(),
  };
  tx.objectStore("assets").put(record);
  await done;
  return id;
}

export async function getAsset(id: string): Promise<StoredAsset | null> {
  if (!id) return null;
  const db = await openDb();
  const tx = db.transaction("assets", "readonly");
  const row = await reqToPromise(tx.objectStore("assets").get(id));
  return (row as StoredAsset) ?? null;
}

export async function deleteAsset(id: string): Promise<void> {
  if (!id) return;
  const db = await openDb();
  const tx = db.transaction("assets", "readwrite");
  const done = txDone(tx);
  tx.objectStore("assets").delete(id);
  await done;
}

export async function saveProject<T>(project: StoredProject<T>): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("projects", "readwrite");
  const done = txDone(tx);
  tx.objectStore("projects").put({
    ...project,
    updatedAt: Date.now(),
  });
  await done;
}

export async function getProject<T>(id: string): Promise<StoredProject<T> | null> {
  const db = await openDb();
  const tx = db.transaction("projects", "readonly");
  const row = await reqToPromise(tx.objectStore("projects").get(id));
  return (row as StoredProject<T>) ?? null;
}

export async function getLatestProjectByTool<T>(
  tool: ToolKind
): Promise<StoredProject<T> | null> {
  const db = await openDb();
  const tx = db.transaction("projects", "readonly");
  const idx = tx.objectStore("projects").index("by_tool");
  const list = (await reqToPromise(idx.getAll(tool))) as StoredProject<T>[];
  if (!list.length) return null;
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  return list[0];
}

export async function listProjectsByTool<T>(
  tool: ToolKind
): Promise<StoredProject<T>[]> {
  const db = await openDb();
  const tx = db.transaction("projects", "readonly");
  const idx = tx.objectStore("projects").index("by_tool");
  const list = (await reqToPromise(idx.getAll(tool))) as StoredProject<T>[];
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function listProjects(): Promise<StoredProject<unknown>[]> {
  const db = await openDb();
  const tx = db.transaction("projects", "readonly");
  const list = (await reqToPromise(tx.objectStore("projects").getAll())) as StoredProject<unknown>[];
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("projects", "readwrite");
  const done = txDone(tx);
  tx.objectStore("projects").delete(id);
  await done;
}

export async function addToLibrary(
  item: Omit<LibraryItem, "id" | "createdAt"> & { id?: string }
): Promise<LibraryItem> {
  const db = await openDb();
  const tx = db.transaction("library", "readwrite");
  const done = txDone(tx);
  const libStore = tx.objectStore("library");
  const existing = ((await reqToPromise(libStore.getAll())) as LibraryItem[]).find(
    (entry) => entry.assetId === item.assetId || (item.id !== undefined && entry.id === item.id)
  );
  if (existing) {
    await done;
    return existing;
  }
  const entry: LibraryItem = {
    ...item,
    id: item.id ?? `lib_${crypto.randomUUID()}`,
    createdAt: Date.now(),
  };
  libStore.put(entry);
  await done;
  return entry;
}

export async function listLibrary(): Promise<LibraryItem[]> {
  const db = await openDb();
  const tx = db.transaction("library", "readonly");
  const items = (await reqToPromise(tx.objectStore("library").getAll())) as LibraryItem[];
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteLibraryItem(id: string, assetId?: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(["library", "assets"], "readwrite");
  const done = txDone(tx);
  const libStore = tx.objectStore("library");
  await reqToPromise(libStore.delete(id));
  if (assetId) {
    const allLib = (await reqToPromise(libStore.getAll())) as LibraryItem[];
    const stillUsed = allLib.some((entry) => entry.assetId === assetId);
    if (!stillUsed) {
      tx.objectStore("assets").delete(assetId);
    }
  }
  await done;
}

export async function clearAllLocalData(): Promise<void> {
  const db = await openDb();
  const stores = ["settings", "projects", "assets", "library"] as const;
  const tx = db.transaction(stores as unknown as string[], "readwrite");
  const done = txDone(tx);
  for (const s of stores) {
    tx.objectStore(s).clear();
  }
  await done;
}

export async function exportAllBackupZip(): Promise<{
  blob: Blob;
  filename: string;
  counts: { projects: number; library: number; assets: number; settings: number };
}> {
  const db = await openDb();
  const tx = db.transaction(["settings", "projects", "library", "assets"], "readonly");
  const [settings, projects, library, assets] = await Promise.all([
    reqToPromise(tx.objectStore("settings").getAll()) as Promise<Array<{ key: string; value: string }>>,
    reqToPromise(tx.objectStore("projects").getAll()) as Promise<StoredProject<unknown>[]>,
    reqToPromise(tx.objectStore("library").getAll()) as Promise<LibraryItem[]>,
    reqToPromise(tx.objectStore("assets").getAll()) as Promise<StoredAsset[]>,
  ]);

  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();

  const assetEntries: BackupInspection["assetEntries"] = [];
  for (const a of assets) {
    const ext = a.mimeType.includes("png")
      ? "png"
      : a.mimeType.includes("jpeg") || a.mimeType.includes("jpg")
      ? "jpg"
      : a.mimeType.includes("webp")
      ? "webp"
      : a.mimeType.includes("wav")
      ? "wav"
      : a.mimeType.includes("mp4")
      ? "mp4"
      : a.mimeType.includes("webm")
      ? "webm"
      : "bin";
    const file = `assets/${a.id}.${ext}`;
    assetEntries.push({
      id: a.id,
      kind: a.kind,
      mimeType: a.mimeType,
      createdAt: a.createdAt,
      file,
    });
    zip.file(file, a.blob);
  }

  const activeSettings = settings.filter((s) => s?.key && ACTIVE_SETTING_KEYS.has(s.key));

  zip.file(
    "manifest.json",
    JSON.stringify({ version: 1, exportedAt: Date.now(), app: "MotionKu" }, null, 2)
  );
  zip.file("settings.json", JSON.stringify(activeSettings, null, 2));
  zip.file("projects.json", JSON.stringify(projects, null, 2));
  zip.file("library.json", JSON.stringify(library, null, 2));
  zip.file("assets.json", JSON.stringify(assetEntries, null, 2));

  const blob = await zip.generateAsync({ type: "blob" });
  const dateTag = new Date().toISOString().slice(0, 10);
  return {
    blob,
    filename: `motionku-cadangan-${dateTag}.zip`,
    counts: {
      projects: projects.length,
      library: library.length,
      assets: assets.length,
      settings: activeSettings.length,
    },
  };
}

export async function inspectBackupZip(file: File): Promise<BackupInspection> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(file);

  const readJson = async <T>(path: string, fallback: T): Promise<T> => {
    const entry = zip.file(path);
    if (!entry) return fallback;
    const text = await entry.async("string");
    return JSON.parse(text) as T;
  };

  const manifest = await readJson("manifest.json", {
    version: 1,
    exportedAt: Date.now(),
    app: "MotionKu",
  });
  const settings = await readJson<Array<{ key: string; value: string }>>("settings.json", []);
  const projects = await readJson<StoredProject<unknown>[]>("projects.json", []);
  const library = await readJson<LibraryItem[]>("library.json", []);
  const assetEntries = await readJson<BackupInspection["assetEntries"]>("assets.json", []);

  const db = await openDb();
  const tx = db.transaction(["projects", "library"], "readonly");
  const [existingProjects, existingLib] = await Promise.all([
    reqToPromise(tx.objectStore("projects").getAllKeys()) as Promise<string[]>,
    reqToPromise(tx.objectStore("library").getAllKeys()) as Promise<string[]>,
  ]);

  const existingProjectSet = new Set(existingProjects.map(String));
  const existingLibSet = new Set(existingLib.map(String));

  return {
    manifest,
    settings,
    projects,
    library,
    assetEntries,
    conflictingProjectIds: projects.filter((p) => existingProjectSet.has(p.id)).map((p) => p.id),
    conflictingLibraryIds: library.filter((l) => existingLibSet.has(l.id)).map((l) => l.id),
  };
}

export async function restoreBackupFromZip(
  file: File,
  options: { overwriteExisting: boolean }
): Promise<RestoreBackupResult> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(file);
  const info = await inspectBackupZip(file);

  const assetBlobs: StoredAsset[] = [];
  for (const meta of info.assetEntries) {
    const entry = zip.file(meta.file);
    if (!entry) continue;
    const buf = await entry.async("arraybuffer");
    assetBlobs.push({
      id: meta.id,
      kind: meta.kind,
      mimeType: meta.mimeType,
      blob: new Blob([buf], { type: meta.mimeType }),
      createdAt: meta.createdAt || Date.now(),
    });
  }

  const db = await openDb();
  const tx = db.transaction(["settings", "projects", "library", "assets"], "readwrite");
  const done = txDone(tx);

  const settingsStore = tx.objectStore("settings");
  const projectsStore = tx.objectStore("projects");
  const libraryStore = tx.objectStore("library");
  const assetsStore = tx.objectStore("assets");

  const [existingSettingsKeys, existingProjectKeys, existingLibKeys, existingAssetKeys] =
    await Promise.all([
      reqToPromise(settingsStore.getAllKeys()) as Promise<string[]>,
      reqToPromise(projectsStore.getAllKeys()) as Promise<string[]>,
      reqToPromise(libraryStore.getAllKeys()) as Promise<string[]>,
      reqToPromise(assetsStore.getAllKeys()) as Promise<string[]>,
    ]);

  const settingSet = new Set(existingSettingsKeys.map(String));
  const projectSet = new Set(existingProjectKeys.map(String));
  const libSet = new Set(existingLibKeys.map(String));
  const assetSet = new Set(existingAssetKeys.map(String));

  let importedSettings = 0;
  for (const s of info.settings) {
    if (!s?.key || !ACTIVE_SETTING_KEYS.has(s.key)) continue;
    if (options.overwriteExisting || !settingSet.has(s.key)) {
      settingsStore.put({ key: s.key, value: String(s.value ?? "") });
      importedSettings += 1;
    }
  }

  let importedProjects = 0;
  let skippedProjects = 0;
  for (const p of info.projects) {
    if (!p?.id) continue;
    if (options.overwriteExisting || !projectSet.has(p.id)) {
      projectsStore.put(p);
      importedProjects += 1;
    } else {
      skippedProjects += 1;
    }
  }

  let importedLibrary = 0;
  let skippedLibrary = 0;
  for (const l of info.library) {
    if (!l?.id) continue;
    if (options.overwriteExisting || !libSet.has(l.id)) {
      libraryStore.put(l);
      importedLibrary += 1;
    } else {
      skippedLibrary += 1;
    }
  }

  let importedAssets = 0;
  for (const a of assetBlobs) {
    if (!a?.id) continue;
    if (options.overwriteExisting || !assetSet.has(a.id)) {
      assetsStore.put(a);
      importedAssets += 1;
    }
  }

  await done;

  return {
    importedProjects,
    skippedProjects,
    importedLibrary,
    skippedLibrary,
    importedAssets,
    importedSettings,
  };
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}
