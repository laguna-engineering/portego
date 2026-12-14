import { type MouseEvent, useId } from "react";
import { folderContents, type Subfolder } from "./folders.ts";
import { FolderIcon } from "./Icons.tsx";

/** Opens a folder link in place, unless the reader asked for a new tab or window. */
export function openInPlace(event: MouseEvent, open: () => void) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  open();
}

/** The open folder's subfolders, above its artifacts. */
export function Subfolders({
  items,
  href,
  onOpen,
}: {
  items: Subfolder[];
  href: (folderId: string) => string;
  onOpen: (folderId: string) => void;
}) {
  const headingId = useId();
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
              className="subfolder"
              href={href(item.folder.id)}
              onClick={(event) => openInPlace(event, () => onOpen(item.folder.id))}
            >
              <FolderIcon />
              <span className="subfolder-text">
                <span className="subfolder-name">{item.folder.name}</span>
                <span className="subfolder-contents">{folderContents(item)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
