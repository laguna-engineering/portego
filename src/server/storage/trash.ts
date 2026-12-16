import type { Database } from "bun:sqlite";
import type { ArtifactVisibility } from "./artifacts.ts";
import { JOIN_DISPLAY_NAME, USER_NAME } from "./names.ts";

export type TrashedFolder = {
  id: string;
  name: string;
  parentId: string | null;
  trashedAt: Date;
  trashedBy: string;
  trashedByName: string;
  trashBatch: string;
};

export type TrashedArtifact = {
  id: string;
  title: string;
  folderId: string | null;
  visibility: ArtifactVisibility;
  createdBy: string;
  trashedAt: Date;
  trashedBy: string;
  trashedByName: string;
  trashBatch: string;
};

/** What decides who reads an artifact, for counting what a reader could see. */
export type ArtifactAccess = {
  id: string;
  visibility: ArtifactVisibility;
  createdBy: string;
  folderId: string | null;
};

/** What one delete trashed. */
export type TrashResult = {
  batch: string;
  folderIds: string[];
  artifactIds: string[];
  /** Other people's private artifacts, filed in Home instead. */
  unfiledIds: string[];
};

export type TrashStore = {
  /** The live folder and every live folder under it, parents first. */
  liveSubtree: (folderId: string) => { id: string; parentId: string | null }[];
  /** Live artifacts filed in the folders. */
  liveArtifacts: (folderIds: string[]) => ArtifactAccess[];
  /** The artifacts, live or trashed, that exist. */
  artifactAccess: (ids: string[]) => ArtifactAccess[];
  /** A folder's name, live or trashed. */
  folderName: (id: string) => string | null;
  /**
   * Trashes a live folder, its live subfolders and the artifacts in them, as
   * one batch. Private artifacts that `actorId` did not create go to Home.
   */
  trashFolder: (input: TrashInput & { folderId: string }) => TrashResult;
  /** Trashes live artifacts as one batch. */
  trashArtifacts: (input: TrashInput & { artifactIds: string[] }) => TrashResult;
  folder: (id: string) => TrashedFolder | null;
  artifact: (id: string) => TrashedArtifact | null;
  /**
   * Restores the folder and what its batch trashed under it. `parentId` is
   * where it goes. Throws on a name clash with a live folder.
   */
  restoreFolder: (input: TrashInput & { folderId: string; parentId: string | null }) => {
    folderIds: string[];
    artifactIds: string[];
  };
  /** Restores artifacts as one batch, each into its `folderId`. */
  restoreArtifacts: (
    input: TrashInput & { artifacts: { artifactId: string; folderId: string | null }[] },
  ) => void;
  /**
   * What a person sees in the trash: folders and artifacts that were not
   * trashed with the folder above them, newest first.
   */
  list: () => { folders: TrashedFolder[]; artifacts: TrashedArtifact[] };
  /** Folders and artifacts in a trashed folder's batch, under it. */
  batchContents: (folderId: string) => { folderIds: string[]; artifactIds: string[] };
  /**
   * Deletes for good what was trashed before `cutoff`. Returns the stored
   * files the deleted rows pointed at, for the caller to remove.
   */
  purge: (cutoff: number) => PurgeResult;
};

export type PurgeResult = {
  artifactIds: string[];
  folderIds: string[];
  /** Expired folders that still hold something, so they stay. */
  keptFolderIds: string[];
  versionKeys: string[];
  /** Image files no remaining row uses. */
  imageKeys: string[];
};

/** `inApp`: done in the web app, so the actor's own feed leaves it out. */
type TrashInput = { actorId: string; now: number; inApp?: boolean };

type FolderRow = Omit<TrashedFolder, "trashedAt"> & { trashedAt: number };
type ArtifactRow = Omit<TrashedArtifact, "trashedAt"> & { trashedAt: number };

const SELECT_FOLDER = `
  select folders.id, folders.name, folders.parentId, folders.trashedAt, folders.trashedBy,
    folders.trashBatch, ${USER_NAME} as trashedByName
  from folders join "user" on "user".id = folders.trashedBy ${JOIN_DISPLAY_NAME}`;

const SELECT_ARTIFACT = `
  select artifacts.id, artifacts.title, artifacts.folderId, artifacts.visibility,
    artifacts.createdBy, artifacts.trashedAt, artifacts.trashedBy, artifacts.trashBatch,
    ${USER_NAME} as trashedByName
  from artifacts join "user" on "user".id = artifacts.trashedBy ${JOIN_DISPLAY_NAME}`;

