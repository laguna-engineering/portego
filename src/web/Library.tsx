import {
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type PointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { ARTIFACT_DRAG_TYPE } from "./ArtifactCard.tsx";
import {
  ApiError,
  createFolder,
  type Folder,
  type FolderDeletion,
  fetchFolderTree,
  fetchTags,
  restoreFolder,
  setArtifactOrganization,
  setFolderParent,
  type Tag,
} from "./api.ts";
import { DeleteFolderDialog, NewFolderDialog, RenameFolderDialog } from "./FolderDialogs.tsx";
import { type FolderRow, folderAncestors, visibleFolderRows } from "./folders.ts";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FolderIcon,
  HomeIcon,
  MoreIcon,
  TrashIcon,
} from "./Icons.tsx";
import { useLiveEvents } from "./live.ts";
import { ROOT_FOLDER_ID } from "./router.ts";
import type { Undo } from "./UndoBar.tsx";

export type LibraryProps = {
  /** A folder id, `ROOT_FOLDER_ID`, or `null` for all artifacts. */
  folderId: string | null;
  tagIds: string[];
  onFilter: (filters: { folderId?: string | null; tagIds?: string[] }) => void;
  /** A guest creates folders only inside a team's folder. */
  guest?: boolean;
  /** The trash is open in the gallery's place, so no folder is. */
  trashOpen?: boolean;
  onOpenTrash?: () => void;
  /** A folder went to the trash. */
  onDeleted?: (undo: Undo) => void;
};

/** Tags shown before "More…". Selected tags are always shown. */
const VISIBLE_TAGS = 8;

const OPEN_KEY = "portego.library-open";
const EXPANDED_KEY = "portego.library-expanded";
const WIDTH_KEY = "portego.library-width";

/** Pixels. The minimum and the default repeat the values of `.library` in app.css. */
const MIN_WIDTH = 200;
const MAX_WIDTH = 640;
const DEFAULT_WIDTH = 288;
const WIDTH_KEY_STEP = 16;

/** How long a dragged artifact rests on a collapsed folder before the folder opens. */
const SPRING_OPEN_MS = 700;

/** The share of a row's height, at its top and bottom, that marks the gap next to it. */
const GAP_EDGE = 0.25;

/** Rows are indented by this much per level. */
const INDENT_REM = 1.1;

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeOpen(open: boolean) {
  try {
    window.localStorage.setItem(OPEN_KEY, String(open));
  } catch {
    // Storage can be blocked. The panel still works for this visit.
  }
}

function readExpanded(): Set<string> {
  try {
    const ids: unknown = JSON.parse(window.localStorage.getItem(EXPANDED_KEY) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function writeExpanded(ids: Set<string>) {
  try {
    window.localStorage.setItem(EXPANDED_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage can be blocked. The tree still works for this visit.
  }
}

function clampWidth(width: number): number {
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth / 2));
  return Math.round(Math.min(max, Math.max(MIN_WIDTH, width)));
}

/** The width the reader chose, or `null` for the default. */
function readWidth(): number | null {
  try {
    const width = Number.parseFloat(window.localStorage.getItem(WIDTH_KEY) ?? "");
    return Number.isFinite(width) ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)) : null;
  } catch {
    return null;
  }
}

function writeWidth(width: number | null) {
  try {
    if (width === null) window.localStorage.removeItem(WIDTH_KEY);
    else window.localStorage.setItem(WIDTH_KEY, String(width));
  } catch {
    // Storage can be blocked. The width still holds for this visit.
  }
}

export const FOLDER_DRAG_TYPE = "application/x-portego-folder";

/**
 * Where a dragged artifact or folder would land, with `null` for the root. `line` marks
 * the gap between two rows: dropping there files the artifact in the folder
 * that holds those rows.
 */
type DropTarget = {
  folderId: string | null;
  line?: { rowId: string; edge: "before" | "after"; depth: number };
};

function carriesItem(event: DragEvent) {
  const { types } = event.dataTransfer;
  return types.includes(ARTIFACT_DRAG_TYPE) || types.includes(FOLDER_DRAG_TYPE);
}

