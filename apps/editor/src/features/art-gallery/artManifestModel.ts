import {
  applyEntityEdit,
  indexStoryFiles,
  entityAssetsFolder,
  type StoryEntity,
  type StoryIndex,
  type VirtualFile,
} from "@storyboard-editor/repo";
import {
  recordCreatedSheet,
  recordEntityEdit,
  type PendingChangesState,
} from "@storyboard-editor/changes";
import { parseEntityId } from "@storyboard-editor/schema";
import { fileNameOf } from "../assets/assetPaths.js";

export const ART_MANIFEST_PATH = "art/manifest.json";
export const DEFAULT_STYLE_BIBLE_PATH = "art/style-bible.md";
export const ART_ASSET_TYPES = [
  "concept",
  "portraits",
  "turnaround",
  "expression-sheet",
  "environment-plate",
  "prop-sheet",
  "mech-ortho",
  "key-art",
  "color-script",
] as const;
export const ART_ENTITY_KINDS = new Set(["character", "location", "mech", "prop"]);

export interface AssetRef {
  asset_id: string;
  path: string;
  role?: string;
  sha256?: string;
}

export interface ArtAsset extends AssetRef {
  entity_ref: string;
  asset_type: string;
  status: string;
}

export interface GalleryImage {
  asset_id: string;
  path: string;
  label: string;
  asset_type?: string;
  /** An image found in the entity's asset folder that no manifest entry or ref links yet. */
  unlinked?: boolean;
}

function comparableAssetPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.?\/+/, "").toLowerCase();
}

/** Folder images that none of the linked gallery images point at, shown without writing anything. */
export function unlinkedFolderImages(folderPaths: string[], linked: GalleryImage[]): GalleryImage[] {
  const linkedPaths = new Set(linked.map((image) => comparableAssetPath(image.path)));
  return folderPaths
    .filter((path) => !linkedPaths.has(comparableAssetPath(path)))
    .map((path) => ({ asset_id: path, path, label: fileNameOf(path) + " (not linked)", unlinked: true }));
}

export function isAssetRef(value: unknown): value is AssetRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return typeof ref.asset_id === "string" && typeof ref.path === "string";
}

export function findArtManifest(index: StoryIndex): StoryEntity | null {
  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind === "art-manifest") return entity;
  }
  return null;
}

export function listManifestAssets(index: StoryIndex): ArtAsset[] {
  const manifest = findArtManifest(index);
  const assets = manifest?.data.assets;
  if (!Array.isArray(assets)) return [];
  return assets.filter(
    (asset): asset is ArtAsset =>
      isAssetRef(asset) && typeof (asset as unknown as Record<string, unknown>).entity_ref === "string",
  );
}

function findSeriesId(index: StoryIndex): string | null {
  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind === "series" && entity.id) return entity.id;
  }
  return null;
}

/** "turnaround" -> "turnaround", "expression-sheet" -> "expressions", any variant image -> "variant-<variant>". */
export function conventionalAssetBaseName(assetType: string, variant?: string): string {
  if (variant) return "variant-" + variant;
  return assetType === "expression-sheet" ? "expressions" : assetType;
}

/** Repo-relative asset folder of the entity an image belongs to, or null for kinds without one. */
export function assetFolderForRef(entityRef: string): string | null {
  const parsed = parseEntityId(entityRef);
  return parsed ? entityAssetsFolder(parsed.prefix, parsed.slug) : null;
}

