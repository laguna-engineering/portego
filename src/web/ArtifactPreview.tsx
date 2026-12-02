import { type Ref, useEffect, useRef, useState } from "react";
import { mintPreview, type Preview } from "./api.ts";

export type ArtifactPreviewProps = {
  artifactId: string;
  title: string;
  className: string;
  /** The version to preview. Null or omitted previews the current version. */
  versionId?: string | null;
  /** The frame itself, for the page that needs to talk to it. */
  ref?: Ref<HTMLIFrameElement>;
  /** Called with each preview before its frame loads. */
  onPreview?: (preview: Preview) => void;
};

/**
 * Renders an uploaded artifact.
 *
 * The document comes from a different host over a short-lived signed URL, so
 * it never sees an application cookie. The `sandbox` attribute here and the
 * `Content-Security-Policy` on the response both withhold `allow-same-origin`,
 * which leaves the document in an opaque origin: it can run its own scripts
 * and reach nothing else.
 *
 * The artifact page frames the artifact through this component rather
 * than navigating to the preview URL. A sandboxed document that is itself the
 * top-level page can navigate its own tab anywhere, and no header prevents it.
 * A framed one cannot.
 *
 * The page's fragment is passed to the frame when the preview loads, so a link
 * to a part of the artifact opens there.
 */
export function ArtifactPreview({
  artifactId,
  title,
  className,
  versionId = null,
  ref,
  onPreview,
}: ArtifactPreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Kept out of the effect's dependencies, so a new callback does not mint a new URL.
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setError(null);
    mintPreview(artifactId, versionId)
      .then((preview) => {
        if (cancelled) return;
        onPreviewRef.current?.(preview);
        setUrl(preview.url + window.location.hash);
      })
      .catch((cause: Error) => {
        if (!cancelled) setError(cause.message);
      });
    return () => {
      cancelled = true;
    };
  }, [artifactId, versionId]);

  if (error) return <p role="alert">{error}</p>;
  if (!url) return <p>Loading preview...</p>;

  return (
    <iframe
      ref={ref}
      className={className}
      title={`Preview of ${title}`}
      src={url}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
    />
  );
}
