import { describe, expect, it } from "vitest";
import { indexStoryFiles, validateStoryIndex, type StoryEntity, type ValidationIssue } from "@storyboard-editor/repo";
import {
  fuzzyMatchEntity,
  groupCharactersByFaction,
  listOtherMarkdownFiles,
  matchesEntityFilter,
  searchEntitiesFuzzy,
  summarizeEntityIssues,
} from "../explorer/explorerModel.js";
import { groupEntityFields } from "../entity-form/fieldGroups.js";
import { buildStubSheetFile, canCreateStubSheet, groupProblems } from "../problems-panel/problemsModel.js";

function makeChar(id: string, name: string, factionId?: string, aliases?: string[]): StoryEntity {
  return {
    key: id,
    id,
    kind: "character",
    path: `bible/characters/${id.replace("char:", "")}.md`,
    title: name,
    data: {
      id,
      name,
      ...(factionId ? { faction_id: factionId } : {}),
      ...(aliases ? { aliases } : {}),
    },
    body: "",
    rawContent: "",
    isJson: false,
  };
}

describe("explorerModel", () => {
  it("groups characters by faction_id with Independent last", () => {
    const factionFile = {
      path: "bible/factions/iron-guild.md",
      content: [
        "---",
        "id: faction:iron-guild",
        "name: Iron Guild",
        "motives: [Control]",
        "resources: [Mechs]",
        "revision: 1",
        "---",
        "",
      ].join("\n"),
    };
    const index = indexStoryFiles([factionFile]);
    const chars = [
      makeChar("char:zara", "Zara", "faction:iron-guild"),
      makeChar("char:alex", "Alex"),
      makeChar("char:kaelen", "Kaelen", "faction:iron-guild"),
      makeChar("char:mira", "Mira", "faction:unknown-crew"),
    ];

    const groups = groupCharactersByFaction(chars, index);
    expect(groups.map((g) => g.label)).toEqual(["faction:unknown-crew", "Iron Guild", "Independent"]);
    expect(groups[1].characters.map((c) => c.id)).toEqual(["char:kaelen", "char:zara"]);
    expect(groups[2].characters.map((c) => c.id)).toEqual(["char:alex"]);
  });

  it("matches entity filters by title, name, id, and aliases case-insensitively", () => {
    const char = makeChar("char:kaelen-hagen", "Kaelen Hagen", undefined, ["The Iron Ghost", "Kael"]);
    expect(matchesEntityFilter(char, "kaelen")).toBe(true);
    expect(matchesEntityFilter(char, "CHAR:KAELEN")).toBe(true);
    expect(matchesEntityFilter(char, "iron ghost")).toBe(true);
    expect(matchesEntityFilter(char, "nonexistent")).toBe(false);
  });

  it("fuzzy-searches 50 characters and 200 scenes snappily", () => {
    const entities: StoryEntity[] = [];
    for (let i = 0; i < 50; i++) {
      entities.push(makeChar(`char:pilot-${i}`, `Pilot Number ${i}`, undefined, [`Callsign-${i}`]));
    }
    for (let i = 0; i < 200; i++) {
      entities.push({
        key: `scene:battle-${i}`,
        id: `scene:battle-${i}`,
        kind: "scene",
        path: `drafts/passages/scene-${i}.md`,
        title: `Orbital Skirmish ${i}`,
        data: { id: `scene:battle-${i}`, title: `Orbital Skirmish ${i}` },
        body: "",
        rawContent: "",
        isJson: false,
      });
    }

    const start = performance.now();
    const results = searchEntitiesFuzzy(entities, "callsign-42");
    const elapsedMs = performance.now() - start;

    expect(results.length).toBeGreaterThan(0);
    expect(results[0].entity.id).toBe("char:pilot-42");
    expect(fuzzyMatchEntity(entities[0], "plt0")).not.toBeNull();
    expect(elapsedMs).toBeLessThan(100);
  });

  it("lists non-entity markdown files like 00-index.md and brainstorm ideas", () => {
    const index = indexStoryFiles([
      { path: "00-index.md", content: "# Index\n" },
      { path: "brainstorm/mech-ideas.md", content: "# Ideas\n" },
      { path: ".notes/note-1.md", content: "---\nid: note:n1\n---\n" },
      { path: "chapters/ch-1/draft.md", content: "GENERATED" },
    ]);
    const others = listOtherMarkdownFiles(index);
    expect(others.map((f) => f.path)).toEqual(["00-index.md", "brainstorm/mech-ideas.md"]);
  });

  it("summarizes entity issues with counts and breakdown tooltip", () => {
    const issues: ValidationIssue[] = [
      {
        id: "1",
        entityKey: "scene:a",
        entityPath: "s.md",
        severity: "error",
        source: "graph",
        message: 'Dangling reference "char:x" at pov',
      },
      {
        id: "2",
        entityKey: "scene:a",
        entityPath: "s.md",
        severity: "warning",
        source: "graph",
        message: "Some warning",
      },
    ];
    const summary = summarizeEntityIssues(issues).get("scene:a");
    expect(summary).toEqual({
      errors: 1,
      warnings: 1,
      tooltip: "1 error, 1 warning (1 dangling ref, 1 graph)",
    });
  });
});