/** asset:<entity slug>-<file stem>, e.g. asset:kaelen-hagen-turnaround, with -2, -3 when taken. */
export function uniqueAssetId(entitySlug: string, storedPath: string, taken: Set<string>): string {
  const fileName = fileNameOf(storedPath);
  const dot = fileName.lastIndexOf(".");
  const stem = (dot > 0 ? fileName.slice(0, dot) : fileName).toLowerCase();
  const base = entitySlug && !stem.startsWith(entitySlug + "-") && stem !== entitySlug ? entitySlug + "-" + stem : stem;
  let candidate = "asset:" + base;
  for (let suffix = 2; taken.has(candidate); suffix++) candidate = "asset:" + base + "-" + suffix;
  return candidate;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function listVariants(entity: StoryEntity): Record<string, unknown>[] {
  const variants = asRecord(entity.data.visual_anchor)?.variants;
  return Array.isArray(variants) ? variants.map(asRecord).filter((v): v is Record<string, unknown> => v !== null) : [];
}

/** Every image shown on an entity's page: its asset_refs, variant and expression sheet refs, and manifest entries for it or its variants. */
export function collectGalleryImages(entity: StoryEntity, index: StoryIndex): GalleryImage[] {
  const images = new Map<string, GalleryImage>();
  const manifestAssets = listManifestAssets(index);
  const add = (ref: unknown, label: string) => {
    if (!isAssetRef(ref) || images.has(ref.asset_id)) return;
    const manifestAsset = manifestAssets.find((asset) => asset.asset_id === ref.asset_id);
    images.set(ref.asset_id, {
      asset_id: ref.asset_id,
      path: manifestAsset?.path ?? ref.path,
      label,
      asset_type: manifestAsset?.asset_type,
    });
  };

  if (Array.isArray(entity.data.asset_refs)) {
    for (const ref of entity.data.asset_refs) add(ref, isAssetRef(ref) ? ref.asset_id : "");
  }
  for (const variant of listVariants(entity)) {
    add(variant.asset_ref, typeof variant.label === "string" ? variant.label : String(variant.variant_id ?? ""));
  }
  add(asRecord(entity.data.expression_and_voice)?.expression_sheet_ref, "Expression sheet");

  for (const asset of manifestAssets) {
    const belongs = asset.entity_ref === entity.id || asset.entity_ref.startsWith(entity.id + "@");
    if (belongs && !images.has(asset.asset_id)) {
      images.set(asset.asset_id, { asset_id: asset.asset_id, path: asset.path, label: asset.entity_ref, asset_type: asset.asset_type });
    }
  }
  return Array.from(images.values());
}

function removeAssetFromValue(value: unknown, assetId: string): { value: unknown; changed: boolean } {
  if (isAssetRef(value) && value.asset_id === assetId && !("entity_ref" in value)) {
    return { value: undefined, changed: true };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next: unknown[] = [];
    for (const item of value) {
      if (isAssetRef(item) && item.asset_id === assetId) {
        changed = true;
        continue;
      }
      const result = removeAssetFromValue(item, assetId);
      changed ||= result.changed;
      next.push(result.value);
    }
    return { value: changed ? next : value, changed };
  }
  const record = asRecord(value);
  if (!record) return { value, changed: false };
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(record)) {
    const result = removeAssetFromValue(nested, assetId);
    changed ||= result.changed;
    if (result.value !== undefined) next[key] = result.value;
  }
  return { value: changed ? next : value, changed };
}

function valueUsesAsset(value: unknown, assetId: string): boolean {
  if (typeof value === "string") return value === assetId;
  if (Array.isArray(value)) return value.some((item) => valueUsesAsset(item, assetId));
  const record = asRecord(value);
  return record ? Object.values(record).some((nested) => valueUsesAsset(nested, assetId)) : false;
}

/** True when any file other than the manifest itself still mentions the asset id. */
export function isAssetUsedElsewhere(index: StoryIndex, assetId: string, manifestKey: string | null): boolean {
  for (const entity of index.entitiesByKey.values()) {
    if (entity.key === manifestKey) continue;
    if (valueUsesAsset(entity.data, assetId)) return true;
  }
  return false;
}

export interface ArtEditResult {
  files: VirtualFile[];
  dirtyPaths: string[];
  pending: PendingChangesState;
  assetId?: string;
  error?: string;
}

interface EditContext {
  files: VirtualFile[];
  dirtyPaths: Set<string>;
  pending: PendingChangesState;
  author: string;
}

function recordEdit(
  context: EditContext,
  entity: StoryEntity,
  result: ReturnType<typeof applyEntityEdit>,
): void {
  context.pending = recordEntityEdit(context.pending, {
    entityId: entity.id,
    filePath: entity.path,
    beforeData: entity.data,
    afterData: result.nextData,
    baseRevision: result.baseRevision,
    newRevision: result.newRevision,
    author: context.author,
  });
  context.files = mergeFiles(context.files, [result.file]);
  context.dirtyPaths.add(result.file.path);
}

