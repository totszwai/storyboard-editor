import { useCallback, useEffect, type Dispatch, type SetStateAction } from "react";
import { isTauriRuntime } from "../../folderLoader.js";

export const MIN_TEXT_SIZE = 90;
export const MAX_TEXT_SIZE = 150;
export const TEXT_SIZE_STEP = 5;
export const DEFAULT_TEXT_SIZE = 100;
const STORAGE_KEY = "storyboard-editor:text-size";
const CONFIG_FILENAME = "text-size.json";

/** Snaps to the nearest step and keeps the result within 90–150%. */
export function clampTextSize(percent: number): number {
  if (!Number.isFinite(percent)) return DEFAULT_TEXT_SIZE;
  const snapped = Math.round(percent / TEXT_SIZE_STEP) * TEXT_SIZE_STEP;
  return Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, snapped));
}

export function stepTextSize(current: number, direction: 1 | -1): number {
  return clampTextSize(current + direction * TEXT_SIZE_STEP);
}

export type TextSizeAction = "increase" | "decrease" | "reset";

type ShortcutEvent = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey">;

/** Maps Ctrl/Cmd with =, +, -, or 0 (including the numpad) to a text size action. */
export function textSizeActionForKey(event: ShortcutEvent): TextSizeAction | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  if (event.key === "=" || event.key === "+" || event.code === "NumpadAdd") return "increase";
  if (event.key === "-" || event.key === "_" || event.code === "NumpadSubtract") return "decrease";
  if (event.key === "0" || event.code === "Numpad0") return "reset";
  return null;
}

export function applyTextSizeAction(current: number, action: TextSizeAction): number {
  if (action === "reset") return DEFAULT_TEXT_SIZE;
  return stepTextSize(current, action === "increase" ? 1 : -1);
}

export function loadTextSize(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === null ? DEFAULT_TEXT_SIZE : clampTextSize(Number(raw));
  } catch {
    return DEFAULT_TEXT_SIZE;
  }
}

export function saveTextSize(percent: number): void {
  void saveTextSizeToConfig(percent);
  try {
    localStorage.setItem(STORAGE_KEY, String(percent));
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
}

/**
 * Desktop keeps the text size in the app config directory, like participants, because the
 * webview's localStorage is not relied on across restarts. Returns null when there is no saved file.
 */
export async function loadTextSizeFromConfig(): Promise<number | null> {
  if (!isTauriRuntime()) return null;
  try {
    const { BaseDirectory, exists, readTextFile } = await import("@tauri-apps/plugin-fs");
    if (!(await exists(CONFIG_FILENAME, { baseDir: BaseDirectory.AppConfig }))) return null;
    const parsed = JSON.parse(await readTextFile(CONFIG_FILENAME, { baseDir: BaseDirectory.AppConfig }));
    return typeof parsed?.textSize === "number" ? clampTextSize(parsed.textSize) : null;
  } catch {
    return null;
  }
}

async function saveTextSizeToConfig(percent: number): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { BaseDirectory, exists, mkdir, writeTextFile } = await import("@tauri-apps/plugin-fs");
    if (!(await exists("", { baseDir: BaseDirectory.AppConfig }))) {
      await mkdir("", { baseDir: BaseDirectory.AppConfig, recursive: true });
    }
    await writeTextFile(CONFIG_FILENAME, JSON.stringify({ textSize: percent }) + "\n", {
      baseDir: BaseDirectory.AppConfig,
    });
  } catch {
    // localStorage still holds the value if the config file cannot be written.
  }
}

/** The CSS is mostly px, so root zoom (not root font-size) is what scales the whole UI. */
export function applyTextSize(percent: number): void {
  document.documentElement.style.zoom = percent === DEFAULT_TEXT_SIZE ? "" : String(percent / 100);
}

/** Current zoom factor, for converting viewport mouse coordinates into zoomed CSS pixels. */
export function currentZoomFactor(): number {
  const zoom = Number(document.documentElement.style.zoom);
  return zoom > 0 ? zoom : 1;
}

/**
 * Applies the text size, persists changes, and handles Ctrl/Cmd +/-/0.
 */
export function useTextSizeEffects(
  textSize: number,
  setTextSize: Dispatch<SetStateAction<number>>,
): (next: number) => void {
  useEffect(() => {
    applyTextSize(textSize);
  }, [textSize]);

  // The saved desktop value lives in the app config file; adopt it once it has been read.
  useEffect(() => {
    let cancelled = false;
    void loadTextSizeFromConfig().then((saved) => {
      if (cancelled || saved === null) return;
      setTextSize(saved);
      try {
        localStorage.setItem(STORAGE_KEY, String(saved));
      } catch {
        // ignore
      }
    });
    return () => {
      cancelled = true;
    };
  }, [setTextSize]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const action = textSizeActionForKey(event);
      if (!action) return;
      // Stop the webview's own zoom so it doesn't stack with ours.
      event.preventDefault();
      setTextSize((current) => {
        const next = applyTextSizeAction(current, action);
        saveTextSize(next);
        return next;
      });
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [setTextSize]);

  return useCallback((next: number) => {
    const clamped = clampTextSize(next);
    setTextSize(clamped);
    saveTextSize(clamped);
  }, [setTextSize]);
}
