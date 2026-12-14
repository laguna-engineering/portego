import type { Database } from "bun:sqlite";
import type { FolderScope } from "../access/reader.ts";
import { JOIN_DISPLAY_NAME, USER_NAME } from "./names.ts";
import { READABLE, READABLE_IN_TRASH, readableBy } from "./readable.ts";
import {
  createSubscriptionStore,
  type FollowReason,
  type SubscriptionLevel,
  type SubscriptionStore,
} from "./subscriptions.ts";

export type StatusChange = "solved" | "reopened" | "archived" | "restored";
export type LinkChange = "created" | "revoked";
export type ThreadChange = "solved" | "reopened";
export type TrashChange = "trashed" | "restored";

/** Why an item reaches the user's bell. */
export type ActivityReason =
  | { kind: FollowReason }
  | { kind: "folder"; folder: { id: string; name: string } }
  /** A reply to the user's comment, which reaches them whatever they follow. */
  | { kind: "reply" }
  /** Someone solved or reopened the user's thread, which reaches them whatever they follow. */
  | { kind: "thread" }
  /** Someone reacted to the user's comment. Reactions reach nobody else. */
  | { kind: "reaction" };

/**
 * One thing that happened to an artifact. `id` is the id of the version,
 * comment, change, or entry write. Reactions to one comment make one item,
 * `reaction:<commentId>`, dated by the newest of them.
 */
export type Activity = {
  id: string;
  createdAt: Date;
  actor: { id: string; name: string };
  artifact: { id: string; title: string };
  /** Null when the item does not reach the user's bell. */
  reason: ActivityReason | null;
  /** An upload the user has seen on the artifact's page. It is read whatever the read marker says. */
  seen: boolean;
} & (
  | { kind: "artifact.created" }
  | { kind: "version.created"; versionNumber: number }
  | { kind: "comment.created"; reply: boolean }
  | { kind: "status.changed"; change: StatusChange }
  | { kind: "entry.changed"; key: string }
  | { kind: "link.changed"; change: LinkChange }
  /** `count`: the artifacts one delete or restore changed, this one included. */
  | { kind: "trash.changed"; change: TrashChange; count: number }
  /** `commentId` is the thread's root comment. */
  | { kind: "thread.changed"; change: ThreadChange; commentId: string }
  /**
   * Reactions by others to the user's comment. `actor` reacted last, `emoji`
   * is newest first, and `reactors` counts the people, actor included.
   */
  | {
      kind: "comment.reacted";
      commentId: string;
      commentBody: string;
      emoji: string[];
      reactors: number;
    }
);

export type ActivityStore = {
  /**
   * Everything since `since` (epoch ms), newest first, at most `limit` items.
   * What `userId` did in the web app is left out: they were there. So is
   * everything on someone else's private artifact. "following" keeps only
   * what reaches the user's bell.
   */
  list: (options: {
    since: number;
    limit: number;
    userId: string;
    scope: "following" | "everyone";
    /** The folders the user can read. */
    folderScope: FolderScope;
  }) => Activity[];
  /** When the user last opened their notifications. Null if never. */
  readAt: (userId: string) => Date | null;
  /** Moves the user's read marker forward to `at`. It never moves back. */
  markRead: (userId: string, at: number) => Date;
  /**
   * Records a visit at `at`: marks the uploads of an artifact up to version
   * `versionNumber` seen by the user, and everything else about it up to
   * `at`. Returns the newest version seen. Neither marker moves back. Null
   * when the artifact has no such version or the user cannot see it.
   */
  markVersionsSeen: (
    userId: string,
    artifactId: string,
    versionNumber: number,
    folderScope: FolderScope,
    at: number,
  ) => number | null;
  subscriptions: SubscriptionStore;
};

type Row = {
  source: "version" | "comment" | "status" | "entry" | "link" | "trash" | "thread" | "reaction";
  id: string;
  createdAt: number;
  actorId: string;
  actorName: string;
  artifactId: string;
  artifactTitle: string;
  versionNumber: number | null;
  parentId: string | null;
  change: StatusChange | LinkChange | TrashChange | ThreadChange | null;
  entryKey: string | null;
  ownLevel: SubscriptionLevel | null;
  ownReason: FollowReason | null;
  viaFolderId: string | null;
  viaFolderName: string | null;
  byLevel: 0 | 1;
  inViewersThread: 0 | 1;
  toCreator: 0 | 1;
  seen: 0 | 1;
  batchSize: number;
};

