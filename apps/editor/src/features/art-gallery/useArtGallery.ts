import { useCallback, useEffect, useRef, useState } from "react";
import type { VirtualFile } from "@storyboard-editor/repo";
import type { PendingChangesState } from "@storyboard-editor/changes";
import type { FolderHandle } from "../../folderLoader.js";
import {
  assetFolderProblem,
  canUseAssetFiles,
  loadAssetFolder,
  pickAssetFile,
  pickAssetFolder,
  saveAssetFolder,
  storeAssetFile,
  storyRootPath,
  storySettingsKey,
} from "../assets/assetFiles.js";
import type { ArtActions } from "./ArtGallery.js";
import { addArtImage, linkExistingArtAsset, removeArtImage, type ArtEditResult } from "./artManifestModel.js";

export interface ArtEditorState {
  files: VirtualFile[] | null;
  dirtyPaths: Set<string>;
  pending: PendingChangesState;
  folderHandle: FolderHandle | null;
  repoName: string;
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
  const storyKey = storySettingsKey(state.folderHandle, state.repoName);
  const [assetFolder, setAssetFolder] = useState<string | null>(null);

  useEffect(() => {
    setAssetFolder(state.folderHandle ? loadAssetFolder(storyKey) : null);
  }, [storyKey, state.folderHandle]);

  const chooseAssetFolder = useCallback(async (): Promise<string | null> => {
    const picked = await pickAssetFolder();
    if (!picked) return null;
    const problem = assetFolderProblem(picked, storyRootPath(stateRef.current.folderHandle));
    if (problem) {
      setStatusMessage(problem);
      return null;
    }
    saveAssetFolder(storySettingsKey(stateRef.current.folderHandle, stateRef.current.repoName), picked);
    setAssetFolder(picked);
    return picked;
  }, [setStatusMessage]);

  const ensureAssetFolder = useCallback(async (): Promise<string | null> => {
    const remembered = loadAssetFolder(storySettingsKey(stateRef.current.folderHandle, stateRef.current.repoName));
    if (remembered && !assetFolderProblem(remembered, storyRootPath(stateRef.current.folderHandle))) return remembered;
    return chooseAssetFolder();
  }, [chooseAssetFolder]);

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
          const folder = await ensureAssetFolder();
          if (!folder) return;
          const picked = await pickAssetFile(IMAGE_FILTERS, folder);
          if (!picked) return;
          const stored = await storeAssetFile(picked, folder);
          commit((latest) =>
            addArtImage(latest.files, latest.dirtyPaths, latest.pending, {
              entityKey,
              entityRef,
              assetType,
              fileName: picked.name,
              path: stored.path,
              sha256: stored.sha256,
              fieldPath,
              author: latest.author.trim() || "eric",
            }),
          );
          setStatusMessage(stored.copied ? "Copied " + picked.name + " into the asset folder" : null);
        } catch (error) {
          setStatusMessage("Could not add image: " + (error instanceof Error ? error.message : String(error)));
        }
      })();
    },
    [ensureAssetFolder, commit, setStatusMessage],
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

  return {
    assetFolder,
    canUseFiles: canUseAssetFiles() && state.folderHandle?.mode === "tauri",
    onChooseAssetFolder: () => void chooseAssetFolder(),
    onAddArtImage,
    onLinkArtAsset,
    onRemoveArtImage,
  };
}