describe("fieldGroups", () => {
  it("groups object properties into collapsible groups and folds Metadata by default", () => {
    const propSchemas = {
      id: { raw: {}, resolved: { type: "string" } },
      title: { raw: {}, resolved: { type: "string" } },
      staging: { raw: {}, resolved: { type: "object" } },
      audio_cue: { raw: {}, resolved: { type: "object" } },
      revision: { raw: {}, resolved: { type: "integer" } },
      canon_status: { raw: {}, resolved: { type: "string" } },
    };
    const groups = groupEntityFields(
      ["id", "title", "staging", "audio_cue", "revision", "canon_status"],
      propSchemas,
      { id: "scene:one", title: "One", staging: {}, audio_cue: {}, revision: 1 },
      "scene",
    );

    expect(groups.map((g) => [g.label, g.defaultCollapsed, g.keys])).toEqual([
      ["Story", false, ["title"]],
      ["Staging", false, ["staging"]],
      ["Audio Cue", false, ["audio_cue"]],
      ["Metadata", true, ["id", "revision", "canon_status"]],
    ]);
  });
});

describe("problemsModel", () => {
  it("collapses dangling-reference errors per missing base target and groups remaining issues by file", () => {
    const issues: ValidationIssue[] = [
      {
        id: "d1",
        entityKey: "scene:1",
        entityPath: "passages/01.md",
        severity: "error",
        source: "graph",
        fieldPath: "pov",
        message: 'Dangling reference "char:kaelen-hagen" at pov',
      },
      {
        id: "d2",
        entityKey: "scene:2",
        entityPath: "passages/02.md",
        severity: "error",
        source: "graph",
        fieldPath: "staging.characters[0]",
        message: 'Dangling reference "char:kaelen-hagen@armored" at staging.characters[0]',
      },
      {
        id: "d3",
        entityKey: "scene:1",
        entityPath: "passages/01.md",
        severity: "error",
        source: "graph",
        fieldPath: "staging.location_id",
        message: 'Dangling reference "loc:foundry" at staging.location_id',
      },
      {
        id: "s1",
        entityKey: "scene:1",
        entityPath: "passages/01.md",
        severity: "error",
        source: "schema",
        fieldPath: "/goal",
        message: "/goal: must be string",
      },
    ];

    const grouped = groupProblems(issues);
    expect(grouped.totalErrors).toBe(4);
    expect(grouped.danglingGroups.map((g) => [g.targetId, g.count, g.canCreateSheet])).toEqual([
      ["char:kaelen-hagen", 2, true],
      ["loc:foundry", 1, true],
    ]);
    expect(grouped.fileGroups).toHaveLength(1);
    expect(grouped.fileGroups[0].entityPath).toBe("passages/01.md");
    expect(grouped.fileGroups[0].bySource.schema).toHaveLength(1);
  });

  it("creates schema-valid minimal stub sheets for char, loc, faction, mech, and prop", () => {
    const ids = [
      "char:kaelen-hagen",
      "loc:foundry-bay",
      "faction:iron-guild",
      "mech:aegis-mk1",
      "prop:rust-key",
    ];
    expect(canCreateStubSheet("voice:narrator")).toBe(false);

    const files = ids.map((id) => {
      expect(canCreateStubSheet(id)).toBe(true);
      const file = buildStubSheetFile(id, "eric", "2026-12-29T00:00:00.000Z");
      expect(file).not.toBeNull();
      return file!;
    });

    const index = indexStoryFiles(files);
    expect(index.entitiesById.size).toBe(5);
    const validationIssues = validateStoryIndex(index);
    expect(validationIssues).toEqual([]);
  });
});
