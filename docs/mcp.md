# Storyboard Editor MCP Server (`@storyboard-editor/mcp`)

`@storyboard-editor/mcp` exposes a canonical `story-ip-repo-workflow` repository to collaborating AI agents (Fable, Beatrix, Arty, etc.) over the Model Context Protocol. It reuses the editor's `schema`, `repo`, `changes`, and `notes` packages so agents follow the exact same validation, revision-bump, prose-preservation, and pending-change rules as the desktop UI.

## 1. Running the Server

Build the workspace once:

```bash
pnpm install
pnpm build
```

### Stdio (local agent / desktop MCP client)

```bash
pnpm --filter @storyboard-editor/mcp start -- --repo /path/to/story-repo
```

Or via the installed binary:

```bash
storyboard-mcp --repo /path/to/story-repo
```

### Streamable HTTP (shared / NAS / tailnet)

```bash
STORY_MCP_TOKEN="replace-with-strong-secret" \
  pnpm --filter @storyboard-editor/mcp start -- \
  --repo /path/to/story-repo --transport http --host 127.0.0.1 --port 3847
```

- **`--repo <path>`** (or `STORY_REPO` env var): root folder of the story repository.
- **`--transport stdio|http`**: transport mode (default `stdio`).
- **`--host <addr>`**: bind address for HTTP (default `127.0.0.1`; pass a tailnet IP or `0.0.0.0` only when behind auth/tailnet).
- **`--port <port>`**: HTTP port (default `3847`).
- **`--readonly`**: registers only read tools and blocks all filesystem writes.
- **`STORY_MCP_TOKEN`**: optional bearer token. When set, every request to `/mcp` must include `Authorization: Bearer <token>`. The token is never logged.
- **Endpoints (HTTP):** `POST /mcp` (Streamable HTTP MCP endpoint) and `GET /health`.

## 2. Tools

Every write tool takes `author` (e.g. `"fable"`, `"beatrix"`, `"arty"`). Agents **never commit or push**; the human commits from Storyboard Editor.

### Read Tools

| Tool | Arguments | Purpose |
| --- | --- | --- |
| `get_entity` | `{ id, fields?, include_body? }` | Read frontmatter (or specific dot-paths), `file_path`, `revision`, body preview (or full body), and `open_note_count`. |
| `search` | `{ query, type?, limit? }` | Fuzzy search across titles, names, aliases, IDs, and paths. |
| `list_outline` | `{}` | Ordered `series -> book -> act -> chapter -> scene` tree plus `unplaced_scenes`. |
| `list_unreviewed` | `{ agent }` | Entities whose `revision` exceeds `agent`'s cursor in `.story-editor/reviews.json`. |
| `get_changes` | `{ agent, entity_id? }` | Field-level and prose diffs since `agent`'s cursor (uses git history when the folder is a git repo), plus pending ops. |
| `list_notes` | `{ entity_id?, status? }` | List review notes from `.notes/`. |
| `validate` | `{ entity_id? }` | Schema and reference-graph validation with dangling refs grouped per missing target. |

### Write Tools (disabled under `--readonly`)

| Tool | Arguments | Purpose |
| --- | --- | --- |
| `edit_field` | `{ id, field_path, value, author, expected_revision? }` | Edit one frontmatter path. Keeps YAML key order/comments and leaves prose byte-for-byte unchanged. Bumps `revision`, `updated_at`, `updated_by` and validates against schema. |
| `edit_body` | `{ id, new_body, expected_revision, author }` | Replace markdown prose (or external `prose_file`) with required optimistic concurrency. |
| `move_scene` | `{ scene_id, to_parent, to_index, author, expected_revision? }` | Move a scene to a chapter ID or `"unplaced"`. Rewrites `scene_order`/`chapter_id`, regenerates `draft.md`, and records `state-diff-review:ch:*` flags. |
| `create_entity` | `{ type, id, fields?, body?, author }` | Create a schema-valid stub sheet for `char`, `loc`, `faction`, `mech`, or `prop`. |
| `add_note` | `{ anchors, kind, body, author, title? }` | Create `.notes/<slug>.md` without bumping story entity revisions. |
| `reply_note` | `{ note_id, body, author }` | Append a reply while preserving the note body byte-for-byte. |
| `resolve_note` | `{ note_id, status, author, change_set? }` | Set note status to `resolved`, `wontfix`, or `open`. |
| `mark_reviewed` | `{ agent, entity_ids? }` | Advance `agent`'s cursor in `.story-editor/reviews.json` (validated against `reviews.schema.json`). |

### Example Calls

```json
// Fetch only two fields of a scene (saves tokens)
{ "id": "scene:sluice-gate", "fields": ["title", "narration"] }

// Edit a nested field with optimistic concurrency
{ "id": "char:mira", "field_path": "visual_anchor.wardrobe_default", "value": "Storm flight suit", "author": "arty", "expected_revision": 1 }

// Move an unplaced scene to index 0 of a chapter
{ "scene_id": "scene:sluice-gate", "to_parent": "ch:flood-line", "to_index": 0, "author": "fable" }
```

## 3. Concurrency, Atomicity, and Pending Changes

- **Optimistic concurrency:** `edit_body` requires `expected_revision`; `edit_field` and `move_scene` accept an optional `expected_revision`. If the file on disk has moved to another revision, the tool returns `REVISION_CONFLICT` without modifying anything.
- **Schema guard:** Every frontmatter write is validated against the bundled v0.2.2 JSON schemas before touching disk; invalid edits are rejected with the full issue list.
- **Atomic writes:** Every file write uses a unique temporary file in the same directory followed by `rename`.
- **UI integration:** Edits, moves, note activity, and cross-chapter `review_flags` are appended to `.story-editor/pending.json` in the same format the desktop UI uses, so **Notify Update** automatically includes agent changes.

## 4. Registering in an MCP Client

### Stdio client config

```json
{
  "mcpServers": {
    "storyboard-editor": {
      "command": "node",
      "args": [
        "/path/to/storyboard-editor/packages/mcp/dist/cli.js",
        "--repo",
        "/path/to/story-repo"
      ]
    }
  }
}
```

### Streamable HTTP client config

```json
{
  "mcpServers": {
    "storyboard-editor": {
      "url": "http://127.0.0.1:3847/mcp",
      "headers": {
        "Authorization": "Bearer ${STORY_MCP_TOKEN}"
      }
    }
  }
}
```
