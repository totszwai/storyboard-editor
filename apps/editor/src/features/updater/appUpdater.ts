import { ask, message } from "@tauri-apps/plugin-dialog";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";

export function isDesktopApp(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Checks the update server; when an update exists, offers "Install and restart". */
export async function checkForAppUpdate(manual: boolean): Promise<void> {
  if (!isDesktopApp()) {
    if (manual) window.alert("Updates are only available in the desktop app.");
    return;
  }
  try {
    const update = await check();
    if (!update) {
      if (manual) await message("You are on the latest version.", { title: "Check for updates" });
      return;
    }
    const install = await ask(
      "Version " + update.version + " is available (you have " + update.currentVersion + ").\n\nInstall it and restart now?",
      { title: "Update available", okLabel: "Install and restart", cancelLabel: "Later" },
    );
    if (!install) return;
    await update.downloadAndInstall();
    await relaunch();
  } catch (error) {
    // A failed launch check stays quiet (e.g. the update server is unreachable).
    if (manual) {
      await message("Could not check for updates.\n\n" + errorText(error), {
        title: "Check for updates",
        kind: "error",
      });
    }
  }
}

let launchCheckStarted = false;

export function checkForAppUpdateOnLaunch(): void {
  if (launchCheckStarted || !isDesktopApp()) return;
  launchCheckStarted = true;
  void checkForAppUpdate(false);
}
