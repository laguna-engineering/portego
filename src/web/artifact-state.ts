import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  type Artifact,
  type ArtifactVersion,
  type Comment,
  type CommentAnchor,
  clearEntry,
  type Entry,
  entryWriteProblem,
  fetchArtifact,
  fetchVersions,
  markVersionsSeen,
  setEntry,
  type VardaStatus,
} from "./api.ts";
import { type LiveEvent, useLiveEvents } from "./live.ts";
import {
  type BridgeCommand,
  type PageComment,
  type PageEntry,
  sendToPreview,
  toPageEntry,
} from "./preview-bridge.ts";
import type { FindResult } from "./Search.tsx";
import { effectiveLevel, useSubscription } from "./Watch.tsx";

export type Organizing = "tags" | "folder" | "watch" | "search" | "share" | "more";

/** Whether a live event reloads the open artifact, and whether it counts as seen. */
function liveEventEffect(event: LiveEvent, id: string): { reload: boolean; seen: boolean } {
  const reload =
    event.type === "reconnected" || (event.type === "artifact.changed" && event.id === id);
  const seen =
    reload ||
    ((event.type === "comment.changed" || event.type === "entry.changed") &&
      event.artifactId === id);
  return { reload, seen };
}

export function useArtifact(id: string) {
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Someone else's private artifact, of which the page shows nothing. */
  const [hidden, setHidden] = useState(false);
  const request = useRef(0);
  const shown = useRef(false);

  const load = useCallback(async () => {
    const attempt = ++request.current;
    try {
      const found = await fetchArtifact(id);
      // A slower earlier request must not overwrite a later one.
      if (attempt !== request.current) return;
      shown.current = true;
      setHidden(false);
      setArtifact(found);
    } catch (cause) {
      if (attempt !== request.current) return;
      // Its creator made it private while it was open here.
      if (cause instanceof ApiError && cause.code === "PRIVATE") {
        setArtifact(null);
        setHidden(true);
        return;
      }
      // A background reload that fails leaves the artifact on screen.
      if (shown.current) return;
      setError(cause instanceof ApiError ? cause.message : "Could not load the artifact.");
    }
  }, [id]);

  return { artifact, setArtifact, error, hidden, load };
}

function compareNewest(newest: ArtifactVersion, seen: number | null, currentUserId: string) {
  const mine = newest.inApp && newest.creator.id === currentUserId;
  return {
    announce: seen !== null && newest.number > seen && !mine,
    highest: Math.max(seen ?? 0, newest.number),
  };
}

export function useVersions(id: string, currentUserId: string) {
  const [versions, setVersions] = useState<ArtifactVersion[]>([]);
  /** A version uploaded from somewhere other than this page, shown until the reader refreshes. */
  const [newVersion, setNewVersion] = useState(false);
  // What the reader has already seen. Null until the first load, which
  // announces nothing.
  const newestVersion = useRef<number | null>(null);
  /** The newest version the page has shown, which a visit reports. */
  const shownVersion = useRef<number | null>(null);
  const request = useRef(0);

  const recordVisit = useCallback(() => {
    if (shownVersion.current === null) return;
    markVersionsSeen(id, shownVersion.current).catch(() => {
      // The bell keeps the items unread, as the server still counts them.
    });
  }, [id]);

  const loadVersions = useCallback(async () => {
    const attempt = ++request.current;
    try {
      const found = await fetchVersions(id);
      if (attempt !== request.current) return;
      setVersions(found);
      // The list comes highest first.
      const newest = found[0];
      if (!newest) return;
      const seen = newestVersion.current;
      const { announce, highest } = compareNewest(newest, seen, currentUserId);
      if (announce) setNewVersion(true);
      newestVersion.current = highest;
      if (seen === null) {
        shownVersion.current = newest.number;
        recordVisit();
      }
    } catch {
      // The version list is supplementary; a failure here leaves the artifact
      // itself, and whatever version was being viewed, on screen.
    }
  }, [id, currentUserId, recordVisit]);

  const showVersion = useCallback(
    (number: number) => {
      if (shownVersion.current === null || number <= shownVersion.current) return;
      shownVersion.current = number;
      recordVisit();
    },
    [recordVisit],
  );

  const showNewest = useCallback(() => {
    setNewVersion(false);
    shownVersion.current = newestVersion.current;
    recordVisit();
  }, [recordVisit]);

  return { versions, newVersion, recordVisit, loadVersions, showVersion, showNewest };
}

