import { randomBytes } from "node:crypto";
import {
  type Reader,
  readsArtifact,
  readsAsAuthor,
  readsFolder,
  type Viewer,
  withReadableParent,
} from "../access/reader.ts";
import { type AccessService, OPEN_ACCESS } from "../access/service.ts";
import type { EventBus } from "../events/bus.ts";
import { CONVERTER_VERSION, htmlToMarkdown } from "../markdown/convert.ts";
import { markdownToHtml } from "../markdown/render.ts";
import type { CachedMarkdown, MarkdownStore } from "../markdown/store.ts";
import { markdownToText, TEXT_VERSION } from "../markdown/text.ts";
import type { OrganizationService } from "../organization/service.ts";
import type {
  Artifact,
  ArtifactStatus,
  ArtifactStore,
  ArtifactVersion,
  ArtifactVisibility,
  CreateArtifactInput,
  ListResult,
  ListSort,
  ReadState,
  TagMatch,
} from "../storage/artifacts.ts";
import { ContentMissingError, InvalidCursorError } from "../storage/artifacts.ts";
import type { Comment, CommentAnchor, CommentStore } from "../storage/comments.ts";
import { type Entry, type EntryStore, guestAuthorId } from "../storage/entries.ts";
import type { ArtifactOrganization } from "../storage/organization.ts";
import type { PrAuthorStore } from "../storage/pr-authors.ts";
import type {
  NameHit,
  SearchHit,
  SearchKind,
  SearchScope,
  SearchStore,
} from "../storage/search.ts";
import { queryWords } from "../storage/search.ts";
import type { VardaOutbox, VardaRow } from "../storage/varda-outbox.ts";
import type { VardaPresence } from "../varda/presence.ts";
import {
  checkEntry,
  ENTRY_KEY_MAX_LENGTH,
  type EntrySchema,
  EntrySchemaError,
  extractEntrySchema,
  isCommentKey,
  isEntryKey,
  notifiesKey,
  parseEntrySchema,
  vardaKey,
} from "./entry-schema.ts";
import { ServiceError } from "./errors.ts";
import { highlight, snippet, type TextSegment } from "./highlight.ts";
import {
  DESCRIPTION_MAX_LENGTH,
  decodeUtf8,
  looksLikeHtml,
  safeFilename,
  TITLE_MAX_LENGTH,
  titleFromHtml,
} from "./html.ts";
import {
  checkImages,
  DEFAULT_MAX_IMAGE_BYTES_TOTAL,
  DEFAULT_MAX_IMAGES,
  type UploadedImage,
} from "./images.ts";
import { isReactionEmoji } from "./reactions.ts";

/** 5 MiB. Documented in the README and in the MCP tool descriptions. */
export const DEFAULT_MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** What a client is allowed to see. The storage key stays on the server. */
export type ArtifactSummary = Omit<
  Artifact,
  "storageKey" | "createdBy" | "createdByName" | "createdByEmail" | "shareToken" | "shareReadOnly"
> &
  ArtifactOrganization & {
    /** Who uploaded it. A name, because a card shows a person and not an id. Null email for a guest. */
    creator: { id: string; name: string; email: string | null };
    /** Whether anyone with its public link can open it. The link itself is read from its own route. */
    publicLink: boolean;
    /** Whether that link refuses entries. False without a link. */
    publicLinkReadOnly: boolean;
    /**
     * Set when the viewer reads it only as the author of its pull request.
     * They can comment and set entries, and change nothing else.
     */
    reviewOnly?: true;
  };

/** A summary in a list, with what the viewer has seen of it. */
export type ListedArtifact = ArtifactSummary & ReadState;

export type VersionSummary = Omit<
  ArtifactVersion,
  "artifactId" | "storageKey" | "createdBy" | "createdByName" | "createdByEmail"
> & {
  /** Null email for a guest. */
  creator: { id: string; name: string; email: string | null };
};

export type { Viewer };

const VISIBILITIES: readonly ArtifactVisibility[] = ["shared", "private"];

export type UploadInput = {
  bytes: Uint8Array;
  /** Markdown is rendered to the stored static HTML document. */
  contentType?: "html" | "markdown";
  /**
   * What an agent reads back in place of Markdown converted from the HTML.
   * Only with an HTML upload; a Markdown upload is already its own text.
   */
  markdown?: string | null;
  /** Hints from the request. The stored name comes from the first of these. */
  filename?: string | null;
  title?: string | null;
  description?: string | null;
  /**
   * The artifact this upload is a new version of. Without it, the upload
   * creates an artifact, and a title that an existing artifact already has is
   * refused unless allowDuplicateTitle is set.
   */
  artifactId?: string | null;
  allowDuplicateTitle?: boolean;
  /** Filed as with setArtifactOrganization. Omitted keeps a new version's folder and tags. */
  folderId?: unknown;
  tagIds?: unknown;
  /** Set as with setVisibility. Omitted makes a new artifact shared and keeps a version's. */
  visibility?: unknown;
  /** Files the HTML loads as images/<name>. Only with an HTML upload. */
  images?: UploadedImage[];
  /** Taken from the session, never from the request body. */
  createdBy: string;
  /** Made in the web app, not by an agent or a ticket. */
  inApp?: boolean;
};

export type UploadResult = {
  artifact: ArtifactSummary;
  /** False when the upload became a new version of an existing artifact. */
  newArtifact: boolean;
};

export type ListInput = {
  query?: string | null;
  cursor?: string | null;
  sort?: ListSort | null;
  limit?: number;
  status?: ArtifactStatus | null;
  folderId?: string | null;
  tagIds?: string[];
  tagMatch?: TagMatch;
  includeArchived?: boolean;
};

export type SearchInput = {
  query: string;
  /** Artifacts filed directly in this folder. */
  folderId?: string | null;
  artifactId?: string | null;
  includeArchived?: boolean;
};

/** Matches grouped by where the query matched. Each group holds the most recent few. */
export type SearchResults = {
  /** How many artifacts match anywhere, which is what the gallery filter lists. */
  total: number;
  /** Matched in the title or description. The snippet is the description's, when only it matched. */
  artifacts: { artifact: ArtifactSummary; title: TextSegment[]; snippet: TextSegment[] | null }[];
  /** Matched in the current version's text. */
  content: { artifact: ArtifactSummary; snippet: TextSegment[]; matches: number }[];
  comments: {
    artifact: ArtifactSummary;
    comment: { id: string; author: { id: string; name: string }; createdAt: Date };
    snippet: TextSegment[];
  }[];
  tags: NameHit[];
  folders: NameHit[];
};

/** Matches each group of SearchResults holds. */
export const SEARCH_GROUP_LIMIT = 5;

/** What produced a version's search text: its Markdown, then the plain text. */
const SEARCH_TEXT_VERSION = `${CONVERTER_VERSION}.${TEXT_VERSION}`;

export const COMMENT_MAX_LENGTH = 4000;
export const ANCHOR_QUOTE_MAX_LENGTH = 500;
export const ANCHOR_CONTEXT_MAX_LENGTH = 100;
/** The most comment ids one mark-read request may carry. */
export const COMMENT_READ_BATCH = 500;

/** The JSON text of one entry's value. */
export const ENTRY_VALUE_MAX_BYTES = 4000;
/** Keys one person may hold on one artifact. */
export const ENTRIES_PER_AUTHOR = 200;
/** The JSON text of all values on one artifact, so its list fits in one response. */
export const ENTRY_VALUES_MAX_BYTES = 1024 * 1024;
/** Writes one person may make to one artifact's entries per minute. */
export const ENTRY_WRITES_PER_MINUTE = 60;
/**
 * Guests one public link may admit, and writes all of its guests may make
 * together, per minute. A guest who takes a new name starts a new author, so
 * the per-person limits alone would not hold them back.
 */
