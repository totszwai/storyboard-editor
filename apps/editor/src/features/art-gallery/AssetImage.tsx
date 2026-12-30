import { useEffect, useState } from "react";
import { mimeTypeForPath } from "../assets/assetPaths.js";
import { readAssetBytes } from "../assets/assetFiles.js";

export type AssetImageState =
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "missing" };

/** Loads an asset as an object URL and revokes it when the component unmounts or the source changes. */
export function useAssetImage(storyRoot: string | null, relativePath: string | null, version = 0): AssetImageState {
  const [state, setState] = useState<AssetImageState>({ status: "loading" });

  useEffect(() => {
    if (!storyRoot || !relativePath) {
      setState({ status: "missing" });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ status: "loading" });
    void readAssetBytes(storyRoot, relativePath).then((bytes) => {
      if (cancelled) return;
      if (!bytes) {
        setState({ status: "missing" });
        return;
      }
      objectUrl = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeTypeForPath(relativePath) }));
      setState({ status: "ready", url: objectUrl });
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // version changes whenever an image is stored, so a replaced file at the same path reloads.
  }, [storyRoot, relativePath, version]);

  return state;
}

export function AssetImage({
  storyRoot,
  path,
  alt,
  className,
  version,
}: {
  storyRoot: string | null;
  path: string;
  alt: string;
  className?: string;
  version?: number;
}) {
  const image = useAssetImage(storyRoot, path, version);
  if (image.status === "ready") return <img className={className} src={image.url} alt={alt} />;
  return (
    <div className={"art-placeholder " + (className ?? "")} title={path}>
      {image.status === "loading" ? "Loading…" : storyRoot ? "Image file missing" : "No story folder"}
    </div>
  );
}