export function useViewedVersion(
  versions: ArtifactVersion[],
  artifact: Artifact | null,
  showVersion: (number: number) => void,
) {
  /** The version being viewed. Null means the current version. */
  const [viewedVersionId, setViewedVersionId] = useState<string | null>(null);
  /** Two versions being compared, set from the versions panel. */
  const [comparing, setComparing] = useState<{ fromId: string; toId: string } | null>(null);

  // A reload may have dropped the version being viewed, e.g. because it was
  // an artifact that no longer exists under this id. Falling back to the
  // current version is the only sensible thing left to show.
  useEffect(() => {
    if (viewedVersionId === null || versions.length === 0) return;
    if (!versions.some((version) => version.id === viewedVersionId)) setViewedVersionId(null);
  }, [versions, viewedVersionId]);

  // The viewed version's id, resolved against the current one when nothing
  // specific is being viewed.
  const viewedId = viewedVersionId ?? artifact?.currentVersionId ?? null;
  const viewedVersion = versions.find((version) => version.id === viewedId) ?? null;
  const compareFrom = versions.find((version) => version.id === comparing?.fromId);
  const compareTo = versions.find((version) => version.id === comparing?.toId);

  function compareWith(versionId: string) {
    const other = versions.find((version) => version.id === versionId);
    if (!viewedVersion || !other) return;
    const [from, to] =
      other.number < viewedVersion.number ? [other, viewedVersion] : [viewedVersion, other];
    setComparing({ fromId: from.id, toId: to.id });
  }

  function selectVersion(versionId: string) {
    setComparing(null);
    setViewedVersionId(versionId);
    const picked = versions.find((version) => version.id === versionId);
    if (picked) showVersion(picked.number);
  }

  return {
    viewedVersionId,
    setViewedVersionId,
    viewedVersion,
    compareFrom,
    compareTo,
    setComparing,
    compareWith,
    selectVersion,
  };
}

/** A message that clears itself after `ms`. */
function useTransient<T>(ms: number) {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    if (!value) return;
    const timer = window.setTimeout(() => setValue(null), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return [value, setValue] as const;
}

export type Notice = { message: string; commentId?: string };

function freshCommentNotice(
  list: Comment[],
  known: Set<string>,
  currentUserId: string,
): Notice | null {
  // The reader's agent writes as the reader, so a comment of theirs is
  // news unless they wrote it in the web app.
  const fresh = list.filter(
    (comment) => !known.has(comment.id) && !(comment.inApp && comment.author.id === currentUserId),
  );
  const [first] = fresh;
  if (!first) return null;
  return {
    message: fresh.length > 1 ? `${fresh.length} new comments` : `${first.author.name} commented`,
    commentId: first.id,
  };
}

export function useComments(currentUserId: string) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [readCommentIds, setReadCommentIds] = useState<ReadonlySet<string>>(() => new Set());
  const [showSolved, setShowSolved] = useState(false);
  const knownComments = useRef<Set<string> | null>(null);
  /** A comment added from somewhere other than this page, shown for a moment. */
  const [notice, setNotice] = useTransient<Notice>(6000);

  /** Root comments of solved threads. Only a root carries the thread's state. */
  const solvedRoots = useMemo(
    () => new Set(comments.filter((comment) => comment.solved).map((comment) => comment.id)),
    [comments],
  );

  const openList = comments.filter((comment) => !solvedRoots.has(comment.parentId ?? comment.id));
  const openComments = openList.length;
  const unreadComments = openList.filter(
    (comment) => comment.author.id !== currentUserId && !readCommentIds.has(comment.id),
  ).length;

  const highlights = useMemo(
    () =>
      comments
        .filter((comment): comment is Comment & { anchor: CommentAnchor } => comment.anchor != null)
        .filter((comment) => showSolved || !solvedRoots.has(comment.id))
        .map(({ id: commentId, anchor }) =>
          solvedRoots.has(commentId)
            ? { id: commentId, ...anchor, solved: true }
            : { id: commentId, ...anchor },
        ),
    [comments, showSolved, solvedRoots],
  );

  const pageComments = useMemo(
    () =>
      comments.map((comment) => ({
        id: comment.id,
        body: comment.body,
        author: comment.author.name,
        createdAt: comment.createdAt,
        anchor: comment.anchor,
        parentId: comment.parentId,
        versionNumber: comment.versionNumber,
      })),
    [comments],
  );

  const handleComments = useCallback(
    (list: Comment[], readIds: ReadonlySet<string>) => {
      setComments(list);
      setReadCommentIds(readIds);
      const known = knownComments.current;
      knownComments.current = new Set(list.map((comment) => comment.id));
      if (!known) return;
      const fresh = freshCommentNotice(list, known, currentUserId);
      if (fresh) setNotice(fresh);
    },
    [currentUserId, setNotice],
  );

  return {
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
  };
}

