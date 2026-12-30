import { useCallback, useRef, useState } from "react";
import { indexStoryFiles, type VirtualFile } from "@storyboard-editor/repo";
import { parseEntityId } from "@storyboard-editor/schema";
import type { PendingChangesState } from "@storyboard-editor/changes";
import type { FolderHandle } from "../../folderLoader.js";
import {
  canUseAssetFiles,
  listEntityAssetImages,
  pickAssetFile,
  storeEntityAsset,
  storyRootPath,
} from "../assets/assetFiles.js";
import type { ArtActions } from "./ArtGallery.js";
import {
  addArtImage,
  assetFolderForRef,
  conventionalAssetBaseName,
  linkExistingArtAsset,
  removeArtImage,
  type ArtEditResult,
} from "./artManifestModel.js";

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

export function useArtGallery({ state, pushSnapshot, applyResult, setStatusMessage }: UseArtGalleryOptions): ArtActions {
  // File dialogs are awaited, so edits afterwards read the latest state through this ref.
  const stateRef = useRef(state);
  stateRef.current = state;
  const storyRoot = storyRootPath(state.folderHandle);
  // Bumped after storing an image so galleries re-list their entity folder.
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
    (entityKey: string, entityRef: string, assetType: string, fieldPath?: (string | number)[]) => {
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
          const baseName = conventionalAssetBaseName(assetType, parseEntityId(entityRef)?.variant);
          const stored = await storeEntityAsset(picked, root, folder, baseName);
          setFolderVersion((version) => version + 1);
          commit((latest) =>
            addArtImage(latest.files, latest.dirtyPaths, latest.pending, {
              entityKey,
              entityRef,
              assetType,
              path: stored.path,
              sha256: stored.sha256,
              fieldPath,
              author: latest.author.trim() || "eric",
            }),
          );
          setStatusMessage(stored.copied ? "Copied " + picked.name + " to " + stored.path : null);
        } catch (error) {
          setStatusMessage("Could not add image: " + (error instanceof Error ? error.message : String(error)));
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
    (entityKey: string, assetId: string) => {
      commit((latest) =>
        removeArtImage(latest.files, latest.dirtyPaths, latest.pending, {
          entityKey,
          assetId,
          author: latest.author.trim() || "eric",
        }),
      );
    },
    [commit],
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