function mergeFiles(base: VirtualFile[], updates: VirtualFile[]): VirtualFile[] {
  const map = new Map(base.map((file) => [file.path, file]));
  for (const update of updates) map.set(update.path, update);
  return Array.from(map.values());
}

function finish(context: EditContext, assetId?: string): ArtEditResult {
  return { files: context.files, dirtyPaths: Array.from(context.dirtyPaths), pending: context.pending, assetId };
}

/** Adds a manifest entry, creating art/manifest.json on first use. */
function addManifestAsset(
  context: EditContext,
  index: StoryIndex,
  asset: ArtAsset,
): string | null {
  const manifest = findArtManifest(index);
  if (!manifest) {
    if (context.files.some((file) => file.path.replace(/\\/g, "/").toLowerCase() === ART_MANIFEST_PATH)) {
      return "art/manifest.json exists but could not be read as an art manifest.";
    }
    const seriesId = findSeriesId(index);
    if (!seriesId) return "No series file found, so the art manifest cannot be created.";
    const data = {
      id: seriesId,
      revision: 1,
      updated_at: new Date().toISOString(),
      updated_by: context.author,
      style_bible_path: DEFAULT_STYLE_BIBLE_PATH,
      assets: [asset],
    };
    const file = { path: ART_MANIFEST_PATH, content: JSON.stringify(data, null, 2) + "\n" };
    context.files = mergeFiles(context.files, [file]);
    context.dirtyPaths.add(file.path);
    context.pending = recordCreatedSheet(context.pending, {
      entityId: seriesId,
      filePath: file.path,
      name: "Art manifest",
      author: context.author,
    });
    return null;
  }
  const assets = Array.isArray(manifest.data.assets) ? manifest.data.assets : [];
  const result = applyEntityEdit(manifest, { ...manifest.data, assets: [...assets, asset] }, { author: context.author });
  recordEdit(context, manifest, result);
  return null;
}

export interface AddArtImageParams {
  entityKey: string;
  /** Entity or variant the image belongs to, e.g. char:mira-vance@rain-cloak. */
  entityRef: string;
  assetType: string;
  /** Repo-relative path of the stored image. */
  path: string;
  /** Field path of a single AssetRef to fill (e.g. ["visual_anchor","variants",0,"asset_ref"]); omit to append to asset_refs. */
  fieldPath?: (string | number)[];
  author: string;
}

function setAtPath(data: Record<string, unknown>, fieldPath: (string | number)[], value: unknown): Record<string, unknown> {
  const [head, ...rest] = fieldPath;
  const clone: Record<string, unknown> | unknown[] = Array.isArray(data) ? [...data] : { ...data };
  const current = (clone as Record<string | number, unknown>)[head];
  if (rest.length === 0) {
    (clone as Record<string | number, unknown>)[head] = value;
  } else {
    const child = Array.isArray(current) ? [...current] : { ...(asRecord(current) ?? {}) };
    (clone as Record<string | number, unknown>)[head] = setAtPath(child as Record<string, unknown>, rest, value);
  }
  return clone as Record<string, unknown>;
}

