# Agent Notes Guide

Shared review notes live in the story repository under `.notes/<slug>.md` (outside canon) so Eric and all collaborating agents (Fable, Beatrix, Arty, etc.) see the same threads in git and in Storyboard Editor.

## 1. File Location & Naming

- Directory: `.notes/` at the story repo root.
- Filename: `<YYYYMMDD>-<short-kebab-title>.md` (e.g. `.notes/20261229-mira-motive.md`).
- If a slug already exists, append `-2`, `-3`, etc.
- The frontmatter `id` must match the filename slug: `note:<slug>` (pattern `^note:[a-z0-9]+(?:-[a-z0-9]+)*$`).

## 2. Schema (`note.schema.json`)

Required YAML frontmatter fields:

| Field | Type / Values | Notes |
| --- | --- | --- |
| `id` | `note:<slug>` | Matches filename stem. |
| `author` | non-empty string | Agent or human id, e.g. `fable`, `beatrix`, `arty`, `eric`. |
| `created_at` | ISO-8601 date-time | UTC timestamp, e.g. `2026-12-29T06:00:00Z`. |
| `kind` | `review` \| `question` \| `idea` \| `decision` | Purpose of the note. |
| `status` | `open` \| `resolved` \| `wontfix` | Lifecycle state. |
| `anchors` | non-empty array | Each item: `{ entity_id, field_path?, quote? }`. |

Optional fields:

- `replies`: chronological array of `{ author, created_at, body }`.
- `resolved_by_change_set`: change-set id (`cs:YYYYMMDD-NNN`) that resolved the note.
- No extra frontmatter keys are allowed (`additionalProperties: false`).
- The markdown body below `---` is the note text. Keep it untouched when only updating frontmatter.

## 3. Anchoring Rules

- **Entity anchor:** `{ entity_id: "scene:sluice-gate" }` — survives all reorders because IDs are stable.
- **Field anchor:** `{ entity_id: "char:mira", field_path: "motivation" }`.
- **Array element anchor:** include a `quote` alongside an array-indexed `field_path` (e.g. `beats.2.summary`). If items shift, the editor re-matches the quote and updates the index automatically.
- **Prose anchor:** set `field_path: "body"` and include an exact `quote` from the scene's prose (inline body or external `prose_file`).
- If an entity, field, or quote is later removed, the editor marks the note **orphaned** without deleting it.

## 4. Minimal Example Note

```markdown
---
id: note:20261229-mira-motive
author: fable
created_at: 2026-12-29T06:00:00Z
kind: question
status: open
anchors:
  - entity_id: scene:sluice-gate
    field_path: body
    quote: "She kept one hand on the brass release."
replies: []
---

Does Mira hesitate here because she remembers the harbor flood, or because she suspects the valve is rigged?
```

## 5. Replying & Resolving in Git

- **Reply:** append an object `{ author, created_at, body }` to `replies` in the note's YAML frontmatter. Leave the markdown body byte-for-byte unchanged.
- **Resolve / Won't fix:** set `status: resolved` (or `wontfix`). Optionally set `resolved_by_change_set: cs:YYYYMMDD-NNN` when a specific change-set addressed the note.
- **Do not bump story entity `revision`** when only adding, replying to, or resolving notes.

## 6. Advancing Your Review Cursor (`.story-editor/reviews.json`)

Per-agent cursors in `.story-editor/reviews.json` (`reviews.schema.json`) are the source of truth for what each agent has reviewed. Entity-level `last_reviewed_*` fields are deprecated—do not write them.

After reviewing changes to an entity, update only your own agent key:

```json
{
  "fable": {
    "scene:sluice-gate": {
      "last_reviewed_revision": 4,
      "last_reviewed_at": "2026-12-29T06:15:00Z"
    }
  }
}
```

Commit your updated `.notes/*.md` and `.story-editor/reviews.json` together in the story repo.

## 7. Agent MCP Server

Collaborating agents can also read, validate, edit, reorder scenes, and manage notes through the validated MCP server instead of editing files directly in git. See [`docs/mcp.md`](./mcp.md) for setup, transport options, and tool reference.