const toFolder = (row: FolderRow): TrashedFolder => ({
  ...row,
  trashedAt: new Date(row.trashedAt),
});
const toArtifact = (row: ArtifactRow): TrashedArtifact => ({
  ...row,
  trashedAt: new Date(row.trashedAt),
});

export function createTrashStore(database: Database): TrashStore {
  const liveSubtree = (folderId: string) =>
    database
      .query(
        `with recursive subtree (id, parentId, depth) as (
           select id, parentId, 0 from folders where id = ? and trashedAt is null
           union all
           select folders.id, folders.parentId, subtree.depth + 1
           from folders join subtree on folders.parentId = subtree.id
           where folders.trashedAt is null
         )
         select id, parentId from subtree order by depth, id`,
      )
      .all(folderId) as { id: string; parentId: string | null }[];

  // Every row of the batch under the folder, which may itself be trashed.
  const batchContents = (folderId: string) => {
    const folderIds = (
      database
        .query(
          `with recursive subtree (id) as (
             select id from folders where id = ?1
             union all
             select folders.id from folders join subtree on folders.parentId = subtree.id
             where folders.trashBatch = (select trashBatch from folders where id = ?1)
           )
           select id from subtree`,
        )
        .all(folderId) as { id: string }[]
    ).map((row) => row.id);
    const artifactIds = (
      database
        .query(
          `select id from artifacts
           where folderId in (select value from json_each(?))
             and trashBatch = (select trashBatch from folders where id = ?)
           order by id`,
        )
        .all(JSON.stringify(folderIds), folderId) as { id: string }[]
    ).map((row) => row.id);
    return { folderIds, artifactIds };
  };

  // `batch` groups the changes one delete or restore made, so the feed shows
  // them as one item.
  const recordChange = (
    artifactId: string,
    change: "trashed" | "restored",
    batch: string,
    input: TrashInput,
  ) => {
    database
      .query(
        `insert into artifactTrashChanges (id, artifactId, change, batch, actorId, createdAt, inApp)
         values (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        Bun.randomUUIDv7(),
        artifactId,
        change,
        batch,
        input.actorId,
        input.now,
        input.inApp ? 1 : 0,
      );
  };

  const trashArtifacts = (ids: string[], batch: string, input: TrashInput) => {
    for (const id of ids) {
      database
        .query("update artifacts set trashedAt = ?, trashedBy = ?, trashBatch = ? where id = ?")
        .run(input.now, input.actorId, batch, id);
      recordChange(id, "trashed", batch, input);
    }
  };

  return {
    liveSubtree,
    batchContents,

    liveArtifacts(folderIds) {
      return database
        .query(
          `select id, visibility, createdBy, folderId from artifacts
           where folderId in (select value from json_each(?)) and trashedAt is null
           order by id`,
        )
        .all(JSON.stringify(folderIds)) as ArtifactAccess[];
    },

    artifactAccess(ids) {
      return database
        .query(
          `select id, visibility, createdBy, folderId from artifacts
           where id in (select value from json_each(?)) order by id`,
        )
        .all(JSON.stringify(ids)) as ArtifactAccess[];
    },

    folderName(id) {
      const row = database.query("select name from folders where id = ?").get(id) as {
        name: string;
      } | null;
      return row?.name ?? null;
    },

    trashFolder(input) {
      const { folderId, actorId, now } = input;
      const batch = Bun.randomUUIDv7();
      return database.transaction(() => {
        const folderIds = liveSubtree(folderId).map((folder) => folder.id);
        const artifacts = database
          .query(
            `select id, visibility, createdBy from artifacts
             where folderId in (select value from json_each(?)) and trashedAt is null
             order by id`,
          )
          .all(JSON.stringify(folderIds)) as {
          id: string;
          visibility: ArtifactVisibility;
          createdBy: string;
        }[];
        const unfiledIds: string[] = [];
        const artifactIds: string[] = [];
        for (const artifact of artifacts) {
          if (artifact.visibility === "private" && artifact.createdBy !== actorId)
            unfiledIds.push(artifact.id);
          else artifactIds.push(artifact.id);
        }
        for (const id of unfiledIds) {
          database
            .query("update artifacts set folderId = null, updatedAt = ? where id = ?")
            .run(now, id);
        }
        trashArtifacts(artifactIds, batch, input);
        for (const id of folderIds) {
          database
            .query("update folders set trashedAt = ?, trashedBy = ?, trashBatch = ? where id = ?")
            .run(now, actorId, batch, id);
        }
        return { batch, folderIds, artifactIds, unfiledIds };
      })();
    },

    trashArtifacts(input) {
      const batch = Bun.randomUUIDv7();
      database.transaction(() => trashArtifacts(input.artifactIds, batch, input))();
      return { batch, folderIds: [], artifactIds: input.artifactIds, unfiledIds: [] };
    },

    folder(id) {
      const row = database
        .query(`${SELECT_FOLDER} where folders.id = ? and folders.trashedAt is not null`)
        .get(id) as FolderRow | null;
      return row ? toFolder(row) : null;
    },

    artifact(id) {
      const row = database
        .query(`${SELECT_ARTIFACT} where artifacts.id = ? and artifacts.trashedAt is not null`)
        .get(id) as ArtifactRow | null;
      return row ? toArtifact(row) : null;
    },

    restoreFolder(input) {
      const { folderId, parentId, actorId, now } = input;
      const batch = Bun.randomUUIDv7();
      return database.transaction(() => {
        const contents = batchContents(folderId);
        database
          .query("update folders set parentId = ?, updatedBy = ?, updatedAt = ? where id = ?")
          .run(parentId, actorId, now, folderId);
        for (const id of contents.folderIds) {
          database
            .query(
              "update folders set trashedAt = null, trashedBy = null, trashBatch = null where id = ?",
            )
            .run(id);
        }
        for (const id of contents.artifactIds) {
          database
            .query(
              "update artifacts set trashedAt = null, trashedBy = null, trashBatch = null where id = ?",
            )
            .run(id);
          recordChange(id, "restored", batch, input);
        }
        return contents;
      })();
    },

    restoreArtifacts(input) {
      const batch = Bun.randomUUIDv7();
      database.transaction(() => {
        for (const { artifactId, folderId } of input.artifacts) {
          database
            .query(
              `update artifacts set folderId = ?, trashedAt = null, trashedBy = null,
                 trashBatch = null, updatedAt = ? where id = ?`,
            )
            .run(folderId, input.now, artifactId);
          recordChange(artifactId, "restored", batch, input);
        }
      })();
    },

    list() {
      const folders = database
        .query(
          `${SELECT_FOLDER}
           left join folders parent on parent.id = folders.parentId
           where folders.trashedAt is not null
             and (parent.id is null or parent.trashBatch is not folders.trashBatch)
           order by folders.trashedAt desc, folders.id`,
        )
        .all() as FolderRow[];
      const artifacts = database
        .query(
          `${SELECT_ARTIFACT}
           left join folders folder on folder.id = artifacts.folderId
           where artifacts.trashedAt is not null
             and (folder.id is null or folder.trashBatch is not artifacts.trashBatch)
           order by artifacts.trashedAt desc, artifacts.id`,
        )
        .all() as ArtifactRow[];
      return { folders: folders.map(toFolder), artifacts: artifacts.map(toArtifact) };
    },

    purge(cutoff) {
      const column = (sql: string, ...params: (string | number)[]) =>
        (database.query(sql).values(...params) as [string][]).map(([value]) => value);
      return database.transaction(() => {
        const artifactIds = column("select id from artifacts where trashedAt < ?", cutoff);
        const ids = JSON.stringify(artifactIds);
        const versionKeys = column(
          `select storageKey from artifactVersions
           where artifactId in (select value from json_each(?))`,
          ids,
        );
        // A merge leaves image files under the merged artifact's id, so the
        // keys come from the rows, never from the directory name.
        const imageKeys = column(
          `select distinct artifactImages.storageKey from artifactImages
           join artifactVersions on artifactVersions.id = artifactImages.versionId
           where artifactVersions.artifactId in (select value from json_each(?))`,
          ids,
        );
        database
          .query("delete from artifacts where id in (select value from json_each(?))")
          .run(ids);
        const stillUsed = new Set(
          column(
            "select storageKey from artifactImages where storageKey in (select value from json_each(?))",
            JSON.stringify(imageKeys),
          ),
        );

        // Deepest first, as parentId is `on delete restrict`. A folder that
        // still holds a folder or an artifact stays: deleting it would move
        // its artifacts to Home, where more people can read them.
        const folderIds: string[] = [];
        for (;;) {
          const leaves = column(
            `select id from folders
             where trashedAt < ?
               and not exists (select 1 from folders child where child.parentId = folders.id)
               and not exists (select 1 from artifacts where artifacts.folderId = folders.id)`,
            cutoff,
          );
          if (leaves.length === 0) break;
          database
            .query("delete from folders where id in (select value from json_each(?))")
            .run(JSON.stringify(leaves));
          folderIds.push(...leaves);
        }

        return {
          artifactIds,
          folderIds,
          keptFolderIds: column("select id from folders where trashedAt < ?", cutoff),
          versionKeys,
          imageKeys: imageKeys.filter((key) => !stillUsed.has(key)),
        };
      })();
    },
  };
}
