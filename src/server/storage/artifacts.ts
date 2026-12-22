import type { Database } from "bun:sqlite";
import { EVERY_FOLDER, type FolderScope } from "../access/reader.ts";
import {
  readContent,
  readImage,
  removeArtifactImages,
  removeContent,
  writeContent,
  writeImage,
} from "./content.ts";
import { JOIN_DISPLAY_NAME, USER_NAME } from "./names.ts";
import { READABLE, readableBy } from "./readable.ts";
import { matchingArtifactIds, ROOT_FOLDER_ID } from "./search.ts";
import { follow } from "./subscriptions.ts";

/**
 * Workflow state. `solved` means the question the artifact was shared for has
 * an answer. Archiving is separate, so a solved artifact can also be archived,
 * and archiving one does not claim it was solved.
 */
export type ArtifactStatus = "open" | "solved";

/** A private artifact is visible only to its creator. */
export type ArtifactVisibility = "shared" | "private";

export type Artifact = {
  id: string;
  title: string;
  description: string | null;
  originalFilename: string;
  storageKey: string;
  sha256: string;
  byteSize: number;
  createdBy: string;
  /** Joined from the user table, for display. */
  createdByName: string;
  createdByEmail: string;
  createdAt: Date;
  updatedAt: Date;
  status: ArtifactStatus;
  statusChangedAt: Date | null;
  statusChangedBy: string | null;
  archivedAt: Date | null;
  archivedBy: string | null;
  visibility: ArtifactVisibility;
  /** The secret in the artifact's public link. Null when it has none. A private artifact has none. */
  shareToken: string | null;
  /** Whether the public link refuses entries. Means nothing without a `shareToken`. */
  shareReadOnly: boolean;
  folderId: string | null;
  /** How many versions exist. The current one is the highest numbered. */
  versionCount: number;
  currentVersionId: string;
};

/**
 * One upload of an artifact. The artifact row mirrors the columns of its
 * current version, so every read that does not care about history is a
 * single-table read.
 */
export type ArtifactVersion = {
  id: string;
  artifactId: string;
  number: number;
  originalFilename: string;
  storageKey: string;
  sha256: string;
  byteSize: number;
  createdBy: string;
  createdByName: string;
  createdByEmail: string;
  createdAt: Date;
  /** Uploaded in the web app, not by an agent or a ticket. */
  inApp: boolean;
  /** Uploaded as Markdown, so Portego wrote all of its HTML and none of it is the author's script. */
  fromMarkdown: boolean;
};

/** An image already checked by the caller: its type comes from its bytes. */
export type VersionImageInput = {
  name: string;
  bytes: Uint8Array;
  extension: string;
  contentType: string;
};

export type VersionImage = {
  versionId: string;
  name: string;
  storageKey: string;
  sha256: string;
  contentType: string;
  byteSize: number;
};

export type CreateArtifactInput = {
  title: string;
  description?: string | null;
  originalFilename: string;
  content: Uint8Array;
  /** Markdown supplied with this version, instead of generated from its HTML. */
  providedMarkdown?: string;
  /** Markdown converted from this version's HTML, cached so it is not converted again. */
  generatedMarkdown?: { markdown: string; empty: boolean; converterVersion: string };
  /** The plain text search matches for this version, and what produced it. */
  searchText?: { text: string; textVersion: string };
  /** The entry schema this version declares, already checked. */
  entrySchema?: string | null;
  images?: VersionImageInput[];
  visibility?: ArtifactVisibility;
  /** Already checked by the caller. */
  folderId?: string | null;
  /** Taken from the session by the caller. Never from the request body. */
  createdBy: string;
  /** Made in the web app, not by an agent or a ticket. */
  inApp?: boolean;
  /** `content` is Portego's rendering of uploaded Markdown. */
  fromMarkdown?: boolean;
};

export type AddVersionInput = {
  artifactId: string;
  /** Undefined keeps the artifact's description. Null clears it. */
  description?: string | null;
  originalFilename: string;
  content: Uint8Array;
  /** Markdown supplied with this version, instead of generated from its HTML. */
  providedMarkdown?: string;
  /** Markdown converted from this version's HTML, cached so it is not converted again. */
  generatedMarkdown?: { markdown: string; empty: boolean; converterVersion: string };
  /** The plain text search matches for this version, and what produced it. */
  searchText?: { text: string; textVersion: string };
  /** The entry schema this version declares, already checked. */
  entrySchema?: string | null;
  images?: VersionImageInput[];
  createdBy: string;
  /** Made in the web app, not by an agent or a ticket. */
  inApp?: boolean;
  /** `content` is Portego's rendering of uploaded Markdown. */
  fromMarkdown?: boolean;
};

