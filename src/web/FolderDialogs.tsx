import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ApiError, createFolder, deleteFolder, type Folder, renameFolder } from "./api.ts";
import { useModal } from "./modal.ts";

function useStableClose(onClose: () => void): () => void {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // useModal reruns, and takes the focus back, whenever its callback changes.
  return useCallback(() => close.current(), []);
}

/** Outside the sidebar, whose styles would otherwise apply to the dialog. */
function Overlay({ children }: { children: ReactNode }) {
  return createPortal(<div className="overlay">{children}</div>, document.body);
}

function FolderNameDialog({
  title,
  initialName,
  submitLabel,
  failure,
  hint,
  onSubmit,
  onClose,
}: {
  title: string;
  initialName: string;
  submitLabel: string;
  /** Shown when the request fails without a message from the server. */
  failure: string;
  hint?: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const headingId = useId();
  const inputId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = useStableClose(onClose);

  useModal(dialog, close);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const trimmed = name.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed === "" || trimmed === initialName) return;
    setBusy(true);
    setProblem(null);
    try {
      await onSubmit(trimmed);
      close();
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : failure);
      setBusy(false);
    }
  }

  return (
    <Overlay>
      <div
        className="dialog folder-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        ref={dialog}
        tabIndex={-1}
      >
        <div className="dialog-header">
          <h2 id={headingId}>{title}</h2>
          <button type="button" onClick={close} aria-label="Close">
            ×
          </button>
        </div>
        <form onSubmit={(event) => void submit(event)}>
          <div>
            <label htmlFor={inputId}>Folder name</label>
            <input
              ref={input}
              id={inputId}
              value={name}
              autoComplete="off"
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {hint ? <p className="hint">{hint}</p> : null}
          {problem ? (
            <p className="problem" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="dialog-actions">
            <button type="button" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button
              type="submit"
              className="primary"
              disabled={busy || trimmed === "" || trimmed === initialName}
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </Overlay>
  );
}

/** Names must differ from the other folders in the same place, ignoring case. */
function placeHint(parent: Folder | null): string {
  return parent
    ? `No other folder in ${parent.name} can have the same name, in any letter case.`
    : "No other top-level folder can have the same name, in any letter case.";
}

export function RenameFolderDialog({
  folder,
  parent,
  onRenamed,
  onClose,
}: {
  folder: Folder;
  parent: Folder | null;
  onRenamed?: (folder: Folder) => void;
  onClose: () => void;
}) {
  return (
    <FolderNameDialog
      title="Rename folder"
      initialName={folder.name}
      submitLabel="Rename"
      failure="Could not rename the folder."
      hint={placeHint(parent)}
      onSubmit={async (name) => {
        const renamed = await renameFolder(folder.id, name);
        onRenamed?.(renamed);
      }}
      onClose={onClose}
    />
  );
}

export function NewFolderDialog({
  parent,
  onCreated,
  onClose,
}: {
  parent: Folder;
  onCreated: (folder: Folder) => void;
  onClose: () => void;
}) {
  return (
    <FolderNameDialog
      title={`New folder in ${parent.name}`}
      initialName=""
      submitLabel="Create"
      failure="Could not create the folder."
      hint={placeHint(parent)}
      onSubmit={async (name) => onCreated(await createFolder(name, parent.id))}
      onClose={onClose}
    />
  );
}

export function DeleteFolderDialog({
  folder,
  parent,
  onDeleted,
  onClose,
}: {
  folder: Folder;
  parent: Folder | null;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = useStableClose(onClose);

  useModal(dialog, close);

  async function confirm() {
    setBusy(true);
    setProblem(null);
    try {
      await deleteFolder(folder.id);
      onDeleted();
      close();
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Could not delete the folder.");
      setBusy(false);
    }
  }

  return (
    <Overlay>
      <div
        className="dialog folder-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        ref={dialog}
        tabIndex={-1}
      >
        <div className="dialog-header">
          <h2 id={headingId}>Delete {folder.name}</h2>
          <button type="button" onClick={close} aria-label="Close">
            ×
          </button>
        </div>
        <div className="folder-dialog-body">
          <p>
            {parent
              ? `Its subfolders and artifacts move to ${parent.name}.`
              : "Its subfolders move to the top level, and its artifacts to Home."}{" "}
            Nothing in it is deleted.
          </p>
          {problem ? (
            <p className="problem" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="dialog-actions">
            <button type="button" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="danger" disabled={busy} onClick={() => void confirm()}>
              Delete folder
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}
