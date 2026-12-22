import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { ArtifactDiff } from "./ArtifactDiff.tsx";
import { ArtifactPreview } from "./ArtifactPreview.tsx";
import { ArtifactText } from "./ArtifactText.tsx";
import {
  ApiError,
  type Artifact,
  type ArtifactVersion,
  type CommentAnchor,
  restoreArtifacts,
  type Subscription,
  type SubscriptionLevel,
  setArtifactArchived,
  setArtifactStatus,
  setArtifactVisibility,
  sourceUrl,
} from "./api.ts";
import {
  type Notice,
  type Organizing,
  useArtifact,
  useArtifactSubscription,
  useComments,
  useDocumentTitle,
  useEntries,
  useFind,
  useFrameSync,
  useLinkTarget,
  useLiveReload,
  useVersions,
  useViewedVersion,
} from "./artifact-state.ts";
import { CommentGuide } from "./CommentGuide.tsx";
import { COMMENTS_PANEL_ID, CommentsPanel } from "./CommentsPanel.tsx";
import { DeleteArtifactsDialog } from "./FolderDialogs.tsx";
import { useFaviconDot } from "./favicon.ts";
import { formatBytes } from "./format.ts";
import {
  ArchiveIcon,
  CheckIcon,
  ChevronRightIcon,
  CommentIcon,
  DownloadIcon,
  EyeIcon,
  FolderIcon,
  LinkIcon,
  LockIcon,
  MoreIcon,
  PreviewIcon,
  ReopenIcon,
  RestoreIcon,
  SearchIcon,
  ShareIcon,
  TagIcon,
  TextIcon,
  TrashIcon,
  UnlockIcon,
  VersionsIcon,
} from "./Icons.tsx";
import { Masthead } from "./Masthead.tsx";
import { MemberLink } from "./Member.tsx";
import { FolderPicker, TagPicker } from "./Organize.tsx";
import {
  type BridgeCommand,
  type BridgeMessage,
  copyFromPreview,
  openFromPreview,
  readerIsActing,
  type SelectionRect,
  sendToPreview,
  showFragment,
  usePreviewBridge,
} from "./preview-bridge.ts";
import { RelativeTime } from "./RelativeTime.tsx";
import { type ArtifactTarget, artifactPath, type GalleryFilters } from "./router.ts";
import { type FindResult, SearchPopover, useSearchShortcut } from "./Search.tsx";
import { SharePopover } from "./Share.tsx";
import type { Undo } from "./UndoBar.tsx";
import { WatchPopover, watchLabel } from "./Watch.tsx";

export type ArtifactFullProps = {
  id: string;
  email: string;
  /** The URL of the user's avatar, or null for their initial. */
  avatar: string | null;
  currentUserId: string;
  /** False when the deployment has no private artifacts. */
  privateArtifacts: boolean;
  /** True when the deployment lets a creator share an artifact by public link. */
  publicLinks: boolean;
  onHome: () => void;
  onOpenFolder: (folderId: string) => void;
  /** Shows the gallery with these filters, e.g. all results of a search. */
  onOpenGallery: (filters: Partial<GalleryFilters>) => void;
  onProfile: () => void;
  onOpenArtifact: (id: string, target?: ArtifactTarget) => void;
  /** A version to open the panel on, e.g. from a notification. */
  versionId?: string | null;
  /** A comment to open the panel on and reveal in the artifact. */
  commentId?: string | null;
  /** Text to find in the artifact once it shows. */
  find?: string | null;
  /** Called once the page has acted on `versionId`, `commentId`, or `find`, so the link can be dropped. */
  onLinkShown?: () => void;
  /** The artifact went to the trash, from the folder it was in. The page should go. */
  onDeleted?: (undo: Undo, folderId: string | null) => void;
  onOpenTrash?: () => void;
};

type HeaderAction = {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  /** Present on the one action that is a link and not a button. */
  download?: { href: string; filename: string };
  disabled?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  /** The id of the element this button opens and closes. */
  controls?: string;
  keepsMenuOpen?: boolean;
  /** Puts a dot on the button or menu row, e.g. when the artifact has tags. */
  dot?: boolean;
  /**
   * Puts a number on the header button, with what it counts for screen
   * readers. A read count shows as an outline.
   */
  count?: { value: number; description: string; read?: boolean };
  /** Colours the button or menu row, e.g. while the reader watches the artifact. */
  active?: boolean;
};