/** How a listing is ordered. The default is the most recently updated first. */
export type ListSort =
  | "updated-desc"
  | "updated-asc"
  | "created-desc"
  | "created-asc"
  | "title-asc"
  | "title-desc";

export const LIST_SORTS: readonly ListSort[] = [
  "updated-desc",
  "updated-asc",
  "created-desc",
  "created-asc",
  "title-asc",
  "title-desc",
];

export const DEFAULT_LIST_SORT: ListSort = "updated-desc";

export type TagMatch = "all" | "any";

export { ROOT_FOLDER_ID };

export type ListOptions = {
  limit?: number;
  cursor?: string | null;
  sort?: ListSort | null;
  /**
   * Matches title, description, the current version's text, and comments.
   * Absent or empty means no filter.
   */
  query?: string | null;
  status?: ArtifactStatus | null;
  /** Filters to artifacts filed directly in this folder, or in none for `ROOT_FOLDER_ID`. */
  folderId?: string | null;
  /** Filters by tag ids. All selected tags must match unless tagMatch is any. */
  tagIds?: string[];
  tagMatch?: TagMatch;
  /** Archived artifacts are left out unless they are asked for. */
  includeArchived?: boolean;
  /** Other people's private artifacts are left out. Null leaves out every private one. */
  viewerId: string | null;
  /** Artifacts in other folders are left out. Every folder when absent. */
  folderScope?: FolderScope;
};

/** What the viewer has seen of a listed artifact. */
export type ReadState = {
  /** The newest version they opened or uploaded. Null if they never did. */
  seenVersion: number | null;
  /** Every comment, solved threads included. */
  commentCount: number;
  /** Comments by others in open threads that the viewer has not read in the comments panel. */
  newCommentCount: number;
};

export type ListResult = {
  items: Artifact[];
  nextCursor: string | null;
  /** By artifact id. Without a viewer nothing is seen and nothing is new. */
  reads: Map<string, ReadState>;
};

export const DEFAULT_PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 100;

/** The metadata row exists, but its bytes are not on disk. */
export class ContentMissingError extends Error {
  constructor(readonly artifactId: string) {
    super(`Artifact ${artifactId} has no stored content`);
    this.name = "ContentMissingError";
  }
}

export class InvalidCursorError extends Error {
  constructor() {
    super("The pagination cursor is not valid");
    this.name = "InvalidCursorError";
  }
}

type Row = {
  id: string;
  title: string;
  description: string | null;
  originalFilename: string;
  storageKey: string;
  sha256: string;
  byteSize: number;
  createdBy: string;
  createdByName: string;
  createdByEmail: string;
  createdAt: number;
  updatedAt: number;
  status: ArtifactStatus;
  statusChangedAt: number | null;
  statusChangedBy: string | null;
  archivedAt: number | null;
  archivedBy: string | null;
  visibility: ArtifactVisibility;
  shareToken: string | null;
  shareReadOnly: number;
  folderId: string | null;
  trashedAt: number | null;
  trashedBy: string | null;
  trashBatch: string | null;
  versionCount: number;
  currentVersionId: string;
};

type VersionRow = {
  id: string;
  artifactId: string;
  number: number;
  originalFilename: string;
  storageKey: string;
  sha256: string;
  byteSize: number;
  createdBy: string;
  createdByName: string;
  createdByEmail: string;
  createdAt: number;
  inApp: number;
  fromMarkdown: number;
};

/** Artifact columns plus the creator's name and version facts, which every read needs. */
const SELECT_ARTIFACT = `
  select artifacts.*, ${USER_NAME} as createdByName, "user".email as createdByEmail,
    (select count(*) from artifactVersions where artifactVersions.artifactId = artifacts.id)
      as versionCount,
    (select id from artifactVersions where artifactVersions.artifactId = artifacts.id
      order by number desc limit 1) as currentVersionId
  from artifacts join "user" on "user".id = artifacts.createdBy ${JOIN_DISPLAY_NAME}`;

const SELECT_VERSION = `
  select artifactVersions.*, ${USER_NAME} as createdByName, "user".email as createdByEmail
  from artifactVersions join "user" on "user".id = artifactVersions.createdBy
    ${JOIN_DISPLAY_NAME}`;

