import { detectEntityKind, type EntityKind } from "@storyboard-editor/schema";
import { parseMarkdownFrontmatter } from "./frontmatter.js";
import { buildReferenceGraph } from "./references.js";
import type {
  NoteAnchor,
  NoteEntity,
  NoteReply,
  StoryEntity,
  StoryIndex,
  ValidationIssue,
  VirtualFile,
} from "./types.js";

const EDITOR_HIDDEN_DIRS = new Set([".notes", ".story-editor"]);

/** Archived (`_archive`) and hidden directories are not story content, except the editor's own `.notes`/`.story-editor`. */
export function isArchivedOrHiddenPath(path: string): boolean {
  const dirs = normalizeRepoPath(path).split("/").slice(0, -1);
  return dirs.some(
    (dir) => dir === "_archive" || (dir.startsWith(".") && !EDITOR_HIDDEN_DIRS.has(dir)),
  );
}

export function normalizeRepoPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

function deriveEntityTitle(data: Record<string, unknown>, fallbackId: string, path: string): string {
  if (typeof data.title === "string" && data.title.trim()) return data.title.trim();
  if (typeof data.name === "string" && data.name.trim()) return data.name.trim();
  if (fallbackId) return fallbackId;
  return path.split("/").pop() ?? path;
}

const SERIES_SCOPED_KINDS = new Set<EntityKind>([
  "audio-bible",
  "art-manifest",
  "clearance-registry",
  "chain-of-title",
  "rights-and-editions",
]);

function makeEntityKey(kind: EntityKind, id: string, path: string): string {
  if (SERIES_SCOPED_KINDS.has(kind)) {
    return `${kind}:${id || path}`;
  }
  return id || `${kind}:${path}`;
}

function registerSubEntities(
  entity: StoryEntity,
  subEntityOwners: Map<string, string>,
  declaredVariants: Map<string, Set<string>>,
): void {
  const data = entity.data;

  if (entity.kind === "book" && Array.isArray(data.acts)) {
    for (const act of data.acts) {
      if (act && typeof act === "object" && typeof (act as Record<string, unknown>).id === "string") {
        subEntityOwners.set((act as Record<string, unknown>).id as string, entity.key);
      }
    }
  }

  if (entity.kind === "audio-bible") {
    for (const field of ["motifs", "sfx_registry", "voice_casting", "cue_sheet"]) {
      const list = data[field];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (item && typeof item === "object" && typeof (item as Record<string, unknown>).id === "string") {
          subEntityOwners.set((item as Record<string, unknown>).id as string, entity.key);
        }
      }
    }
  }

  if (entity.kind === "art-manifest" && Array.isArray(data.assets)) {
    for (const asset of data.assets) {
      if (asset && typeof asset === "object" && typeof (asset as Record<string, unknown>).asset_id === "string") {
        subEntityOwners.set((asset as Record<string, unknown>).asset_id as string, entity.key);
      }
    }
  }

  if (entity.kind === "clearance-registry" && Array.isArray(data.entries)) {
    for (const entry of data.entries) {
      if (entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).id === "string") {
        subEntityOwners.set((entry as Record<string, unknown>).id as string, entity.key);
      }
    }
  }

  if (
    (entity.kind === "character" ||
      entity.kind === "location" ||
      entity.kind === "mech" ||
      entity.kind === "prop") &&
    data.visual_anchor &&
    typeof data.visual_anchor === "object"
  ) {
    const variants = (data.visual_anchor as Record<string, unknown>).variants;
    if (Array.isArray(variants)) {
      const set = declaredVariants.get(entity.id) ?? new Set<string>();
      for (const item of variants) {
        if (item && typeof item === "object" && typeof (item as Record<string, unknown>).variant_id === "string") {
          set.add((item as Record<string, unknown>).variant_id as string);
        }
      }
      declaredVariants.set(entity.id, set);
    }
  }
}