export function useEntries(artifact: Artifact | null, setProblem: (problem: string) => void) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [varda, setVarda] = useState<VardaStatus | null>(null);
  const [prAuthorId, setPrAuthorId] = useState<string | null>(null);
  /** The entry the artifact just recorded for the reader, shown for a moment. */
  const [recorded, setRecorded] = useTransient<string>(4000);

  const handleEntries = useCallback(
    (list: Entry[], status: VardaStatus | null, author: string | null) => {
      setEntries(list);
      setVarda(status);
      setPrAuthorId(author);
    },
    [],
  );

  const pageEntries = useMemo((): PageEntry[] => entries.map(toPageEntry), [entries]);

  // The change reaches the page as the next entries update.
  const changeEntry = useCallback(
    async (key: string, change: { value: unknown } | null) => {
      if (!artifact) return;
      try {
        if (change) await setEntry(artifact.id, key, change.value);
        else await clearEntry(artifact.id, key);
        setRecorded(change ? "Saved" : "Removed");
      } catch (error) {
        setProblem(entryWriteProblem(error));
      }
    },
    [artifact, setProblem, setRecorded],
  );

  return { varda, prAuthorId, handleEntries, pageEntries, recorded, changeEntry };
}

export function useFind(
  frameRef: RefObject<HTMLIFrameElement | null>,
  frameReady: boolean,
  view: "preview" | "text",
  organizing: Organizing | null,
  setOrganizing: (next: Organizing | null) => void,
) {
  /** How many matches the frame found for the reader's find, and which is current. */
  const [found, setFound] = useState<FindResult | null>(null);
  /** Text from a link, waiting for the artifact to show before it is found. */
  const [pendingFind, setPendingFind] = useState<string | null>(null);
  /**
   * What the search popover opens with, when a link asked for a find. The
   * number remounts an open popover for a second find.
   */
  const [initialFind, setInitialFind] = useState<{ query: string; key: number } | null>(null);

  const runFind = useCallback(
    (query: string, index: number) => {
      if (query.trim() === "") setFound(null);
      sendToPreview(frameRef.current, { type: "find", query, index });
    },
    [frameRef],
  );

  // The popover finds in the frame, so a link's find waits until the frame can answer.
  useEffect(() => {
    if (!pendingFind || !frameReady || view !== "preview") return;
    setInitialFind((previous) => ({ query: pendingFind, key: (previous?.key ?? 0) + 1 }));
    setOrganizing("search");
    setPendingFind(null);
  }, [pendingFind, frameReady, view, setOrganizing]);

  useEffect(() => {
    if (organizing !== "search") setInitialFind(null);
  }, [organizing]);

  return { found, setFound, runFind, initialFind, setPendingFind };
}