function HeaderControl({
  action,
  className,
  onDone,
}: {
  action: HeaderAction;
  className: string;
  onDone?: () => void;
}) {
  if (action.download) {
    return (
      <a
        className={`button ${className}`}
        href={action.download.href}
        download={action.download.filename}
        onClick={onDone}
      >
        {action.icon}
        <span>{action.label}</span>
      </a>
    );
  }
  return (
    <button
      type="button"
      className={className}
      disabled={action.disabled}
      aria-pressed={action.pressed}
      aria-expanded={action.expanded}
      aria-controls={action.controls}
      data-dot={action.dot || undefined}
      data-active={action.active || undefined}
      aria-description={action.count?.description}
      onClick={() => {
        action.onSelect?.();
        onDone?.();
      }}
    >
      {action.icon}
      <span>{action.label}</span>
      {action.count ? (
        <b className={action.count.read ? "count-badge read" : "count-badge"} aria-hidden="true">
          {action.count.value > 99 ? "99+" : action.count.value}
        </b>
      ) : null}
    </button>
  );
}

/** A header button that opens and closes one of the organizing popovers. */
function popoverAction(
  popover: Organizing,
  organizing: Organizing | null,
  setOrganizing: (next: Organizing | null) => void,
  action: Pick<HeaderAction, "label" | "icon" | "dot" | "active">,
): HeaderAction {
  const open = organizing === popover;
  return {
    id: popover,
    ...action,
    pressed: open,
    expanded: open,
    onSelect: () => setOrganizing(open ? null : popover),
  };
}

type ActionInputs = {
  artifact: Artifact;
  currentUserId: string;
  privateArtifacts: boolean;
  publicLinks: boolean;
  copied: boolean;
  changing: boolean;
  view: "preview" | "text";
  viewedVersion: ArtifactVersion | null;
  viewedVersionId: string | null;
  watching: SubscriptionLevel;
  organizing: Organizing | null;
  setOrganizing: (next: Organizing | null) => void;
  onCopyLink: () => Promise<void>;
  onChange: (action: () => Promise<Artifact>) => Promise<void>;
  onView: (next: "preview" | "text") => void;
  onDelete: () => void;
};

function sharingActions({
  artifact,
  currentUserId,
  privateArtifacts,
  publicLinks,
  changing,
  organizing,
  setOrganizing,
  onChange,
}: ActionInputs): HeaderAction[] {
  // A private artifact here is the reader's own.
  if (publicLinks) {
    return [
      popoverAction("share", organizing, setOrganizing, {
        label: "Share",
        icon: <ShareIcon />,
        active: artifact.publicLink,
      }),
    ];
  }
  if (!privateArtifacts || artifact.creator.id !== currentUserId) return [];
  const isPrivate = artifact.visibility === "private";
  return [
    {
      id: "visibility",
      label: isPrivate ? "Share with everyone" : "Make private",
      icon: isPrivate ? <UnlockIcon /> : <LockIcon />,
      disabled: changing,
      onSelect: () =>
        void onChange(() => setArtifactVisibility(artifact.id, isPrivate ? "shared" : "private")),
    },
  ];
}

/**
 * The header's actions. `primary` have buttons of their own, except on a
 * phone, where they move into the More menu with `more` and `end`.
 */
