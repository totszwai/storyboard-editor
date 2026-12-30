import { useEffect, useState } from "react";
import type { StoryEntity, StoryIndex } from "@storyboard-editor/repo";
import { AssetImage } from "./AssetImage.js";
import { ART_ASSET_TYPES, collectGalleryImages, listManifestAssets, type GalleryImage } from "./artManifestModel.js";

export interface ArtActions {
  assetFolder: string | null;
  canUseFiles: boolean;
  onChooseAssetFolder: () => void;
  /** Picks and stores an image, then links it. fieldPath targets a single AssetRef field; otherwise asset_refs. */
  onAddArtImage: (entityKey: string, entityRef: string, assetType: string, fieldPath?: (string | number)[]) => void;
  onLinkArtAsset: (entityKey: string, fieldPath: (string | number)[], assetId: string) => void;
  onRemoveArtImage: (entityKey: string, assetId: string) => void;
}

export function AssetTypeSelect({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <select
      className="field-input field-select art-type-select"
      value={value}
      title="Image type"
      aria-label="Image type"
      onChange={(event) => onChange(event.target.value)}
    >
      {ART_ASSET_TYPES.map((type) => (
        <option key={type} value={type}>
          {type}
        </option>
      ))}
    </select>
  );
}

export function AssetFolderButton({ actions }: { actions: ArtActions }) {
  if (!actions.canUseFiles) return <span className="art-hint">Art files need the desktop app.</span>;
  return (
    <button
      type="button"
      className="btn btn-xs"
      title={actions.assetFolder ?? "Choose the folder outside the story repo where art files are kept"}
      onClick={actions.onChooseAssetFolder}
    >
      {actions.assetFolder ? "Asset folder: " + actions.assetFolder.split("/").filter(Boolean).pop() : "Choose asset folder…"}
    </button>
  );
}

function Lightbox({
  image,
  assetFolder,
  onClose,
}: {
  image: GalleryImage;
  assetFolder: string | null;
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
        <AssetImage assetFolder={assetFolder} path={image.path} alt={image.asset_id} className="art-lightbox-image" />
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

export function ArtGallery({
  entity,
  index,
  actions,
}: {
  entity: StoryEntity;
  index: StoryIndex;
  actions: ArtActions;
}) {
  const [assetType, setAssetType] = useState<string>("concept");
  const [opened, setOpened] = useState<GalleryImage | null>(null);
  const images = collectGalleryImages(entity, index);

  return (
    <div className="art-gallery">
      <div className="art-gallery-header">
        <strong>Art</strong>
        <span className="art-hint">{images.length}</span>
        <span className="art-gallery-spacer" />
        <AssetTypeSelect value={assetType} onChange={setAssetType} />
        <button
          type="button"
          className="btn btn-xs"
          disabled={!actions.canUseFiles}
          title="Add an image for this entry"
          onClick={() => actions.onAddArtImage(entity.key, entity.id, assetType)}
        >
          + Add image
        </button>
        <AssetFolderButton actions={actions} />
      </div>
      {images.length > 0 && (
        <div className="art-gallery-grid">
          {images.map((image) => (
            <figure key={image.asset_id} className="art-thumb">
              <button
                type="button"
                className="art-thumb-button"
                title={image.asset_id + " — " + image.path}
                onClick={() => setOpened(image)}
              >
                <AssetImage assetFolder={actions.assetFolder} path={image.path} alt={image.asset_id} className="art-thumb-image" />
              </button>
              <figcaption className="art-thumb-caption" title={image.label}>
                {image.label}
              </figcaption>
              <button
                type="button"
                className="art-thumb-remove"
                title="Remove from this entry (the image file stays on disk)"
                aria-label={"Remove " + image.asset_id}
                onClick={() => actions.onRemoveArtImage(entity.key, image.asset_id)}
              >
                ×
              </button>
            </figure>
          ))}
        </div>
      )}
      {opened && <Lightbox image={opened} assetFolder={actions.assetFolder} onClose={() => setOpened(null)} />}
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
  const [assetType, setAssetType] = useState<string>("concept");
  const [opened, setOpened] = useState<GalleryImage | null>(null);
  const ref = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const assetId = typeof ref?.asset_id === "string" ? ref.asset_id : "";
  const manifestAsset = listManifestAssets(index).find((asset) => asset.asset_id === assetId);
  const path = manifestAsset?.path ?? (typeof ref?.path === "string" ? ref.path : "");
  const assets = listManifestAssets(index);

  return (
    <div className="art-ref-field">
      {assetId && path && (
        <button
          type="button"
          className="art-ref-preview"
          title={assetId + " — " + path}
          onClick={() => setOpened({ asset_id: assetId, path, label: assetId })}
        >
          <AssetImage assetFolder={actions.assetFolder} path={path} alt={assetId} className="art-ref-image" />
        </button>
      )}
      <div className="art-ref-controls">
        <span className="art-ref-id">{assetId || "—"}</span>
        <AssetTypeSelect value={assetType} onChange={setAssetType} />
        <button
          type="button"
          className="btn btn-xs"
          disabled={!actions.canUseFiles}
          onClick={() => actions.onAddArtImage(entity.key, entityRef, assetType, fieldPath)}
        >
          {assetId ? "Replace image…" : "+ Add image…"}
        </button>
        {assets.length > 0 && (
          <select
            className="field-input field-select"
            value={assets.some((asset) => asset.asset_id === assetId) ? assetId : ""}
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
      {opened && <Lightbox image={opened} assetFolder={actions.assetFolder} onClose={() => setOpened(null)} />}
    </div>
  );
}