export function addArtImage(
  files: VirtualFile[],
  dirtyPaths: Set<string>,
  pending: PendingChangesState,
  params: AddArtImageParams,
): ArtEditResult {
  const index = indexStoryFiles(files);
  const entity = index.entitiesByKey.get(params.entityKey);
  if (!entity) return { files, dirtyPaths: Array.from(dirtyPaths), pending, error: "The entry is no longer open." };

  const alreadyLinked = collectGalleryImages(entity, index).some(
    (image) => image.path.replace(/\\/g, "/").toLowerCase() === params.path.replace(/\\/g, "/").toLowerCase(),
  );
  if (alreadyLinked && !params.fieldPath) return { files, dirtyPaths: Array.from(dirtyPaths), pending, error: "That image is already on this entry." };

  const taken = new Set(listManifestAssets(index).map((asset) => asset.asset_id));
  const assetId = uniqueAssetId(parseEntityId(entity.id)?.slug ?? "", params.path, taken);
  const context: EditContext = { files, dirtyPaths: new Set(dirtyPaths), pending, author: params.author };

  const manifestError = addManifestAsset(context, index, {
    asset_id: assetId,
    entity_ref: params.entityRef,
    asset_type: params.assetType,
    path: params.path,
    status: "wip",
  });
  if (manifestError) return { files, dirtyPaths: Array.from(dirtyPaths), pending, error: manifestError };

  const ref: AssetRef = { asset_id: assetId, path: params.path };
  let nextData: Record<string, unknown>;
  if (params.fieldPath) {
    nextData = setAtPath(entity.data, params.fieldPath, ref);
  } else {
    const refs = Array.isArray(entity.data.asset_refs) ? entity.data.asset_refs : [];
    nextData = { ...entity.data, asset_refs: [...refs, ref] };
  }
  recordEdit(context, entity, applyEntityEdit(entity, nextData, { author: params.author }));
  return finish(context, assetId);
}

export interface LinkArtAssetParams {
  entityKey: string;
  fieldPath: (string | number)[];
  assetId: string;
  author: string;
}

/** Fills a single AssetRef field from an existing manifest asset, copying its path. */
export function linkExistingArtAsset(
  files: VirtualFile[],
  dirtyPaths: Set<string>,
  pending: PendingChangesState,
  params: LinkArtAssetParams,
): ArtEditResult {
  const index = indexStoryFiles(files);
  const entity = index.entitiesByKey.get(params.entityKey);
  const asset = listManifestAssets(index).find((item) => item.asset_id === params.assetId);
  if (!entity || !asset) return { files, dirtyPaths: Array.from(dirtyPaths), pending, error: "That asset is no longer available." };
  const context: EditContext = { files, dirtyPaths: new Set(dirtyPaths), pending, author: params.author };
  const ref: AssetRef = { asset_id: asset.asset_id, path: asset.path };
  recordEdit(context, entity, applyEntityEdit(entity, setAtPath(entity.data, params.fieldPath, ref), { author: params.author }));
  return finish(context, asset.asset_id);
}

export interface RemoveArtImageParams {
  entityKey: string;
  assetId: string;
  author: string;
}

/** Unlinks an image from an entity and drops its manifest entry when nothing else uses it. Never touches the file on disk. */
export function removeArtImage(
  files: VirtualFile[],
  dirtyPaths: Set<string>,
  pending: PendingChangesState,
  params: RemoveArtImageParams,
): ArtEditResult {
  const index = indexStoryFiles(files);
  const entity = index.entitiesByKey.get(params.entityKey);
  if (!entity) return { files, dirtyPaths: Array.from(dirtyPaths), pending, error: "The entry is no longer open." };
  const context: EditContext = { files, dirtyPaths: new Set(dirtyPaths), pending, author: params.author };

  const removed = removeAssetFromValue(entity.data, params.assetId);
  if (removed.changed) {
    recordEdit(context, entity, applyEntityEdit(entity, removed.value as Record<string, unknown>, { author: params.author }));
  }

  const manifest = findArtManifest(index);
  if (manifest && Array.isArray(manifest.data.assets)) {
    const afterIndex = indexStoryFiles(context.files);
    const stillUsed = isAssetUsedElsewhere(afterIndex, params.assetId, manifest.key);
    const remaining = manifest.data.assets.filter(
      (asset) => !(isAssetRef(asset) && asset.asset_id === params.assetId),
    );
    if (!stillUsed && remaining.length !== manifest.data.assets.length) {
      recordEdit(context, manifest, applyEntityEdit(manifest, { ...manifest.data, assets: remaining }, { author: params.author }));
    }
  }
  return finish(context, params.assetId);
}

/**
 * True when an entry other than the manifest still points at the image path, ignoring this entry's own
 * reference with this asset id, so deleting the file would break that other reference.
 */
