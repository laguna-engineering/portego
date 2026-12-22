import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArtifactCard } from "./ArtifactCard.tsx";
import {
  ApiError,
  type Artifact,
  type Folder,
  fetchArtifacts,
  fetchListedFolderTree,
  restoreArtifacts,
  type StatusCounts,
  setArtifactOrganization,
  setArtifactStatus,
} from "./api.ts";
import { DeleteArtifactsDialog, folderDeletedUndo } from "./FolderDialogs.tsx";
import { subfolders } from "./folders.ts";
import { CheckIcon, CloseIcon, FolderIcon, ReopenIcon, TagIcon, TrashIcon } from "./Icons.tsx";
import { useLiveEvents } from "./live.ts";
import { FolderPicker, TagPicker } from "./Organize.tsx";
import {
  GALLERY_SORTS,
  type GalleryFilters,
  type GallerySort,
  galleryPath,
  ROOT_FOLDER_ID,
} from "./router.ts";
import { Subfolders } from "./Subfolders.tsx";
import type { Undo } from "./UndoBar.tsx";
import { FolderWatch } from "./Watch.tsx";

export type GalleryProps = {
  filters: GalleryFilters;
  /** Search is replaced in history; a filter click is a step worth going back to. */
  onFilter: (filters: Partial<GalleryFilters>, options?: { replace?: boolean }) => void;
  onOpen: (id: string) => void;
  onUpload: () => void;
  /** Selected artifacts went to the trash. */
  onDeleted?: (undo: Undo) => void;
};

const SORT_LABELS: Record<GallerySort, string> = {
  "updated-desc": "Last updated, newest first",
  "updated-asc": "Last updated, oldest first",
  "created-desc": "Created, newest first",
  "created-asc": "Created, oldest first",
  "title-asc": "Title, A to Z",
  "title-desc": "Title, Z to A",
};

type Load = { status: "loading" } | { status: "ready" } | { status: "error"; message: string };

export type ChangeMark = "new" | "version";

// Outside the component so the marks survive opening an artifact and coming
// back. A page load clears them.
const changeMarks = new Map<string, ChangeMark>();

export function clearChangeMarks() {
  changeMarks.clear();
}

/**
 * Marks the artifacts that were announced as created, or whose current version
 * differs from the one last shown, and records what is shown now.
 */
function noteChanges(loaded: Artifact[], shown: Map<string, string>, created: Set<string>) {
  for (const item of loaded) {
    const shownVersion = shown.get(item.id);
    if (created.delete(item.id)) changeMarks.set(item.id, "new");
    else if (
      shownVersion !== undefined &&
      shownVersion !== item.currentVersionId &&
      changeMarks.get(item.id) !== "new"
    ) {
      changeMarks.set(item.id, "version");
    }
    shown.set(item.id, item.currentVersionId);
  }
}

/** The server caps pages at this size. */
const MAX_PAGE_SIZE = 100;
const MIN_PAGE_SIZE = 12;
/** From `.cards` in app.css. */
const CARD_MIN_WIDTH_REM = 17;
const CARD_GAP_REM = 0.85;
/** The shortest card plus the gap, so a page never ends inside the area that loads the next one. */
const ROW_HEIGHT_REM = 6.75;
/** How far below the screen the next page starts loading. */
const LOAD_AHEAD_PX = 300;

/** Enough cards to fill the screen in whole rows. */
function pageSize(gallery: HTMLElement | null): number {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const width = gallery?.clientWidth ?? window.innerWidth;
  const columns = Math.max(
    1,
    Math.floor((width + CARD_GAP_REM * rem) / ((CARD_MIN_WIDTH_REM + CARD_GAP_REM) * rem)),
  );
  const rows = Math.ceil((window.innerHeight + LOAD_AHEAD_PX) / (ROW_HEIGHT_REM * rem));
  const size = Math.min(columns * rows, Math.floor(MAX_PAGE_SIZE / columns) * columns);
  return Math.max(size, MIN_PAGE_SIZE);
}