export const GUESTS_PER_MINUTE = 30;
export const GUEST_ENTRY_WRITES_PER_MINUTE = 300;
export const GUEST_NAME_MAX_LENGTH = 80;

/** Someone who opened a public link and gave a name, as their signed guest token says. */
export type Guest = { artifactId: string; guestId: string; name: string };

/** An entry as someone with a public link reads it: no email, and no other ids than authors'. */
/** Varda's user id, so a page can tell its entries apart, and whether its listener is connected. */
export type VardaStatus = { account: string; connected: boolean };

export type PublicEntry = {
  key: string;
  value: unknown;
  updatedAt: Date;
  author: { id: string; name: string; guest?: true };
  format?: "comment";
};

/**
 * Anchors arrive as untrusted JSON (an HTTP body or an MCP tool argument), so
 * this checks the shape as well as the limits. A comment with no anchor at
 * all is valid; one with a malformed anchor is refused.
 */
function validateAnchor(anchor: unknown): CommentAnchor | null {
  if (anchor === undefined || anchor === null) return null;
  if (typeof anchor !== "object") {
    throw new ServiceError(
      "INVALID_INPUT",
      "An anchor is an object with quote, prefix, and suffix.",
    );
  }
  const { quote, prefix, suffix } = anchor as Record<string, unknown>;
  if (typeof quote !== "string" || typeof prefix !== "string" || typeof suffix !== "string") {
    throw new ServiceError(
      "INVALID_INPUT",
      "anchor.quote, anchor.prefix, and anchor.suffix must be strings.",
    );
  }
  const trimmedQuote = quote.trim();
  if (trimmedQuote === "") {
    throw new ServiceError("INVALID_INPUT", "anchor.quote cannot be empty.");
  }
  if (trimmedQuote.length > ANCHOR_QUOTE_MAX_LENGTH) {
    throw new ServiceError(
      "INVALID_INPUT",
      `anchor.quote is at most ${ANCHOR_QUOTE_MAX_LENGTH} characters.`,
    );
  }
  if (prefix.length > ANCHOR_CONTEXT_MAX_LENGTH || suffix.length > ANCHOR_CONTEXT_MAX_LENGTH) {
    throw new ServiceError(
      "INVALID_INPUT",
      `anchor.prefix and anchor.suffix are at most ${ANCHOR_CONTEXT_MAX_LENGTH} characters.`,
    );
  }
  return { quote: trimmedQuote, prefix, suffix };
}

/**
 * Every method that takes an artifact id refuses with PRIVATE when the
 * artifact is someone else's private one. Reads take the viewer; writes use
 * the actor.
 */
export type ArtifactService = {
  list: (
    viewer: Viewer,
    input?: ListInput,
  ) => { items: ListedArtifact[]; nextCursor: string | null };
  get: (id: string, viewer: Viewer) => ArtifactSummary;
  /** Whether `viewer` may read the artifact. False when it does not exist. */
  canRead: (id: string, viewer: Viewer) => boolean;
  /** Refuses someone who cannot change the artifact, including its pull request's author. */
  requireEdit: (id: string, userId: string) => void;
  /** Whether the user is Varda's account, with PR_AUTHOR_ACCESS on. */
  canSetPrAuthor: (userId: string) => boolean;
  /** Lets the GitHub account with this numeric id open the artifact. Null removes it. */
  setPrAuthor: (id: string, githubId: string | null, actorId: string) => void;
  /**
   * Whether each account may read the artifact, from one read of the artifact
   * and of its folder's path. Keep it for one event at most. `asShared` answers
   * as if the artifact were shared, which is who could read it before it was
   * made private.
   */
  audience: (id: string, options?: { asShared?: boolean }) => (userId: string) => boolean;
  search: (viewer: Viewer, input: SearchInput) => SearchResults;
  /**
   * Indexes the text of current versions that have none, or whose text older
   * code produced. Returns how many it indexed, and the versions it could not
   * index for a reason other than missing content.
   */
  reindexVersions: () => Promise<{
    indexed: number;
    failed: { versionId: string; cause: unknown }[];
  }>;
  upload: (input: UploadInput) => Promise<UploadResult>;
  /** Highest number first. */
  versions: (id: string, viewer: Viewer) => VersionSummary[];
  /** One version's bytes. Without a version id, the current one. */
  source: (
    id: string,
    viewer: Viewer,
    versionId?: string | null,
  ) => Promise<{ artifact: ArtifactSummary; version: VersionSummary; content: Uint8Array }>;
  /** One image of a version, by the name its HTML uses. */
  image: (
    id: string,
    viewer: Viewer,
    versionId: string,
    name: string,
  ) => Promise<{ contentType: string; content: Uint8Array }>;
  /** A version's static content as Markdown. Converted once, then reused. */
  markdown: (
    id: string,
    viewer: Viewer,
    versionId?: string | null,
  ) => Promise<{ artifact: ArtifactSummary } & CachedMarkdown>;
  /** Only the artifact's creator can change its visibility. */
  setVisibility: (id: string, visibility: unknown, actorId: string) => ArtifactSummary;
  /** The secret in the public link, for anyone who can see the artifact. Null when there is no working link. */
  shareToken: (id: string, actorId: string) => string | null;
  /** True for the person who made the link, while it still takes entries. */
  canMakeLinkReadOnly: (id: string, actorId: string) => boolean;
  /**
   * Gives the artifact a public link, or keeps the one it has. Anyone who can
   * see a shared artifact may. A private one is its creator's alone, and
   * becomes shared with everyone signed in. `readOnly` makes a new link refuse
   * entries, or the existing one if the actor made it. A read-only link never
   * takes entries again, because it may be posted where anyone can find it.
   */
  createShareLink: (
    id: string,
    actorId: string,
    options?: { inApp?: boolean; readOnly?: boolean },
  ) => { artifact: ArtifactSummary; token: string };
  /** Removes the public link. The artifact stays shared with everyone signed in. */
  revokeShareLink: (id: string, actorId: string, options?: { inApp?: boolean }) => ArtifactSummary;
  /**
   * The artifact a public link opens. NOT_FOUND for every reason it does not
   * open, so a caller learns nothing about why. `fromMarkdown` describes its
   * current version, the one the link shows.
   */
  sharedArtifact: (token: string) => ArtifactSummary & { fromMarkdown: boolean };
  setStatus: (
    id: string,
    status: ArtifactStatus,
    actorId: string,
    options?: { inApp?: boolean },
  ) => ArtifactSummary;
  setArchived: (
    id: string,
    archived: boolean,
    actorId: string,
    options?: { inApp?: boolean },
  ) => ArtifactSummary;
  comments: (id: string, viewer: Viewer) => Comment[];
  /** The comments the viewer read in the comments panel. Their own comments are not listed. */
  readCommentIds: (id: string, viewer: Viewer) => string[];
  /** Records that these comments appeared on the reader's screen. */
  markCommentsRead: (id: string, userId: string, commentIds: string[]) => void;
  addComment: (
    id: string,
    input: {
      authorId: string;
      body: string;
      anchor?: unknown;
      parentId?: string | null;
      /** The version the comment was written on. Defaults to the current one. */
      versionId?: string | null;
      /** Made in the web app, not by an agent. */
      inApp?: boolean;
    },
  ) => Comment;
  deleteComment: (id: string, commentId: string, actorId: string) => void;
  /** Marks a thread solved or open again. Only a root comment stands for its thread. */
  setCommentSolved: (
    id: string,
    commentId: string,
    solved: boolean,
    actorId: string,
    options?: { inApp?: boolean },
  ) => Comment;
  /** Adds or removes the actor's emoji on a comment or a reply. */
  reactToComment: (
    id: string,
    commentId: string,
    input: { emoji: string; reacted: boolean; actorId: string },
  ) => Comment;
  /**
   * Every person's entries, and the schema the current version declares. An
   * entry whose value the schema formats like a comment carries `format`.
   * `varda` is null unless the artifact's changes can reach Varda.
   * `prAuthorId` is the user who opened the pull request the artifact reviews,
   * null when that is not recorded or they have not signed in with GitHub.
   */
  entries: (
    id: string,
    viewer: Viewer,
  ) => {
    entries: (Entry & { format?: "comment" })[];
    schema: unknown;
    varda: VardaStatus | null;
    prAuthorId: string | null;
  };
  /** Sets the author's value for a key, replacing any value they had. */
  setEntry: (
    id: string,
    input: {
      authorId: string;
      key: string;
      value: unknown;
      /** Made in the web app, not by an agent. */
      inApp?: boolean;
    },
  ) => Entry;
  /** Removes the author's value for a key. Removing a key they never set is not an error. */
  clearEntry: (id: string, input: { authorId: string; key: string }) => void;
  /** Checks the name someone with a public link gives, and makes them a new guest. */
  startGuest: (shareToken: string, name: unknown) => Guest;
  /** The entries and schema of the artifact a public link opens. */
  sharedEntries: (shareToken: string) => {
    entries: PublicEntry[];
    schema: unknown;
    varda: VardaStatus | null;
    prAuthorId: string | null;
  };
  /** As setEntry, for a guest of the artifact the public link opens. */
  setGuestEntry: (shareToken: string, guest: Guest, key: string, value: unknown) => PublicEntry;
  clearGuestEntry: (shareToken: string, guest: Guest, key: string) => void;
  maxUploadBytes: number;
  maxImages: number;
  maxImageBytesTotal: number;
  /** False when the deployment turned private artifacts off. */
  privateArtifacts: boolean;
  /** Who can see a new artifact whose upload does not say. */
  defaultVisibility: ArtifactVisibility;
  /** True when the deployment lets artifacts be opened with a public link. */
  publicLinks: boolean;
};

