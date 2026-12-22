import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  type Artifact,
  createShareLink,
  fetchShareLink,
  revokeShareLink,
  setArtifactVisibility,
} from "./api.ts";
import { CopyIcon, TickIcon } from "./Icons.tsx";

type Audience = "private" | "shared" | "link";

const AUDIENCES: { audience: Audience; name: string; description?: string }[] = [
  { audience: "private", name: "Only me" },
  { audience: "shared", name: "Everyone signed in" },
  {
    audience: "link",
    name: "Anyone with the link",
    description: "Everyone signed in, and anyone you send the link to, without signing in.",
  },
];

function audienceOf(artifact: Artifact): Audience {
  if (artifact.visibility === "private") return "private";
  return artifact.publicLink ? "link" : "shared";
}

/** Who can see the artifact, chosen under the Share control. */
export function SharePopover({
  artifact,
  privateArtifacts,
  isCreator,
  onChanged,
  onClose,
}: {
  artifact: Artifact;
  privateArtifacts: boolean;
  /** Only the creator can make it private. Anyone else can add or revoke the link. */
  isCreator: boolean;
  onChanged: (artifact: Artifact) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [canMakeReadOnly, setCanMakeReadOnly] = useState(false);
  const [copied, setCopied] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const current = audienceOf(artifact);

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.querySelector<HTMLButtonElement>("[aria-pressed='true']")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  // The link is a secret, so the artifact does not carry it; the creator asks for it.
  useEffect(() => {
    if (!artifact.publicLink) {
      setUrl(null);
      setCanMakeReadOnly(false);
      return;
    }
    let active = true;
    fetchShareLink(artifact.id)
      .then((link) => {
        if (!active) return;
        setUrl(link.url);
        setCanMakeReadOnly(link.canMakeReadOnly);
      })
      .catch(() => {
        if (active) setProblem("Could not load the link.");
      });
    return () => {
      active = false;
    };
  }, [artifact.id, artifact.publicLink]);

  async function run(action: () => Promise<Artifact>) {
    setBusy(true);
    setProblem(null);
    try {
      onChanged(await action());
    } catch (cause) {
      setProblem(cause instanceof ApiError ? cause.message : "That change did not go through.");
    } finally {
      setBusy(false);
    }
  }

  function choose(audience: Audience) {
    if (audience === current) return;
    void run(async () => {
      if (audience === "link") {
        const created = await createShareLink(artifact.id);
        setUrl(created.url);
        return created.artifact;
      }
      if (audience === "private") return setArtifactVisibility(artifact.id, "private");
      return current === "link"
        ? revokeShareLink(artifact.id)
        : setArtifactVisibility(artifact.id, "shared");
    });
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", url);
    }
  }

  return (
    <>
      <button
        type="button"
        className="popover-backdrop"
        aria-hidden="true"
        tabIndex={-1}
        onClick={onClose}
      />
      <div ref={panel} className="popover share" role="dialog" aria-label="Share">
        <div className="popover-options">
          {AUDIENCES.filter(
            ({ audience }) => audience !== "private" || (privateArtifacts && isCreator),
          ).map(({ audience, name, description }) => (
            <button
              key={audience}
              type="button"
              className="popover-option share-option"
              aria-pressed={audience === current}
              disabled={busy}
              onClick={() => choose(audience)}
            >
              <span className="share-option-text">
                <span>{name}</span>
                {description ? <span className="hint">{description}</span> : null}
              </span>
              {audience === current ? <TickIcon /> : null}
            </button>
          ))}
        </div>
        {current === "link" ? (
          <div className="share-link">
            <div className="share-link-url">
              <input
                type="text"
                readOnly
                aria-label="Public link"
                value={url ?? ""}
                onFocus={(event) => event.currentTarget.select()}
              />
              <button
                type="button"
                className="icon-button icon-only"
                disabled={!url}
                onClick={() => void copy()}
              >
                {copied ? <TickIcon /> : <CopyIcon />}
                <span>{copied ? "Link copied" : "Copy link"}</span>
              </button>
            </div>
            <p className="hint">
              {artifact.publicLinkReadOnly ? (
                <>
                  <strong>Read-only:</strong> people without access to the artifact can view it, not
                  add entries.
                </>
              ) : (
                "People with the link can add entries under a name they give."
              )}
            </p>
            <div className="share-link-actions">
              {canMakeReadOnly && !artifact.publicLinkReadOnly ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      async () => (await createShareLink(artifact.id, { readOnly: true })).artifact,
                    )
                  }
                >
                  Make read-only
                </button>
              ) : null}
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => void run(() => revokeShareLink(artifact.id))}
              >
                Revoke link
              </button>
            </div>
            <p className="hint">
              Revoking stops this link working. A new link has a different address
              {artifact.publicLinkReadOnly ? " and can take entries" : ""}.
            </p>
          </div>
        ) : null}
        {problem ? <p role="alert">{problem}</p> : null}
      </div>
    </>
  );
}
