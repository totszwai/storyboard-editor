import {
  isTauriRuntime,
  loadFolderFromBrowserHandle,
  loadFolderFromTauriPath,
  type FsDirHandle,
  type LoadedFolder,
} from "./folderLoader.js";

const DB_NAME = "storyboard-editor";
const STORE_NAME = "handles";
const HANDLE_KEY = "last-folder";
const TAURI_PATH_KEY = "storyboard-editor:last-folder-path";

export type LastFolder =
  | { mode: "browser"; name: string; dirHandle: FsDirHandle }
  | { mode: "tauri"; name: string; rootPath: string };

type PermissionDirHandle = FsDirHandle & {
  queryPermission?: (opts?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (opts?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE_NAME, mode).objectStore(STORE_NAME));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

function folderName(path: string): string {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? path;
}

/** Remembers the folder that was just opened, so it can be reopened after a reload. */
export async function rememberLastFolder(loaded: LoadedFolder): Promise<void> {
  try {
    if (loaded.handle.mode === "tauri") {
      localStorage.setItem(TAURI_PATH_KEY, loaded.handle.rootPath);
    } else if (loaded.handle.mode === "browser" && typeof indexedDB !== "undefined") {
      await withStore("readwrite", (store) => store.put(loaded.handle.mode === "browser" ? loaded.handle.dirHandle : null, HANDLE_KEY));
    }
  } catch {
    // Remembering is best effort; failing to store must not block opening the folder.
  }
}

export async function forgetLastFolder(): Promise<void> {
  try {
    if (isTauriRuntime()) localStorage.removeItem(TAURI_PATH_KEY);
    else if (typeof indexedDB !== "undefined") await withStore("readwrite", (store) => store.delete(HANDLE_KEY));
  } catch {
    // ignore
  }
}

export async function readLastFolder(): Promise<LastFolder | null> {
  try {
    if (isTauriRuntime()) {
      const rootPath = localStorage.getItem(TAURI_PATH_KEY);
      return rootPath ? { mode: "tauri", name: folderName(rootPath), rootPath } : null;
    }
    if (typeof indexedDB === "undefined") return null;
    const dirHandle = await withStore<FsDirHandle | undefined>("readonly", (store) => store.get(HANDLE_KEY));
    return dirHandle ? { mode: "browser", name: dirHandle.name, dirHandle } : null;
  } catch {
    return null;
  }
}

/** Returns true when the browser already allows read/write access without asking. */
export async function hasFolderPermission(dirHandle: FsDirHandle): Promise<boolean> {
  const handle = dirHandle as PermissionDirHandle;
  if (!handle.queryPermission) return false;
  return (await handle.queryPermission({ mode: "readwrite" })) === "granted";
}

/** Asks for read/write access; browsers only show the prompt during a user gesture. */
export async function requestFolderPermission(dirHandle: FsDirHandle): Promise<boolean> {
  const handle = dirHandle as PermissionDirHandle;
  if (!handle.requestPermission) return true;
  return (await handle.requestPermission({ mode: "readwrite" })) === "granted";
}

export async function loadLastFolder(last: LastFolder): Promise<LoadedFolder> {
  if (last.mode === "tauri") return loadFolderFromTauriPath(last.rootPath);
  return loadFolderFromBrowserHandle(last.dirHandle);
}