/** Creates a folder inside `parent`, or at the top level when there is none. */
function NewFolder({
  parent,
  onCreated,
}: {
  parent: Folder | null;
  onCreated: (folder: Folder) => void;
}) {
  const inputId = useId();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (editing) input.current?.focus();
    else if (started.current) opener.current?.focus();
  }, [editing]);

  function start() {
    started.current = true;
    setName("");
    setProblem(null);
    setEditing(true);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() === "") return;
    setBusy(true);
    setProblem(null);
    try {
      onCreated(await createFolder(name.trim(), parent?.id));
      setEditing(false);
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Could not create the folder.");
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <button ref={opener} type="button" className="library-new" onClick={start}>
        New folder
      </button>
    );
  }

  return (
    <form className="library-new-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor={inputId}>
        {parent ? `New folder in ${parent.name}` : "New top-level folder"}
      </label>
      <input
        ref={input}
        id={inputId}
        value={name}
        placeholder="Folder name"
        autoComplete="off"
        disabled={busy}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setEditing(false);
        }}
      />
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="library-new-actions">
        <button type="submit" className="primary" disabled={busy || name.trim() === ""}>
          Create
        </button>
        <button type="button" disabled={busy} onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The panel's right edge. Dragging it or pressing the arrow keys changes the width. */
function ResizeHandle({
  panelId,
  width,
  onResize,
  onResizing,
}: {
  panelId: string;
  width: number | null;
  onResize: (width: number | null) => void;
  onResizing: (resizing: boolean) => void;
}) {
  const drag = useRef<{ pointerId: number; x: number; from: number; to: number | null } | null>(
    null,
  );

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const panel = event.currentTarget.parentElement;
    if (event.button !== 0 || !panel) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      from: panel.getBoundingClientRect().width,
      to: null,
    };
    onResizing(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId || event.clientX === current.x) return;
    current.to = clampWidth(current.from + event.clientX - current.x);
    onResize(current.to);
  }

  function endDrag() {
    if (!drag.current) return;
    if (drag.current.to !== null) writeWidth(drag.current.to);
    drag.current = null;
    onResizing(false);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const current = clampWidth(width ?? DEFAULT_WIDTH);
    const targets: Record<string, number> = {
      ArrowLeft: current - WIDTH_KEY_STEP,
      ArrowRight: current + WIDTH_KEY_STEP,
      Home: MIN_WIDTH,
      End: MAX_WIDTH,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = clampWidth(target);
    onResize(next);
    writeWidth(next);
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: an hr cannot be operated, and this separator is a control.
    <div
      className="library-resize"
      role="separator"
      aria-label="Resize folders"
      aria-orientation="vertical"
      aria-controls={panelId}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={width ?? DEFAULT_WIDTH}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        onResize(null);
        writeWidth(null);
      }}
    />
  );
}

type FolderAction = "rename" | "new" | "top" | "delete";

/** The menu's width, 15rem in app.css, and a height that holds all four actions. */
const MENU_WIDTH_PX = 240;
const MENU_HEIGHT_PX = 200;

/**
 * A folder's actions. It is placed with fixed coordinates, because the sidebar
 * clips anything that overflows it.
 */
function FolderMenu({
  folder,
  anchor,
  onChoose,
  onClose,
}: {
  folder: Folder;
  anchor: DOMRect;
  onChoose: (action: FolderAction) => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <button
        type="button"
        className="popover-backdrop"
        aria-hidden="true"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        ref={panel}
        className="popover folder-menu"
        role="dialog"
        aria-label={`Actions for ${folder.name}`}
        style={{
          left: Math.max(8, Math.min(anchor.left, window.innerWidth - MENU_WIDTH_PX - 8)),
          // Opens upwards when there is no room for it below the button.
          ...(anchor.bottom + MENU_HEIGHT_PX > window.innerHeight
            ? { bottom: window.innerHeight - anchor.top + 4 }
            : { top: anchor.bottom + 4 }),
        }}
      >
        <div className="popover-options">
          <button type="button" className="popover-option" onClick={() => onChoose("rename")}>
            Rename
          </button>
          <button type="button" className="popover-option" onClick={() => onChoose("new")}>
            <span className="popover-option-name">New folder in {folder.name}</span>
          </button>
          {folder.parentId ? (
            <button type="button" className="popover-option" onClick={() => onChoose("top")}>
              Move to the top level
            </button>
          ) : null}
        </div>
        <div className="folder-menu-danger">
          <button type="button" className="popover-option" onClick={() => onChoose("delete")}>
            Delete folder
          </button>
        </div>
      </div>
    </>
  );
}

