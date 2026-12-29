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
| `kind` | `review` \| `question` \| `idea` \| `decision` \| `suggestion` | Purpose of the note. See suggestion notes below. |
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

## 6. Suggestion Notes (`kind: suggestion`)

A reviewer (for example Muse acting as literature editor) proposes replacement wording without editing the prose. The author (Eric or Fable) accepts or rejects it.

Extra frontmatter fields, allowed on any note but required for suggestions where marked:

| Field | Type / Values | Notes |
| --- | --- | --- |
| `proposed_text` | string | Replacement for the quoted span. Empty string deletes the quote. Required for suggestions. |
| `reason` | `typo` \| `grammar` \| `punctuation` \| `clarity` \| `pacing` \| `voice` \| `continuity` \| `other` | Required for suggestions. |
| `severity` | `low` \| `medium` \| `high` | Optional. |
| `resolution` | `accepted` \| `rejected` | Set when a suggestion is resolved. |
| `resolved_by` | string | Who accepted or rejected it. |

The suggestion anchor needs an exact `quote` from the current text; `field_path` defaults to `body` (scene prose). The server stores `start`/`end` offsets and short `prefix`/`suffix` context on the anchor so a quote that appears more than once can be re-found. If the quote no longer appears exactly, or a repeated quote can no longer be located, the suggestion is **stale**: it is shown as stale and cannot be accepted.

- **Accept** (author only): `accept_suggestion` replaces the quoted span with `proposed_text`, bumps the entity revision like a normal edit, and resolves the note with `resolution: accepted`. In Storyboard Editor the accepted edit is tracked with the attribution "suggested by <author>". The reviewer role cannot call `accept_suggestion` (`PERMISSION_DENIED`).
- **Reject**: `resolve_note` with `status: resolved` (optionally `resolution: rejected`) resolves a suggestion as rejected. Resolving a suggestion any way other than accepting it counts as rejected.

```markdown
---
id: note:20261229-iron-screen
author: muse
created_at: 2026-12-29T17:00:00Z
kind: suggestion
status: open
anchors:
  - entity_id: scene:overflow-grate
    field_path: body
    quote: "iron grate"
    start: 5
    end: 15
    prefix: "The "
    suffix: " groaned against the tide."
proposed_text: "iron screen"
reason: clarity
severity: low
replies: []
---

"Grate" repeats the scene title; "screen" matches the debris-screen wording used earlier.
```

Reviewer MCP call (`tools/call`):

```json
{
  "name": "add_note",
  "arguments": {
    "anchors": [
      { "entity_id": "scene:overflow-grate", "field_path": "body", "quote": "iron grate" }
    ],
    "kind": "suggestion",
    "body": "\"Grate\" repeats the scene title; \"screen\" matches the earlier wording.",
    "author": "muse",
    "proposed_text": "iron screen",
    "reason": "clarity",
    "severity": "low"
  }
}
```

If the quote is not in the current text, or repeats without offsets or context to pick one occurrence, `add_note` returns an error with `code: QUOTE_NOT_FOUND` and writes nothing.

## 7. Advancing Your Review Cursor (`.story-editor/reviews.json`)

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

## 8. Agent MCP Server

Collaborating agents can also read, validate, edit, reorder scenes, and manage notes through the validated MCP server instead of editing files directly in git. See [`docs/mcp.md`](./mcp.md) for setup, transport options, and tool reference.