function toSummary(
  artifact: Artifact,
  publicLinks: boolean,
  organization?: ArtifactOrganization,
  reader?: Reader,
): ArtifactSummary {
  const {
    storageKey: _hidden,
    shareToken,
    shareReadOnly,
    createdBy,
    createdByName,
    createdByEmail,
    ...summary
  } = artifact;
  const folder = organization?.folder ?? null;
  const publicLink = publicLinks && shareToken !== null && artifact.archivedAt === null;
  return {
    ...summary,
    creator: { id: createdBy, name: createdByName, email: reader?.guest ? null : createdByEmail },
    publicLink,
    publicLinkReadOnly: publicLink && shareReadOnly,
    // A pull request's author can read the artifact and not its folder.
    folder:
      folder && reader
        ? readsFolder(reader, folder.id)
          ? withReadableParent(folder, reader)
          : null
        : folder,
    tags: organization?.tags ?? [],
    ...(reader && readsAsAuthor(reader, artifact) && { reviewOnly: true as const }),
  };
}

function toVersionSummary(version: ArtifactVersion, reader?: Reader): VersionSummary {
  const {
    artifactId: _artifact,
    storageKey: _hidden,
    createdBy,
    createdByName,
    createdByEmail,
    ...summary
  } = version;
  return {
    ...summary,
    creator: { id: createdBy, name: createdByName, email: reader?.guest ? null : createdByEmail },
  };
}

function toResult(
  result: ListResult,
  publicLinks: boolean,
  assignments: Map<string, ArtifactOrganization>,
  reader: Reader,
) {
  return {
    items: result.items.map((artifact) => ({
      ...toSummary(artifact, publicLinks, assignments.get(artifact.id), reader),
      ...(result.reads.get(artifact.id) as ReadState),
    })),
    nextCursor: result.nextCursor,
  };
}

/**
 * Everything the transports share. The HTTP routes and the MCP tools call
 * these methods; neither of them talks to storage, and neither repeats a rule
 * the other has to keep in step.
 */