function headerActions(inputs: ActionInputs): {
  primary: HeaderAction[];
  more: HeaderAction[];
  end: HeaderAction[];
} {
  const {
    artifact,
    copied,
    changing,
    view,
    viewedVersion,
    viewedVersionId,
    watching,
    organizing,
    setOrganizing,
    onCopyLink,
    onChange,
    onView,
  } = inputs;
  const solved = artifact.status === "solved";
  const text = view === "text";
  const primary: HeaderAction[] = [
    {
      id: "copy",
      label: copied ? "Link copied" : "Copy link",
      icon: <LinkIcon />,
      onSelect: () => void onCopyLink(),
      keepsMenuOpen: true,
    },
    popoverAction("watch", organizing, setOrganizing, {
      label: watchLabel(watching),
      icon: <EyeIcon />,
      active: watching !== "none",
    }),
  ];
  const more: HeaderAction[] = [
    popoverAction("tags", organizing, setOrganizing, {
      label: "Tags",
      icon: <TagIcon />,
      dot: artifact.tags.length > 0,
    }),
    popoverAction("folder", organizing, setOrganizing, {
      label: "Move to folder",
      icon: <FolderIcon />,
    }),
    {
      id: "status",
      label: solved ? "Reopen" : "Mark solved",
      icon: solved ? <ReopenIcon /> : <CheckIcon />,
      disabled: changing,
      onSelect: () =>
        void onChange(() => setArtifactStatus(artifact.id, solved ? "open" : "solved")),
    },
    ...sharingActions(inputs),
    {
      id: "view",
      label: text ? "View preview" : "View markdown",
      icon: text ? <PreviewIcon /> : <TextIcon />,
      pressed: text,
      onSelect: () => onView(text ? "preview" : "text"),
    },
    {
      id: "download",
      label: "Download source",
      icon: <DownloadIcon />,
      download: {
        href: sourceUrl(artifact.id, viewedVersionId),
        filename: viewedVersion?.originalFilename ?? artifact.originalFilename,
      },
    },
  ];
  const end: HeaderAction[] = [
    {
      id: "archive",
      label: artifact.archivedAt ? "Restore" : "Archive",
      icon: artifact.archivedAt ? <RestoreIcon /> : <ArchiveIcon />,
      disabled: changing,
      onSelect: () => void onChange(() => setArtifactArchived(artifact.id, !artifact.archivedAt)),
    },
    {
      id: "delete",
      label: "Delete",
      icon: <TrashIcon />,
      disabled: changing,
      onSelect: inputs.onDelete,
    },
  ];
  return { primary, more, end };
}

function commentCount(open: number, unread: number): HeaderAction["count"] {
  if (open === 0) return undefined;
  return {
    value: open,
    description: `${open === 1 ? "1 open comment" : `${open} open comments`}, ${
      unread === 0 ? "all read" : `${unread} unread`
    }`,
    read: unread === 0,
  };
}

type LiveSelection = { anchor: CommentAnchor; rect: SelectionRect };

type BridgeHandlers = {
  frame: HTMLIFrameElement | null;
  /** What the frame needs once it has loaded, in the order to send it. */
  initial: BridgeCommand[];
  fromMarkdown: boolean;
  panelOpen: boolean;
  onReady: () => void;
  onLive: (live: LiveSelection | null) => void;
  onSelection: (anchor: CommentAnchor | null) => void;
  onEntry: (key: string, change: { value: unknown } | null) => Promise<void>;
  onFound: (found: FindResult) => void;
  onFocus: (commentId: string) => void;
};

// The frame just loaded (or reloaded), so it knows nothing yet.
function syncFrame(handlers: BridgeHandlers) {
  handlers.onReady();
  for (const command of handlers.initial) sendToPreview(handlers.frame, command);
  if (handlers.fromMarkdown) sendToPreview(handlers.frame, { type: "code-copy" });
}

function showSelection(
  message: Extract<BridgeMessage, { type: "selection" }>,
  handlers: BridgeHandlers,
) {
  handlers.onLive(
    message.anchor && message.rect ? { anchor: message.anchor, rect: message.rect } : null,
  );
  if (handlers.panelOpen) handlers.onSelection(message.anchor);
}

function handleBridgeMessage(message: BridgeMessage, handlers: BridgeHandlers) {
  if (message.type === "ready") {
    syncFrame(handlers);
  } else if (message.type === "copy") {
    if (handlers.fromMarkdown) copyFromPreview(handlers.frame, message.text);
  } else if (message.type === "selection") {
    showSelection(message, handlers);
  } else if (message.type === "open") {
    openFromPreview(message.url);
  } else if (message.type === "hash") {
    showFragment(message.hash);
  } else if (message.type === "set" || message.type === "clear") {
    if (!readerIsActing()) return;
    void handlers.onEntry(message.key, message.type === "set" ? { value: message.value } : null);
  } else if (message.type === "found") {
    handlers.onFound({ count: message.count, index: message.index, more: message.more });
  } else if (message.type === "focus") {
    handlers.onFocus(message.id);
  }
}

