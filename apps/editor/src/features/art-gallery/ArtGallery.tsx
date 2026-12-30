import { useEffect, useState } from "react";
import type { StoryEntity, StoryIndex } from "@storyboard-editor/repo";
import { parseEntityId } from "@storyboard-editor/schema";
import { AssetImage } from "./AssetImage.js";
import { assetFolderForRef, listManifestAssets, type ArtTarget, type GalleryImage } from "./artManifestModel.js";
import { buildArtSections, variantImage, type ArtSlot } from "./artSlots.js";

export interface ArtActions {
  /** Absolute path of the open story repo; stored asset paths are relative to it. */
  storyRoot: string | null;
  canUseFiles: boolean;
  /** Repo-relative paths of images in the entity's assets/<type>/<slug>/ folder. */
  listFolderImages: (entityId: string) => Promise<string[]>;
  /** Changes after an image is stored, so galleries re-list their folder and reload previews. */
  folderVersion: number;
  /** Picks and stores an image for a slot (add or replace), a variant, or concept art. */
  onAddArtImage: (
    entityKey: string,
    entityRef: string,
    target: ArtTarget,
    current?: { asset_id: string; path: string; unlinked?: boolean },
  ) => void;
  onLinkArtAsset: (entityKey: string, fieldPath: (string | number)[], assetId: string) => void;
  /** Unlinks an image; slot images are archived with a timestamp so they do not reappear. */
  onRemoveArtImage: (entityKey: string, image: { asset_id: string; path: string }, isSlot: boolean) => void;
}

