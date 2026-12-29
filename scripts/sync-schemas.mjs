#!/usr/bin/env node
// Copy *.schema.json from a story-ip-repo-workflow skill directory into packages/schema/schemas/.
// Usage: pnpm schema:sync <path-to-skill-or-schema-dir>
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const inputPath = process.argv[2];
if (!inputPath) {
  console.error("Usage: pnpm schema:sync <path-to-skill-or-schema-dir>");
  process.exit(1);
}

const candidate = resolve(inputPath);
const sourceDir = existsSync(join(candidate, "schema")) ? join(candidate, "schema") : candidate;
if (!existsSync(sourceDir)) {
  console.error(`Schema source directory not found: ${sourceDir}`);
  process.exit(1);
}

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const targetDir = join(repoRoot, "packages", "schema", "schemas");
mkdirSync(targetDir, { recursive: true });

const files = readdirSync(sourceDir).filter((name) => name.endsWith(".schema.json")).sort();
if (files.length === 0) {
  console.error(`No *.schema.json files found in ${sourceDir}`);
  process.exit(1);
}

for (const name of files) {
  copyFileSync(join(sourceDir, name), join(targetDir, name));
}
console.log(`Synced ${files.length} schemas from ${sourceDir} -> ${targetDir}`);