export function isAssetPathUsedElsewhere(
  index: StoryIndex,
  entityKey: string,
  assetId: string,
  path: string,
): boolean {
  const wanted = comparableAssetPath(path);
  const mentionsPath = (value: unknown, ownerKey: string): boolean => {
    if (isAssetRef(value)) {
      if (comparableAssetPath(value.path) !== wanted) return false;
      return ownerKey !== entityKey || value.asset_id !== assetId;
    }
    if (Array.isArray(value)) return value.some((item) => mentionsPath(item, ownerKey));
    const record = asRecord(value);
    return record ? Object.values(record).some((nested) => mentionsPath(nested, ownerKey)) : false;
  };
  for (const entity of index.entitiesByKey.values()) {
    if (entity.kind === "art-manifest") continue;
    if (mentionsPath(entity.data, entity.key)) return true;
  }
  return false;
}

export type ArtTarget =
  | { kind: "slot"; assetType: string; base: string }
  | { kind: "variant"; fieldPath: (string | number)[] }
  | { kind: "concept" };

function getAtPath(data: unknown, fieldPath: (string | number)[]): unknown {
  let current: unknown = data;
  for (const key of fieldPath) {
    if (Array.isArray(current) && typeof key === "number") current = current[key];
    else current = asRecord(current)?.[key];
  }
  return current;
}

function withoutSha256(record: Record<string, unknown>): Record<string, unknown> {
  const { sha256: _dropped, ...rest } = record;
  return rest;
}

/** Rewrites every AssetRef or manifest entry with this asset id to the new path, dropping its stored sha256. */
function rewriteAssetPath(value: unknown, assetId: string, path: string): { value: unknown; changed: boolean } {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const result = rewriteAssetPath(item, assetId, path);
      changed ||= result.changed;
      return result.value;
    });
    return { value: changed ? next : value, changed };
  }
  const record = asRecord(value);
  if (!record) return { value, changed: false };
  if (record.asset_id === assetId && typeof record.path === "string") {
    if (record.path === path && !("sha256" in record)) return { value, changed: false };
    return { value: { ...withoutSha256(record), path }, changed: true };
  }
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(record)) {
    const result = rewriteAssetPath(nested, assetId, path);
    changed ||= result.changed;
    next[key] = result.value;
  }
  return { value: changed ? next : value, changed };
}

function rewriteEverywhere(context: EditContext, assetId: string, path: string): void {
  const index = indexStoryFiles(context.files);
  for (const entity of index.entitiesByKey.values()) {
    const result = rewriteAssetPath(entity.data, assetId, path);
    if (result.changed) {
      recordEdit(context, entity, applyEntityEdit(entity, result.value as Record<string, unknown>, { author: context.author }));
    }
  }
}

export interface SetSlotImageParams {
  entityKey: string;
  entityRef: string;
  assetType: string;
  /** Asset id currently shown in the slot, if it is linked. */
  currentAssetId?: string;
  /** Repo-relative path of the slot's new image. */
  path: string;
  fieldPath?: (string | number)[];
  author: string;
}

/**
 * Points a reference or variant slot at its new image, keeping the existing asset id when the slot was linked.
 * The expressions slot and expression_and_voice.expression_sheet_ref share one asset.
 */