export function createArtifactService(options: {
  store: ArtifactStore;
  markdownStore: MarkdownStore;
  commentStore: CommentStore;
  entryStore: EntryStore;
  searchStore: SearchStore;
  maxUploadBytes?: number;
  maxImages?: number;
  maxImageBytesTotal?: number;
  /**
   * False refuses to make an artifact private. Throws when private artifacts
   * already exist, because they would otherwise stay hidden. Defaults to true.
   */
  privateArtifacts?: boolean;
  /**
   * Who can see a new artifact whose upload does not say, except a guest's,
   * which is always shared. Private needs privateArtifacts. Defaults to shared.
   */
  defaultVisibility?: ArtifactVisibility;
  /**
   * True lets a creator give an artifact a public link. False keeps existing
   * links stored but stops them working. Defaults to false.
   */
  publicLinks?: boolean;
  /** Where a committed change is announced. Absent in tests that ignore it. */
  events?: EventBus;
  /**
   * The Varda integration, on when set: changes to the keys Varda follows are
   * written to its outbox. `account` is the user id of Varda's account.
   */
  varda?: { account: string; outbox: VardaOutbox; presence: VardaPresence };
  /** Adds shared folder and tag metadata, and files an upload that asks for it. */
  organization?: Pick<
    OrganizationService,
    "assignments" | "checkAssignment" | "setArtifactOrganization"
  >;
  /** Every folder is open to everyone when absent. */
  access?: AccessService;
  /** Absent or null when PR_AUTHOR_ACCESS is off. Needs `varda`. */
  prAuthors?: PrAuthorStore | null;
}): ArtifactService {
  const { store, markdownStore, commentStore, entryStore, searchStore, organization } = options;
  const access = options.access ?? OPEN_ACCESS;
  const assignments = organization?.assignments ?? (() => new Map<string, ArtifactOrganization>());
  const publicLinks = options.publicLinks ?? false;
  /** Without a reader, as a public link shows it. */
  const summary = (artifact: Artifact, reader?: Reader) =>
    toSummary(artifact, publicLinks, assignments([artifact.id]).get(artifact.id), reader);
  const maxUploadBytes = options.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const maxImages = options.maxImages ?? DEFAULT_MAX_IMAGES;
  const maxImageBytesTotal = options.maxImageBytesTotal ?? DEFAULT_MAX_IMAGE_BYTES_TOTAL;
  const privateArtifacts = options.privateArtifacts ?? true;
  if (!privateArtifacts) {
    const count = store.countPrivate();
    if (count > 0) {
      throw new Error(
        `Private artifacts are turned off, but ${count} private artifact(s) exist. ` +
          "Set PRIVATE_ARTIFACTS=true, or make them shared before turning it off.",
      );
    }
  }
  const defaultVisibility = options.defaultVisibility ?? "shared";
  if (defaultVisibility === "private" && !privateArtifacts) {
    throw new Error("A new artifact cannot be private by default while private artifacts are off.");
  }
  const readVisibility = (visibility: unknown): ArtifactVisibility => {
    const checked = parseVisibility(visibility);
    if (checked === "private" && !privateArtifacts) {
      throw new ServiceError("FORBIDDEN", "This deployment does not allow private artifacts.");
    }
    return checked;
  };
  // Published after the write returns, so a failed write announces nothing.
  const publish = options.events?.publish ?? (() => {});
  const varda = options.varda;
  const prAuthors = options.prAuthors ?? null;
  const announce = (row: VardaRow | null) => {
    if (row) varda?.outbox.announce(row);
  };
  const entryWrites = createWriteLimiter(ENTRY_WRITES_PER_MINUTE, 60_000);
  const guestStarts = createWriteLimiter(GUESTS_PER_MINUTE, 60_000);
  const guestWrites = createWriteLimiter(GUEST_ENTRY_WRITES_PER_MINUTE, 60_000);
  // A version's schema never changes, so each one is parsed once.
  const entrySchemas = new Map<string, EntrySchema | null>();
  const entrySchema = (versionId: string): EntrySchema | null => {
    let schema = entrySchemas.get(versionId);
    if (schema === undefined) {
      const text = entryStore.schema(versionId);
      schema = text === null ? null : parseEntrySchema(text);
      entrySchemas.set(versionId, schema);
    }
    return schema;
  };

  // Uploaded Markdown when there is some, otherwise converted once and cached.
  const versionMarkdown = async (version: ArtifactVersion): Promise<CachedMarkdown> => {
    const provided = markdownStore.readProvided(version.id);
    if (provided) return provided;
    const cached = markdownStore.read(version.id, version.sha256, CONVERTER_VERSION);
    if (cached) return cached;
    const content = await readSource(store, version.id);
    // Parsing only. The document's own scripts are dropped, never run.
    const converted = htmlToMarkdown(new TextDecoder().decode(content));
    return markdownStore.write({
      versionId: version.id,
      sourceSha256: version.sha256,
      converterVersion: CONVERTER_VERSION,
      markdown: converted.markdown,
      empty: converted.empty,
    });
  };

  const madePrivate = (before: Artifact, after: ArtifactVisibility | undefined) =>
    before.visibility === "shared" && after === "private" ? { madePrivate: true as const } : {};

  // An artifact in a folder the viewer cannot read does not exist for them.
  // PRIVATE stays for another member's private artifact, as before teams.
  // The reader knows only the artifact's folder path: never pass it to a list
  // or a search. `openToReview` also lets the pull request's author in: use it
  // only to read, comment, and set entries.
  const openToReview = (id: string, viewer: Viewer): { artifact: Artifact; reader: Reader } => {
    const artifact = store.get(id);
    if (!artifact) throw new ServiceError("NOT_FOUND", "No such artifact.");
    const reader = access.readers([artifact.folderId])(viewer);
    if (readsAsAuthor(reader, artifact)) return { artifact, reader };
    if (!readsFolder(reader, artifact.folderId)) {
      throw new ServiceError("NOT_FOUND", "No such artifact.");
    }
    if (!readsArtifact(reader, artifact)) {
      throw new ServiceError("PRIVATE", "This artifact is private.");
    }
    return { artifact, reader };
  };
  const open = (id: string, viewer: Viewer): { artifact: Artifact; reader: Reader } => {
    const opened = openToReview(id, viewer);
    if (readsAsAuthor(opened.reader, opened.artifact)) {
      throw new ServiceError(
        "FORBIDDEN",
        "You can read and answer this review, but only people with access to its folder can change it.",
      );
    }
    return opened;
  };
  const visible = (id: string, viewer: Viewer): Artifact => open(id, viewer).artifact;
  const reviewable = (id: string, viewer: Viewer): Artifact => openToReview(id, viewer).artifact;
  const refuseGuestLinks = (reader: Reader) => {
    if (reader.guest) {
      throw new ServiceError("FORBIDDEN", "A guest cannot make or remove public links.");
    }
  };
  const refuseGuestVisibility = (reader: Reader) => {
    if (reader.guest) {
      throw new ServiceError("FORBIDDEN", "A guest cannot change who can see an artifact.");
    }
  };

  // Every reason a link does not open is the same NOT_FOUND.
  const sharedArtifactOf = (artifact: Artifact | null): Artifact => {
    if (
      !publicLinks ||
      !artifact ||
      artifact.archivedAt !== null ||
      artifact.visibility === "private"
    ) {
      throw new ServiceError("NOT_FOUND", "No such artifact.");
    }
    return artifact;
  };

  const writableKey = (id: string, authorId: string, key: string) => {
    const artifact = reviewable(id, { userId: authorId });
    if (!isEntryKey(key)) {
      throw new ServiceError(
        "INVALID_INPUT",
        `A key is 1 to ${ENTRY_KEY_MAX_LENGTH} printable characters with no spaces.`,
      );
    }
    return artifact;
  };

  const writeEntry = (
    artifact: Artifact,
    input: {
      authorId: string;
      key: string;
      value: unknown;
      inApp?: boolean;
      guestName?: string;
    },
  ): Entry => {
    const id = artifact.id;
    if (input.value === undefined) throw new ServiceError("INVALID_INPUT", "Give a value.");
    const value = JSON.stringify(input.value);
    if (Buffer.byteLength(value) > ENTRY_VALUE_MAX_BYTES) {
      throw new ServiceError(
        "INVALID_INPUT",
        `A value is at most ${ENTRY_VALUE_MAX_BYTES} bytes of JSON.`,
      );
    }
    // Entries belong to the artifact, so the current version's schema is the
    // one they have to fit, whichever version the writer is looking at.
    const schema = entrySchema(artifact.currentVersionId);
    if (schema !== null) {
      const problem = checkEntry(schema, input.key, input.value);
      if (problem) throw new ServiceError("INVALID_INPUT", problem);
    }
    const existing = entryStore.get(id, input.authorId, input.key);
    if (!existing && entryStore.count(id, input.authorId) >= ENTRIES_PER_AUTHOR) {
      throw new ServiceError(
        "INVALID_INPUT",
        `One person can hold at most ${ENTRIES_PER_AUTHOR} entries on an artifact.`,
      );
    }
    const otherBytes = entryStore.valueBytes(id, { authorId: input.authorId, key: input.key });
    if (otherBytes + Buffer.byteLength(value) > ENTRY_VALUES_MAX_BYTES) {
      throw new ServiceError(
        "INVALID_INPUT",
        `An artifact's entry values are at most ${ENTRY_VALUES_MAX_BYTES} bytes of JSON together.`,
      );
    }
    limitWrites(id, input.authorId);
    // A page may write the same value again on every click; that does not
    // notify again or reach Varda.
    const changed = existing === null || JSON.stringify(existing.value) !== value;
    // A guest's entries stay out of the activity feed, which lists members.
    const notify =
      input.guestName === undefined && schema !== null && notifiesKey(schema, input.key) && changed;
    const { entry, row } = entryStore.set(
      {
        artifactId: id,
        authorId: input.authorId,
        key: input.key,
        value,
        notify,
        inApp: input.inApp ?? false,
        ...(input.guestName === undefined ? {} : { guestName: input.guestName }),
      },
      changed ? vardaRow(artifact, input.key, "set") : undefined,
    );
    publish({
      type: "entry.changed",
      artifactId: id,
      ...(notify && { activity: true as const }),
    });
    announce(row);
    return entry;
  };

  /**
   * The outbox row for a change to a key, when the integration is on, the
   * current version's schema marks the key for Varda, and Varda's account can
   * read the artifact.
   */
  const vardaRow = (
    artifact: Artifact,
    key: string,
    change: "set" | "clear",
  ): string | undefined => {
    if (!varda) return undefined;
    const schema = entrySchema(artifact.currentVersionId);
    if (schema === null || !vardaKey(schema, key)) return undefined;
    const vardaReader = access.readers([artifact.folderId])({ userId: varda.account });
    if (!readsArtifact(vardaReader, artifact)) return undefined;
    return JSON.stringify({
      type: "entry",
      artifactId: artifact.id,
      key,
      change,
      at: new Date().toISOString(),
    });
  };

  /**
   * Varda's account and whether its listener is connected, for an artifact
   * whose changes can reach Varda under the same rules as `vardaRow`.
   */
  const vardaStatus = (artifact: Artifact): VardaStatus | null => {
    if (!varda) return null;
    const schema = entrySchema(artifact.currentVersionId);
    if (schema === null || !schema.rules.some((rule) => rule.varda)) return null;
    const vardaReader = access.readers([artifact.folderId])({ userId: varda.account });
    if (!readsArtifact(vardaReader, artifact)) return null;
    return { account: varda.account, connected: varda.presence.connected() };
  };

  const listEntries = (artifact: Artifact) => {
    const parsed = entrySchema(artifact.currentVersionId);
    return entryStore
      .list(artifact.id)
      .map((entry) =>
        parsed && isCommentKey(parsed, entry.key)
          ? { ...entry, format: "comment" as const }
          : entry,
      );
  };

  const madeLink = (artifact: Artifact, actorId: string) =>
    (store.linkMaker(artifact.id) ?? artifact.createdBy) === actorId;

  const refuseReadOnlyLink = (artifact: Artifact) => {
    if (artifact.shareReadOnly) {
      throw new ServiceError("FORBIDDEN", "This link is read-only.");
    }
  };

  /** The linked artifact, and the guest's author id once their token is checked against it. */
  const guestWrite = (shareToken: string, guest: Guest, key: string) => {
    const artifact = store.getByShareToken(shareToken);
    const shared = sharedArtifactOf(artifact);
    refuseReadOnlyLink(shared);
    if (shared.id !== guest.artifactId) {
      throw new ServiceError("UNAUTHENTICATED", "Give your name again to add to this artifact.");
    }
    if (!isEntryKey(key)) {
      throw new ServiceError(
        "INVALID_INPUT",
        `A key is 1 to ${ENTRY_KEY_MAX_LENGTH} printable characters with no spaces.`,
      );
    }
    if (!guestWrites.allow(shared.id)) {
      throw new ServiceError("RATE_LIMITED", "This artifact is busy. Try again shortly.");
    }
    return { artifact: shared, authorId: guestAuthorId(guest.guestId) };
  };

  const limitWrites = (id: string, authorId: string) => {
    if (!entryWrites.allow(`${id} ${authorId}`)) {
      throw new ServiceError(
        "RATE_LIMITED",
        `At most ${ENTRY_WRITES_PER_MINUTE} entry changes a minute. Try again shortly.`,
      );
    }
  };

  return {
    maxUploadBytes,
    maxImages,
    maxImageBytesTotal,
    privateArtifacts,
    defaultVisibility,
    publicLinks,

    list(viewer, input = {}) {
      const reader = access.reader(viewer);
      try {
        const result = store.list({ ...input, viewerId: reader.userId, folderScope: reader });
        return toResult(
          result,
          publicLinks,
          assignments(result.items.map((artifact) => artifact.id)),
          reader,
        );
      } catch (cause) {
        if (cause instanceof InvalidCursorError) {
          throw new ServiceError("INVALID_CURSOR", "The pagination cursor is not valid.");
        }
        throw cause;
      }
    },

    get(id, viewer) {
      const { artifact, reader } = openToReview(id, viewer);
      return summary(artifact, reader);
    },

    canRead(id, viewer) {
      const artifact = store.access(id);
      if (artifact === null) return false;
      const reader = access.readers([artifact.folderId])(viewer);
      return readsArtifact(reader, artifact) || readsAsAuthor(reader, { ...artifact, id });
    },

    requireEdit(id, userId) {
      visible(id, { userId });
    },

    canSetPrAuthor: (userId) => prAuthors !== null && userId === varda?.account,

    setPrAuthor(id, githubId, actorId) {
      if (!prAuthors || actorId !== varda?.account) {
        throw new ServiceError(
          "FORBIDDEN",
          "Only Varda's account can set a pull request's author.",
        );
      }
      if (githubId !== null && !/^[1-9]\d{0,19}$/.test(githubId)) {
        throw new ServiceError(
          "INVALID_INPUT",
          "githubId is GitHub's numeric user id, not the login.",
        );
      }
      visible(id, { userId: actorId });
      prAuthors.set({ artifactId: id, githubId, setBy: actorId, now: Date.now() });
      publish({ type: "artifact.changed", id });
    },

    audience(id, options = {}) {
      const artifact = store.access(id);
      if (artifact === null) return () => false;
      const asRead = options.asShared ? { ...artifact, visibility: "shared" as const } : artifact;
      const readerOf = access.readers([artifact.folderId]);
      return (userId) => {
        const reader = readerOf({ userId });
        return readsArtifact(reader, asRead) || readsAsAuthor(reader, { ...asRead, id });
      };
    },

    search(viewer, input) {
      const words = queryWords(input.query);
      const reader = access.reader(viewer);
      const scope: SearchScope = {
        reader,
        folderId: input.folderId ?? null,
        artifactId: input.artifactId ?? null,
        includeArchived: input.includeArchived ?? false,
      };
      const found = (kind: SearchKind) =>
        searchStore.search(kind, input.query, scope, SEARCH_GROUP_LIMIT);
      const artifactHits = found("artifact");
      const contentHits = found("version");
      const commentHits = found("comment");

      const ids = [
        ...new Set(
          [artifactHits, contentHits, commentHits].flatMap((hits) =>
            hits.map((hit) => hit.artifactId),
          ),
        ),
      ];
      const filed = assignments(ids);
      const summaries = new Map<string, ArtifactSummary>();
      for (const id of ids) {
        const artifact = store.get(id);
        if (artifact) summaries.set(id, toSummary(artifact, publicLinks, filed.get(id), reader));
      }
      const withArtifact = (hits: SearchHit[]) =>
        hits.flatMap((hit) => {
          const artifact = summaries.get(hit.artifactId);
          return artifact ? [{ hit, artifact }] : [];
        });

      return {
        total: searchStore.countArtifacts(input.query, scope),
        artifacts: withArtifact(artifactHits).map(({ hit, artifact }) => {
          const title = highlight(hit.title, words, hit.stemmed.title);
          const titleMatched = title.some((segment) => segment.match);
          return {
            artifact,
            title,
            snippet:
              titleMatched || hit.body === ""
                ? null
                : snippet(hit.body, words, hit.stemmed.body).snippet,
          };
        }),
        content: withArtifact(contentHits).map(({ hit, artifact }) => ({
          artifact,
          ...snippet(hit.body, words, hit.stemmed.body),
        })),
        comments: withArtifact(commentHits).flatMap(({ hit, artifact }) => {
          const comment = commentStore.get(hit.refId);
          if (!comment) return [];
          return [
            {
              artifact,
              comment: {
                id: comment.id,
                author: { id: comment.author.id, name: comment.author.name },
                createdAt: comment.createdAt,
              },
              snippet: snippet(hit.body, words, hit.stemmed.body).snippet,
            },
          ];
        }),
        tags: searchStore.tags(input.query, scope, SEARCH_GROUP_LIMIT),
        folders: searchStore.folders(input.query, scope, SEARCH_GROUP_LIMIT),
      };
    },

    async reindexVersions() {
      let indexed = 0;
      const failed: { versionId: string; cause: unknown }[] = [];
      for (const versionId of searchStore.staleVersions(SEARCH_TEXT_VERSION)) {
        const version = store.getVersion(versionId);
        if (!version) continue;
        try {
          const { markdown } = await versionMarkdown(version);
          searchStore.indexVersion(version.id, markdownToText(markdown), SEARCH_TEXT_VERSION);
          indexed += 1;
        } catch (cause) {
          // A version whose bytes are gone stays out of the index. The
          // reconcile report is where missing content shows.
          if (!(cause instanceof ServiceError && cause.code === "CONTENT_MISSING")) {
            failed.push({ versionId, cause });
          }
        }
      }
      return { indexed, failed };
    },

    async upload(input) {
      if (input.bytes.byteLength === 0) {
        throw new ServiceError("INVALID_INPUT", "The file is empty.");
      }
      if (input.bytes.byteLength > maxUploadBytes) {
        throw new ServiceError(
          "FILE_TOO_LARGE",
          `The file is larger than the ${maxUploadBytes} byte limit.`,
        );
      }

      const text = decodeUtf8(input.bytes);
      const isMarkdown = input.contentType === "markdown";
      if (!isMarkdown && !looksLikeHtml(text)) {
        throw new ServiceError(
          "UNSUPPORTED_CONTENT",
          "The file does not look like an HTML document.",
        );
      }
      const companion = input.markdown?.trim() ? input.markdown : null;
      if (companion !== null && isMarkdown) {
        throw new ServiceError(
          "INVALID_INPUT",
          "A Markdown upload is already its own text; send markdown only with HTML.",
        );
      }
      if (companion !== null && Buffer.byteLength(companion) > maxUploadBytes) {
        throw new ServiceError(
          "FILE_TOO_LARGE",
          `The Markdown is larger than the ${maxUploadBytes} byte limit.`,
        );
      }
      const providedMarkdown = isMarkdown ? text : companion;
      const uploadedImages = input.images ?? [];
      // Rendered Markdown shows an image's alt text and never loads it.
      if (isMarkdown && uploadedImages.length > 0) {
        throw new ServiceError("INVALID_INPUT", "Images can only be sent with an HTML upload.");
      }
      const images = checkImages(uploadedImages, {
        maxImages,
        maxTotalBytes: maxImageBytesTotal,
      });
      const visibility =
        input.visibility === undefined ? undefined : readVisibility(input.visibility);

      // An explicit target is checked before anything is written, so a wrong
      // id is refused rather than turned into a new artifact.
      let target: Artifact | null = null;
      const uploader = access.reader({ userId: input.createdBy });
      if (visibility !== undefined) refuseGuestVisibility(uploader);
      if (input.artifactId) {
        target = visible(input.artifactId, { userId: input.createdBy });
        if (visibility !== undefined) requireCreator(target, input.createdBy);
      } else if (!uploader.unfiled && (input.folderId === undefined || input.folderId === null)) {
        throw new ServiceError(
          "INVALID_INPUT",
          "Choose a folder: a guest can only upload into a team's folder.",
        );
      }

      const title = readTitle(input.title, text, isMarkdown, target?.title);
      const description = readDescription(input.description);
      const content = isMarkdown
        ? new TextEncoder().encode(await markdownToHtml(text, title))
        : input.bytes;
      if (content.byteLength > maxUploadBytes) {
        throw new ServiceError(
          "FILE_TOO_LARGE",
          `The rendered HTML is larger than the ${maxUploadBytes} byte limit.`,
        );
      }
      const entrySchema = isMarkdown ? null : readEntrySchema(text, varda !== undefined);
      const originalFilename = safeFilename(
        isMarkdown
          ? `${input.filename?.replace(/\.[^.]*$/, "") || "artifact"}.html`
          : input.filename,
      );

      // A shared title alone never selects the artifact to version: that
      // takes an explicit artifactId, and a duplicate takes an explicit flag.
      if (!target && !input.allowDuplicateTitle) {
        const existing = store.findByTitle(title, input.createdBy, uploader);
        if (existing) {
          throw new ServiceError(
            "TITLE_EXISTS",
            `An artifact titled "${title}" already exists (id ${existing.id}). To add a new ` +
              `version to it, upload again with artifactId ${existing.id}. To create a separate ` +
              "artifact, choose another title or set allowDuplicateTitle.",
            existing.id,
          );
        }
      }

      // Converted now, so the version is searchable as soon as it exists.
      const generated = providedMarkdown === null ? htmlToMarkdown(text) : null;
      const versionText: Pick<CreateArtifactInput, "generatedMarkdown" | "searchText"> = {
        searchText: {
          text: markdownToText(providedMarkdown ?? generated?.markdown ?? ""),
          textVersion: SEARCH_TEXT_VERSION,
        },
      };
      if (generated) {
        versionText.generatedMarkdown = { ...generated, converterVersion: CONVERTER_VERSION };
      }

      const filing = {
        ...(input.folderId === undefined ? {} : { folderId: input.folderId }),
        ...(input.tagIds === undefined ? {} : { tagIds: input.tagIds }),
      };
      const files = Object.keys(filing).length > 0;
      let folderId: string | null | undefined;
      if (files) {
        if (!organization) {
          throw new ServiceError("INVALID_INPUT", "This server cannot file uploads.");
        }
        ({ folderId } = organization.checkAssignment(filing, input.createdBy));
      }
      // Checked again when filed: the version write awaits, and access to the
      // folder can change meanwhile.
      const file = (artifactId: string, what: { folderId?: unknown; tagIds?: unknown }) => {
        if (Object.keys(what).length > 0) {
          organization?.setArtifactOrganization(artifactId, { ...what, actorId: input.createdBy });
        }
      };

      if (target) {
        const artifact = await store.addVersion({
          artifactId: target.id,
          // A version upload without a description keeps the one it has.
          ...(description === null ? {} : { description }),
          originalFilename,
          content,
          ...(providedMarkdown === null ? {} : { providedMarkdown }),
          ...versionText,
          entrySchema,
          images,
          createdBy: input.createdBy,
          inApp: input.inApp,
          fromMarkdown: isMarkdown,
        });
        if (!artifact) throw new ServiceError("NOT_FOUND", "No such artifact.");
        file(artifact.id, filing);
        const current =
          visibility === undefined
            ? artifact
            : (store.setVisibility(artifact.id, visibility) ?? artifact);
        publish({ type: "artifact.changed", id: artifact.id, ...madePrivate(target, visibility) });
        return { artifact: summary(current, uploader), newArtifact: false };
      }

      const artifact = await store.create({
        title,
        description,
        originalFilename,
        content,
        ...(providedMarkdown === null ? {} : { providedMarkdown }),
        ...versionText,
        entrySchema,
        images,
        // A guest cannot have a private artifact, so the default leaves it shared.
        visibility: visibility ?? (uploader.guest ? "shared" : defaultVisibility),
        // Filed in the same insert, so it is never readable outside its folder.
        ...(folderId === undefined ? {} : { folderId }),
        createdBy: input.createdBy,
        inApp: input.inApp,
        fromMarkdown: isMarkdown,
      });
      file(artifact.id, input.tagIds === undefined ? {} : { tagIds: input.tagIds });
      publish({ type: "artifact.created", id: artifact.id });
      return { artifact: summary(artifact, uploader), newArtifact: true };
    },

    versions(id, viewer) {
      const { reader } = openToReview(id, viewer);
      return store.versions(id).map((version) => toVersionSummary(version, reader));
    },

    setVisibility(id, visibility, actorId) {
      const checked = readVisibility(visibility);
      const { artifact: before, reader } = open(id, { userId: actorId });
      refuseGuestVisibility(reader);
      requireCreator(before, actorId);
      const artifact = store.setVisibility(id, checked);
      if (!artifact) throw new ServiceError("NOT_FOUND", "No such artifact.");
      publish({ type: "artifact.changed", id, ...madePrivate(before, checked) });
      return summary(artifact, reader);
    },

    shareToken(id, actorId) {
      const artifact = visible(id, { userId: actorId });
      return publicLinks ? artifact.shareToken : null;
    },

    canMakeLinkReadOnly(id, actorId) {
      const { artifact, reader } = open(id, { userId: actorId });
      return (
        publicLinks &&
        !reader.guest &&
        artifact.shareToken !== null &&
        !artifact.shareReadOnly &&
        madeLink(artifact, actorId)
      );
    },

    // A private artifact is visible only to its creator, so only they get past
    // `visible` to share it.
    createShareLink(id, actorId, options = {}) {
      if (!publicLinks) {
        throw new ServiceError("FORBIDDEN", "This deployment does not allow public links.");
      }
      const opened = open(id, { userId: actorId });
      const { reader } = opened;
      refuseGuestLinks(reader);
      let { artifact } = opened;
      if (
        options.readOnly &&
        artifact.shareToken !== null &&
        !artifact.shareReadOnly &&
        !madeLink(artifact, actorId)
      ) {
        throw new ServiceError(
          "FORBIDDEN",
          "Someone else made this artifact's public link, and only they can make it read-only. " +
            "Revoke it to make a new one.",
        );
      }
      if (artifact.visibility === "private") {
        artifact = store.setVisibility(id, "shared") ?? artifact;
      }
      const token = artifact.shareToken ?? randomBytes(24).toString("base64url");
      const readOnly =
        options.readOnly === true || (artifact.shareToken !== null && artifact.shareReadOnly);
      if (artifact.shareToken === null || readOnly !== artifact.shareReadOnly) {
        artifact = store.setShareToken(id, token, actorId, { ...options, readOnly }) ?? artifact;
      }
      publish({ type: "artifact.changed", id });
      return { artifact: summary(artifact, reader), token };
    },

    revokeShareLink(id, actorId, options = {}) {
      const { reader } = open(id, { userId: actorId });
      refuseGuestLinks(reader);
      const artifact = store.setShareToken(id, null, actorId, options);
      if (!artifact) throw new ServiceError("NOT_FOUND", "No such artifact.");
      publish({ type: "artifact.changed", id });
      return summary(artifact, reader);
    },

    sharedArtifact(token) {
      const artifact = summary(
        sharedArtifactOf(token === "" ? null : store.getByShareToken(token)),
      );
      const version = store.getVersion(artifact.currentVersionId);
      return { ...artifact, fromMarkdown: version?.fromMarkdown === true };
    },

    startGuest(shareToken, name) {
      const artifact = sharedArtifactOf(store.getByShareToken(shareToken));
      refuseReadOnlyLink(artifact);
      const checked = typeof name === "string" ? name.trim() : "";
      if (
        checked === "" ||
        checked.length > GUEST_NAME_MAX_LENGTH ||
        /[\p{Cc}\p{Cf}]/u.test(checked)
      ) {
        throw new ServiceError(
          "INVALID_INPUT",
          `A name is 1 to ${GUEST_NAME_MAX_LENGTH} characters.`,
        );
      }
      if (!guestStarts.allow(artifact.id)) {
        throw new ServiceError("RATE_LIMITED", "Too many people at once. Try again shortly.");
      }
      return {
        artifactId: artifact.id,
        guestId: randomBytes(16).toString("base64url"),
        name: checked,
      };
    },

    sharedEntries(shareToken) {
      const artifact = sharedArtifactOf(store.getByShareToken(shareToken));
      const schema = entryStore.schema(artifact.currentVersionId);
      return {
        entries: listEntries(artifact).map(publicEntry),
        schema: schema === null ? null : JSON.parse(schema),
        varda: vardaStatus(artifact),
        prAuthorId: prAuthors?.userIdOf(artifact.id) ?? null,
      };
    },

    setGuestEntry(shareToken, guest, key, value) {
      const { artifact, authorId } = guestWrite(shareToken, guest, key);
      const entry = writeEntry(artifact, { authorId, key, value, guestName: guest.name });
      const parsed = entrySchema(artifact.currentVersionId);
      return publicEntry(
        parsed && isCommentKey(parsed, key) ? { ...entry, format: "comment" as const } : entry,
      );
    },

    clearGuestEntry(shareToken, guest, key) {
      const { artifact, authorId } = guestWrite(shareToken, guest, key);
      limitWrites(artifact.id, authorId);
      const { removed, row } = entryStore.remove(
        artifact.id,
        authorId,
        key,
        vardaRow(artifact, key, "clear"),
      );
      if (removed) publish({ type: "entry.changed", artifactId: artifact.id });
      announce(row);
    },

    // Every admitted user who can see an artifact may move its status, archive
    // it, restore it, and comment on it. There are no roles here, so the record
    // of who did what is what matters, and every change carries the actor.
    setStatus(id, status, actorId, options) {
      const { reader } = open(id, { userId: actorId });
      const artifact = store.setStatus(id, status, actorId, options);
      if (!artifact) throw new ServiceError("NOT_FOUND", "No such artifact.");
      publish({ type: "artifact.changed", id });
      return summary(artifact, reader);
    },

    setArchived(id, archived, actorId, options) {
      const { reader } = open(id, { userId: actorId });
      const artifact = store.setArchived(id, archived, actorId, options);
      if (!artifact) throw new ServiceError("NOT_FOUND", "No such artifact.");
      publish({ type: "artifact.changed", id });
      return summary(artifact, reader);
    },

    comments(id, viewer) {
      const { reader } = openToReview(id, viewer);
      const comments = commentStore.list(id);
      return reader.guest ? comments.map(withoutEmail) : comments;
    },

    readCommentIds(id, viewer) {
      reviewable(id, viewer);
      return viewer.userId === null ? [] : commentStore.readIds(viewer.userId, id);
    },

    markCommentsRead(id, userId, commentIds) {
      reviewable(id, { userId });
      if (commentIds.length > COMMENT_READ_BATCH) {
        throw new ServiceError(
          "INVALID_INPUT",
          `Mark at most ${COMMENT_READ_BATCH} comments read at once.`,
        );
      }
      commentStore.markRead(userId, id, commentIds);
    },

    addComment(id, input) {
      const artifact = reviewable(id, { userId: input.authorId });
      const body = input.body.trim();
      if (body === "") throw new ServiceError("INVALID_INPUT", "Write something first.");
      if (body.length > COMMENT_MAX_LENGTH) {
        throw new ServiceError(
          "INVALID_INPUT",
          `A comment is at most ${COMMENT_MAX_LENGTH} characters.`,
        );
      }
      const anchor = validateAnchor(input.anchor);
      const parentId = input.parentId ?? null;
      let versionId = input.versionId ?? artifact.currentVersionId;
      if (parentId !== null) {
        if (anchor) {
          throw new ServiceError("INVALID_INPUT", "A reply belongs to its thread's passage.");
        }
        const parent = commentStore.get(parentId);
        if (!parent || parent.artifactId !== id) {
          throw new ServiceError("NOT_FOUND", "That comment does not exist.");
        }
        if (parent.parentId !== null) {
          throw new ServiceError("INVALID_INPUT", "Reply to the comment that started the thread.");
        }
        // A thread stays on the version it started on.
        versionId = parent.versionId;
      } else if (versionId !== artifact.currentVersionId) {
        requireVersion(store, id, versionId);
      }
      const comment = commentStore.add({
        artifactId: id,
        versionId,
        authorId: input.authorId,
        body,
        anchor,
        parentId,
        inApp: input.inApp,
      });
      publish({ type: "comment.changed", artifactId: id });
      return comment;
    },

    deleteComment(id, commentId, actorId) {
      reviewable(id, { userId: actorId });
      const comment = commentStore.get(commentId);
      if (!comment || comment.artifactId !== id) {
        throw new ServiceError("NOT_FOUND", "No such comment.");
      }
      // A comment cannot be edited. Its author can remove it; nobody else can.
      if (comment.author.id !== actorId) {
        throw new ServiceError("FORBIDDEN", "Only the author can remove a comment.");
      }
      // The guard above and the store's own author condition have to agree.
      // If they ever stop agreeing, say so rather than report a delete that
      // did not happen.
      if (!commentStore.remove(commentId, actorId)) {
        throw new ServiceError("NOT_FOUND", "No such comment.");
      }
      publish({ type: "comment.changed", artifactId: id });
    },

    // Like an artifact's status, anyone who can comment can solve or reopen a thread.
    setCommentSolved(id, commentId, solved, actorId, options) {
      const { reader } = openToReview(id, { userId: actorId });
      const comment = commentStore.get(commentId);
      if (!comment || comment.artifactId !== id) {
        throw new ServiceError("NOT_FOUND", "No such comment.");
      }
      if (comment.parentId !== null) {
        throw new ServiceError("INVALID_INPUT", "Solve the comment that started the thread.");
      }
      const updated = commentStore.setSolved(commentId, solved, actorId, options);
      if (!updated) throw new ServiceError("NOT_FOUND", "No such comment.");
      publish({ type: "comment.changed", artifactId: id });
      return reader.guest ? withoutEmail(updated) : updated;
    },

    // A reaction never touches the thread's solved state and never subscribes the actor.
    reactToComment(id, commentId, { emoji, reacted, actorId }) {
      const { reader } = openToReview(id, { userId: actorId });
      const forReader = (comment: Comment) => (reader.guest ? withoutEmail(comment) : comment);
      const comment = commentStore.get(commentId);
      if (!comment || comment.artifactId !== id) {
        throw new ServiceError("NOT_FOUND", "No such comment.");
      }
      if (!isReactionEmoji(emoji)) {
        throw new ServiceError("INVALID_INPUT", "React with one emoji.");
      }
      if (!commentStore.react({ commentId, authorId: actorId, emoji, reacted })) {
        return forReader(comment);
      }
      publish({ type: "comment.changed", artifactId: id });
      const updated = commentStore.get(commentId);
      if (!updated) throw new ServiceError("NOT_FOUND", "No such comment.");
      return forReader(updated);
    },

    entries(id, viewer) {
      const { artifact, reader } = openToReview(id, viewer);
      const schema = entryStore.schema(artifact.currentVersionId);
      const entries = listEntries(artifact);
      return {
        entries: reader.guest
          ? entries.map((entry) => ({ ...entry, author: { ...entry.author, email: null } }))
          : entries,
        schema: schema === null ? null : JSON.parse(schema),
        varda: vardaStatus(artifact),
        prAuthorId: prAuthors?.userIdOf(artifact.id) ?? null,
      };
    },

    setEntry(id, input) {
      const artifact = writableKey(id, input.authorId, input.key);
      return writeEntry(artifact, input);
    },

    clearEntry(id, input) {
      const artifact = writableKey(id, input.authorId, input.key);
      limitWrites(id, input.authorId);
      const { removed, row } = entryStore.remove(
        id,
        input.authorId,
        input.key,
        vardaRow(artifact, input.key, "clear"),
      );
      if (removed) publish({ type: "entry.changed", artifactId: id });
      announce(row);
    },

    async markdown(id, viewer, versionId) {
      const { artifact, reader } = openToReview(id, viewer);
      const version = requireVersion(store, id, versionId ?? artifact.currentVersionId);
      return { artifact: summary(artifact, reader), ...(await versionMarkdown(version)) };
    },

    async source(id, viewer, versionId) {
      const { artifact, reader } = openToReview(id, viewer);
      const version = requireVersion(store, id, versionId ?? artifact.currentVersionId);
      const content = await readSource(store, version.id);
      return {
        artifact: summary(artifact, reader),
        version: toVersionSummary(version, reader),
        content,
      };
    },

    async image(id, viewer, versionId, name) {
      reviewable(id, viewer);
      requireVersion(store, id, versionId);
      try {
        const result = await store.readVersionImage(versionId, name);
        if (!result) throw new ServiceError("NOT_FOUND", "No such image in this version.");
        return { contentType: result.image.contentType, content: result.content };
      } catch (cause) {
        if (cause instanceof ContentMissingError) {
          throw new ServiceError("CONTENT_MISSING", "This image is not available.");
        }
        throw cause;
      }
    },
  };
}

