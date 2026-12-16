import { type Reader, readsArtifact, readsFolder } from "../access/reader.ts";
import { type AccessService, OPEN_ACCESS } from "../access/service.ts";
import { ServiceError } from "../artifacts/errors.ts";
import type { EventBus } from "../events/bus.ts";
import type { ArtifactStore } from "../storage/artifacts.ts";
import { removeContent, removeImage } from "../storage/content.ts";
import type { OrganizationStore } from "../storage/organization.ts";
import type { TrashStore } from "../storage/trash.ts";

/** A deleted folder, with what was deleted with it that the viewer could read. */
export type TrashFolderEntry = {
  id: string;
  name: string;
  parentId: string | null;
  /** Null when the viewer cannot read the folder it was in, or it was at the top level. */
  parentName: string | null;
  folderCount: number;
  artifactCount: number;
  trashedAt: Date;
  trashedBy: string;
  trashedByName: string;
};

export type TrashArtifactEntry = {
  id: string;
  title: string;
  folderId: string | null;
  /** Null when the viewer cannot read the folder it was in, or it was in Home. */
  folderName: string | null;
  trashedAt: Date;
  trashedBy: string;
  trashedByName: string;
};

/** What deleting a folder would take, counted as the actor sees it. */
export type FolderDeletePreview = {
  folderCount: number;
  artifactCount: number;
  /** Of `artifactCount`, the ones someone else made. */
  othersArtifactCount: number;
};

/**
 * Deleting moves folders and artifacts to the trash, where anyone who could
 * read them can restore them. A deleted folder takes everything under it,
 * except other people's private artifacts, which go to their creator's Home.
 */
export type TrashService = {
  previewFolder: (id: string, actorId: string) => FolderDeletePreview;
  trashFolder: (id: string, actorId: string, options?: InApp) => void;
  /** All or none: one the actor cannot read refuses the delete. */
  trashArtifacts: (ids: string[], actorId: string, options?: InApp) => void;
  /** What `viewerId` could read before it was deleted. */
  list: (viewerId: string) => { folders: TrashFolderEntry[]; artifacts: TrashArtifactEntry[] };
  restoreFolder: (id: string, actorId: string, options?: InApp) => void;
  /** All or none, as one restore. */
  restoreArtifacts: (ids: string[], actorId: string, options?: InApp) => void;
  /** Deletes for good, with their files, what has been in the trash longer than the retention. */
  purgeExpired: () => Promise<PurgeSummary>;
  /** Deletes everything in the trash for good, whoever can read it. For admins. */
  empty: () => Promise<PurgeSummary>;
};

/** How long a deleted item stays in the trash. */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** What a purge deleted for good. */
export type PurgeSummary = { folderCount: number; artifactCount: number };

/** Done in the web app, so the actor's own feed leaves it out. */
type InApp = { inApp?: boolean };

