import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  fetchTrash,
  restoreArtifacts,
  restoreFolder,
  type TrashArtifact,
  type TrashFolder,
} from "./api.ts";
import { EmptyTrashDialog } from "./FolderDialogs.tsx";
import { formatRelativeTime } from "./format.ts";
import { FolderIcon, RestoreIcon, TextIcon } from "./Icons.tsx";
import { useLiveEvents } from "./live.ts";

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; folders: TrashFolder[]; artifacts: TrashArtifact[] };

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function folderMeta(folder: TrashFolder): string {
  const place = folder.parentName ? `Folder in ${folder.parentName}` : "Folder";
  const contents = [
    folder.folderCount > 0 ? plural(folder.folderCount, "subfolder", "subfolders") : null,
    folder.artifactCount > 0 ? plural(folder.artifactCount, "artifact", "artifacts") : null,
  ].filter(Boolean);
  return [place, contents.join(", ") || null].filter(Boolean).join(" · ");
}

function deleted(item: { trashedByName: string; trashedAt: string }): string {
  return `deleted by ${item.trashedByName} ${formatRelativeTime(item.trashedAt)}`;
}

/** The deleted folders and artifacts the reader could read, each with Restore. */
export function Trash({ admin = false }: { admin?: boolean }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [emptying, setEmptying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});

  const refresh = useCallback(async (quiet = false) => {
    try {
      setLoad({ status: "ready", ...(await fetchTrash()) });
    } catch (error) {
      if (quiet) return;
      setLoad({
        status: "error",
        message: error instanceof ApiError ? error.message : "Could not load the trash.",
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useLiveEvents((event) => {
    if (event.type === "folder.changed" || event.type === "artifact.changed") void refresh(true);
  });

  async function restore(key: string, action: () => Promise<void>) {
    setBusy(key);
    setProblems(({ [key]: _, ...rest }) => rest);
    try {
      await action();
      await refresh(true);
    } catch (error) {
      setProblems((current) => ({
        ...current,
        [key]: error instanceof ApiError ? error.message : "Could not restore it.",
      }));
    } finally {
      setBusy(null);
    }
  }

  const row = (
    key: string,
    icon: React.ReactNode,
    name: string,
    meta: string,
    action: () => Promise<void>,
  ) => (
    <li key={key} className="trash-item">
      <span className="trash-icon">{icon}</span>
      <div className="trash-text">
        <p className="trash-name">{name}</p>
        <p className="trash-meta">{meta}</p>
        {problems[key] ? (
          <p className="problem" role="alert">
            {problems[key]}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        className="icon-button"
        disabled={busy !== null}
        aria-label={`Restore ${name}`}
        onClick={() => void restore(key, action)}
      >
        <RestoreIcon />
        <span aria-hidden="true">Restore</span>
      </button>
    </li>
  );

  return (
    <section className="trash" aria-labelledby="trash-title">
      <div className="gallery-controls">
        <div className="folder-watch">
          <h2 id="trash-title" className="folder-watch-name">
            Trash
          </h2>
        </div>
        {admin ? (
          <button type="button" className="danger" onClick={() => setEmptying(true)}>
            Empty trash
          </button>
        ) : null}
      </div>
      <p className="hint">
        Deleted folders and artifacts stay here for 30 days, then they are deleted for good. Anyone
        who could read them can restore them.
      </p>
      {emptying ? (
        <EmptyTrashDialog onEmptied={() => void refresh()} onClose={() => setEmptying(false)} />
      ) : null}
      {load.status === "loading" ? <p className="hint">Loading the trash…</p> : null}
      {load.status === "error" ? (
        <p className="problem" role="alert">
          {load.message}
        </p>
      ) : null}
      {load.status === "ready" && load.folders.length + load.artifacts.length === 0 ? (
        <p className="empty">The trash is empty.</p>
      ) : null}
      {load.status === "ready" ? (
        <ul className="trash-list">
          {load.folders.map((folder) =>
            row(
              `folder:${folder.id}`,
              <FolderIcon />,
              folder.name,
              `${folderMeta(folder)} · ${deleted(folder)}`,
              () => restoreFolder(folder.id),
            ),
          )}
          {load.artifacts.map((artifact) =>
            row(
              `artifact:${artifact.id}`,
              <TextIcon />,
              artifact.title,
              `Artifact in ${artifact.folderName ?? "Home"} · ${deleted(artifact)}`,
              () => restoreArtifacts([artifact.id]),
            ),
          )}
        </ul>
      ) : null}
    </section>
  );
}
