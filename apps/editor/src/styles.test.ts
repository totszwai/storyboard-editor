import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = join(__dirname);

function listTsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listTsxFiles(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

function collectUsedClasses(): Set<string> {
  const used = new Set<string>();
  for (const file of listTsxFiles(srcDir)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      // Drop `${...}` parts; a leftover token ending in "-" is a dynamic prefix like `delivery-${status}`.
      const literal = (match[1] ?? match[2]).replace(/\$\{[^}]*\}/g, " ");
      for (const className of literal.split(/\s+/)) {
        if (className && !className.endsWith("-")) used.add(className);
      }
    }
  }
  return used;
}

describe("styles.css", () => {
  it("styles every className used in the editor components", () => {
    const cssFiles = readdirSync(srcDir, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".css"))
      .map((name) => readFileSync(join(srcDir, name), "utf8"));
    const css = cssFiles.join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
    const styled = new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((match) => match[1]));
    const unstyled = [...collectUsedClasses()].filter((className) => !styled.has(className)).sort();
    expect(unstyled).toEqual([]);
  });
});