function parseVisibility(visibility: unknown): ArtifactVisibility {
  if (!VISIBILITIES.includes(visibility as ArtifactVisibility)) {
    throw new ServiceError("INVALID_INPUT", 'visibility is "shared" or "private".');
  }
  return visibility as ArtifactVisibility;
}

function requireCreator(artifact: Artifact, actorId: string) {
  if (artifact.createdBy !== actorId) {
    throw new ServiceError("FORBIDDEN", "Only the artifact's creator can change its visibility.");
  }
}

/** A comment as a guest reads it: a guest sees nobody's email address. */
function withoutEmail(comment: Comment): Comment {
  return { ...comment, author: { ...comment.author, email: null } };
}

/** The version, which has to belong to the artifact it was asked for under. */
function requireVersion(store: ArtifactStore, artifactId: string, versionId: string) {
  const version = store.getVersion(versionId);
  if (!version || version.artifactId !== artifactId) {
    throw new ServiceError("NOT_FOUND", "No such version of this artifact.");
  }
  return version;
}

/** One version's stored bytes, with a missing file reported as such. */
async function readSource(store: ArtifactStore, versionId: string): Promise<Uint8Array> {
  try {
    const result = await store.readVersionContent(versionId);
    if (!result) throw new ServiceError("NOT_FOUND", "No such version of this artifact.");
    return result.content;
  } catch (cause) {
    if (cause instanceof ContentMissingError) {
      throw new ServiceError("CONTENT_MISSING", "This artifact's content is not available.");
    }
    throw cause;
  }
}