// Built from the rows that already record each change, so there is nothing
// to keep in step. Version 1 is the upload that created the artifact.
//
// `watched` holds every folder a folder subscription reaches, with the level
// and the folder it came from. A folder with its own level stops its parent's.
// The level on an artifact wins over its folder's. A change to an artifact's
// public link reaches its creator whatever they follow: it decides who
// outside the company can read what they made. So does a delete or a restore,
// and only those stay in the feed while the artifact is in the trash.
//
// An upload is seen by version number only. A visit to a page that still
// shows an older version leaves the newer upload unread.
//
// Only reactions to the user's own comments are selected, one row per
// comment, and no watch level reaches them.
//
// The changes one delete or restore made share a batch, and show as one item
// for the newest of them that the user may see, so a large folder does not
// push everything else out of the feed.
const SELECT_ACTIVITY = `
  with recursive watched (folderId, level, viaId) as (
    select folderId, level, folderId from folderSubscriptions where userId = ?
    union
    select folders.id, watched.level, watched.viaId
    from folders join watched on folders.parentId = watched.folderId
    where folders.id not in (select folderId from folderSubscriptions where userId = ?)
  )
  select * from (
  select feed.*,
    count(*) over (partition by coalesce(feed.batch, feed.id)) as batchSize,
    row_number() over (
      partition by coalesce(feed.batch, feed.id) order by feed.createdAt desc, feed.id desc
    ) as batchRank
  from (
    select activity.*, artifacts.title as artifactTitle, ${USER_NAME} as actorName,
      artifactSubscriptions.level as ownLevel, artifactSubscriptions.reason as ownReason,
      via.id as viaFolderId, via.name as viaFolderName,
      case
        when activity.source = 'reaction' then 0
        else case coalesce(artifactSubscriptions.level, watched.level)
          when 'all' then 1
          when 'versions' then activity.source = 'version'
          else 0
        end
      end as byLevel,
      coalesce(parentComment.authorId = ?, 0) as inViewersThread,
      activity.source in ('link', 'trash') and artifacts.createdBy = ? as toCreator,
      coalesce(case activity.source
        when 'version' then activity.versionNumber <= artifactReads.versionNumber
        else activity.createdAt <= artifactReads.seenAt
      end, 0) as seen
    from (
      select 'version' as source, id, createdAt, createdBy as actorId, artifactId, inApp,
        number as versionNumber, null as parentId, null as change, null as entryKey,
        null as batch
      from artifactVersions where createdAt >= ?
      union all
      select 'comment', id, createdAt, authorId, artifactId, inApp, null, parentId, null, null, null
      from artifactComments where createdAt >= ?
      union all
      select 'status', id, createdAt, actorId, artifactId, inApp, null, null, change, null, null
      from artifactStatusChanges where createdAt >= ?
      union all
      select 'entry', activityId, notifiedAt, authorId, artifactId, inApp, null, null, null, key,
        null
      from artifactEntries where notifiedAt >= ?
      union all
      select 'link', id, createdAt, actorId, artifactId, inApp, null, null, change, null, null
      from artifactLinkChanges where createdAt >= ?
      union all
      select 'trash', id, createdAt, actorId, artifactId, inApp, null, null, change, null, batch
      from artifactTrashChanges where createdAt >= ?
      union all
      select 'thread', id, createdAt, actorId, artifactId, inApp, null, commentId, change, null,
        null
      from commentStatusChanges where createdAt >= ?
      union all
      select 'reaction', 'reaction:' || commentId, createdAt, authorId, artifactId, 1, null,
        commentId, null, null, null
      from (
        select commentReactions.commentId, commentReactions.authorId, commentReactions.createdAt,
          artifactComments.artifactId,
          row_number() over (
            partition by commentReactions.commentId
            order by commentReactions.createdAt desc, commentReactions.rowid desc
          ) as newest
        from commentReactions
          join artifactComments on artifactComments.id = commentReactions.commentId
        where commentReactions.createdAt >= ? and artifactComments.authorId = ?
          and commentReactions.authorId <> ?
      )
      where newest = 1
    ) activity
      join artifacts on artifacts.id = activity.artifactId
      join "user" on "user".id = activity.actorId
      ${JOIN_DISPLAY_NAME}
      left join artifactSubscriptions on artifactSubscriptions.artifactId = activity.artifactId
        and artifactSubscriptions.userId = ?
      left join artifactReads on artifactReads.artifactId = activity.artifactId
        and artifactReads.userId = ?
      left join watched on watched.folderId = artifacts.folderId
      left join folders via on via.id = watched.viaId
      left join artifactComments parentComment on parentComment.id = activity.parentId
    where not (activity.actorId = ? and activity.inApp = 1)
      and (artifacts.trashedAt is null or activity.source = 'trash') and ${READABLE_IN_TRASH}
  ) feed
  where ? or feed.byLevel or feed.inViewersThread or feed.toCreator
  ) grouped
  where grouped.batchRank = 1
  order by grouped.createdAt desc, grouped.id desc
  limit ?`;

