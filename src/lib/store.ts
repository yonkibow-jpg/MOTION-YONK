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

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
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
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka IndexedDB."));
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Operasi IndexedDB gagal."));
  });
}

export async function saveSetting(key: string, value: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("settings", "readwrite");
  await reqToPromise(tx.objectStore("settings").put({ key, value }));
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
  const record: StoredAsset = {
    id,
    kind,
    mimeType: blob.type || (kind === "image" ? "image/png" : kind === "audio" ? "audio/wav" : "video/mp4"),
    blob,
    createdAt: Date.now(),
  };
  await reqToPromise(tx.objectStore("assets").put(record));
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
  await reqToPromise(tx.objectStore("assets").delete(id));
}

export async function saveProject<T>(project: StoredProject<T>): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("projects", "readwrite");
  await reqToPromise(
    tx.objectStore("projects").put({
      ...project,
      updatedAt: Date.now(),
    })
  );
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
  await reqToPromise(tx.objectStore("projects").delete(id));
}

export async function addToLibrary(
  item: Omit<LibraryItem, "id" | "createdAt"> & { id?: string }
): Promise<LibraryItem> {
  const db = await openDb();
  const tx = db.transaction("library", "readwrite");
  const entry: LibraryItem = {
    ...item,
    id: item.id ?? `lib_${crypto.randomUUID()}`,
    createdAt: Date.now(),
  };
  await reqToPromise(tx.objectStore("library").put(entry));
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
  const tx = db.transaction("library", "readwrite");
  await reqToPromise(tx.objectStore("library").delete(id));
  if (assetId) {
    // Only delete asset if no other library item or project references it?
    // Keep it safe by checking if another library item references the same assetId
    const allLib = await listLibrary();
    const stillUsed = allLib.some((entry) => entry.assetId === assetId);
    if (!stillUsed) {
      await deleteAsset(assetId);
    }
  }
}

export async function clearAllLocalData(): Promise<void> {
  const db = await openDb();
  const stores = ["settings", "projects", "assets", "library"] as const;
  const tx = db.transaction(stores as unknown as string[], "readwrite");
  await Promise.all(stores.map((s) => reqToPromise(tx.objectStore(s).clear())));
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
