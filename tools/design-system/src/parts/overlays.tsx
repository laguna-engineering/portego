import type { ReactNode } from "react";
import * as Icons from "../../../../src/web/Icons.tsx";
import { Select, TextArea, TextField } from "./forms.tsx";

/** From src/web/UploadDialog.tsx: a modal on a dimmed overlay. */
export function Dialog({
  title,
  children,
  actions,
}: {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="overlay">
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-header">
          <h2>{title}</h2>
          <button type="button" aria-label="Close">
            ×
          </button>
        </div>
        {children}
        {actions ? <div className="dialog-actions">{actions}</div> : null}
      </div>
    </div>
  );
}

/** From src/web/UploadDialog.tsx. */
export function UploadDialog({ fileName, problem }: { fileName?: string; problem?: string }) {
  return (
    <Dialog
      title="Upload an artifact"
      actions={
        <>
          <button type="button">Cancel</button>
          <button type="submit" className="primary" disabled={!fileName}>
            Upload
          </button>
        </>
      }
    >
      <form>
        <div className="dropzone">
          <label htmlFor="upload-file">Drop a self-contained HTML file here, or choose one</label>
          <input id="upload-file" type="file" accept=".html,.htm,text/html" />
        </div>
        {fileName ? (
          <p className="chosen">
            Ready to upload <strong>{fileName}</strong>, 48.2 KiB.
          </p>
        ) : null}
        <TextField
          label="Title"
          id="upload-title"
          placeholder="Taken from the document when left empty"
        />
        <TextArea label="Description (optional)" id="upload-description" rows={2} />
        <Select
          label="Folder"
          id="upload-folder"
          options={[
            { value: "", label: "No folder" },
            { value: "reports", label: "Reports" },
            { value: "new", label: "New folder..." },
          ]}
        />
        {problem ? (
          <p className="problem" role="alert">
            {problem}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

export type PopoverOption = { name: string; hint?: string; selected?: boolean | "mixed" };

/**
 * From src/web/Organize.tsx, Share.tsx and Watch.tsx: a small dialog under a
 * header button, with a list of options. `kind` picks the share or watch layout.
 */
export function Popover({
  label,
  kind,
  search,
  options,
  children,
}: {
  label: string;
  kind?: "share" | "watch";
  search?: string;
  options: PopoverOption[];
  children?: ReactNode;
}) {
  return (
    <div
      className={kind ? `popover ${kind}` : "popover"}
      role="dialog"
      aria-label={label}
      style={{ position: "static" }}
    >
      {search ? (
        <form>
          <label htmlFor="popover-search">{label}</label>
          <input id="popover-search" type="search" placeholder={search} autoComplete="off" />
        </form>
      ) : null}
      <div className="popover-options">
        {options.map((option) => (
          <button
            type="button"
            key={option.name}
            className={kind ? `popover-option ${kind}-option` : "popover-option"}
            aria-pressed={option.selected ?? false}
          >
            {option.hint ? (
              <span className={`${kind ?? "share"}-option-text`}>
                <span>{option.name}</span>
                <span className="hint">{option.hint}</span>
              </span>
            ) : (
              <span className="popover-option-name">{option.name}</span>
            )}
            {option.selected === true ? <Icons.TickIcon /> : null}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}

/** From src/web/Share.tsx. */
export function SharePopover({ audience = "link" }: { audience?: "private" | "shared" | "link" }) {
  return (
    <Popover
      label="Share"
      kind="share"
      options={[
        { name: "Only me", hint: "Nobody else can see it.", selected: audience === "private" },
        {
          name: "Everyone signed in",
          hint: "Everyone who can sign in here can see it.",
          selected: audience === "shared",
        },
        {
          name: "Anyone with the link",
          hint: "Everyone signed in, and anyone you send the link to, without signing in.",
          selected: audience === "link",
        },
      ]}
    >
      {audience === "link" ? (
        <div className="share-link">
          <input
            type="text"
            readOnly
            aria-label="Public link"
            value="https://share.acme.example/s/k3v9q2"
          />
          <div className="share-link-actions">
            <button type="button">Copy link</button>
            <button type="button">Revoke link</button>
          </div>
          <p className="hint">Revoking stops this link working. A new link is a different one.</p>
        </div>
      ) : null}
    </Popover>
  );
}
