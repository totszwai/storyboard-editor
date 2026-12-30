# Storyboard Editor Webhook Contract

When a user clicks **Notify Update** in Storyboard Editor, the app builds a `change-set.schema.json` payload, logs it to `.story-editor/changesets/<id>.json`, and sends an HTTP `POST` to each selected participant's configured webhook URL.

## 1. HTTP Request

- **Method:** `POST`
- **Content-Type:** `application/json`
- **Headers:**
  - `Content-Type: application/json`
  - `X-Story-Editor-Event: change-set`
  - `X-Story-Editor-Signature: sha256=<64-char-lowercase-hex>`
  - `X-Hub-Signature-256: sha256=<64-char-lowercase-hex>` (identical value; receivers can use either header)

## 2. HMAC-SHA256 Signature Verification

The signature is computed over the exact raw UTF-8 JSON request body using the participant's shared secret (RFC 2104; if the secret is empty, a 64-byte zero key is used).

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyStoryEditorWebhook(
  secret: string,
  rawBody: string,
  signatureHeader: string | undefined,
): boolean {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const key = secret.length > 0 ? Buffer.from(secret, "utf8") : Buffer.alloc(64);
  const expected = "sha256=" + createHmac("sha256", key).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
```

## 3. Payload (`change-set.schema.json`)

```json
{
  "id": "cs:20261229-001",
  "repo_slug": "epic-mech-adventure",
  "created_at": "2026-12-29T06:20:00Z",
  "author": "eric",
  "notify": ["fable"],
  "summary_note": "Tightened Mira's motivation and moved sluice gate earlier",
  "changes": [
    {
      "op": "edit",
      "entity_id": "scene:sluice-gate",
      "file_path": "chapters/sluice-gate/scene-01.md",
      "base_revision": 2,
      "new_revision": 3,
      "field_path": "body",
      "before": "...",
      "after": "...",
      "author": "eric",
      "timestamp": "2026-12-29T06:18:00Z"
    },
    {
      "op": "move",
      "entity_id": "scene:sluice-gate",
      "from_parent": "ch:harbor-watch",
      "to_parent": "ch:flood-line",
      "from_index": 2,
      "to_index": 0,
      "author": "eric",
      "timestamp": "2026-12-29T06:19:00Z"
    },
    {
      "op": "edit",
      "entity_id": "note:20261229-mira-motive",
      "file_path": ".notes/20261229-mira-motive.md",
      "field_path": "notes/note:20261229-mira-motive",
      "before": null,
      "after": { "status": "open", "kind": "question" },
      "author": "eric",
      "timestamp": "2026-12-29T06:19:30Z",
      "note": "created question note"
    }
  ],
  "review_flags": [
    "state-diff-review:ch:harbor-watch",
    "state-diff-review:ch:flood-line"
  ]
}
```

### Change Item Types

1. **Field / prose edit (`op: "edit"` or omitted):** `entity_id`, `field_path` (dot/pointer path or `"body"`), `before`, `after`, `author`, `timestamp`, plus optional `file_path`, `base_revision`, `new_revision`, `note`.
2. **Reorder / move (`op: "move"`):** `entity_id`, `from_parent`, `to_parent` (chapter/book/act ID or `"unplaced"`), 0-based `from_index` and `to_index`, `author`, `timestamp`. Cross-chapter scene moves also emit `state-diff-review:ch:<slug>` entries in `review_flags`.
3. **Note activity:** included as `edit` items with `entity_id: "note:<slug>"` and `field_path: "notes/note:<slug>"` whenever valid against `change-set.schema.json` (otherwise summarized in `summary_note`). Note items do not bump story entity revisions.

## 4. Local Log & Retries

- Every sent change-set is archived at `.story-editor/changesets/cs-YYYYMMDD-NNN.json`.
- Receivers should return any HTTP `2xx` status to acknowledge receipt. Failed deliveries can be resent from the **Changes** panel's Change-Set Log.
