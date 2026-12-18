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
import {
  ApiError,
  createFolder,
  deleteArtifacts,
  deleteFolder,
  emptyTrash,
  type Folder,
  type FolderDeletion,
  fetchFolderDeletion,
  renameFolder,
  restoreFolder,
} from "./api.ts";
import { useModal } from "./modal.ts";
import type { Undo } from "./UndoBar.tsx";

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

function DeleteDialog({
  title,
  confirmLabel,
  failure,
  ready = true,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirmLabel: string;
  failure: string;
  /** False while what the dialog says is still loading. */
  ready?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
  children: ReactNode;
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
      await onConfirm();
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
        <div className="folder-dialog-body">
          {children}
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
              type="button"
              className="danger"
              disabled={busy || !ready}
              onClick={() => void confirm()}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function folderDeletedUndo(folder: Folder, deletion: FolderDeletion): Undo {
  return {
    message:
      deletion.artifactCount > 0
        ? `${folder.name} and ${plural(deletion.artifactCount, "artifact", "artifacts")} moved to the trash.`
        : `${folder.name} moved to the trash.`,
    undo: () => restoreFolder(folder.id),
  };
}

/** Counts what goes to the trash with the folder, as far as the reader can see it. */
export function DeleteFolderDialog({
  folder,
  onDeleted,
  onClose,
}: {
  folder: Folder;
  onDeleted: (deletion: FolderDeletion) => void;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<FolderDeletion | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    fetchFolderDeletion(folder.id).then(
      (loaded) => {
        if (current) setPreview(loaded);
      },
      (error) => {
        if (current)
          setRefusal(error instanceof ApiError ? error.message : "Could not load the folder.");
      },
    );
    return () => {
      current = false;
    };
  }, [folder.id]);

  const contents = preview
    ? [
        preview.folderCount > 0 ? plural(preview.folderCount, "subfolder", "subfolders") : null,
        preview.artifactCount > 0
          ? plural(preview.artifactCount, "artifact", "artifacts") +
            (preview.othersArtifactCount > 0
              ? `, ${preview.othersArtifactCount} of them by other people`
              : "")
          : null,
      ].filter((line): line is string => line !== null)
    : [];

  return (
    <DeleteDialog
      title={`Delete ${folder.name}`}
      confirmLabel="Delete folder"
      failure="Could not delete the folder."
      ready={preview !== null}
      onConfirm={async () => {
        await deleteFolder(folder.id);
        if (preview) onDeleted(preview);
      }}
      onClose={onClose}
    >
      {refusal ? (
        <p className="problem" role="alert">
          {refusal}
        </p>
      ) : !preview ? (
        <p>Counting what is in it…</p>
      ) : contents.length === 0 ? (
        <p>It is empty. It goes to the trash.</p>
      ) : (
        <>
          <p>It goes to the trash with everything in it:</p>
          <ul className="folder-dialog-list">
            {contents.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      )}
      <p className="hint">
        Anyone who could read them can restore them from the trash within 30 days.
        {preview && preview.othersArtifactCount > 0
          ? " The people who made them see the delete in their activity."
          : ""}
      </p>
    </DeleteDialog>
  );
}

export function DeleteArtifactsDialog({
  artifacts,
  onDeleted,
  onClose,
}: {
  artifacts: { id: string; title: string }[];
  onDeleted: () => void;
  onClose: () => void;
}) {
  const one = artifacts.length === 1 ? artifacts[0] : undefined;
  return (
    <DeleteDialog
      title={one ? `Delete ${one.title}` : `Delete ${artifacts.length} artifacts`}
      confirmLabel={one ? "Delete artifact" : `Delete ${artifacts.length} artifacts`}
      failure={one ? "Could not delete the artifact." : "Could not delete the artifacts."}
      onConfirm={async () => {
        await deleteArtifacts(artifacts.map((artifact) => artifact.id));
        onDeleted();
      }}
      onClose={onClose}
    >
      <p>
        {one
          ? "It goes to the trash, and its public link stops working."
          : "They go to the trash, and their public links stop working."}
      </p>
      <p className="hint">
        Anyone who could read {one ? "it" : "them"} can restore {one ? "it" : "them"} from the trash
        within 30 days.
      </p>
    </DeleteDialog>
  );
}

/** Empties the whole trash, including what the admin's own list does not show. */
export function EmptyTrashDialog({
  onEmptied,
  onClose,
}: {
  onEmptied: () => void;
  onClose: () => void;
}) {
  return (
    <DeleteDialog
      title="Empty the trash"
      confirmLabel="Delete for good"
      failure="Could not empty the trash."
      onConfirm={async () => {
        await emptyTrash();
        onEmptied();
      }}
      onClose={onClose}
    >
      <p>
        Everything in the trash is deleted for good, including items deleted by people whose work
        you cannot read. This cannot be undone.
      </p>
    </DeleteDialog>
  );
}