function parseNoteAnchors(data: Record<string, unknown>): NoteAnchor[] {
  const anchors: NoteAnchor[] = [];
  if (Array.isArray(data.anchors)) {
    for (const item of data.anchors) {
      if (item && typeof item === "object" && typeof (item as Record<string, unknown>).entity_id === "string") {
        const obj = item as Record<string, unknown>;
        anchors.push({
          entity_id: obj.entity_id as string,
          ...(typeof obj.field_path === "string" ? { field_path: obj.field_path } : {}),
          ...(typeof obj.quote === "string" ? { quote: obj.quote } : {}),
          ...(typeof obj.start === "number" ? { start: obj.start } : {}),
          ...(typeof obj.end === "number" ? { end: obj.end } : {}),
          ...(typeof obj.prefix === "string" ? { prefix: obj.prefix } : {}),
          ...(typeof obj.suffix === "string" ? { suffix: obj.suffix } : {}),
        });
      }
    }
  } else if (Array.isArray(data.about)) {
    // Support earlier v0.2.2 draft `about: EntityId[]` gracefully
    for (const item of data.about) {
      if (typeof item === "string") {
        anchors.push({ entity_id: item });
      }
    }
  }
  return anchors;
}

function parseNoteReplies(data: Record<string, unknown>): NoteReply[] {
  if (!Array.isArray(data.replies)) return [];
  const replies: NoteReply[] = [];
  for (const item of data.replies) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.author === "string" && typeof obj.body === "string") {
      replies.push({
        author: obj.author,
        created_at: typeof obj.created_at === "string" ? obj.created_at : "",
        body: obj.body,
      });
    }
  }
  return replies;
}