function readTitle(
  given: string | null | undefined,
  text: string,
  isMarkdown: boolean,
  targetTitle?: string,
): string {
  const provided = given?.trim();
  if (provided) {
    if (provided.length > TITLE_MAX_LENGTH) {
      throw new ServiceError(
        "INVALID_INPUT",
        `The title is longer than ${TITLE_MAX_LENGTH} characters.`,
      );
    }
    return provided;
  }
  // A derived title is truncated rather than refused: the uploader did not
  // write it and cannot be asked to shorten it.
  const derived = isMarkdown ? titleFromMarkdown(text) : titleFromHtml(text);
  if (derived) return derived;
  if (targetTitle) return targetTitle;
  throw new ServiceError(
    "TITLE_REQUIRED",
    isMarkdown
      ? "Give the artifact a title, or start the Markdown with a heading."
      : "Give the artifact a title, or upload a document with a <title> element.",
  );
}

function titleFromMarkdown(markdown: string): string | null {
  const heading = markdown.match(/^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m)?.[1]?.trim();
  return heading?.slice(0, TITLE_MAX_LENGTH) || null;
}

function readDescription(given: string | null | undefined): string | null {
  const description = given?.trim();
  if (!description) return null;
  if (description.length > DESCRIPTION_MAX_LENGTH) {
    throw new ServiceError(
      "INVALID_INPUT",
      `The description is longer than ${DESCRIPTION_MAX_LENGTH} characters.`,
    );
  }
  return description;
}

