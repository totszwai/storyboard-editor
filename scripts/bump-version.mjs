#!/usr/bin/env node
// Keep the app version in sync across package.json, tauri.conf.json,
// Cargo.toml and Cargo.lock. Usage: pnpm version:bump 0.1.0
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function isValidSemver(version) {
  return typeof version === "string" && SEMVER_PATTERN.test(version);
}

export function applyVersionToJson(text, version) {
  const data = JSON.parse(text);
  data.version = version;
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function applyVersionToCargoToml(text, version) {
  return text.replace(/(\[package\][\s\S]*?\r?\nversion\s*=\s*")[^"]+(")/, `$1${version}$2`);
}

export function applyVersionToCargoLock(text, packageName, version) {
  const pattern = new RegExp(`(name = "${packageName}"\\r?\\nversion = ")[^"]+(")`);
  return text.replace(pattern, `$1${version}$2`);
}

function updateFile(filePath, transform) {
  if (!existsSync(filePath)) return;
  writeFileSync(filePath, transform(readFileSync(filePath, "utf8")));
}

export function bumpVersion(rootDir, version) {
  if (!isValidSemver(version)) {
    throw new Error(`Invalid semver "${version}". Expected e.g. 0.1.0`);
  }
  updateFile(join(rootDir, "package.json"), (text) => applyVersionToJson(text, version));
  updateFile(join(rootDir, "src-tauri", "tauri.conf.json"), (text) => applyVersionToJson(text, version));
  updateFile(join(rootDir, "src-tauri", "Cargo.toml"), (text) => applyVersionToCargoToml(text, version));
  updateFile(join(rootDir, "src-tauri", "Cargo.lock"), (text) =>
    applyVersionToCargoLock(text, "storyboard-editor", version)
  );
}

const isMainModule = process.argv[1] === fileURLToPath(import.meta.url);
if (isMainModule) {
  const version = process.argv[2];
  if (!isValidSemver(version)) {
    console.error(`Usage: pnpm version:bump <semver>  (got "${version ?? ""}", expected e.g. 0.1.0)`);
    process.exit(1);
  }
  bumpVersion(join(dirname(fileURLToPath(import.meta.url)), ".."), version);
  console.log(`Version bumped to ${version}`);
}