function toArtifact({ trashedAt: _at, trashedBy: _by, trashBatch: _batch, ...row }: Row): Artifact {
  return {
    ...row,
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
    statusChangedAt: row.statusChangedAt === null ? null : new Date(row.statusChangedAt),
    archivedAt: row.archivedAt === null ? null : new Date(row.archivedAt),
    shareReadOnly: row.shareReadOnly === 1,
  };
}

function toVersion(row: VersionRow): ArtifactVersion {
  return {
    ...row,
    createdAt: new Date(row.createdAt),
    inApp: row.inApp === 1,
    fromMarkdown: row.fromMarkdown === 1,
  };
}

type Order = { column: string; direction: "asc" | "desc"; key: (row: Row) => string | number };

const ORDERS: Record<ListSort, Order> = {
  "updated-desc": { column: "artifacts.updatedAt", direction: "desc", key: (row) => row.updatedAt },
  "updated-asc": { column: "artifacts.updatedAt", direction: "asc", key: (row) => row.updatedAt },
  "created-desc": { column: "artifacts.createdAt", direction: "desc", key: (row) => row.createdAt },
  "created-asc": { column: "artifacts.createdAt", direction: "asc", key: (row) => row.createdAt },
  "title-asc": {
    column: "artifacts.title collate nocase",
    direction: "asc",
    key: (row) => row.title,
  },
  "title-desc": {
    column: "artifacts.title collate nocase",
    direction: "desc",
    key: (row) => row.title,
  },
};

type Cursor = { sort: ListSort; key: string | number; id: string };

/**
 * The cursor carries the sort key and id of the last row of a page, and the
 * sort that produced it. Ordering is by the sort key and then by id, so rows
 * that share a key still have one fixed order and a page boundary can never
 * skip or repeat a row. A cursor from one sort is refused under another, since
 * its key would land somewhere else in that order.
 */
function encodeCursor(row: Row, sort: ListSort): string {
  const cursor: Cursor = { sort, key: ORDERS[sort].key(row), id: row.id };
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCursor(cursor: string, sort: ListSort): Cursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new InvalidCursorError();
  }
  if (typeof parsed !== "object" || parsed === null) throw new InvalidCursorError();
  const { sort: cursorSort, key, id } = parsed as Partial<Cursor>;
  if (cursorSort !== sort || typeof id !== "string" || id === "") throw new InvalidCursorError();
  const keyIsValid = sort.startsWith("title") ? typeof key === "string" : Number.isSafeInteger(key);
  if (!keyIsValid) throw new InvalidCursorError();
  return { sort, key: key as string | number, id };
}

export type ArtifactStore = {
  create: (input: CreateArtifactInput) => Promise<Artifact>;
  /** Stores new bytes as the next version. Null when the artifact is gone. */
  addVersion: (input: AddVersionInput) => Promise<Artifact | null>;
  /** Highest number first. Empty when the artifact is gone. */
  versions: (artifactId: string) => ArtifactVersion[];
  getVersion: (id: string) => ArtifactVersion | null;
  /**
   * The most recently updated artifact with exactly this title that is not
   * archived and that `viewerId` can see, so a re-upload of a document lands
   * on it as a new version.
   */
  findByTitle: (title: string, viewerId: string, folderScope?: FolderScope) => Artifact | null;
  /** Records the new status and who set it. Null when the artifact is gone. */
  setStatus: (
    id: string,
    status: ArtifactStatus,
    actorId: string,
    options?: { inApp?: boolean },
  ) => Artifact | null;
  /** Archives or restores. Records who did it. Null when the artifact is gone. */
  setArchived: (
    id: string,
    archived: boolean,
    actorId: string,
    options?: { inApp?: boolean },
  ) => Artifact | null;
  /** Making it private also removes its public link. Null when the artifact is gone. */
  setVisibility: (id: string, visibility: ArtifactVisibility) => Artifact | null;
  /** Null removes the public link. Records who did it. Null when the artifact is gone. */
  setShareToken: (
    id: string,
    token: string | null,
    actorId: string,
    options?: { inApp?: boolean; readOnly?: boolean },
  ) => Artifact | null;
  getByShareToken: (token: string) => Artifact | null;
  /** Who made the artifact's latest public link. Null for a link older than the record of who did. */
  linkMaker: (id: string) => string | null;
  countPrivate: () => number;
  list: (options: ListOptions) => ListResult;
  /** Null when the artifact does not exist or is in the trash, as in every read below. */
  get: (id: string) => Artifact | null;
  /** Who may read the artifact, from its row alone. Null when it does not exist. */
  access: (id: string) => Pick<Artifact, "visibility" | "createdBy" | "folderId"> | null;
  /** Null when no such artifact exists. Throws when its bytes are gone. */
  readContent: (id: string) => Promise<{ artifact: Artifact; content: Uint8Array } | null>;
  /** Null when no such version exists. Throws when its bytes are gone. */
  readVersionContent: (
    versionId: string,
  ) => Promise<{ version: ArtifactVersion; content: Uint8Array } | null>;
  /** Every storage key the database knows about, in key order. */
  storageKeys: () => string[];
  /** Null when the version has no image by that name. Throws when its bytes are gone. */
  readVersionImage: (
    versionId: string,
    name: string,
  ) => Promise<{ image: VersionImage; content: Uint8Array } | null>;
  /** Every image storage key the database knows about, in key order. */
  imageStorageKeys: () => string[];
  /**
   * Folds one artifact into another: every version, comment, and entry of
   * `fromId` moves under `intoId`, versions are renumbered by upload time, and the
   * `fromId` row is removed. Null when either artifact is gone.
   */
  mergeInto: (intoId: string, fromId: string) => Artifact | null;
};