function ArtifactTitle({
  artifact,
  viewedVersion,
  onOpenFolder,
  onShare,
  onShowVersions,
}: {
  artifact: Artifact;
  viewedVersion: ArtifactVersion | null;
  onOpenFolder: (folderId: string) => void;
  /** Null for a reader who cannot change who sees the artifact. */
  onShare: (() => void) | null;
  onShowVersions: () => void;
}) {
  return (
    <div className="full-title">
      <div className="full-name">
        {artifact.folder ? (
          <>
            <button
              type="button"
              className="icon-button icon-only folder-link"
              onClick={() => artifact.folder && onOpenFolder(artifact.folder.id)}
            >
              <FolderIcon size={20} />
              <span>Open folder {artifact.folder.name}</span>
            </button>
            <ChevronRightIcon />
          </>
        ) : null}
        <h1 title={artifact.title}>
          {artifact.title}
          {artifact.status === "solved" ? <span className="badge solved">solved</span> : null}
          {artifact.archivedAt ? <span className="badge">archived</span> : null}
          {artifact.visibility === "private" ? <span className="badge">private</span> : null}
        </h1>
        {artifact.publicLink && onShare ? (
          <button
            type="button"
            className="badge public-link"
            aria-haspopup="dialog"
            title="Share"
            onClick={onShare}
          >
            public link
          </button>
        ) : null}
        {artifact.publicLink && !onShare ? (
          <span className="badge public-link">public link</span>
        ) : null}
        {viewedVersion ? (
          <button
            type="button"
            className="version-pill"
            aria-controls={COMMENTS_PANEL_ID}
            aria-label={`Show versions, viewing version ${viewedVersion.number}`}
            title="Show versions"
            onClick={onShowVersions}
          >
            <VersionsIcon />v{viewedVersion.number}
          </button>
        ) : null}
      </div>
      <p className="detail-meta">
        <MemberLink id={artifact.creator.id}>{artifact.creator.name}</MemberLink> ·{" "}
        <RelativeTime iso={artifact.createdAt} />
        <span className="meta-extra">
          {" "}
          · {formatBytes(artifact.byteSize)} ·{" "}
          <span className="filename">{artifact.originalFilename}</span>
        </span>
      </p>
    </div>
  );
}

function OrganizePopover({
  organizing,
  artifact,
  privateArtifacts,
  currentUserId,
  subscription,
  onChooseLevel,
  initialFind,
  view,
  frameReady,
  found,
  runFind,
  onChanged,
  onOpenArtifact,
  onOpenGallery,
  onClose,
}: {
  organizing: Organizing | null;
  artifact: Artifact;
  privateArtifacts: boolean;
  currentUserId: string;
  subscription: Subscription | null;
  onChooseLevel: (level: SubscriptionLevel) => Promise<void>;
  initialFind: { query: string; key: number } | null;
  view: "preview" | "text";
  frameReady: boolean;
  found: FindResult | null;
  runFind: (query: string, index: number) => void;
  onChanged: (artifact: Artifact) => void;
  onOpenArtifact: ArtifactFullProps["onOpenArtifact"];
  onOpenGallery: ArtifactFullProps["onOpenGallery"];
  onClose: () => void;
}) {
  if (organizing === "tags") {
    return <TagPicker artifacts={[artifact]} onChanged={onChanged} onClose={onClose} />;
  }
  if (organizing === "folder") {
    return <FolderPicker artifacts={[artifact]} onChanged={onChanged} onClose={onClose} />;
  }
  if (organizing === "share") {
    return (
      <SharePopover
        artifact={artifact}
        privateArtifacts={privateArtifacts}
        isCreator={artifact.creator.id === currentUserId}
        onChanged={onChanged}
        onClose={onClose}
      />
    );
  }
  if (organizing === "watch") {
    return (
      <WatchPopover
        label="Watch"
        subscription={subscription}
        onChoose={onChooseLevel}
        onClose={onClose}
      />
    );
  }
  if (organizing === "search") {
    return (
      <SearchPopover
        key={initialFind?.key ?? 0}
        initialQuery={initialFind?.query ?? ""}
        initialScope={initialFind ? "artifact" : "everywhere"}
        folderId={artifact.folder?.id ?? null}
        // The markdown view is part of this page, where the browser's own find works.
        find={view === "preview" && frameReady ? { result: found, run: runFind } : null}
        onOpenArtifact={onOpenArtifact}
        onOpenGallery={onOpenGallery}
        onClose={onClose}
      />
    );
  }
  return null;
}

