import { useCallback, useRef, useState } from "react";
import { indexStoryFiles, type VirtualFile } from "@storyboard-editor/repo";
import { fileNameOf } from "../assets/assetPaths.js";
import { parseEntityId } from "@storyboard-editor/schema";
import type { PendingChangesState } from "@storyboard-editor/changes";
import type { FolderHandle } from "../../folderLoader.js";
import { canUseAssetFiles, listEntityAssetImages, pickAssetFile, storyRootPath } from "../assets/assetFiles.js";
import { archiveSlotImage, deleteAssetFile, storeConceptImage, writeSlotImage } from "../assets/artFileOps.js";
import type { ArtActions } from "./ArtGallery.js";
import {
  addArtImage,
  archiveAndRemoveArtImage,
  assetFolderForRef,
  linkExistingArtAsset,
  isAssetPathUsedElsewhere,
  removeArtImage,
  setSlotImage,
  type ArtEditResult,
  type ArtTarget,
} from "./artManifestModel.js";
import { isArchivedAssetPath } from "./artSlots.js";

export interface ArtEditorState {
  files: VirtualFile[] | null;
  dirtyPaths: Set<string>;
  pending: PendingChangesState;
  folderHandle: FolderHandle | null;
  repoName?: string;
  author: string;
}

export interface UseArtGalleryOptions {
  state: ArtEditorState;
  /** Called once per user action, before any edit, so manifest and entity edits undo together. */
  pushSnapshot: (files: VirtualFile[], dirtyPaths: Set<string>, pending: PendingChangesState) => void;
  applyResult: (result: ArtEditResult) => void;
  setStatusMessage: (message: string | null) => void;
}