/** Shows what a link asked for, then calls `onLinkShown` so the link can be dropped. */
export function useLinkTarget(
  {
    versionId,
    commentId,
    find,
    onLinkShown,
  }: {
    versionId?: string | null;
    commentId?: string | null;
    find?: string | null;
    onLinkShown?: () => void;
  },
  show: {
    setViewedVersionId: (versionId: string) => void;
    setFocusedId: (commentId: string) => void;
    setPendingReveal: (commentId: string) => void;
    setPanelOpen: (open: boolean) => void;
    setPendingFind: (query: string) => void;
  },
) {
  const { setViewedVersionId, setFocusedId, setPendingReveal, setPanelOpen, setPendingFind } = show;
  const linkShown = useRef(onLinkShown);
  useEffect(() => {
    linkShown.current = onLinkShown;
  });

  useEffect(() => {
    if (!find) return;
    setPendingFind(find);
    linkShown.current?.();
  }, [find, setPendingFind]);

  useEffect(() => {
    if (!versionId && !commentId) return;
    if (versionId) setViewedVersionId(versionId);
    if (commentId) {
      setFocusedId(commentId);
      setPendingReveal(commentId);
    }
    setPanelOpen(true);
    linkShown.current?.();
  }, [versionId, commentId, setViewedVersionId, setFocusedId, setPendingReveal, setPanelOpen]);
}

type FrameState = {
  panelOpen: boolean;
  setSelection: (anchor: CommentAnchor | null) => void;
  highlights: Extract<BridgeCommand, { type: "highlights" }>["anchors"];
  pendingReveal: string | null;
  setPendingReveal: (commentId: string | null) => void;
  frameReady: boolean;
  comments: Comment[];
  solvedRoots: ReadonlySet<string>;
  showSolved: boolean;
  pageComments: PageComment[];
  pageEntries: PageEntry[];
  currentUserId: string;
  varda: VardaStatus | null;
  prAuthorId: string | null;
};

/** Sends the frame each change it shows, in an order the frame depends on. */
export function useFrameSync(frameRef: RefObject<HTMLIFrameElement | null>, state: FrameState) {
  const {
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
    prAuthorId,
  } = state;

  useEffect(() => {
    sendToPreview(frameRef.current, { type: "mode", enabled: panelOpen });
    if (!panelOpen) setSelection(null);
  }, [frameRef, panelOpen, setSelection]);

  useEffect(() => {
    sendToPreview(frameRef.current, { type: "highlights", anchors: highlights });
  }, [frameRef, highlights]);

  // After the highlights above, so the frame knows the passage by the time it
  // is asked to reveal it.
  useEffect(() => {
    if (!pendingReveal || !frameReady) return;
    const target = comments.find((comment) => comment.id === pendingReveal);
    if (!target) return;
    // A solved thread's passage is painted once the panel shows solved threads.
    if (solvedRoots.has(target.parentId ?? target.id) && !showSolved) return;
    sendToPreview(frameRef.current, { type: "reveal", id: pendingReveal });
    setPendingReveal(null);
  }, [frameRef, pendingReveal, setPendingReveal, frameReady, comments, solvedRoots, showSolved]);

  useEffect(() => {
    sendToPreview(frameRef.current, { type: "comments", comments: pageComments });
  }, [frameRef, pageComments]);

  useEffect(() => {
    sendToPreview(frameRef.current, {
      type: "entries",
      entries: pageEntries,
      viewerId: currentUserId,
      varda,
      prAuthorId,
    });
  }, [frameRef, pageEntries, currentUserId, varda, prAuthorId]);
}

export function useLiveReload(
  id: string,
  changing: boolean,
  load: () => Promise<void>,
  loadVersions: () => Promise<void>,
  recordVisit: () => void,
) {
  useLiveEvents((event) => {
    // The reader's own change is already on its way back with the new artifact.
    if (changing) return;
    const { reload, seen } = liveEventEffect(event, id);
    if (reload) {
      void load();
      void loadVersions();
    }
    // The page shows what arrived, so the reader has seen it.
    if (seen) recordVisit();
  });
}

// The tab has no heading to read, so its name is the only label it gets.
export function useDocumentTitle(artifact: Artifact | null) {
  useEffect(() => {
    if (!artifact) return;
    const previous = document.title;
    document.title = artifact.title;
    return () => {
      document.title = previous;
    };
  }, [artifact]);
}

// Commenting or uploading a version can follow the artifact again, and
// moving it changes the folder it inherits a level from.
export function useArtifactSubscription(
  artifact: Artifact | null,
  commentTotal: number,
  versionTotal: number,
) {
  const { subscription, choose } = useSubscription(
    artifact ? { kind: "artifacts", id: artifact.id } : null,
    `${artifact?.folder?.id}:${commentTotal}:${versionTotal}`,
  );
  return { subscription, chooseLevel: choose, watching: effectiveLevel(subscription) };
}