function ArtifactBody({
  hidden,
  error,
  artifact,
  versions,
  compareFrom,
  compareTo,
  view,
  frameKey,
  viewedVersionId,
  frameRef,
  onHome,
  onCompare,
  onPreview,
}: {
  hidden: boolean;
  error: string | null;
  artifact: Artifact | null;
  versions: ArtifactVersion[];
  compareFrom: ArtifactVersion | undefined;
  compareTo: ArtifactVersion | undefined;
  view: "preview" | "text";
  frameKey: number;
  viewedVersionId: string | null;
  frameRef: RefObject<HTMLIFrameElement | null>;
  onHome: () => void;
  onCompare: (pair: { fromId: string; toId: string } | null) => void;
  onPreview: (preview: { fromMarkdown: boolean }) => void;
}) {
  if (hidden) {
    return (
      <main className="shell">
        <section className="empty">
          <p>This artifact is private.</p>
          <button type="button" onClick={onHome}>
            Back to the gallery
          </button>
        </section>
      </main>
    );
  }
  if (error) {
    return (
      <main className="shell">
        <p role="alert">{error}</p>
      </main>
    );
  }
  if (!artifact) {
    return (
      <main className="shell">
        <p className="hint">Loading...</p>
      </main>
    );
  }
  if (compareFrom && compareTo) {
    return (
      <main className="full-text full-diff">
        <ArtifactDiff
          artifactId={artifact.id}
          versions={versions}
          from={compareFrom}
          to={compareTo}
          onSelect={onCompare}
          onClose={() => onCompare(null)}
        />
      </main>
    );
  }
  if (view === "text") {
    return (
      <main className="full-text">
        <ArtifactText key={frameKey} artifactId={artifact.id} versionId={viewedVersionId} />
      </main>
    );
  }
  return (
    <ArtifactPreview
      key={frameKey}
      ref={frameRef}
      artifactId={artifact.id}
      title={artifact.title}
      className="preview-full"
      versionId={viewedVersionId}
      onPreview={onPreview}
    />
  );
}

function SelectionOverlay({
  live,
  view,
  frame,
  onComment,
}: {
  live: LiveSelection | null;
  view: "preview" | "text";
  frame: HTMLIFrameElement | null;
  onComment: () => void;
}) {
  // The rectangle is relative to the frame's viewport, which is the frame's
  // box on this page. The control sits at the selection's top right corner,
  // kept inside the frame.
  const frameBox = frame?.getBoundingClientRect();
  if (!live || view !== "preview" || !frameBox) return null;
  return (
    <button
      type="button"
      className="selection-overlay"
      aria-controls={COMMENTS_PANEL_ID}
      aria-label="Comment on selection"
      title="Comment on selection"
      style={{
        top: Math.min(
          Math.max(frameBox.top + live.rect.top - 8, frameBox.top),
          frameBox.bottom - 40,
        ),
        left: Math.min(
          Math.max(frameBox.left + live.rect.right + 8, frameBox.left),
          frameBox.right - 40,
        ),
      }}
      onClick={onComment}
    >
      <CommentIcon />
    </button>
  );
}

/** The header's less used actions, in groups, under its More button. */
function MoreMenu({
  groups,
  onClose,
}: {
  groups: { id: string; actions: HeaderAction[]; phoneOnly?: boolean }[];
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const rows = [...(panel.current?.querySelectorAll<HTMLElement>(".menu-row") ?? [])];
    // The phone-only rows are hidden on a wider screen.
    (rows.find((row) => row.getClientRects().length > 0) ?? rows[0])?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <>
      {/* Clicks on the artifact's frame never reach this document, so an element has to catch them. */}
      <button
        type="button"
        className="popover-backdrop"
        aria-hidden="true"
        tabIndex={-1}
        onClick={onClose}
      />
      <div ref={panel} className="popover more-menu" role="dialog" aria-label="More actions">
        {groups.map(({ id, actions, phoneOnly }) =>
          actions.length > 0 ? (
            <div key={id} className={phoneOnly ? "menu-group phone-only" : "menu-group"}>
              {actions.map((action) => (
                <HeaderControl
                  key={action.id}
                  // Closes first: an action that opens another popover replaces this one.
                  action={
                    action.keepsMenuOpen || !action.onSelect
                      ? action
                      : {
                          ...action,
                          onSelect: () => {
                            onClose();
                            action.onSelect?.();
                          },
                        }
                  }
                  className="menu-row"
                  onDone={action.download ? onClose : undefined}
                />
              ))}
            </div>
          ) : null,
        )}
      </div>
    </>
  );
}