/**
 * The checked schema text a page declares, or null. A broken schema refuses the
 * upload, and so does a key marked for Varda when the integration is off.
 */
function readEntrySchema(html: string, varda: boolean): string | null {
  try {
    const text = extractEntrySchema(html);
    if (text === null) return null;
    const marked = parseEntrySchema(text).rules.find((rule) => rule.varda);
    if (marked && !varda) {
      throw new ServiceError(
        "INVALID_INPUT",
        `The portego-entries schema: ${marked.template}: "varda" needs the Varda integration, which this deployment does not have.`,
      );
    }
    return text;
  } catch (cause) {
    if (cause instanceof EntrySchemaError) {
      throw new ServiceError("INVALID_INPUT", `The portego-entries schema: ${cause.message}`);
    }
    throw cause;
  }
}

/**
 * Counts writes per key in a sliding window. In memory, like the event bus:
 * one process serves every client.
 */
function createWriteLimiter(limit: number, windowMs: number) {
  const recent = new Map<string, number[]>();
  return {
    allow(key: string): boolean {
      const now = Date.now();
      if (recent.size > 10_000) {
        for (const [other, times] of recent) {
          if (times.every((time) => now - time >= windowMs)) recent.delete(other);
        }
      }
      const times = (recent.get(key) ?? []).filter((time) => now - time < windowMs);
      if (times.length >= limit) {
        recent.set(key, times);
        return false;
      }
      times.push(now);
      recent.set(key, times);
      return true;
    },
  };
}

function publicEntry(entry: Entry & { format?: "comment" }): PublicEntry {
  return {
    key: entry.key,
    value: entry.value,
    updatedAt: entry.updatedAt,
    author: {
      id: entry.author.id,
      name: entry.author.name,
      ...(entry.author.guest && { guest: true as const }),
    },
    ...(entry.format && { format: entry.format }),
  };
}
