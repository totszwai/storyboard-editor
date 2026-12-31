// Writes the Tauri updater latest.json next to the renamed NSIS installer.
// Usage: node scripts/write-updater-manifest.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const bundleDir = join("src-tauri", "target", "release", "bundle", "nsis");
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const installer = readdirSync(bundleDir).find((name) => name.endsWith("-setup.exe"));
if (!installer) throw new Error("No NSIS installer found in " + bundleDir);
const signature = readFileSync(join(bundleDir, installer + ".sig"), "utf8").trim();
const refName = process.env.GITHUB_REF_NAME ?? "";
const tag = refName.startsWith("v") ? refName : "v" + version;
const url = "https://github.com/totszwai/storyboard-editor/releases/download/" + tag + "/" + installer;
const platform = { signature, url };
const manifest = {
  version,
  notes: "",
  pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": platform, "windows-x86_64-nsis": platform },
};
writeFileSync(join(bundleDir, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("Wrote latest.json for " + installer);