const IMAGE_FILTERS = [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif"] }];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useArtGallery({ state, pushSnapshot, applyResult, setStatusMessage }: UseArtGalleryOptions): ArtActions {
  // File dialogs are awaited, so edits afterwards read the latest state through this ref.
  const stateRef = useRef(state);
  stateRef.current = state;
  const storyRoot = storyRootPath(state.folderHandle);
  // Bumped after storing an image so galleries re-list their entity folder and reload previews.
  const [folderVersion, setFolderVersion] = useState(0);

  const commit = useCallback(
    (build: (latest: ArtEditorState & { files: VirtualFile[] }) => ArtEditResult) => {
      const latest = stateRef.current;
      if (!latest.files) return;
      const result = build({ ...latest, files: latest.files });
      if (result.error) {
        setStatusMessage(result.error);
        return;
      }
      pushSnapshot(latest.files, latest.dirtyPaths, latest.pending);
      applyResult(result);
    },
    [pushSnapshot, applyResult, setStatusMessage],
  );

  const onAddArtImage = useCallback(
    (
      entityKey: string,
      entityRef: string,
      target: ArtTarget,
      current?: { asset_id: string; path: string; unlinked?: boolean },
    ) => {
      void (async () => {
        try {
          const root = storyRootPath(stateRef.current.folderHandle);
          const files = stateRef.current.files;
          const entity = files ? indexStoryFiles(files).entitiesByKey.get(entityKey) : undefined;
          const folder = entity ? assetFolderForRef(entity.id) : null;
          if (!root || !folder) {
            setStatusMessage("This entry has no standard asset folder.");
            return;
          }
          const picked = await pickAssetFile(IMAGE_FILTERS, root);
          if (!picked) return;

          if (target.kind === "concept") {
            const stored = await storeConceptImage(picked, root, folder);
            setFolderVersion((version) => version + 1);
            commit((latest) =>
              addArtImage(latest.files, latest.dirtyPaths, latest.pending, {
                entityKey,
                entityRef,
                assetType: "concept",
                path: stored.path,
                author: latest.author.trim() || "eric",
              }),
            );
            setStatusMessage(stored.copied ? "Copied " + picked.name + " to " + stored.path : null);
            return;
          }

          const baseName =
            target.kind === "variant" ? "variant-" + (parseEntityId(entityRef)?.variant ?? "variant") : target.base;
          const written = await writeSlotImage(picked, root, folder, baseName, current?.path);
          setFolderVersion((version) => version + 1);
          if (written.unchanged && current && !current.unlinked) {
            setStatusMessage("That image is already in this slot.");
            return;
          }
          commit((latest) =>
            setSlotImage(latest.files, latest.dirtyPaths, latest.pending, {
              entityKey,
              entityRef,
              assetType: target.kind === "variant" ? "concept" : target.assetType,
              currentAssetId: current && !current.unlinked ? current.asset_id : undefined,
              path: written.path,
              fieldPath: target.kind === "variant" ? target.fieldPath : undefined,
              author: latest.author.trim() || "eric",
            }),
          );
          if (!written.unchanged) {
            setStatusMessage(written.archivedPath ? "Replaced image; previous one kept as " + written.archivedPath : null);
          }
        } catch (error) {
          setStatusMessage("Could not add image: " + errorText(error));
        }
      })();
    },
    [commit, setStatusMessage],
  );

  const onLinkArtAsset = useCallback(
    (entityKey: string, fieldPath: (string | number)[], assetId: string) => {
      commit((latest) =>
        linkExistingArtAsset(latest.files, latest.dirtyPaths, latest.pending, {
          entityKey,
          fieldPath,
          assetId,
          author: latest.author.trim() || "eric",
        }),
      );
    },
    [commit],
  );

  const onRemoveArtImage = useCallback(
    (entityKey: string, image: { asset_id: string; path: string; unlinked?: boolean }, isSlot: boolean) => {
      void (async () => {
        try {
          const author = () => stateRef.current.author.trim() || "eric";
          const root = storyRootPath(stateRef.current.folderHandle);
          // Concept art is deleted from disk after confirmation, or it would reappear as an unlinked folder image.
          if (!isSlot) {
            const question = "Delete concept art " + fileNameOf(image.path) + "? This deletes the image file.";
            if (!window.confirm(question)) return;
            const files = stateRef.current.files;
            if (root && files) {
              const index = indexStoryFiles(files);
              if (!isAssetPathUsedElsewhere(index, entityKey, image.asset_id, image.path)) {
                await deleteAssetFile(root, image.path);
                setFolderVersion((version) => version + 1);
              } else {
                setStatusMessage("Image file kept because another entry still uses it.");
              }
            }
            if (!image.unlinked) {
              commit((latest) =>
                removeArtImage(latest.files, latest.dirtyPaths, latest.pending, {
                  entityKey,
                  assetId: image.asset_id,
                  author: author(),
                }),
              );
            }
            return;
          }
          // A slot image left in the folder would reappear in its slot, so archive it instead.
          if (!isSlot || !root || isArchivedAssetPath(image.path)) {
            commit((latest) =>
              removeArtImage(latest.files, latest.dirtyPaths, latest.pending, {
                entityKey,
                assetId: image.asset_id,
                author: author(),
              }),
            );
            return;
          }
          const archivedPath = await archiveSlotImage(root, image.path);
          setFolderVersion((version) => version + 1);
          commit((latest) =>
            archiveAndRemoveArtImage(latest.files, latest.dirtyPaths, latest.pending, {
              entityKey,
              assetId: image.asset_id,
              path: image.path,
              archivedPath,
              author: author(),
            }),
          );
        } catch (error) {
          setStatusMessage("Could not remove image: " + errorText(error));
        }
      })();
    },
    [commit, setStatusMessage],
  );

  const listFolderImages = useCallback(
    async (entityId: string): Promise<string[]> => {
      const folder = assetFolderForRef(entityId);
      if (!storyRoot || !folder) return [];
      return listEntityAssetImages(storyRoot, folder);
    },
    [storyRoot],
  );

  return {
    storyRoot,
    canUseFiles: canUseAssetFiles() && state.folderHandle?.mode === "tauri",
    listFolderImages,
    folderVersion,
    onAddArtImage,
    onLinkArtAsset,
    onRemoveArtImage,
  };
}
