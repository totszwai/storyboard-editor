import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetLastFolder,
  hasFolderPermission,
  readLastFolder,
  rememberLastFolder,
  requestFolderPermission,
} from "../../lastFolder.js";
import type { FsDirHandle } from "../../folderLoader.js";

/** Minimal in-memory IndexedDB supporting open, put, get and delete. */
function createFakeIndexedDb() {
  const data = new Map<string, unknown>();
  const stores = new Set<string>();
  const later = (fn: () => void) => setTimeout(fn, 0);
  return {
    data,
    open() {
      const request: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: (name: string) => stores.has(name) },
          createObjectStore: (name: string) => stores.add(name),
          transaction: () => ({
            objectStore: () => ({
              put: (value: unknown, key: string) => requestFor(() => data.set(key, value)),
              get: (key: string) => requestFor(() => data.get(key)),
              delete: (key: string) => requestFor(() => data.delete(key)),
            }),
          }),
          close: () => {},
        },
      };
      later(() => {
        (request.onupgradeneeded as (() => void) | undefined)?.();
        (request.onsuccess as (() => void) | undefined)?.();
      });
      return request;
    },
  };

  function requestFor(action: () => unknown) {
    const request: Record<string, unknown> = {};
    later(() => {
      request.result = action();
      (request.onsuccess as (() => void) | undefined)?.();
    });
    return request;
  }
}

function fakeDir(name: string, permission: PermissionState = "prompt") {
  return {
    name,
    kind: "directory" as const,
    entries: async function* () {},
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => "granted" as PermissionState),
  } as unknown as FsDirHandle & {
    queryPermission: ReturnType<typeof vi.fn>;
    requestPermission: ReturnType<typeof vi.fn>;
  };
}

describe("last folder persistence (browser)", () => {
  let fakeDb: ReturnType<typeof createFakeIndexedDb>;

  beforeEach(() => {
    fakeDb = createFakeIndexedDb();
    vi.stubGlobal("indexedDB", fakeDb);
    vi.stubGlobal("window", {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stores and reads back the directory handle", async () => {
    expect(await readLastFolder()).toBeNull();
    const dir = fakeDir("epic-mech-adventure");
    await rememberLastFolder({ name: dir.name, files: [], handle: { mode: "browser", dirHandle: dir } });
    const last = await readLastFolder();
    expect(last).toMatchObject({ mode: "browser", name: "epic-mech-adventure" });
    expect(last?.mode === "browser" && last.dirHandle).toBe(dir);
  });

  it("forgets the stored handle", async () => {
    const dir = fakeDir("story");
    await rememberLastFolder({ name: dir.name, files: [], handle: { mode: "browser", dirHandle: dir } });
    await forgetLastFolder();
    expect(await readLastFolder()).toBeNull();
  });

  it("does not remember read-only fallback folders", async () => {
    await rememberLastFolder({ name: "story", files: [], handle: { mode: "readonly" } });
    expect(await readLastFolder()).toBeNull();
  });

  it("checks and requests readwrite permission", async () => {
    const promptDir = fakeDir("story", "prompt");
    expect(await hasFolderPermission(promptDir)).toBe(false);
    expect(promptDir.queryPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(await requestFolderPermission(promptDir)).toBe(true);
    expect(promptDir.requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(await hasFolderPermission(fakeDir("story", "granted"))).toBe(true);
  });
});

describe("last folder persistence (Tauri)", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stores the folder path and derives its name", async () => {
    await rememberLastFolder({
      name: "epic-mech-adventure",
      files: [],
      handle: { mode: "tauri", rootPath: "Z:\\agent\\storyboard-editor\\epic-mech-adventure" },
    });
    expect(await readLastFolder()).toEqual({
      mode: "tauri",
      name: "epic-mech-adventure",
      rootPath: "Z:\\agent\\storyboard-editor\\epic-mech-adventure",
    });
    await forgetLastFolder();
    expect(await readLastFolder()).toBeNull();
  });
});
