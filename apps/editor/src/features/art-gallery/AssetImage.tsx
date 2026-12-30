import { useEffect, useState } from "react";
import { mimeTypeForPath } from "../assets/assetPaths.js";
import { readAssetBytes } from "../assets/assetFiles.js";

export type AssetImageState =
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "missing" };

/** Loads an asset as an object URL and revokes it when the component unmounts or the source changes. */
export function useAssetImage(assetFolder: string | null, relativePath: string | null): AssetImageState {
  const [state, setState] = useState<AssetImageState>({ status: "loading" });

  useEffect(() => {
    if (!assetFolder || !relativePath) {
      setState({ status: "missing" });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ status: "loading" });
    void readAssetBytes(assetFolder, relativePath).then((bytes) => {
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
  }, [assetFolder, relativePath]);

  return state;
}

export function AssetImage({
  assetFolder,
  path,
  alt,
  className,
}: {
  assetFolder: string | null;
  path: string;
  alt: string;
  className?: string;
}) {
  const image = useAssetImage(assetFolder, path);
  if (image.status === "ready") return <img className={className} src={image.url} alt={alt} />;
  return (
    <div className={"art-placeholder " + (className ?? "")} title={path}>
      {image.status === "loading" ? "Loading…" : assetFolder ? "Image file missing" : "No asset folder"}
    </div>
  );
}