export function createArtifactStore(options: {
  database: Database;
  dataDir: string;
}): ArtifactStore {
  const { database, dataDir } = options;

  const get = (id: string): Artifact | null => {
    const row = database
      .query(`${SELECT_ARTIFACT} where artifacts.id = ? and artifacts.trashedAt is null`)
      .get(id) as Row | null;
    return row ? toArtifact(row) : null;
  };

  // Status and archive state live on the artifact row, which keeps only the
  // latest change. The activity feed needs each one.
  const recordStatusChange = (
    artifactId: string,
    change: "solved" | "reopened" | "archived" | "restored",
    actorId: string,
    at: number,
    options: { inApp?: boolean },
  ) => {
    database
      .query(
        `insert into artifactStatusChanges (id, artifactId, change, actorId, createdAt, inApp)
         values (?, ?, ?, ?, ?, ?)`,
      )
      .run(Bun.randomUUIDv7(), artifactId, change, actorId, at, options.inApp ? 1 : 0);
  };

  const getVersion = (id: string): ArtifactVersion | null => {
    const row = database
      .query(`${SELECT_VERSION} where artifactVersions.id = ?`)
      .get(id) as VersionRow | null;
    return row ? toVersion(row) : null;
  };

  // Prepared on each call: the store can be created before the schema exists.
  const insertVersion = () =>
    database.query(
      `insert into artifactVersions
         (id, artifactId, number, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt,
          entrySchema, inApp, fromMarkdown)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

  const readStates = (viewerId: string | null, ids: string[]): Map<string, ReadState> => {
    if (ids.length === 0) return new Map();
    const rows = database
      .query(
        `select artifacts.id, artifactReads.versionNumber as seenVersion,
           (select count(*) from artifactComments
             where artifactComments.artifactId = artifacts.id) as commentCount,
           (select count(*) from artifactComments
               join artifactComments root
                 on root.id = coalesce(artifactComments.parentId, artifactComments.id)
             where artifactComments.artifactId = artifacts.id and artifactComments.authorId != ?
               and root.solvedAt is null
               and not exists (select 1 from commentReads
                 where commentReads.commentId = artifactComments.id
                   and commentReads.userId = ?)) as newCommentCount
         from artifacts left join artifactReads
           on artifactReads.artifactId = artifacts.id and artifactReads.userId = ?
         where artifacts.id in (${ids.map(() => "?").join(", ")})`,
      )
      .all(viewerId, viewerId, viewerId, ...ids) as (ReadState & { id: string })[];
    return new Map(rows.map(({ id, ...state }) => [id, state]));
  };

  // An upload counts as seen by its uploader, whatever the channel. It is not
  // a visit, so seenAt stays as it is.
  const markUploadSeen = (userId: string, artifactId: string, versionNumber: number) =>
    database
      .query(
        `insert into artifactReads (userId, artifactId, versionNumber) values (?, ?, ?)
         on conflict (userId, artifactId) do update
           set versionNumber = max(versionNumber, excluded.versionNumber)`,
      )
      .run(userId, artifactId, versionNumber);

  const insertImage = () =>
    database.query(
      `insert into artifactImages (versionId, name, storageKey, sha256, contentType, byteSize)
       values (?, ?, ?, ?, ?, ?)`,
    );

  // Images are stored under the artifact they were uploaded to. A merge moves
  // the version rows and leaves the files where they are.
  const writeImages = async (artifactId: string, images: VersionImageInput[] = []) => {
    const stored = [];
    for (const image of images) {
      const file = await writeImage(dataDir, artifactId, image.bytes, image.extension);
      stored.push({ ...file, name: image.name, contentType: image.contentType });
    }
    return stored;
  };

  const insertImages = (versionId: string, images: Awaited<ReturnType<typeof writeImages>>) => {
    for (const image of images) {
      insertImage().run(
        versionId,
        image.name,
        image.storageKey,
        image.sha256,
        image.contentType,
        image.byteSize,
      );
    }
  };

  const insertMarkdown = () =>
    database.query(
      `insert into artifactMarkdown
         (versionId, converterVersion, sourceSha256, markdown, isEmpty, generatedAt)
       values (?, ?, ?, ?, ?, ?)`,
    );

  // Called inside the transaction that inserts the version.
  const storeVersionText = (
    versionId: string,
    sha256: string,
    input: CreateArtifactInput | AddVersionInput,
    now: number,
  ) => {
    if (input.providedMarkdown !== undefined) {
      insertMarkdown().run(
        versionId,
        "provided",
        sha256,
        input.providedMarkdown,
        input.providedMarkdown.trim() === "" ? 1 : 0,
        now,
      );
    } else if (input.generatedMarkdown) {
      const { markdown, empty, converterVersion } = input.generatedMarkdown;
      insertMarkdown().run(versionId, converterVersion, sha256, markdown, empty ? 1 : 0, now);
    }
    if (input.searchText !== undefined) {
      database
        .query(
          "insert into searchDocuments (kind, refId, body, textVersion) values ('version', ?, ?, ?)",
        )
        .run(versionId, input.searchText.text, input.searchText.textVersion);
    }
  };

  return {
    get,
    getVersion,

    access(id) {
      return database
        .query(
          "select visibility, createdBy, folderId from artifacts where id = ? and trashedAt is null",
        )
        .get(id) as Pick<Artifact, "visibility" | "createdBy" | "folderId"> | null;
    },

    async create(input) {
      const id = Bun.randomUUIDv7();
      // The bytes land on disk first. Metadata is committed only after that
      // succeeds, so a failed write cannot leave a row pointing at nothing.
      const stored = await writeContent(dataDir, id, input.content);
      const now = Date.now();

      try {
        const images = await writeImages(id, input.images);
        // Version 1 shares the artifact's id, which is what its storage key
        // was derived from.
        database.transaction(() => {
          database
            .query(
              `insert into artifacts
                 (id, title, description, originalFilename, storageKey, sha256, byteSize,
                  createdBy, createdAt, updatedAt, visibility, folderId)
               values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              id,
              input.title,
              input.description ?? null,
              input.originalFilename,
              stored.storageKey,
              stored.sha256,
              stored.byteSize,
              input.createdBy,
              now,
              now,
              input.visibility ?? "shared",
              input.folderId ?? null,
            );
          insertVersion().run(
            id,
            id,
            1,
            input.originalFilename,
            stored.storageKey,
            stored.sha256,
            stored.byteSize,
            input.createdBy,
            now,
            input.entrySchema ?? null,
            input.inApp ? 1 : 0,
            input.fromMarkdown ? 1 : 0,
          );
          follow(database, {
            userId: input.createdBy,
            artifactId: id,
            reason: "uploaded",
            at: now,
          });
          markUploadSeen(input.createdBy, id, 1);
          insertImages(id, images);
          storeVersionText(id, stored.sha256, input, now);
        })();
      } catch (cause) {
        // Nothing references the files yet, so removing them here keeps the
        // failure from leaving an orphan behind.
        await removeContent(dataDir, stored.storageKey).catch(() => {});
        await removeArtifactImages(dataDir, id).catch(() => {});
        throw cause;
      }

      const created = get(id);
      if (!created) throw new Error(`Artifact ${id} disappeared right after it was written`);
      return created;
    },

    async addVersion(input) {
      if (!get(input.artifactId)) return null;
      const id = Bun.randomUUIDv7();
      const stored = await writeContent(dataDir, id, input.content);
      const now = Date.now();

      // An image file another version shares is never removed on failure, so
      // one that nothing ends up referencing is left for the reconcile report.
      try {
        const images = await writeImages(input.artifactId, input.images);
        // The number is read and written in one transaction, so two uploads
        // arriving together cannot both become the same version.
        const changed = database.transaction(() => {
          const last = database
            .query("select max(number) as number from artifactVersions where artifactId = ?")
            .get(input.artifactId) as { number: number | null };
          if (last.number === null) return false;
          insertVersion().run(
            id,
            input.artifactId,
            last.number + 1,
            input.originalFilename,
            stored.storageKey,
            stored.sha256,
            stored.byteSize,
            input.createdBy,
            now,
            input.entrySchema ?? null,
            input.inApp ? 1 : 0,
            input.fromMarkdown ? 1 : 0,
          );
          follow(database, {
            userId: input.createdBy,
            artifactId: input.artifactId,
            reason: "uploaded",
            at: now,
          });
          markUploadSeen(input.createdBy, input.artifactId, last.number + 1);
          insertImages(id, images);
          storeVersionText(id, stored.sha256, input, now);
          const description = input.description === undefined ? "artifacts.description" : "?";
          const parameters: (string | number | null)[] = [
            input.originalFilename,
            stored.storageKey,
            stored.sha256,
            stored.byteSize,
            now,
          ];
          if (input.description !== undefined) parameters.push(input.description);
          parameters.push(input.artifactId);
          database
            .query(
              `update artifacts set originalFilename = ?, storageKey = ?, sha256 = ?,
                 byteSize = ?, updatedAt = ?, description = ${description}
               where id = ?`,
            )
            .run(...parameters);
          return true;
        })();
        if (!changed) {
          await removeContent(dataDir, stored.storageKey).catch(() => {});
          return null;
        }
      } catch (cause) {
        await removeContent(dataDir, stored.storageKey).catch(() => {});
        throw cause;
      }

      return get(input.artifactId);
    },

    versions(artifactId) {
      const rows = database
        .query(
          `${SELECT_VERSION} where artifactVersions.artifactId = ?
           order by artifactVersions.number desc`,
        )
        .all(artifactId) as VersionRow[];
      return rows.map(toVersion);
    },

    findByTitle(title, viewerId, folderScope = EVERY_FOLDER) {
      const row = database
        .query(
          `${SELECT_ARTIFACT} where artifacts.title = ? and artifacts.archivedAt is null
             and ${READABLE}
           order by artifacts.updatedAt desc, artifacts.id desc limit 1`,
        )
        .get(title, ...readableBy(viewerId, folderScope)) as Row | null;
      return row ? toArtifact(row) : null;
    },

    setVisibility(id, visibility) {
      database
        .query(
          `update artifacts set visibility = ?1, updatedAt = ?2,
             shareToken = case when ?1 = 'private' then null else shareToken end
           where id = ?3`,
        )
        .run(visibility, Date.now(), id);
      return get(id);
    },

    setShareToken(id, token, actorId, options = {}) {
      const now = Date.now();
      database.transaction(() => {
        const before = get(id);
        database
          .query(
            "update artifacts set shareToken = ?, shareReadOnly = ?, updatedAt = ? where id = ?",
          )
          .run(token, options.readOnly ? 1 : 0, now, id);
        if (before && (before.shareToken === null) !== (token === null)) {
          database
            .query(
              `insert into artifactLinkChanges (id, artifactId, change, actorId, createdAt, inApp)
               values (?, ?, ?, ?, ?, ?)`,
            )
            .run(
              Bun.randomUUIDv7(),
              id,
              token === null ? "revoked" : "created",
              actorId,
              now,
              options.inApp ? 1 : 0,
            );
        }
      })();
      return get(id);
    },

    getByShareToken(token) {
      const row = database
        .query(`${SELECT_ARTIFACT} where artifacts.shareToken = ? and artifacts.trashedAt is null`)
        .get(token) as Row | null;
      return row ? toArtifact(row) : null;
    },

    linkMaker(id) {
      const row = database
        .query(
          `select actorId from artifactLinkChanges where artifactId = ? and change = 'created'
           order by createdAt desc, id desc limit 1`,
        )
        .get(id) as { actorId: string } | null;
      return row?.actorId ?? null;
    },

    countPrivate() {
      const row = database
        .query("select count(*) as count from artifacts where visibility = 'private'")
        .get() as { count: number };
      return row.count;
    },

    setStatus(id, status, actorId, options = {}) {
      const now = Date.now();
      database.transaction(() => {
        const before = get(id);
        database
          .query(
            `update artifacts set status = ?, statusChangedAt = ?, statusChangedBy = ?, updatedAt = ?
             where id = ?`,
          )
          .run(status, now, actorId, now, id);
        if (before && before.status !== status) {
          recordStatusChange(
            id,
            status === "solved" ? "solved" : "reopened",
            actorId,
            now,
            options,
          );
        }
      })();
      return get(id);
    },

    setArchived(id, archived, actorId, options = {}) {
      const now = Date.now();
      database.transaction(() => {
        const before = get(id);
        database
          .query("update artifacts set archivedAt = ?, archivedBy = ?, updatedAt = ? where id = ?")
          .run(archived ? now : null, archived ? actorId : null, now, id);
        if (before && (before.archivedAt !== null) !== archived) {
          recordStatusChange(id, archived ? "archived" : "restored", actorId, now, options);
        }
      })();
      return get(id);
    },

    list(listOptions) {
      const limit = Math.min(Math.max(listOptions.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
      const sort = listOptions.sort ?? DEFAULT_LIST_SORT;
      const order = ORDERS[sort];
      const cursor = listOptions.cursor ? decodeCursor(listOptions.cursor, sort) : null;
      const search = listOptions.query?.trim();

      const conditions: string[] = [READABLE];
      const parameters: (string | number | null)[] = readableBy(
        listOptions.viewerId,
        listOptions.folderScope ?? EVERY_FOLDER,
      );
      if (cursor) {
        const beyond = order.direction === "desc" ? "<" : ">";
        conditions.push(
          `(${order.column} ${beyond} ? or (${order.column} = ? and artifacts.id ${beyond} ?))`,
        );
        parameters.push(cursor.key, cursor.key, cursor.id);
      }
      if (listOptions.status) {
        conditions.push("artifacts.status = ?");
        parameters.push(listOptions.status);
      }
      if (listOptions.folderId === ROOT_FOLDER_ID) {
        conditions.push("artifacts.folderId is null");
      } else if (listOptions.folderId) {
        conditions.push("artifacts.folderId = ?");
        parameters.push(listOptions.folderId);
      }
      if (listOptions.tagIds && listOptions.tagIds.length > 0) {
        const placeholders = listOptions.tagIds.map(() => "?").join(", ");
        if (listOptions.tagMatch === "any") {
          conditions.push(
            `exists (select 1 from artifactTags where artifactTags.artifactId = artifacts.id
              and artifactTags.tagId in (${placeholders}))`,
          );
          parameters.push(...listOptions.tagIds);
        } else {
          conditions.push(
            `artifacts.id in (select artifactId from artifactTags where tagId in (${placeholders})
              group by artifactId having count(distinct tagId) = ?)`,
          );
          parameters.push(...listOptions.tagIds, listOptions.tagIds.length);
        }
      }
      if (!listOptions.includeArchived) {
        conditions.push("artifacts.archivedAt is null");
      }
      const matching = search ? matchingArtifactIds(search) : null;
      if (matching) {
        conditions.push(`artifacts.id in (${matching.sql})`);
        parameters.push(...matching.parameters);
      } else if (search) {
        // A query with no letters or digits matches nothing.
        conditions.push("0");
      }
      const where = conditions.length > 0 ? `where ${conditions.join(" and ")}` : "";

      // One extra row tells us whether another page exists without a count.
      const rows = database
        .query(
          `${SELECT_ARTIFACT} ${where}
           order by ${order.column} ${order.direction}, artifacts.id ${order.direction} limit ?`,
        )
        .all(...parameters, limit + 1) as Row[];

      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map(toArtifact),
        nextCursor: rows.length > limit && last ? encodeCursor(last, sort) : null,
        reads: readStates(
          listOptions.viewerId,
          page.map((row) => row.id),
        ),
      };
    },

    async readContent(id) {
      const artifact = get(id);
      if (!artifact) return null;
      const content = await readContent(dataDir, artifact.storageKey);
      if (!content) throw new ContentMissingError(id);
      return { artifact, content };
    },

    async readVersionContent(versionId) {
      const version = getVersion(versionId);
      if (!version) return null;
      const content = await readContent(dataDir, version.storageKey);
      if (!content) throw new ContentMissingError(version.artifactId);
      return { version, content };
    },

    mergeInto(intoId, fromId) {
      const into = get(intoId);
      const from = get(fromId);
      if (!into || !from || intoId === fromId) return null;

      database.transaction(() => {
        // Both artifacts have a version 1, so the moved versions take negative
        // numbers until everything is renumbered below.
        database
          .query(
            "update artifactVersions set artifactId = ?, number = -number where artifactId = ?",
          )
          .run(intoId, fromId);
        database
          .query("update artifactComments set artifactId = ? where artifactId = ?")
          .run(intoId, fromId);
        database
          .query("update artifactStatusChanges set artifactId = ? where artifactId = ?")
          .run(intoId, fromId);
        database
          .query("update commentStatusChanges set artifactId = ? where artifactId = ?")
          .run(intoId, fromId);
        // Keep every tag from both artifacts. A duplicate pair stays once,
        // then no assignment points at the row the cascade will remove.
        database
          .query(
            `insert or ignore into artifactTags (artifactId, tagId, createdBy, createdAt)
             select ?, tagId, createdBy, createdAt from artifactTags where artifactId = ?`,
          )
          .run(intoId, fromId);
        database.query("delete from artifactTags where artifactId = ?").run(fromId);
        database
          .query(
            `insert or ignore into artifactSubscriptions (userId, artifactId, level, reason, updatedAt)
             select userId, ?, level, reason, updatedAt from artifactSubscriptions where artifactId = ?`,
          )
          .run(intoId, fromId);
        // One value per person per key survives: the one written last.
        database
          .query(
            `insert into artifactEntries (artifactId, authorId, key, value, updatedAt)
             select ?, authorId, key, value, updatedAt from artifactEntries where artifactId = ?
             on conflict (artifactId, authorId, key) do update
               set value = excluded.value, updatedAt = excluded.updatedAt
               where excluded.updatedAt > artifactEntries.updatedAt`,
          )
          .run(intoId, fromId);
        database.query("delete from artifactEntries where artifactId = ?").run(fromId);
        database
          .query(
            `insert into artifactGuestEntries (artifactId, guestId, guestName, key, value, updatedAt)
             select ?, guestId, guestName, key, value, updatedAt from artifactGuestEntries
             where artifactId = ?
             on conflict (artifactId, guestId, key) do update
               set value = excluded.value, updatedAt = excluded.updatedAt
               where excluded.updatedAt > artifactGuestEntries.updatedAt`,
          )
          .run(intoId, fromId);
        database.query("delete from artifactGuestEntries where artifactId = ?").run(fromId);
        // The renumbering below changes which versions a seen version number names.
        database.query("delete from artifactReads where artifactId in (?, ?)").run(intoId, fromId);
        // Nothing points at the old row any more, so the cascade removes nothing.
        database.query("delete from artifacts where id = ?").run(fromId);

        // Renumbered in upload order. Passing every row through a negative
        // number first keeps the (artifactId, number) constraint satisfied.
        const ordered = database
          .query("select id from artifactVersions where artifactId = ? order by createdAt, id")
          .all(intoId) as { id: string }[];
        const renumber = database.query("update artifactVersions set number = ? where id = ?");
        // Below every number the move above could have produced.
        ordered.forEach((row, index) => {
          renumber.run(-(ordered.length + index + 1), row.id);
        });
        ordered.forEach((row, index) => {
          renumber.run(index + 1, row.id);
        });

        const current = ordered.at(-1);
        if (!current) throw new Error(`Artifact ${intoId} has no versions after the merge`);
        database
          .query(
            `update artifacts set
               originalFilename = v.originalFilename, storageKey = v.storageKey,
               sha256 = v.sha256, byteSize = v.byteSize,
               description = coalesce(artifacts.description, ?),
               createdAt = min(artifacts.createdAt, ?),
               updatedAt = max(artifacts.updatedAt, ?)
             from (select * from artifactVersions where id = ?) as v
             where artifacts.id = ?`,
          )
          .run(
            from.description,
            from.createdAt.getTime(),
            from.updatedAt.getTime(),
            current.id,
            intoId,
          );
      })();

      return get(intoId);
    },

    storageKeys() {
      const rows = database
        .query("select storageKey from artifactVersions order by storageKey")
        .all() as { storageKey: string }[];
      return rows.map((row) => row.storageKey);
    },

    async readVersionImage(versionId, name) {
      const row = database
        .query(
          `select artifactImages.*, artifactVersions.artifactId from artifactImages
           join artifactVersions on artifactVersions.id = artifactImages.versionId
           where artifactImages.versionId = ? and artifactImages.name = ?`,
        )
        .get(versionId, name) as (VersionImage & { artifactId: string }) | null;
      if (!row) return null;
      const { artifactId, ...image } = row;
      const content = await readImage(dataDir, image.storageKey);
      if (!content) throw new ContentMissingError(artifactId);
      return { image, content };
    },

    imageStorageKeys() {
      const rows = database
        .query("select distinct storageKey from artifactImages order by storageKey")
        .all() as { storageKey: string }[];
      return rows.map((row) => row.storageKey);
    },
  };
}