function noticeFor(notice: Notice | null, onOpen: (commentId: string | undefined) => void) {
  if (!notice) return null;
  return { message: notice.message, onSelect: () => onOpen(notice.commentId) };
}

/**
 * One artifact filling everything below the masthead, which carries the
 * artifact's name, its metadata and the actions on it. The frame scrolls its
 * own document, so the header stays in place while the artifact moves.
 */
export function ArtifactFull({
  id,
  email,
  avatar,
  currentUserId,
  privateArtifacts,
  publicLinks,
  onHome,
  onOpenFolder,
  onOpenGallery,
  onProfile,
  onOpenArtifact,
  versionId = null,
  commentId = null,
  find = null,
  onLinkShown,
  onDeleted,
  onOpenTrash,
}: ArtifactFullProps) {
  const { artifact, setArtifact, error, hidden, load } = useArtifact(id);
  const { versions, newVersion, recordVisit, loadVersions, showVersion, showNewest } = useVersions(
    id,
    currentUserId,
  );
  const [view, setView] = useState<"preview" | "text">("preview");
  const [fromMarkdown, setFromMarkdown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [changing, setChanging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [organizing, setOrganizing] = useState<Organizing | null>(null);
  const [deleting, setDeleting] = useState(false);
  const closeDeleting = useCallback(() => setDeleting(false), []);
  const [selection, setSelection] = useState<CommentAnchor | null>(null);
  /** What is selected in the artifact right now, and where, for the overlay. */
  const [live, setLive] = useState<LiveSelection | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // The frame keeps what it loaded for the current version, so showing a newer
  // current version takes a remount.
  const [frameKey, setFrameKey] = useState(0);
  /** A comment from a link, waiting to be revealed in the artifact. */
  const [pendingReveal, setPendingReveal] = useState<string | null>(null);
  const [frameReady, setFrameReady] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const {
    viewedVersionId,
    setViewedVersionId,
    viewedVersion,
    compareFrom,
    compareTo,
    setComparing,
    compareWith,
    selectVersion,
  } = useViewedVersion(versions, artifact, showVersion);
  const {
    comments,
    solvedRoots,
    showSolved,
    setShowSolved,
    openComments,
    unreadComments,
    highlights,
    pageComments,
    notice,
    setNotice,
    handleComments,
  } = useComments(currentUserId);
  const { varda, handleEntries, pageEntries, recorded, changeEntry } = useEntries(
    artifact,
    setProblem,
  );
  const { found, setFound, runFind, initialFind, setPendingFind } = useFind(
    frameRef,
    frameReady,
    view,
    organizing,
    setOrganizing,
  );
  useLinkTarget(
    { versionId, commentId, find, onLinkShown },
    { setViewedVersionId, setFocusedId, setPendingReveal, setPanelOpen, setPendingFind },
  );

  const onBridgeMessage = useCallback(
    (message: BridgeMessage) =>
      handleBridgeMessage(message, {
        frame: frameRef.current,
        initial: [
          { type: "mode", enabled: panelOpen },
          { type: "highlights", anchors: highlights },
          { type: "comments", comments: pageComments },
          { type: "entries", entries: pageEntries, viewerId: currentUserId, varda },
        ],
        fromMarkdown,
        panelOpen,
        onReady: () => setFrameReady(true),
        onLive: setLive,
        onSelection: setSelection,
        onEntry: changeEntry,
        onFound: setFound,
        onFocus: (commentId) => {
          setFocusedId(commentId);
          setPanelOpen(true);
        },
      }),
    [
      panelOpen,
      highlights,
      pageComments,
      pageEntries,
      currentUserId,
      varda,
      changeEntry,
      fromMarkdown,
      setFound,
    ],
  );

  usePreviewBridge(frameRef, onBridgeMessage);

  useFrameSync(frameRef, {
    panelOpen,
    setSelection,
    highlights,
    pendingReveal,
    setPendingReveal,
    frameReady,
    comments,
    solvedRoots,
    showSolved,
    pageComments,
    pageEntries,
    currentUserId,
    varda,
  });

  // Takes the selection into the composer, like the comment control in the
  // margin of a document. The panel opens if it was closed.
  function commentOnSelection() {
    if (!live) return;
    setSelection(live.anchor);
    setPanelOpen(true);
    setLive(null);
    // Focusing scrolls the nearest scroll container to the element, and the
    // composer is still off to the side while the panel slides in. That would
    // drag the artifact along and snap it back a moment later.
    window.requestAnimationFrame(() =>
      document.getElementById("comment-draft")?.focus({ preventScroll: true }),
    );
  }

  // The versions are the first section of the panel, so its top shows them.
  function showVersions() {
    setPanelOpen(true);
    // No scrolling into view while the panel slides in, as in commentOnSelection.
    window.requestAnimationFrame(() => {
      const section = document.getElementById("versions");
      if (section?.parentElement) section.parentElement.scrollTop = 0;
      section
        ?.querySelector<HTMLElement>(".version-row.selected .version-select")
        ?.focus({ preventScroll: true });
    });
  }

  const revealComment = useCallback((commentId: string) => {
    sendToPreview(frameRef.current, { type: "reveal", id: commentId });
    setFocusedId(commentId);
  }, []);

  useEffect(() => {
    void load();
    void loadVersions();
  }, [load, loadVersions]);

  useLiveReload(id, changing, load, loadVersions, recordVisit);
  useDocumentTitle(artifact);
  useFaviconDot(newVersion);

  async function change(action: () => Promise<Artifact>) {
    setChanging(true);
    setProblem(null);
    try {
      setArtifact(await action());
    } catch (cause) {
      setProblem(cause instanceof ApiError ? cause.message : "That change did not go through.");
    } finally {
      setChanging(false);
    }
  }

  async function copyLink() {
    const link = new URL(
      artifactPath(id) + window.location.hash,
      window.location.origin,
    ).toString();
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", link);
    }
  }

  const { subscription, chooseLevel, watching } = useArtifactSubscription(
    artifact,
    comments.length,
    versions.length,
  );

  const actions = artifact
    ? headerActions({
        artifact,
        currentUserId,
        privateArtifacts,
        publicLinks,
        copied,
        changing,
        view,
        viewedVersion,
        viewedVersionId,
        watching,
        organizing,
        setOrganizing,
        onCopyLink: copyLink,
        onChange: change,
        onView: (next) => {
          setComparing(null);
          setView(next);
        },
        onDelete: () => setDeleting(true),
      })
    : { primary: [], more: [], end: [] };

  const closeOrganizing = useCallback(() => setOrganizing(null), []);
  const closePanel = useCallback(() => setPanelOpen(false), []);
  useSearchShortcut(() => {
    if (artifact) setOrganizing("search");
  });

  const commentsAction: HeaderAction = {
    id: "comments",
    label: "Comments",
    icon: <CommentIcon />,
    pressed: panelOpen,
    expanded: panelOpen,
    controls: COMMENTS_PANEL_ID,
    count: commentCount(openComments, unreadComments),
    onSelect: () => setPanelOpen((open) => !open),
  };

  const searchAction = popoverAction("search", organizing, setOrganizing, {
    label: "Search",
    icon: <SearchIcon />,
  });

  const moreAction = popoverAction("more", organizing, setOrganizing, {
    label: "More",
    icon: <MoreIcon />,
  });

  function openNotice(noticeCommentId: string | undefined) {
    setNotice(null);
    setPanelOpen(true);
    if (noticeCommentId) revealComment(noticeCommentId);
  }

  function refresh() {
    showNewest();
    setComparing(null);
    setViewedVersionId(null);
    setFrameKey((key) => key + 1);
  }

  const header = artifact ? (
    <div className="full-header">
      <ArtifactTitle
        artifact={artifact}
        viewedVersion={viewedVersion}
        onOpenFolder={onOpenFolder}
        onShare={publicLinks ? () => setOrganizing("share") : null}
        onShowVersions={showVersions}
      />
      <div className="full-actions">
        <HeaderControl action={commentsAction} className="icon-button full-comments" />
        {actions.primary.map((action) => (
          <HeaderControl
            key={action.id}
            action={action}
            className="icon-button icon-only labelled-wide full-primary"
          />
        ))}
        <HeaderControl
          action={moreAction}
          className="icon-button icon-only labelled-wide full-more"
        />
        <span className="full-actions-divider" aria-hidden="true" />
        <HeaderControl action={searchAction} className="icon-button icon-only full-search" />
      </div>
      {organizing === "more" ? (
        <MoreMenu
          groups={[
            { id: "primary", actions: actions.primary, phoneOnly: true },
            { id: "more", actions: actions.more },
            { id: "end", actions: actions.end },
          ]}
          onClose={closeOrganizing}
        />
      ) : null}
      <OrganizePopover
        organizing={organizing}
        artifact={artifact}
        privateArtifacts={privateArtifacts}
        currentUserId={currentUserId}
        subscription={subscription}
        onChooseLevel={chooseLevel}
        initialFind={initialFind}
        view={view}
        frameReady={frameReady}
        found={found}
        runFind={runFind}
        onChanged={setArtifact}
        onOpenArtifact={onOpenArtifact}
        onOpenGallery={onOpenGallery}
        onClose={closeOrganizing}
      />
      {problem ? (
        <p className="problem" role="alert">
          {problem}
        </p>
      ) : null}
      {deleting && artifact ? (
        <DeleteArtifactsDialog
          artifacts={[artifact]}
          onDeleted={() =>
            onDeleted?.(
              {
                message: `${artifact.title} moved to the trash.`,
                undo: () => restoreArtifacts([artifact.id]),
              },
              artifact.folder?.id ?? null,
            )
          }
          onClose={closeDeleting}
        />
      ) : null}
    </div>
  ) : null;

  return (
    <div className="full">
      <Masthead
        email={email}
        avatar={avatar}
        onHome={onHome}
        onProfile={onProfile}
        onOpenArtifact={onOpenArtifact}
        onOpenTrash={onOpenTrash}
        phoneMenu={false}
        notice={noticeFor(notice, openNotice)}
        alert={
          newVersion
            ? { message: "A new version is available.", action: "Refresh", onAction: refresh }
            : null
        }
      >
        {header}
      </Masthead>
      <div className={panelOpen ? "full-body panel-open" : "full-body"}>
        <ArtifactBody
          hidden={hidden}
          error={error}
          artifact={artifact}
          versions={versions}
          compareFrom={compareFrom}
          compareTo={compareTo}
          view={view}
          frameKey={frameKey}
          viewedVersionId={viewedVersionId}
          frameRef={frameRef}
          onHome={onHome}
          onCompare={setComparing}
          onPreview={(preview) => setFromMarkdown(preview.fromMarkdown)}
        />
        {panelOpen && view === "preview" && !(compareFrom && compareTo) ? (
          <CommentGuide
            frameRef={frameRef}
            highlights={highlights}
            focusedId={focusedId}
            onReveal={revealComment}
          />
        ) : null}
        <SelectionOverlay
          live={live}
          view={view}
          frame={frameRef.current}
          onComment={commentOnSelection}
        />
        {recorded ? (
          <p className="recorded-notice" role="status">
            {recorded}
          </p>
        ) : null}
        {artifact ? (
          <CommentsPanel
            open={panelOpen}
            artifactId={artifact.id}
            currentUserId={currentUserId}
            versions={versions}
            currentVersionId={artifact.currentVersionId}
            viewedVersionId={viewedVersionId}
            onSelectVersion={selectVersion}
            onCompareVersion={compareWith}
            anchor={selection}
            onClearAnchor={() => setSelection(null)}
            onClose={closePanel}
            onComments={handleComments}
            onShowSolvedChange={setShowSolved}
            onEntries={handleEntries}
            onFocusComment={revealComment}
            focusedId={focusedId}
          />
        ) : null}
      </div>
    </div>
  );
}
