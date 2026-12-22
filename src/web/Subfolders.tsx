import { type DragEvent, type MouseEvent, useId, useState } from "react";
import { ARTIFACT_DRAG_TYPE } from "./ArtifactCard.tsx";
import type { ArtifactStatus } from "./api.ts";
import { folderContents, type Subfolder } from "./folders.ts";
import { FolderIcon } from "./Icons.tsx";

/** Opens a folder link in place, unless the reader asked for a new tab or window. */
export function openInPlace(event: MouseEvent, open: () => void) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  open();
}

const carriesArtifacts = (event: DragEvent) =>
  event.dataTransfer.types.includes(ARTIFACT_DRAG_TYPE);

/** The open folder's subfolders, or Home's top-level folders, above the artifacts. */
export function Subfolders({
  items,
  status,
  href,
  onOpen,
  onDropArtifacts,
}: {
  items: Subfolder[];
  /** The gallery's status filter, which the artifact counts name. */
  status: ArtifactStatus | null;
  href: (folderId: string) => string;
  onOpen: (folderId: string) => void;
  /** Artifact cards dropped on a tile, to file in that folder. */
  onDropArtifacts: (folderId: string, artifactIds: string[]) => void;
}) {
  const headingId = useId();
  const [target, setTarget] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <section className="subfolders" aria-labelledby={headingId}>
      <h3 id={headingId} className="subfolders-heading">
        Folders
      </h3>
      <ul className="subfolders-list">
        {items.map((item) => (
          <li key={item.folder.id}>
            <a
              className={target === item.folder.id ? "subfolder drop-target" : "subfolder"}
              href={href(item.folder.id)}
              onClick={(event) => openInPlace(event, () => onOpen(item.folder.id))}
              onDragOver={(event) => {
                if (!carriesArtifacts(event)) return;
                event.preventDefault();
                // The card clears the selection only when the drop was a move.
                event.dataTransfer.dropEffect = "move";
                setTarget(item.folder.id);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                setTarget(null);
              }}
              onDrop={(event) => {
                if (!carriesArtifacts(event)) return;
                event.preventDefault();
                setTarget(null);
                const ids = event.dataTransfer
                  .getData(ARTIFACT_DRAG_TYPE)
                  .split(",")
                  .filter(Boolean);
                if (ids.length > 0) onDropArtifacts(item.folder.id, ids);
              }}
            >
              <FolderIcon />
              <span className="subfolder-text">
                <span className="subfolder-name">{item.folder.name}</span>
                <span className="subfolder-contents">{folderContents(item, status)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
