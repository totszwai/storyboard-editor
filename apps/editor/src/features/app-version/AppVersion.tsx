import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauriRuntime } from "../../folderLoader.js";

declare const __APP_VERSION__: string;

export async function loadAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return __APP_VERSION__;
  try {
    return await getVersion();
  } catch {
    return __APP_VERSION__;
  }
}

export function AppVersion() {
  const [version, setVersion] = useState(__APP_VERSION__);

  useEffect(() => {
    let active = true;
    void loadAppVersion().then((loadedVersion) => {
      if (active) setVersion(loadedVersion);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <span className="status-item status-static" title="App version">
      v{version}
    </span>
  );
}