function reasonOf(row: Row): ActivityReason | null {
  if (row.byLevel) {
    if (row.ownReason) return { kind: row.ownReason };
    return {
      kind: "folder",
      folder: { id: row.viaFolderId as string, name: row.viaFolderName as string },
    };
  }
  if (row.source === "reaction") return { kind: "reaction" };
  if (row.inViewersThread) return { kind: row.source === "thread" ? "thread" : "reply" };
  return row.toCreator ? { kind: "uploaded" } : null;
}

type ReactionDetails = { commentBody: string; emoji: string[]; reactors: number };

function toActivity(row: Row, reactionDetails: (commentId: string) => ReactionDetails): Activity {
  const base = {
    id: row.id,
    createdAt: new Date(row.createdAt),
    actor: { id: row.actorId, name: row.actorName },
    artifact: { id: row.artifactId, title: row.artifactTitle },
    reason: reasonOf(row),
    seen: row.seen === 1,
  };
  if (row.source === "comment") {
    return { ...base, kind: "comment.created", reply: row.parentId !== null };
  }
  if (row.source === "status") {
    return { ...base, kind: "status.changed", change: row.change as StatusChange };
  }
  if (row.source === "entry")
    return { ...base, kind: "entry.changed", key: row.entryKey as string };
  if (row.source === "link") {
    return { ...base, kind: "link.changed", change: row.change as LinkChange };
  }
  if (row.source === "trash") {
    return {
      ...base,
      kind: "trash.changed",
      change: row.change as TrashChange,
      count: row.batchSize,
    };
  }
  if (row.source === "thread") {
    return {
      ...base,
      kind: "thread.changed",
      change: row.change as ThreadChange,
      commentId: row.parentId as string,
    };
  }
  if (row.source === "reaction") {
    const commentId = row.parentId as string;
    return { ...base, kind: "comment.reacted", commentId, ...reactionDetails(commentId) };
  }
  if (row.versionNumber === 1) return { ...base, kind: "artifact.created" };
  return { ...base, kind: "version.created", versionNumber: row.versionNumber as number };
}

export function createActivityStore(options: { database: Database }): ActivityStore {
  const { database } = options;

  const readAt = (userId: string): Date | null => {
    const row = database.query("select readAt from activityReads where userId = ?").get(userId) as {
      readAt: number;
    } | null;
    return row ? new Date(row.readAt) : null;
  };

  return {
    list({ since, limit, userId, scope, folderScope }) {
      const rows = database
        .query(SELECT_ACTIVITY)
        .all(
          userId,
          userId,
          userId,
          userId,
          since,
          since,
          since,
          since,
          since,
          since,
          since,
          since,
          userId,
          userId,
          userId,
          userId,
          userId,
          ...readableBy(userId, folderScope),
          scope === "everyone" ? 1 : 0,
          limit,
        ) as Row[];
      const reactionDetails = (commentId: string): ReactionDetails => {
        const reactions = database
          .query(
            `select emoji, authorId from commentReactions where commentId = ? and authorId <> ?
             order by createdAt desc, rowid desc`,
          )
          .all(commentId, userId) as { emoji: string; authorId: string }[];
        const comment = database
          .query("select body from artifactComments where id = ?")
          .get(commentId) as { body: string };
        return {
          commentBody: comment.body,
          emoji: [...new Set(reactions.map((reaction) => reaction.emoji))],
          reactors: new Set(reactions.map((reaction) => reaction.authorId)).size,
        };
      };
      return rows.map((row) => toActivity(row, reactionDetails));
    },

    readAt,

    markRead(userId, at) {
      database
        .query(
          `insert into activityReads (userId, readAt) values (?, ?)
           on conflict (userId) do update set readAt = max(readAt, excluded.readAt)`,
        )
        .run(userId, at);
      return readAt(userId) as Date;
    },

    markVersionsSeen(userId, artifactId, versionNumber, folderScope, at) {
      const exists = database
        .query(
          `select 1 from artifactVersions join artifacts on artifacts.id = artifactVersions.artifactId
           where artifactVersions.artifactId = ? and artifactVersions.number = ? and ${READABLE}`,
        )
        .get(artifactId, versionNumber, ...readableBy(userId, folderScope));
      if (!exists) return null;
      const row = database
        .query(
          `insert into artifactReads (userId, artifactId, versionNumber, seenAt)
           values (?, ?, ?, ?)
           on conflict (userId, artifactId) do update
             set versionNumber = max(versionNumber, excluded.versionNumber),
               seenAt = max(coalesce(seenAt, 0), excluded.seenAt)
           returning versionNumber`,
        )
        .get(userId, artifactId, versionNumber, at) as { versionNumber: number };
      return row.versionNumber;
    },

    subscriptions: createSubscriptionStore({ database }),
  };
}
