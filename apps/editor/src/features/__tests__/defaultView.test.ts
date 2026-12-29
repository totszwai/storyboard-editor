import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { indexStoryFiles } from "@storyboard-editor/repo";
import { App } from "../../App.js";

const fixture = vi.hoisted(() => ({
  calls: 0,
  overrides: new Map<number, unknown>(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    default: actual,
    useState: (initial: unknown) => {
      const call = fixture.calls++;
      return actual.useState(fixture.overrides.has(call) ? fixture.overrides.get(call) : initial);
    },
  };
});

const source = readFileSync(join(__dirname, "../../App.tsx"), "utf8");

function stateIndex(name: string): number {
  const appStart = source.indexOf("export function App()");
  const declarations = [...source.slice(appStart).matchAll(/const \[(\w+), \w+\] = useState/g)].map((match) => match[1]);
  const index = declarations.indexOf(name);
  if (index < 0) throw new Error("Missing state " + name);
  return index;
}

function renderEntity(kind: "scene" | "character"): string {
  const id = kind === "scene" ? "scene:one" : "char:one";
  const files = [{
    path: kind === "scene" ? "passages/01.md" : "bible/one.md",
    content: "---\nid: " + id + "\ntitle: One\n---\n\nOnce upon a time.\n",
  }];
  const entity = [...indexStoryFiles(files).entitiesByKey.values()][0];
  fixture.calls = 0;
  fixture.overrides = new Map<number, unknown>([
    [stateIndex("savedFiles"), files],
    [stateIndex("files"), files],
    [stateIndex("tabs"), [{ id: "tab", kind: "entity", entityKey: entity.key, title: "One", pinned: false }]],
    [stateIndex("activeTabId"), "tab"],
  ]);
  try {
    return renderToStaticMarkup(createElement(App));
  } finally {
    fixture.overrides = new Map();
  }
}

function viewToggle(html: string): { label: string; active: boolean }[] {
  return [...html.matchAll(/<button[^>]*class="view-pill *(active)? *"[^>]*>\s*([^<]+?)\s*<\/button>/g)]
    .map((match) => ({ label: match[2], active: Boolean(match[1]) }));
}

describe("default editor view", () => {
  it("opens scenes in Prose with Prose, Fields, Split and Raw in that order", () => {
    const html = renderEntity("scene");
    expect(viewToggle(html)).toEqual([
      { label: "Prose", active: true },
      { label: "Fields", active: false },
      { label: "Split", active: false },
      { label: "Raw", active: false },
    ]);
  });

  it("keeps Fields as the default for character sheets", () => {
    expect(viewToggle(renderEntity("character"))).toContainEqual({ label: "Fields", active: true });
    expect(viewToggle(renderEntity("scene")).find((view) => view.active)?.label).toBe("Prose");
  });
});