export function indexStoryFiles(rawFiles: VirtualFile[]): StoryIndex {
  const files = new Map<string, VirtualFile>();
  const entitiesByKey = new Map<string, StoryEntity>();
  const entitiesById = new Map<string, StoryEntity>();
  const entitiesByPath = new Map<string, StoryEntity>();
  const subEntityOwners = new Map<string, string>();
  const declaredVariants = new Map<string, Set<string>>();
  const notes: NoteEntity[] = [];
  const notesByEntityId = new Map<string, NoteEntity[]>();
  const openNoteCountByEntityId = new Map<string, number>();
  const parseIssues: ValidationIssue[] = [];
  const parsedEntities: StoryEntity[] = [];
  let reviewsFile: { path: string; data: unknown; rawContent: string } | undefined;

  for (const rawFile of rawFiles) {
    const path = normalizeRepoPath(rawFile.path);
    if (isArchivedOrHiddenPath(path)) continue;
    files.set(path, { path, content: rawFile.content });
  }

  for (const file of files.values()) {
    const lower = file.path.toLowerCase();

    if (lower === ".story-editor/reviews.json" || lower.endsWith("/.story-editor/reviews.json")) {
      try {
        reviewsFile = { path: file.path, data: JSON.parse(file.content), rawContent: file.content };
      } catch (err) {
        parseIssues.push({
          id: `parse:${file.path}`,
          entityPath: file.path,
          severity: "error",
          source: "parse",
          message: `Invalid JSON in reviews.json: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      continue;
    }

    const isJson = lower.endsWith(".json");
    const isMarkdown = lower.endsWith(".md");
    if (!isJson && !isMarkdown) continue;

    let data: Record<string, unknown> | null = null;
    let body = "";
    let rawFrontmatterBlock: string | undefined;

    if (isJson) {
      // Only index known canonical JSON files
      if (!lower.endsWith("art/manifest.json") && !lower.endsWith("audio/cue-sheet.json")) {
        continue;
      }
      try {
        const parsed = JSON.parse(file.content);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      } catch (err) {
        parseIssues.push({
          id: `parse:${file.path}`,
          entityPath: file.path,
          severity: "error",
          source: "parse",
          message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }
    } else {
      const parsed = parseMarkdownFrontmatter(file.content);
      if (!parsed.hasFrontmatter) continue;
      if (parsed.error || !parsed.data) {
        parseIssues.push({
          id: `parse:${file.path}`,
          entityPath: file.path,
          severity: "error",
          source: "parse",
          message: `Invalid YAML frontmatter: ${parsed.error ?? "unknown error"}`,
        });
        continue;
      }
      data = parsed.data;
      body = parsed.body;
      rawFrontmatterBlock = parsed.rawFrontmatterBlock;
    }

    if (!data) continue;
    const kind = detectEntityKind(data, file.path);
    if (!kind) continue;

    if (kind === "note") {
      const note: NoteEntity = {
        id: typeof data.id === "string" ? data.id : `note:${file.path}`,
        path: file.path,
        author: typeof data.author === "string" ? data.author : "unknown",
        created_at: typeof data.created_at === "string" ? data.created_at : "",
        kind: typeof data.kind === "string" ? data.kind : "review",
        status: typeof data.status === "string" ? data.status : "open",
        anchors: parseNoteAnchors(data),
        replies: parseNoteReplies(data),
        ...(typeof data.resolved_by_change_set === "string"
          ? { resolved_by_change_set: data.resolved_by_change_set }
          : {}),
        body,
        data,
        rawContent: file.content,
      };
      notes.push(note);
      for (const anchor of note.anchors) {
        const list = notesByEntityId.get(anchor.entity_id) ?? [];
        if (!list.includes(note)) {
          list.push(note);
          notesByEntityId.set(anchor.entity_id, list);
          if (note.status === "open") {
            openNoteCountByEntityId.set(
              anchor.entity_id,
              (openNoteCountByEntityId.get(anchor.entity_id) ?? 0) + 1,
            );
          }
        }
      }
      continue;
    }

    const id = typeof data.id === "string" ? data.id : "";
    const key = makeEntityKey(kind, id, file.path);
    const entity: StoryEntity = {
      key,
      id,
      kind,
      path: file.path,
      title: deriveEntityTitle(data, id, file.path),
      data,
      body,
      ...(rawFrontmatterBlock !== undefined ? { rawFrontmatterBlock } : {}),
      rawContent: file.content,
      isJson,
      ...(typeof data.canon_status === "string" ? { canonStatus: data.canon_status } : {}),
    };

    entitiesByPath.set(file.path, entity);
    parsedEntities.push(entity);
  }

  // Duplicate IDs: the lexicographically first path wins, and every clash is reported.
  // Series-scoped files (audio bible, art manifest, ...) reuse the series ID by design, so group by key.
  const candidatesByKey = new Map<string, StoryEntity[]>();
  for (const entity of parsedEntities) {
    if (!entity.id) continue;
    const list = candidatesByKey.get(entity.key) ?? [];
    list.push(entity);
    candidatesByKey.set(entity.key, list);
  }
  const losers = new Set<StoryEntity>();
  for (const candidates of candidatesByKey.values()) {
    const id = candidates[0]!.id;
    if (candidates.length < 2) continue;
    candidates.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    for (const loser of candidates.slice(1)) losers.add(loser);
    parseIssues.push({
      id: "duplicate:" + id,
      entityId: id,
      entityPath: candidates[0]!.path,
      severity: "error",
      source: "parse",
      message: "Duplicate entity ID \"" + id + "\" in " + candidates.map((c) => c.path).join(", ") + "; using " + candidates[0]!.path,
    });
  }
  for (const entity of [...parsedEntities].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (losers.has(entity)) continue;
    entitiesByKey.set(entity.key, entity);
    if (entity.id && (!entitiesById.has(entity.id) || entity.kind === "series")) {
      entitiesById.set(entity.id, entity);
    }
    registerSubEntities(entity, subEntityOwners, declaredVariants);
  }

  const { forwardRefs, reverseRefs } = buildReferenceGraph(entitiesByKey, subEntityOwners);

  return {
    files,
    entitiesByKey,
    entitiesById,
    entitiesByPath,
    subEntityOwners,
    declaredVariants,
    notes,
    notesByEntityId,
    openNoteCountByEntityId,
    ...(reviewsFile ? { reviewsFile } : {}),
    parseIssues,
    forwardRefs,
    reverseRefs,
  };
}
