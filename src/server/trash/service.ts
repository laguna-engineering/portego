import { type Reader, readsArtifact, readsFolder } from "../access/reader.ts";
import { type AccessService, OPEN_ACCESS } from "../access/service.ts";
import { ServiceError } from "../artifacts/errors.ts";
import type { EventBus } from "../events/bus.ts";
import type { ArtifactStore } from "../storage/artifacts.ts";
import type { OrganizationStore } from "../storage/organization.ts";
import type { TrashedArtifact, TrashedFolder, TrashStore } from "../storage/trash.ts";

/**
 * Deleting moves folders and artifacts to the trash, where anyone who could
 * read them can restore them. A deleted folder takes everything under it,
 * except other people's private artifacts, which go to their creator's Home.
 */
export type TrashService = {
  trashFolder: (id: string, actorId: string, options?: InApp) => void;
  trashArtifact: (id: string, actorId: string, options?: InApp) => void;
  /** What `viewerId` could read before it was deleted. */
  list: (viewerId: string) => { folders: TrashedFolder[]; artifacts: TrashedArtifact[] };
  restoreFolder: (id: string, actorId: string, options?: InApp) => void;
  restoreArtifact: (id: string, actorId: string, options?: InApp) => void;
};

/** Done in the web app, so the actor's own feed leaves it out. */
type InApp = { inApp?: boolean };

export function createTrashService(options: {
  store: TrashStore;
  folders: OrganizationStore;
  artifacts: ArtifactStore;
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

  return {
    trashFolder(id, actorId, how = {}) {
      const reader = readerOf(actorId);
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
      // Sent before the change, while the stream can still tell who reads them.
      const folderIds = subtree.map((folder) => folder.id);
      for (const folderId of folderIds) publish({ type: "folder.changed", id: folderId });
      for (const artifactId of store.liveArtifactIds(folderIds))
        publish({ type: "artifact.changed", id: artifactId });
      store.trashFolder({ folderId: id, actorId, now: now(), ...how });
    },

    trashArtifact(id, actorId, how = {}) {
      const artifact = options.artifacts.access(id);
      const reader = readerOf(actorId);
      if (!artifact || !readsFolder(reader, artifact.folderId))
        throw new ServiceError("NOT_FOUND", "No such artifact.");
      if (!readsArtifact(reader, artifact))
        throw new ServiceError("PRIVATE", "This artifact is private.");
      publish({ type: "artifact.changed", id });
      store.trashArtifact({ artifactId: id, actorId, now: now(), ...how });
    },

    list(viewerId) {
      const reader = readerOf(viewerId);
      const { folders, artifacts } = store.list();
      return {
        folders: folders.filter((folder) => readsFolder(reader, folder.id)),
        artifacts: artifacts.filter((artifact) => readsArtifact(reader, artifact)),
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

    restoreArtifact(id, actorId, how = {}) {
      const artifact = store.artifact(id);
      const reader = readerOf(actorId);
      if (!artifact || !readsFolder(reader, artifact.folderId))
        throw new ServiceError("NOT_FOUND", "No such artifact in the trash.");
      if (!readsArtifact(reader, artifact))
        throw new ServiceError("PRIVATE", "This artifact is private.");
      const folderId = placeOutside(artifact.folderId, artifact.title);
      store.restoreArtifact({ artifactId: id, folderId, actorId, now: now(), ...how });
      publish({ type: "artifact.changed", id });
    },
  };
}