export function setSlotImage(
  files: VirtualFile[],
  dirtyPaths: Set<string>,
  pending: PendingChangesState,
  params: SetSlotImageParams,
): ArtEditResult {
  const index = indexStoryFiles(files);
  const entity = index.entitiesByKey.get(params.entityKey);
  if (!entity) return { files, dirtyPaths: Array.from(dirtyPaths), pending, error: "The entry is no longer open." };
  const context: EditContext = { files, dirtyPaths: new Set(dirtyPaths), pending, author: params.author };
  const manifestAssets = listManifestAssets(index);

  let currentId = params.currentAssetId;
  if (!currentId && params.fieldPath) {
    const current = getAtPath(entity.data, params.fieldPath);
    if (isAssetRef(current)) currentId = current.asset_id;
  }
  if (!currentId && params.assetType === "expression-sheet") {
    const sheet = asRecord(entity.data.expression_and_voice)?.expression_sheet_ref;
    if (isAssetRef(sheet)) currentId = sheet.asset_id;
  }
  if (currentId) {
    rewriteEverywhere(context, currentId, params.path);
    let latest = indexStoryFiles(context.files).entitiesByKey.get(params.entityKey)!;
    // A ref without a manifest entry keeps its id; make sure this slot links it.
    if (!collectGalleryImages(latest, indexStoryFiles(context.files)).some((image) => image.asset_id === currentId)) {
      const ref: AssetRef = { asset_id: currentId, path: params.path };
      const refs = Array.isArray(latest.data.asset_refs) ? latest.data.asset_refs : [];
      const nextData = params.fieldPath
        ? setAtPath(latest.data, params.fieldPath, ref)
        : { ...latest.data, asset_refs: [...refs, ref] };
      recordEdit(context, latest, applyEntityEdit(latest, nextData, { author: params.author }));
      latest = indexStoryFiles(context.files).entitiesByKey.get(params.entityKey)!;
    }
    const synced = syncExpressionSheet(latest, params, currentId, params.path);
    if (synced) recordEdit(context, latest, applyEntityEdit(latest, synced, { author: params.author }));
    return finish(context, currentId);
  }

  // Unlinked slot image (or empty slot): register a new asset and link it.
  const taken = new Set(manifestAssets.map((asset) => asset.asset_id));
  const assetId = uniqueAssetId(parseEntityId(entity.id)?.slug ?? "", params.path, taken);
  const manifestError = addManifestAsset(context, index, {
    asset_id: assetId,
    entity_ref: params.entityRef,
    asset_type: params.assetType,
    path: params.path,
    status: "wip",
  });
  if (manifestError) return { files, dirtyPaths: Array.from(dirtyPaths), pending, error: manifestError };

  const latest = indexStoryFiles(context.files).entitiesByKey.get(params.entityKey)!;
  const ref: AssetRef = { asset_id: assetId, path: params.path };
  let nextData: Record<string, unknown>;
  if (params.fieldPath) {
    nextData = setAtPath(latest.data, params.fieldPath, ref);
  } else if (params.assetType === "expression-sheet" && asRecord(latest.data.expression_and_voice)) {
    nextData = setAtPath(latest.data, ["expression_and_voice", "expression_sheet_ref"], ref);
  } else {
    const refs = Array.isArray(latest.data.asset_refs) ? latest.data.asset_refs : [];
    nextData = { ...latest.data, asset_refs: [...refs, ref] };
  }
  recordEdit(context, latest, applyEntityEdit(latest, nextData, { author: params.author }));
  return finish(context, assetId);
}

/** Makes expression_sheet_ref point at the expressions slot asset when the slot is linked through asset_refs. */
function syncExpressionSheet(
  entity: StoryEntity,
  params: SetSlotImageParams,
  assetId: string,
  path: string,
): Record<string, unknown> | null {
  if (params.assetType !== "expression-sheet" || params.fieldPath) return null;
  const voice = asRecord(entity.data.expression_and_voice);
  if (!voice) return null;
  const sheet = voice.expression_sheet_ref;
  if (isAssetRef(sheet) && sheet.asset_id === assetId) return null;
  return setAtPath(entity.data, ["expression_and_voice", "expression_sheet_ref"], { asset_id: assetId, path });
}

export interface ArchiveArtImageParams {
  entityKey: string;
  assetId: string;
  /** Path of the image before archiving. */
  path: string;
  /** Timestamped archive path, or null when the file was already missing. */
  archivedPath: string | null;
  author: string;
}

/**
 * Removes a slot image: other entries still using it follow it to its archive path,
 * then it is unlinked from this entry (and its manifest entry dropped when unused).
 */
export function archiveAndRemoveArtImage(
  files: VirtualFile[],
  dirtyPaths: Set<string>,
  pending: PendingChangesState,
  params: ArchiveArtImageParams,
): ArtEditResult {
  const context: EditContext = { files, dirtyPaths: new Set(dirtyPaths), pending, author: params.author };
  if (params.archivedPath) rewriteEverywhere(context, params.assetId, params.archivedPath);
  return removeArtImage(context.files, context.dirtyPaths, context.pending, {
    entityKey: params.entityKey,
    assetId: params.assetId,
    author: params.author,
  });
}