function Lightbox({
  image,
  storyRoot,
  version,
  onClose,
}: {
  image: GalleryImage;
  storyRoot: string | null;
  version: number;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop art-lightbox" role="dialog" aria-modal="true" aria-label={image.asset_id} onClick={onClose}>
      <div className="art-lightbox-body" onClick={(event) => event.stopPropagation()}>
        <AssetImage storyRoot={storyRoot} path={image.path} version={version} alt={image.asset_id} className="art-lightbox-image" />
        <div className="art-lightbox-caption">
          <span>{image.asset_id}</span>
          <span className="art-hint">{image.path}</span>
          <button type="button" className="btn btn-xs" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function ArtSection({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="field-group">
      <button
        type="button"
        className="field-group-header"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((previous) => !previous)}
      >
        <span className="tree-caret">{collapsed ? "▸" : "▾"}</span>
        <span className="field-group-title">{title}</span>
        <span className="field-group-badges art-hint">{count}</span>
      </button>
      {!collapsed && <div className="field-group-body">{children}</div>}
    </div>
  );
}

function Thumb({
  image,
  caption,
  storyRoot,
  version,
  onOpen,
  onRemove,
}: {
  image: GalleryImage;
  caption: string;
  storyRoot: string | null;
  version: number;
  onOpen: () => void;
  onRemove?: () => void;
}) {
  return (
    <figure className="art-thumb">
      <button type="button" className="art-thumb-button" title={image.asset_id + " — " + image.path} onClick={onOpen}>
        <AssetImage storyRoot={storyRoot} path={image.path} version={version} alt={image.asset_id} className="art-thumb-image" />
      </button>
      <figcaption className="art-thumb-caption" title={caption}>
        {caption}
      </figcaption>
      {onRemove && (
        <button
          type="button"
          className="art-thumb-remove"
          title="Remove from this entry"
          aria-label={"Remove " + image.asset_id}
          onClick={onRemove}
        >
          ×
        </button>
      )}
    </figure>
  );
}

function useFolderImages(entityId: string, index: StoryIndex, actions: ArtActions): string[] {
  const [folderImages, setFolderImages] = useState<string[]>([]);
  // Lists only this entity's asset folder, when its page opens or an image is stored; the disk poll is untouched.
  useEffect(() => {
    let cancelled = false;
    void actions.listFolderImages(entityId).then((paths) => {
      if (!cancelled) setFolderImages(paths);
    });
    return () => {
      cancelled = true;
    };
  }, [actions.listFolderImages, actions.folderVersion, entityId, index]);
  return folderImages;
}

export function ArtGallery({
  entity,
  index,
  actions,
}: {
  entity: StoryEntity;
  index: StoryIndex;
  actions: ArtActions;
}) {
  const [opened, setOpened] = useState<GalleryImage | null>(null);
  const folderImages = useFolderImages(entity.id, index, actions);
  const sections = buildArtSections(entity, index, folderImages, assetFolderForRef(entity.id));
  const version = actions.folderVersion;
  const filledSlots = sections.reference.filter((entry) => entry.image).length;

  const slotButton = (slot: ArtSlot, image: GalleryImage | null) => (
    <button
      type="button"
      className="btn btn-xs"
      disabled={!actions.canUseFiles}
      title={(image ? "Replace" : "Add") + " the " + slot.label.toLowerCase() + " image"}
      onClick={() =>
        actions.onAddArtImage(
          entity.key,
          entity.id,
          { kind: "slot", assetType: slot.assetType, base: slot.base },
          image ?? undefined,
        )
      }
    >
      {image ? "Replace image" : "Add image"}
    </button>
  );

  return (
    <div className="form-groups art-sections">
      <ArtSection title="Reference Art" count={filledSlots}>
        <div className="art-slot-list">
          {sections.reference.map(({ slot, image }) => (
            <div key={slot.base} className={"art-slot" + (image ? "" : " art-slot-empty")}>
              {image ? (
                <Thumb
                  image={image}
                  caption={slot.label}
                  storyRoot={actions.storyRoot}
                  version={version}
                  onOpen={() => setOpened(image)}
                  onRemove={image.unlinked ? undefined : () => actions.onRemoveArtImage(entity.key, image, true)}
                />
              ) : (
                <span className="art-slot-label">{slot.label}</span>
              )}
              {slotButton(slot, image)}
            </div>
          ))}
        </div>
        {!actions.canUseFiles && <span className="art-hint">Art files need the desktop app.</span>}
      </ArtSection>
      <ArtSection title="Concept Art" count={sections.concepts.length}>
        <div className="art-gallery-header">
          <button
            type="button"
            className="btn btn-xs"
            disabled={!actions.canUseFiles}
            title="Add a concept image for this entry"
            onClick={() => actions.onAddArtImage(entity.key, entity.id, { kind: "concept" })}
          >
            + Add image
          </button>
        </div>
        {sections.concepts.length > 0 && (
          <div className="art-gallery-grid">
            {sections.concepts.map((image) => (
              <Thumb
                key={image.asset_id}
                image={image}
                caption={image.label}
                storyRoot={actions.storyRoot}
                version={version}
                onOpen={() => setOpened(image)}
                onRemove={image.unlinked ? undefined : () => actions.onRemoveArtImage(entity.key, image, false)}
              />
            ))}
          </div>
        )}
      </ArtSection>
      {opened && <Lightbox image={opened} storyRoot={actions.storyRoot} version={version} onClose={() => setOpened(null)} />}
    </div>
  );
}

export function AssetRefField({
  value,
  entity,
  entityRef,
  fieldPath,
  index,
  actions,
}: {
  value: unknown;
  entity: StoryEntity;
  entityRef: string;
  fieldPath: (string | number)[];
  index: StoryIndex;
  actions: ArtActions;
}) {
  const [opened, setOpened] = useState<GalleryImage | null>(null);
  const image = variantImage(value, index);
  const variant = parseEntityId(entityRef)?.variant;
  const assets = listManifestAssets(index);
  const isVariantField = fieldPath[0] === "visual_anchor" && Boolean(variant);
  const isExpressionField = fieldPath[fieldPath.length - 1] === "expression_sheet_ref";
  const target: ArtTarget = isVariantField
    ? { kind: "variant", fieldPath }
    : isExpressionField
      ? { kind: "slot", assetType: "expression-sheet", base: "expressions" }
      : { kind: "concept" };
  const isSlotField = isVariantField || isExpressionField;

  return (
    <div className="art-ref-field">
      {image && (
        <button
          type="button"
          className="art-ref-preview"
          title={image.asset_id + " — " + image.path}
          onClick={() => setOpened(image)}
        >
          <AssetImage
            storyRoot={actions.storyRoot}
            path={image.path}
            version={actions.folderVersion}
            alt={image.asset_id}
            className="art-ref-image"
          />
        </button>
      )}
      <div className="art-ref-controls">
        <span className="art-ref-id">{image?.asset_id ?? "—"}</span>
        <button
          type="button"
          className="btn btn-xs"
          disabled={!actions.canUseFiles}
          onClick={() =>
actions.onAddArtImage(entity.key, isVariantField ? entityRef : entity.id, target, image ?? undefined)
          }
        >
          {image ? "Replace image" : "Add image"}
        </button>
        {isSlotField && image && (
          <button
            type="button"
            className="btn btn-xs"
            title="Remove from this outfit (the image is archived)"
            onClick={() => actions.onRemoveArtImage(entity.key, image, isSlotField)}
          >
            Remove
          </button>
        )}
        {assets.length > 0 && (
          <select
            className="field-input field-select"
            value={assets.some((asset) => asset.asset_id === image?.asset_id) ? image?.asset_id : ""}
            aria-label="Pick existing asset"
            onChange={(event) => {
              if (event.target.value) actions.onLinkArtAsset(entity.key, fieldPath, event.target.value);
            }}
          >
            <option value="">Pick existing…</option>
            {assets.map((asset) => (
              <option key={asset.asset_id} value={asset.asset_id}>
                {asset.asset_id} ({asset.entity_ref})
              </option>
            ))}
          </select>
        )}
      </div>
      {opened && (
        <Lightbox image={opened} storyRoot={actions.storyRoot} version={actions.folderVersion} onClose={() => setOpened(null)} />
      )}
    </div>
  );
}