export function createTrashService(options: {
  store: TrashStore;
  folders: OrganizationStore;
  artifacts: ArtifactStore;
  /** Where the stored files of purged artifacts are. */
  dataDir: string;
  events?: EventBus;
  access?: AccessService;
  now?: () => number;
}): TrashService {
  const { store } = options;
  const access = options.access ?? OPEN_ACCESS;
  const publish = options.events?.publish ?? (() => {});
  const now = options.now ?? Date.now;
  const readerOf = (userId: string): Reader => access.reader({ userId });

  const hasTeams = (folderId: string): boolean =>
    (access.tree().teamsOf.get(folderId)?.size ?? 0) > 0;
  // Teams on a folder or any folder above it restrict who reads what is in it.
  const restricted = (folderId: string): boolean => {
    const { parentOf } = access.tree();
    const seen = new Set<string>();
    for (let id: string | null = folderId; id !== null && !seen.has(id); ) {
      if (hasTeams(id)) return true;
      seen.add(id);
      id = parentOf.get(id) ?? null;
    }
    return false;
  };

  /**
   * Where a restored item goes when its folder is in the trash too: Home or
   * the top level. Leaving the restricted folders above it would show it to
   * more people, so that is refused.
   */
  const placeOutside = (containerId: string | null, what: string): string | null => {
    if (containerId === null) return null;
    const container = store.folder(containerId);
    if (!container) return containerId;
    if (restricted(containerId)) {
      throw new ServiceError(
        "INVALID_INPUT",
        `${what} was in ${container.name}, which is in the trash. Restore ${container.name} first.`,
      );
    }
    return null;
  };

  /** The live folder and its subfolders, when the reader may delete them. */
  const deletableSubtree = (id: string, reader: Reader) => {
    if (!options.folders.getFolder(id, reader) || !readsFolder(reader, id))
      throw new ServiceError("NOT_FOUND", "No such folder.");
    if (reader.guest && hasTeams(id))
      throw new ServiceError("FORBIDDEN", "A guest cannot delete a folder that has teams.");
    const subtree = store.liveSubtree(id);
    if (subtree.some((folder) => !readsFolder(reader, folder.id))) {
      throw new ServiceError(
        "FORBIDDEN",
        "A folder inside it is restricted to teams you are not in, so you cannot delete it.",
      );
    }
    return subtree;
  };

  // Rows go first, in one transaction, then the files. A failed file removal
  // leaves an orphan file, which the reconciliation report lists.
  const purge = async (cutoff: number): Promise<PurgeSummary> => {
    const purged = store.purge(cutoff);
    if (purged.keptFolderIds.length > 0) {
      console.warn(
        `Purge kept ${purged.keptFolderIds.length} expired folder(s) that still hold something: ${purged.keptFolderIds.join(", ")}`,
      );
    }
    const removals = [
      ...purged.versionKeys.map((key) => () => removeContent(options.dataDir, key)),
      ...purged.imageKeys.map((key) => () => removeImage(options.dataDir, key)),
    ];
    for (const remove of removals) {
      await remove().catch((cause) => console.error("Removing a purged file failed:", cause));
    }
    return { folderCount: purged.folderIds.length, artifactCount: purged.artifactIds.length };
  };

  return {
    purgeExpired: () => purge(now() - TRASH_RETENTION_MS),
    empty: () => purge(Number.MAX_SAFE_INTEGER),

    previewFolder(id, actorId) {
      const reader = readerOf(actorId);
      const subtree = deletableSubtree(id, reader);
      const artifacts = store
        .liveArtifacts(subtree.map((folder) => folder.id))
        .filter((artifact) => readsArtifact(reader, artifact));
      return {
        folderCount: subtree.length - 1,
        artifactCount: artifacts.length,
        othersArtifactCount: artifacts.filter((artifact) => artifact.createdBy !== actorId).length,
      };
    },

    trashFolder(id, actorId, how = {}) {
      const reader = readerOf(actorId);
      const subtree = deletableSubtree(id, reader);
      // Sent before the change, while the stream can still tell who reads them.
      const folderIds = subtree.map((folder) => folder.id);
      for (const folderId of folderIds) publish({ type: "folder.changed", id: folderId });
      for (const artifact of store.liveArtifacts(folderIds))
        publish({ type: "artifact.changed", id: artifact.id });
      store.trashFolder({ folderId: id, actorId, now: now(), ...how });
    },

    trashArtifacts(ids, actorId, how = {}) {
      const reader = readerOf(actorId);
      const artifactIds = [...new Set(ids)];
      for (const id of artifactIds) {
        const artifact = options.artifacts.access(id);
        if (!artifact || !readsFolder(reader, artifact.folderId))
          throw new ServiceError("NOT_FOUND", "No such artifact.");
        if (!readsArtifact(reader, artifact))
          throw new ServiceError("PRIVATE", "This artifact is private.");
      }
      for (const id of artifactIds) publish({ type: "artifact.changed", id });
      store.trashArtifacts({ artifactIds, actorId, now: now(), ...how });
    },

    list(viewerId) {
      const reader = readerOf(viewerId);
      const { folders, artifacts } = store.list();
      const nameIfRead = (folderId: string | null) =>
        folderId !== null && readsFolder(reader, folderId) ? store.folderName(folderId) : null;
      return {
        folders: folders
          .filter((folder) => readsFolder(reader, folder.id))
          .map((folder) => {
            const contents = store.batchContents(folder.id);
            return {
              id: folder.id,
              name: folder.name,
              parentId: folder.parentId,
              parentName: nameIfRead(folder.parentId),
              folderCount: contents.folderIds.length - 1,
              artifactCount: store
                .artifactAccess(contents.artifactIds)
                .filter((artifact) => readsArtifact(reader, artifact)).length,
              trashedAt: folder.trashedAt,
              trashedBy: folder.trashedBy,
              trashedByName: folder.trashedByName,
            };
          }),
        artifacts: artifacts
          .filter((artifact) => readsArtifact(reader, artifact))
          .map((artifact) => ({
            id: artifact.id,
            title: artifact.title,
            folderId: artifact.folderId,
            folderName: nameIfRead(artifact.folderId),
            trashedAt: artifact.trashedAt,
            trashedBy: artifact.trashedBy,
            trashedByName: artifact.trashedByName,
          })),
      };
    },

    restoreFolder(id, actorId, how = {}) {
      const folder = store.folder(id);
      const reader = readerOf(actorId);
      if (!folder || !readsFolder(reader, id))
        throw new ServiceError("NOT_FOUND", "No such folder in the trash.");
      const parentId = placeOutside(folder.parentId, folder.name);
      let restored: ReturnType<TrashStore["restoreFolder"]>;
      try {
        restored = store.restoreFolder({ folderId: id, parentId, actorId, now: now(), ...how });
      } catch (cause) {
        if (cause instanceof Error && /unique/i.test(cause.message)) {
          throw new ServiceError(
            "INVALID_INPUT",
            `A folder named ${folder.name} already exists there. Rename it, then restore this one.`,
          );
        }
        throw cause;
      }
      for (const folderId of restored.folderIds) publish({ type: "folder.changed", id: folderId });
      for (const artifactId of restored.artifactIds)
        publish({ type: "artifact.changed", id: artifactId });
    },

    restoreArtifacts(ids, actorId, how = {}) {
      const reader = readerOf(actorId);
      const placed = [...new Set(ids)].map((id) => {
        const artifact = store.artifact(id);
        if (!artifact || !readsFolder(reader, artifact.folderId))
          throw new ServiceError("NOT_FOUND", "No such artifact in the trash.");
        if (!readsArtifact(reader, artifact))
          throw new ServiceError("PRIVATE", "This artifact is private.");
        return { artifactId: id, folderId: placeOutside(artifact.folderId, artifact.title) };
      });
      store.restoreArtifacts({ artifacts: placed, actorId, now: now(), ...how });
      for (const { artifactId } of placed) publish({ type: "artifact.changed", id: artifactId });
    },
  };
}