export function Gallery({ filters, onFilter, onOpen, onUpload, onDeleted }: GalleryProps) {
  const { query, status, archived, sort, folderId } = filters;
  // The route builds a new array on every navigation. Ids have no commas, so
  // the joined string is a stable dependency.
  const tagKey = filters.tagIds.join(",");
  const atRoot = folderId === ROOT_FOLDER_ID && tagKey === "";
  const filtered = folderId !== null || tagKey !== "";
  const watchedFolderId = folderId !== null && folderId !== ROOT_FOLDER_ID ? folderId : null;
  // Home lists the top-level folders, an open folder its subfolders.
  const showsFolders = atRoot || watchedFolderId !== null;
  const sortId = useId();
  const [items, setItems] = useState<Artifact[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreProblem, setMoreProblem] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [stale, setStale] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [organizing, setOrganizing] = useState<"folder" | "tags" | null>(null);
  const [changingStatus, setChangingStatus] = useState(false);
  const [statusProblem, setStatusProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [marks, setMarks] = useState<ReadonlyMap<string, ChangeMark>>(() => new Map(changeMarks));
  const moved = useRef(false);
  const request = useRef(0);
  const shownVersions = useRef(new Map<string, string>());
  const created = useRef(new Set<string>());
  const section = useRef<HTMLElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [rootCounts, setRootCounts] = useState<StatusCounts | null>(null);
  const [dropProblem, setDropProblem] = useState<string | null>(null);

  const folderRequest = useRef(0);
  const loadFolders = useCallback(() => {
    if (!showsFolders) return;
    // The counts depend on the archived filter, so an answer for an older one is dropped.
    const attempt = ++folderRequest.current;
    fetchListedFolderTree(archived).then(
      (tree) => {
        if (attempt !== folderRequest.current) return;
        setFolders(tree.folders);
        setRootCounts(tree.rootListedByStatus ?? null);
      },
      () => {
        // The header and subfolders stay as they were. The next folder change tries again.
      },
    );
  }, [showsFolders, archived]);

  useEffect(loadFolders, [loadFolders]);

  const loadFirstPage = useCallback(
    async (quiet = false) => {
      const attempt = ++request.current;
      if (!quiet) {
        setLoad({ status: "loading" });
        // A selection belongs to the view it was made in.
        setSelectedIds([]);
        // Changes are spotted against what this view showed, so a new view starts over.
        shownVersions.current.clear();
        created.current.clear();
      }
      try {
        const page = await fetchArtifacts({
          query,
          status,
          archived,
          sort,
          folderId,
          tagIds: tagKey === "" ? [] : tagKey.split(","),
          limit: pageSize(section.current),
        });
        // A slower earlier request must not overwrite a later one.
        if (attempt !== request.current) return;
        noteChanges(page.items, shownVersions.current, created.current);
        setMarks(new Map(changeMarks));
        setItems(page.items);
        setSelectedIds((current) =>
          current.filter((id) => page.items.some((item) => item.id === id)),
        );
        setCursor(page.nextCursor);
        setExpanded(false);
        setStale(false);
        setLoad({ status: "ready" });
      } catch (error) {
        if (attempt !== request.current) return;
        // A reload nobody asked for keeps what is on the page. Replacing a
        // working gallery with an error message because a background refresh
        // failed would take away more than it reports.
        if (quiet) return;
        setLoad({
          status: "error",
          message: error instanceof ApiError ? error.message : "Could not load artifacts.",
        });
      }
    },
    [query, status, archived, sort, folderId, tagKey],
  );

  useLiveEvents((event) => {
    // An entry changes nothing a card shows, and a comment changes only its own card.
    if (event.type === "entry.changed") return;
    // The same events that refresh the sidebar, so the tiles and the header stay current.
    if (event.type !== "comment.changed") loadFolders();
    if (event.type === "comment.changed" && !items.some((item) => item.id === event.artifactId)) {
      return;
    }
    if (event.type === "artifact.created") created.current.add(event.id);
    // A gallery showing more than its first page is a place the reader walked
    // to. Rebuilding it underneath them would lose that, so it asks first.
    if (expanded) {
      setStale(true);
      return;
    }
    void loadFirstPage(true);
  });

  useEffect(() => {
    // A search runs while the term is still being typed, so the request waits
    // for a pause. Showing the whole gallery does not have to wait.
    const delay = query.trim() === "" ? 0 : 250;
    const timer = window.setTimeout(() => void loadFirstPage(), delay);
    return () => window.clearTimeout(timer);
  }, [loadFirstPage, query]);

  const selected = selectedIds.flatMap((id) => items.find((item) => item.id === id) ?? []);
  const selecting = selected.length > 0;
  const selectable = items.filter((item) => !item.reviewOnly);
  const allSelected = selected.length === selectable.length;
  const allSolved = selected.every((artifact) => artifact.status === "solved");

  useEffect(() => {
    if (selecting) return;
    setOrganizing(null);
    setDeleting(false);
    setStatusProblem(null);
  }, [selecting]);

  useEffect(() => {
    if (!selecting || organizing || deleting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedIds([]);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [selecting, organizing, deleting]);

  function toggleSelected(id: string) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );
  }

  function replaceItem(changed: Artifact) {
    setItems((current) => current.map((item) => (item.id === changed.id ? changed : item)));
  }

  async function toggleSolved() {
    const next = allSolved ? "open" : "solved";
    setChangingStatus(true);
    setStatusProblem(null);
    try {
      await Promise.all(
        selected
          .filter((artifact) => artifact.status !== next)
          .map(async (artifact) => replaceItem(await setArtifactStatus(artifact.id, next))),
      );
    } catch (error) {
      setStatusProblem(
        error instanceof ApiError ? error.message : "That change did not go through.",
      );
    } finally {
      setChangingStatus(false);
    }
  }

  const closeDeleting = useCallback(() => setDeleting(false), []);

  function deleted() {
    const ids = selected.map((artifact) => artifact.id);
    setItems((current) => current.filter((item) => !ids.includes(item.id)));
    setSelectedIds([]);
    onDeleted?.({
      message:
        ids.length === 1
          ? `${selected[0]?.title} moved to the trash.`
          : `${ids.length} artifacts moved to the trash.`,
      undo: () => restoreArtifacts(ids),
    });
  }

  function closeOrganizing() {
    setOrganizing(null);
    if (moved.current) setSelectedIds([]);
    moved.current = false;
  }

  async function loadMore() {
    if (!cursor) return;
    const attempt = request.current;
    setLoadingMore(true);
    setMoreProblem(null);
    try {
      const page = await fetchArtifacts({
        query,
        status,
        archived,
        sort,
        folderId,
        tagIds: filters.tagIds,
        cursor,
        limit: pageSize(section.current),
      });
      // A page of the previous filters must not join the new list.
      if (attempt !== request.current) return;
      noteChanges(page.items, shownVersions.current, created.current);
      setMarks(new Map(changeMarks));
      setItems((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
      setExpanded(true);
    } catch (error) {
      if (attempt !== request.current) return;
      // The artifacts already on the page stay. Only the next page failed.
      setMoreProblem(error instanceof ApiError ? error.message : "Could not load more artifacts.");
    } finally {
      setLoadingMore(false);
    }
  }

  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;

  // Observing again after every page also catches a button still in view once
  // the page has loaded. After a failure the button waits for a click, so a
  // failing server is not asked again and again.
  useEffect(() => {
    const button = more.current;
    if (
      !button ||
      !cursor ||
      load.status !== "ready" ||
      loadingMore ||
      moreProblem ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMoreRef.current();
      },
      // A gallery past its first page stops refreshing itself on live
      // updates, so the first page must reach past this margin.
      { rootMargin: `0px 0px ${LOAD_AHEAD_PX}px 0px` },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [cursor, load.status, loadingMore, moreProblem]);

  function open(id: string) {
    changeMarks.delete(id);
    setMarks(new Map(changeMarks));
    onOpen(id);
  }

  const watchedFolder = folders?.find((folder) => folder.id === watchedFolderId);
  // The counts ignore a search or tag, so the subfolders and the status counts show only while browsing.
  const browsing = (atRoot || watchedFolder !== undefined) && query.trim() === "" && tagKey === "";
  const children = folders && browsing ? subfolders(watchedFolder?.id ?? null, folders) : [];
  const statusCounts = browsing
    ? atRoot
      ? rootCounts
      : (watchedFolder?.listedByStatus ?? null)
    : null;

  async function dropOnFolder(target: string, ids: string[]) {
    setDropProblem(null);
    const results = await Promise.allSettled(
      ids.map((id) => setArtifactOrganization(id, { folderId: target })),
    );
    const movedIds = ids.filter((_, index) => results[index]?.status === "fulfilled");
    const failure = results.find((result) => result.status === "rejected");
    if (failure) {
      setDropProblem(
        failure.reason instanceof ApiError
          ? failure.reason.message
          : "Could not move the artifact.",
      );
    }
    if (movedIds.length > 0) {
      // A gallery past its first page does not reload on the live event, so
      // the moved cards leave it here.
      setItems((current) => current.filter((item) => !movedIds.includes(item.id)));
      loadFolders();
    }
  }
  const folderHref = (id: string) => galleryPath({ ...filters, folderId: id });
  const openFolder = (id: string) => onFilter({ folderId: id });

  return (
    <section ref={section} className={selecting ? "gallery selecting" : "gallery"}>
      {watchedFolderId ? (
        <div className="gallery-controls">
          <FolderWatch
            folderId={watchedFolderId}
            folders={folders}
            onChanged={loadFolders}
            onDeleted={(deleted, deletion) => {
              onFilter({ folderId: deleted.parentId ?? ROOT_FOLDER_ID });
              loadFolders();
              onDeleted?.(folderDeletedUndo(deleted, deletion));
            }}
            folderHref={folderHref}
            onOpenFolder={openFolder}
          />
        </div>
      ) : null}

      <Subfolders
        items={children}
        status={status}
        href={folderHref}
        onOpen={openFolder}
        onDropArtifacts={(target, ids) => void dropOnFolder(target, ids)}
      />
      {dropProblem ? (
        <p className="problem" role="alert">
          {dropProblem}
        </p>
      ) : null}

      <div className="filters">
        <fieldset className="chips">
          <legend>Filter by status</legend>
          {([null, "open", "solved"] as const).map((value) => (
            <button
              key={value ?? "all"}
              type="button"
              className={status === value ? "chip selected" : "chip"}
              aria-pressed={status === value}
              onClick={() => onFilter({ status: value })}
            >
              {value === null ? "All" : value === "open" ? "Open" : "Solved"}
              {statusCounts ? (
                <span className="chip-count">
                  {" "}
                  {value === null ? statusCounts.open + statusCounts.solved : statusCounts[value]}
                </span>
              ) : null}
            </button>
          ))}
        </fieldset>

        <div className="sort">
          <label htmlFor={sortId}>Sort by</label>
          <select
            id={sortId}
            value={sort}
            onChange={(event) => onFilter({ sort: event.target.value as GallerySort })}
          >
            {GALLERY_SORTS.map((value) => (
              <option key={value} value={value}>
                {SORT_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <label className="toggle">
          <input
            type="checkbox"
            checked={archived}
            onChange={(event) => onFilter({ archived: event.target.checked })}
          />
          Show archived
        </label>

        <button type="button" className="primary filters-upload" onClick={onUpload}>
          Upload
        </button>
      </div>

      {stale ? (
        <div className="stale">
          <p>Someone has made a change.</p>
          <button type="button" onClick={() => void loadFirstPage(true)}>
            Refresh
          </button>
        </div>
      ) : null}

      {/* With cards on screen, a line above them would push them down while the
          next page loads. The cards dim instead. */}
      {load.status === "loading" && items.length === 0 ? (
        <p className="hint">Loading artifacts...</p>
      ) : null}

      {load.status === "error" ? (
        <div className="empty">
          <p role="alert">{load.message}</p>
          <button type="button" onClick={() => void loadFirstPage()}>
            Try again
          </button>
        </div>
      ) : null}

      {load.status === "ready" && items.length === 0 ? (
        <div className="empty">
          {query.trim() !== "" ? (
            <>
              <p>Nothing matches “{query}”.</p>
              <button type="button" onClick={() => onFilter({ query: "" })}>
                Clear the search
              </button>
            </>
          ) : atRoot ? (
            <>
              <p>No artifacts outside folders.</p>
              <button type="button" onClick={() => onFilter({ folderId: null })}>
                Show all artifacts
              </button>
              <button type="button" className="primary" onClick={onUpload}>
                Upload
              </button>
            </>
          ) : children.length > 0 && watchedFolder?.artifactCount === 0 ? (
            <p>This folder holds only subfolders.</p>
          ) : filtered ? (
            <>
              <p>No artifacts match the selected folder and tags.</p>
              <button type="button" onClick={() => onFilter({ folderId: null, tagIds: [] })}>
                Show all artifacts
              </button>
            </>
          ) : (
            <>
              <p>No artifacts yet.</p>
              <button type="button" className="primary" onClick={onUpload}>
                Upload the first one
              </button>
            </>
          )}
        </div>
      ) : null}

      {items.length > 0 ? (
        <ul className="cards" aria-busy={load.status === "loading"}>
          {items.map((artifact) => (
            <ArtifactCard
              key={artifact.id}
              artifact={artifact}
              change={marks.get(artifact.id) ?? null}
              onOpen={open}
              selection={selectedIds}
              onToggleSelected={toggleSelected}
              onSelectionMoved={() => setSelectedIds([])}
            />
          ))}
        </ul>
      ) : null}

      {selecting ? (
        <div className="selection-bar" role="toolbar" aria-label="Selected artifacts">
          <button
            type="button"
            className="icon-button icon-only"
            onClick={() => setSelectedIds([])}
          >
            <CloseIcon />
            <span>Clear selection</span>
          </button>
          <p className="selection-count" aria-live="polite">
            {selected.length} selected
          </p>
          <button
            type="button"
            onClick={() => setSelectedIds(allSelected ? [] : selectable.map((item) => item.id))}
          >
            {allSelected ? "Select none" : "Select all"}
          </button>
          <button
            type="button"
            className="icon-button"
            aria-pressed={organizing === "folder"}
            onClick={() => setOrganizing(organizing === "folder" ? null : "folder")}
          >
            <FolderIcon />
            <span>Move to folder</span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-pressed={organizing === "tags"}
            onClick={() => setOrganizing(organizing === "tags" ? null : "tags")}
          >
            <TagIcon />
            <span>Tags</span>
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={changingStatus}
            onClick={() => void toggleSolved()}
          >
            {allSolved ? <ReopenIcon /> : <CheckIcon />}
            <span>{allSolved ? "Reopen" : "Mark solved"}</span>
          </button>
          <button type="button" className="icon-button" onClick={() => setDeleting(true)}>
            <TrashIcon />
            <span>Delete</span>
          </button>
          {deleting ? (
            <DeleteArtifactsDialog
              artifacts={selected}
              onDeleted={deleted}
              onClose={closeDeleting}
            />
          ) : null}
          {organizing === "folder" ? (
            <FolderPicker
              artifacts={selected}
              onChanged={(changed) => {
                moved.current = true;
                replaceItem(changed);
              }}
              onClose={closeOrganizing}
            />
          ) : null}
          {organizing === "tags" ? (
            <TagPicker artifacts={selected} onChanged={replaceItem} onClose={closeOrganizing} />
          ) : null}
          {statusProblem ? (
            <p className="problem" role="alert">
              {statusProblem}
            </p>
          ) : null}
        </div>
      ) : null}

      {moreProblem ? (
        <p className="problem" role="alert">
          {moreProblem}
        </p>
      ) : null}

      {cursor ? (
        <button
          ref={more}
          type="button"
          className="more"
          disabled={loadingMore}
          onClick={() => void loadMore()}
        >
          {loadingMore ? "Loading..." : "Load more"}
        </button>
      ) : null}
    </section>
  );
}