type Load =
  | { status: "loading" }
  | { status: "ready"; folders: Folder[]; rootArtifactCount: number; tags: Tag[] }
  | { status: "error"; message: string };

export function Library({
  folderId: filterFolderId,
  tagIds,
  onFilter,
  guest = false,
  trashOpen = false,
  onOpenTrash,
  onDeleted,
}: LibraryProps) {
  // Undefined matches no row, so nothing but the trash shows as open.
  const folderId = trashOpen ? undefined : filterFolderId;
  const panelId = useId();
  const [open, setOpen] = useState(readOpen);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [allTags, setAllTags] = useState(false);
  const [width, setWidth] = useState(readWidth);
  const [resizing, setResizing] = useState(false);
  const [expanded, setExpanded] = useState(readExpanded);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  // The list's own dragover handler runs in the same event as a row's, before
  // the state above re-renders, so it reads the target from here.
  const dropRef = useRef<DropTarget | null>(null);
  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);
  const [moveProblem, setMoveProblem] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ folder: Folder; anchor: DOMRect } | null>(null);
  const [dialog, setDialog] = useState<{
    action: Exclude<FolderAction, "top">;
    folder: Folder;
  } | null>(null);
  const menuOpener = useRef<HTMLButtonElement | null>(null);
  // The deleted folder's row, and its actions button with it, leave the list,
  // so the focus goes to the folder that takes its contents.
  const [focusAfterDelete, setFocusAfterDelete] = useState<string | null>(null);
  const folderList = useRef<HTMLUListElement>(null);
  const spring = useRef<{ folderId: string; timer: number } | null>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  const showButton = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);

  const refresh = useCallback(async (quiet = false) => {
    try {
      const [tree, tags] = await Promise.all([fetchFolderTree(), fetchTags()]);
      setLoad({ status: "ready", ...tree, tags });
    } catch (error) {
      // A failed background refresh keeps the tree that is already shown.
      if (quiet) return;
      setLoad({
        status: "error",
        message: error instanceof ApiError ? error.message : "Could not load folders and tags.",
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useLiveEvents((event) => {
    // Comments and entries change no name or count shown here.
    if (event.type === "comment.changed" || event.type === "entry.changed") return;
    void refresh(true);
  });

  const expand = useCallback((ids: string[], open: boolean) => {
    setExpanded((current) => {
      if (ids.every((id) => current.has(id) === open)) return current;
      const next = new Set(current);
      for (const id of ids) {
        if (open) next.add(id);
        else next.delete(id);
      }
      writeExpanded(next);
      return next;
    });
  }, []);

  const folders = load.status === "ready" ? load.folders : null;

  // A newly selected folder is shown, even when it was picked elsewhere. A
  // background refresh does not reopen a parent the reader has collapsed.
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (!folderId || !folders || revealed.current === folderId) return;
    revealed.current = folderId;
    expand(folderAncestors(folderId, folders), true);
  }, [folderId, folders, expand]);

  const stopSpring = useCallback(() => {
    if (spring.current) window.clearTimeout(spring.current.timer);
    spring.current = null;
  }, []);

  useEffect(() => stopSpring, [stopSpring]);

  // The button that was clicked is hidden, so focus moves to the one that replaced it.
  useEffect(() => {
    if (!toggled.current) return;
    (open ? hideButton : showButton).current?.focus();
  }, [open]);

  function toggle() {
    toggled.current = true;
    setOpen(!open);
    writeOpen(!open);
  }

  function toggleTag(id: string) {
    onFilter({
      tagIds: tagIds.includes(id) ? tagIds.filter((other) => other !== id) : [...tagIds, id],
    });
  }

  /** A dragged folder cannot go into itself or into one of its descendants. */
  function accepts(targetId: string | null): boolean {
    if (!draggedFolderId || targetId === null) return true;
    return (
      targetId !== draggedFolderId &&
      !folderAncestors(targetId, folders ?? []).includes(draggedFolderId)
    );
  }

  /** Shows where the item would land, and opens a collapsed folder held under it. */
  function aim(target: DropTarget, springFolderId?: string) {
    if (!accepts(target.folderId)) {
      endDrag();
      return;
    }
    dropRef.current = target;
    setDrop((current) => (JSON.stringify(current) === JSON.stringify(target) ? current : target));
    if (spring.current?.folderId === springFolderId) return;
    stopSpring();
    if (!springFolderId) return;
    spring.current = {
      folderId: springFolderId,
      timer: window.setTimeout(() => {
        spring.current = null;
        expand([springFolderId], true);
      }, SPRING_OPEN_MS),
    };
  }

  function aimAtRow(event: DragEvent<HTMLLIElement>, { folder, depth, hasChildren }: FolderRow) {
    if (!carriesItem(event)) return;
    const box = event.currentTarget.getBoundingClientRect();
    const y = box.height > 0 ? (event.clientY - box.top) / box.height : 0.5;
    const open = hasChildren && expanded.has(folder.id);
    if (y < GAP_EDGE) {
      aim({ folderId: folder.parentId, line: { rowId: folder.id, edge: "before", depth } });
    } else if (y > 1 - GAP_EDGE) {
      // Below an open folder, the gap is the top of its children.
      aim(
        open
          ? { folderId: folder.id, line: { rowId: folder.id, edge: "after", depth: depth + 1 } }
          : { folderId: folder.parentId, line: { rowId: folder.id, edge: "after", depth } },
      );
    } else {
      aim({ folderId: folder.id }, hasChildren && !open ? folder.id : undefined);
    }
  }

  function endDrag() {
    stopSpring();
    dropRef.current = null;
    setDrop(null);
  }

  async function moveArtifacts(artifactIds: string[], folderId: string | null) {
    setMoveProblem(null);
    const results = await Promise.allSettled(
      artifactIds.map((id) => setArtifactOrganization(id, { folderId })),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) {
      setMoveProblem(
        failure.reason instanceof ApiError
          ? failure.reason.message
          : artifactIds.length === 1
            ? "Could not move the artifact."
            : "Could not move every artifact.",
      );
    }
    if (results.some((result) => result.status === "fulfilled")) await refresh(true);
  }

  async function moveFolder(id: string, parentId: string | null) {
    if (folders?.find((folder) => folder.id === id)?.parentId === parentId) return;
    setMoveProblem(null);
    try {
      await setFolderParent(id, parentId);
      if (parentId) expand([parentId], true);
      await refresh(true);
    } catch (error) {
      setMoveProblem(error instanceof ApiError ? error.message : "Could not move the folder.");
    }
  }

  function chooseAction(action: FolderAction) {
    if (!menu) return;
    const { folder } = menu;
    setMenu(null);
    // The dialog gives the focus back to whatever had it when it opened.
    menuOpener.current?.focus();
    if (action === "top") void moveFolder(folder.id, null);
    else setDialog({ action, folder });
  }

  const closeMenu = useCallback(() => {
    setMenu(null);
    menuOpener.current?.focus();
  }, []);

  const closeDialog = useCallback(() => setDialog(null), []);

  // Runs after the dialog has unmounted and given the focus back to its opener.
  useEffect(() => {
    if (!focusAfterDelete || dialog) return;
    setFocusAfterDelete(null);
    folderList.current
      ?.querySelector<HTMLButtonElement>(`[data-folder-id="${focusAfterDelete}"]`)
      ?.focus();
  }, [focusAfterDelete, dialog]);

  /** The class for a folder button, by how the current drop relates to it. */
  function dropClass(id: string | null): string {
    if (!drop || drop.folderId !== id) return "library-folder";
    return drop.line ? "library-folder drop-parent" : "library-folder drop-target";
  }

  const tags = load.status === "ready" ? load.tags : [];
  const shownTags = allTags
    ? tags
    : tags.filter((tag, index) => index < VISIBLE_TAGS || tagIds.includes(tag.id));

  return (
    <nav
      aria-label="Folders and tags"
      className={`library${open ? "" : " collapsed"}${resizing ? " resizing" : ""}`}
      style={width === null ? undefined : ({ "--library-width": `${width}px` } as CSSProperties)}
    >
      <div className="library-panel" id={panelId} inert={!open}>
        <div className="library-panel-content">
          <div className="library-heading">
            <h2>Folders</h2>
            <button
              ref={hideButton}
              type="button"
              className="icon-button icon-only"
              aria-expanded={true}
              aria-controls={panelId}
              onClick={toggle}
            >
              <FolderIcon size={14} />
              <ChevronLeftIcon />
              <span>Hide folders</span>
            </button>
          </div>

          {load.status === "loading" ? <p className="hint">Loading...</p> : null}

          {load.status === "error" ? (
            <div className="library-problem">
              <p role="alert">{load.message}</p>
              <button type="button" onClick={() => void refresh()}>
                Try again
              </button>
            </div>
          ) : null}

          {load.status === "ready" ? (
            <>
              <button
                type="button"
                className="library-all"
                aria-pressed={folderId === null}
                onClick={() => onFilter({ folderId: null })}
              >
                All artifacts
              </button>

              <ul
                ref={folderList}
                className="library-folders"
                onDragOver={(event) => {
                  // The narrow gaps between rows keep the last target instead
                  // of refusing the drop.
                  if (!carriesItem(event) || !dropRef.current) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) endDrag();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const target = dropRef.current;
                  endDrag();
                  if (!target) return;
                  const artifactIds = event.dataTransfer.getData(ARTIFACT_DRAG_TYPE);
                  const movedFolderId = event.dataTransfer.getData(FOLDER_DRAG_TYPE);
                  if (artifactIds) void moveArtifacts(artifactIds.split(","), target.folderId);
                  else if (movedFolderId) void moveFolder(movedFolderId, target.folderId);
                }}
              >
                <li
                  onDragOver={(event) => {
                    if (carriesItem(event)) aim({ folderId: null });
                  }}
                >
                  <button
                    type="button"
                    className={dropClass(null)}
                    aria-pressed={folderId === ROOT_FOLDER_ID}
                    data-folder-id={ROOT_FOLDER_ID}
                    onClick={() => onFilter({ folderId: ROOT_FOLDER_ID })}
                  >
                    <HomeIcon size={13} />
                    <span className="library-folder-name">Home</span>
                    <span className="library-count">{load.rootArtifactCount}</span>
                  </button>
                </li>
                {visibleFolderRows(load.folders, expanded).map((row) => {
                  const { folder, depth, hasChildren } = row;
                  const open = expanded.has(folder.id);
                  const line = drop?.line?.rowId === folder.id ? drop.line : null;
                  return (
                    <li
                      key={folder.id}
                      className={
                        [
                          line ? `drop-${line.edge}` : "",
                          folder.id === draggedFolderId ? "dragging" : "",
                        ]
                          .filter(Boolean)
                          .join(" ") || undefined
                      }
                      style={{
                        // Top-level folders sit one level under the root.
                        paddingInlineStart: `${(depth + 1) * INDENT_REM}rem`,
                        ...(line ? { "--drop-indent": `${(line.depth + 1) * INDENT_REM}rem` } : {}),
                      }}
                      onDragOver={(event) => aimAtRow(event, row)}
                    >
                      {hasChildren ? (
                        <button
                          type="button"
                          className="library-disclosure"
                          aria-expanded={open}
                          aria-label={`Subfolders of ${folder.name}`}
                          onClick={() => expand([folder.id], !open)}
                        >
                          <ChevronRightIcon />
                        </button>
                      ) : (
                        <span className="library-disclosure" aria-hidden="true" />
                      )}
                      <button
                        type="button"
                        className={dropClass(folder.id)}
                        aria-pressed={folderId === folder.id}
                        data-folder-id={folder.id}
                        onClick={() => onFilter({ folderId: folder.id })}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData(FOLDER_DRAG_TYPE, folder.id);
                          event.dataTransfer.effectAllowed = "move";
                          setDraggedFolderId(folder.id);
                        }}
                        onDragEnd={() => {
                          setDraggedFolderId(null);
                          endDrag();
                        }}
                      >
                        <FolderIcon size={13} />
                        <span className="library-folder-name">{folder.name}</span>
                        <span className="library-count">{folder.artifactCount}</span>
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-only library-folder-actions"
                        aria-label={`Actions for ${folder.name}`}
                        aria-haspopup="dialog"
                        aria-expanded={menu?.folder.id === folder.id}
                        onClick={(event) => {
                          menuOpener.current = event.currentTarget;
                          setMenu(
                            menu?.folder.id === folder.id
                              ? null
                              : { folder, anchor: event.currentTarget.getBoundingClientRect() },
                          );
                        }}
                      >
                        <MoreIcon />
                        <span aria-hidden="true">Folder actions</span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {onOpenTrash ? (
                <ul className="library-folders library-trash">
                  <li>
                    <button
                      type="button"
                      className="library-folder"
                      aria-pressed={trashOpen}
                      onClick={onOpenTrash}
                    >
                      <TrashIcon size={13} />
                      <span className="library-folder-name">Trash</span>
                    </button>
                  </li>
                </ul>
              ) : null}

              {moveProblem ? (
                <p className="problem" role="alert">
                  {moveProblem}
                </p>
              ) : null}

              {guest && !load.folders.some((folder) => folder.id === folderId) ? null : (
                <NewFolder
                  parent={load.folders.find((folder) => folder.id === folderId) ?? null}
                  onCreated={(folder) => {
                    if (folder.parentId) expand([folder.parentId], true);
                    void refresh(true);
                  }}
                />
              )}

              {tags.length > 0 ? (
                <>
                  <h2>Tags</h2>
                  <div className="library-tags">
                    {shownTags.map((tag) => (
                      <button
                        key={tag.id}
                        type="button"
                        className={tagIds.includes(tag.id) ? "chip selected" : "chip"}
                        aria-pressed={tagIds.includes(tag.id)}
                        onClick={() => toggleTag(tag.id)}
                      >
                        {tag.name}
                      </button>
                    ))}
                    {tags.length > VISIBLE_TAGS ? (
                      <button type="button" className="chip" onClick={() => setAllTags(!allTags)}>
                        {allTags ? "Fewer" : "More…"}
                      </button>
                    ) : null}
                  </div>
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {open ? (
        <ResizeHandle
          panelId={panelId}
          width={width}
          onResize={setWidth}
          onResizing={setResizing}
        />
      ) : null}

      {menu ? (
        <FolderMenu
          folder={menu.folder}
          anchor={menu.anchor}
          onChoose={chooseAction}
          onClose={closeMenu}
        />
      ) : null}

      {dialog ? (
        <FolderActionDialog
          action={dialog.action}
          folder={dialog.folder}
          folders={folders ?? []}
          onDone={(created) => {
            if (created?.parentId) expand([created.parentId], true);
            void refresh(true);
          }}
          onDeleted={(deletion) => {
            const deleted = dialog.folder;
            const parentId = deleted.parentId ?? ROOT_FOLDER_ID;
            setFocusAfterDelete(parentId);
            // The open folder went with it when it is the deleted one or under it.
            if (
              folderId &&
              (folderId === deleted.id ||
                folderAncestors(folderId, folders ?? []).includes(deleted.id))
            )
              onFilter({ folderId: parentId });
            void refresh(true);
            onDeleted?.({
              message:
                deletion.artifactCount > 0
                  ? `${deleted.name} and ${deletion.artifactCount} ${deletion.artifactCount === 1 ? "artifact" : "artifacts"} moved to the trash.`
                  : `${deleted.name} moved to the trash.`,
              undo: () => restoreFolder(deleted.id),
            });
          }}
          onClose={closeDialog}
        />
      ) : null}

      <div className="library-rail" inert={open}>
        <button
          ref={showButton}
          type="button"
          className="icon-button icon-only"
          aria-expanded={false}
          aria-controls={panelId}
          onClick={toggle}
        >
          <FolderIcon size={14} />
          <ChevronRightIcon />
          <span>Show folders</span>
        </button>
      </div>
    </nav>
  );
}

function FolderActionDialog({
  action,
  folder,
  folders,
  onDone,
  onDeleted,
  onClose,
}: {
  action: Exclude<FolderAction, "top">;
  folder: Folder;
  folders: Folder[];
  onDone: (created?: Folder) => void;
  onDeleted: (deletion: FolderDeletion) => void;
  onClose: () => void;
}) {
  const parent = folders.find((other) => other.id === folder.parentId) ?? null;
  if (action === "rename") {
    return (
      <RenameFolderDialog
        folder={folder}
        parent={parent}
        onRenamed={() => onDone()}
        onClose={onClose}
      />
    );
  }
  if (action === "new") {
    return <NewFolderDialog parent={folder} onCreated={onDone} onClose={onClose} />;
  }
  return <DeleteFolderDialog folder={folder} onDeleted={onDeleted} onClose={onClose} />;
}
