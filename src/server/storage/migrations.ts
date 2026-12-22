import type { Database } from "bun:sqlite";

export type Migration = { id: string; sql: string };

/**
 * Ordered application migrations. Deployment applies them explicitly; the
 * server never migrates on boot. Append new entries, never edit an applied
 * one: the id is what records that a migration already ran.
 *
 * Better Auth owns the user, session, account, and verification tables and
 * migrates them separately. These run after, so they can reference `user`.
 */
export const migrations: readonly Migration[] = [
  {
    id: "001-artifacts",
    sql: `
      create table artifacts (
        id text not null primary key,
        title text not null,
        description text,
        originalFilename text not null,
        storageKey text not null unique,
        sha256 text not null,
        byteSize integer not null,
        createdBy text not null references "user" ("id"),
        createdAt integer not null,
        updatedAt integer not null
      );
      create index artifacts_created_at on artifacts (createdAt desc, id desc);
      create index artifacts_created_by on artifacts (createdBy);
    `,
  },
  {
    id: "002-artifact-markdown",
    sql: `
      create table artifactMarkdown (
        artifactId text not null primary key references artifacts (id) on delete cascade,
        converterVersion text not null,
        sourceSha256 text not null,
        markdown text not null,
        isEmpty integer not null,
        generatedAt integer not null
      );
    `,
  },
  {
    id: "003-status-archive-comments",
    sql: `
      alter table artifacts add column status text not null default 'open'
        check (status in ('open', 'solved'));
      alter table artifacts add column statusChangedAt integer;
      alter table artifacts add column statusChangedBy text references "user" ("id");
      alter table artifacts add column archivedAt integer;
      alter table artifacts add column archivedBy text references "user" ("id");
      create index artifacts_status on artifacts (status);
      create index artifacts_archived on artifacts (archivedAt);

      create table artifactComments (
        id text not null primary key,
        artifactId text not null references artifacts (id) on delete cascade,
        authorId text not null references "user" ("id"),
        body text not null,
        createdAt integer not null
      );
      create index artifactComments_artifact on artifactComments (artifactId, createdAt, id);
    `,
  },
  {
    id: "004-comment-anchors",
    sql: `
      alter table artifactComments add column anchor text;
    `,
  },
  {
    id: "005-comment-replies",
    sql: `
      alter table artifactComments add column parentId text
        references artifactComments (id) on delete cascade;
      create index artifactComments_parent on artifactComments (parentId);
    `,
  },
  {
    // Every artifact already stored becomes version 1 of itself, keeping its
    // id as the version id so its storage key stays derived from that id.
    // The markdown cache is rebuilt per version, so it is dropped rather than
    // migrated: it is only a cache.
    id: "006-artifact-versions",
    sql: `
      create table artifactVersions (
        id text not null primary key,
        artifactId text not null references artifacts (id) on delete cascade,
        number integer not null,
        originalFilename text not null,
        storageKey text not null unique,
        sha256 text not null,
        byteSize integer not null,
        createdBy text not null references "user" ("id"),
        createdAt integer not null,
        unique (artifactId, number)
      );
      insert into artifactVersions
        (id, artifactId, number, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt)
      select id, id, 1, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt
      from artifacts;

      alter table artifactComments add column versionId text
        references artifactVersions (id) on delete cascade;
      update artifactComments set versionId = artifactId;

      drop table artifactMarkdown;
      create table artifactMarkdown (
        versionId text not null primary key references artifactVersions (id) on delete cascade,
        converterVersion text not null,
        sourceSha256 text not null,
        markdown text not null,
        isEmpty integer not null,
        generatedAt integer not null
      );
    `,
  },
  {
    id: "007-folders-tags",
    sql: `
      create table folders (
        id text not null primary key,
        name text not null,
        parentId text references folders (id) on delete restrict,
        createdBy text not null references "user" ("id"),
        createdAt integer not null,
        updatedBy text not null references "user" ("id"),
        updatedAt integer not null
      );
      create unique index folders_parent_name on folders (coalesce(parentId, ''), name collate nocase);
      create index folders_parent on folders (parentId);

      create table tags (
        id text not null primary key,
        name text not null,
        createdBy text not null references "user" ("id"),
        createdAt integer not null,
        updatedBy text not null references "user" ("id"),
        updatedAt integer not null
      );
      create unique index tags_name on tags (name collate nocase);

      alter table artifacts add column folderId text references folders (id) on delete set null;
      create index artifacts_folder on artifacts (folderId);

      create table artifactTags (
        artifactId text not null references artifacts (id) on delete cascade,
        tagId text not null references tags (id) on delete cascade,
        createdBy text not null references "user" ("id"),
        createdAt integer not null,
        primary key (artifactId, tagId)
      );
      create index artifactTags_tag on artifactTags (tagId, artifactId);
    `,
  },
  {
    // Data an artifact's page and agents record: one value per person per key.
    // The schema a version declares for them is kept with that version.
    id: "008-artifact-entries",
    sql: `
      create table artifactEntries (
        artifactId text not null references artifacts (id) on delete cascade,
        authorId text not null references "user" ("id"),
        key text not null,
        value text not null,
        updatedAt integer not null,
        primary key (artifactId, authorId, key)
      );

      alter table artifactVersions add column entrySchema text;
    `,
  },
  {
    // The images a version's HTML loads as images/<name>. The set is fixed when
    // the version is uploaded, so an older version keeps its own images.
    id: "009-artifact-images",
    sql: `
      create table artifactImages (
        versionId text not null references artifactVersions (id) on delete cascade,
        name text not null,
        storageKey text not null,
        sha256 text not null,
        contentType text not null,
        byteSize integer not null,
        primary key (versionId, name)
      );
    `,
  },
  {
    id: "010-activity",
    sql: `
      create table artifactStatusChanges (
        id text not null primary key,
        artifactId text not null references artifacts (id) on delete cascade,
        change text not null check (change in ('solved', 'reopened', 'archived', 'restored')),
        actorId text not null references "user" ("id"),
        createdAt integer not null,
        inApp integer not null default 0
      );
      create index artifactStatusChanges_created_at on artifactStatusChanges (createdAt);
      alter table artifactVersions add column inApp integer not null default 0;
      alter table artifactComments add column inApp integer not null default 0;
      create index artifactVersions_created_at on artifactVersions (createdAt);
      create index artifactComments_created_at on artifactComments (createdAt);
      create table activityReads (
        userId text not null primary key references "user" ("id") on delete cascade,
        readAt integer not null
      );
    `,
  },
  {
    id: "011-artifact-visibility",
    sql: `
      alter table artifacts add column visibility text not null default 'shared'
        check (visibility in ('shared', 'private'));
    `,
  },
  {
    id: "012-user-avatars",
    sql: `
      create table userAvatars (
        userId text not null primary key references "user" ("id") on delete cascade,
        contentType text not null,
        bytes blob not null,
        updatedAt integer not null
      );
      create index artifactVersions_created_by on artifactVersions (createdBy, createdAt);
      create index artifactComments_author on artifactComments (authorId, createdAt);
    `,
  },
  {
    id: "013-user-display-names",
    sql: `
      create table userDisplayNames (
        userId text not null primary key references "user" ("id") on delete cascade,
        name text not null
      );
    `,
  },
  {
    // An entry whose key notifies shows in the activity feed from notifiedAt,
    // the last time its value changed, as activityId, made new at that time.
    id: "014-entry-activity",
    sql: `
      alter table artifactEntries add column notifiedAt integer;
      alter table artifactEntries add column activityId text;
      alter table artifactEntries add column inApp integer not null default 0;
      create index artifactEntries_notified_at on artifactEntries (notifiedAt);
    `,
  },
  {
    // A folder subscription covers its subfolders down to the next folder the
    // person chose a level for. Everyone already follows what they uploaded
    // to or commented on.
    id: "015-subscriptions",
    sql: `
      create table artifactSubscriptions (
        userId text not null references "user" ("id") on delete cascade,
        artifactId text not null references artifacts (id) on delete cascade,
        level text not null check (level in ('all', 'versions', 'none')),
        reason text not null check (reason in ('uploaded', 'commented', 'chosen')),
        updatedAt integer not null,
        primary key (userId, artifactId)
      );
      create table folderSubscriptions (
        userId text not null references "user" ("id") on delete cascade,
        folderId text not null references folders (id) on delete cascade,
        level text not null check (level in ('all', 'versions', 'none')),
        updatedAt integer not null,
        primary key (userId, folderId)
      );
      insert or ignore into artifactSubscriptions (userId, artifactId, level, reason, updatedAt)
        select createdBy, artifactId, 'all', 'uploaded', max(createdAt)
        from artifactVersions group by createdBy, artifactId;
      insert or ignore into artifactSubscriptions (userId, artifactId, level, reason, updatedAt)
        select authorId, artifactId, 'all', 'commented', max(createdAt)
        from artifactComments group by authorId, artifactId;
    `,
  },
  {
    // The text search reads. Triggers keep artifact and comment rows in step.
    // A version's text comes from its Markdown, which only the application
    // can produce, so the server indexes versions itself.
    // The integer key keeps FTS rowids stable: VACUUM may renumber the rowids
    // of tables with a text primary key.
    // The porter index matches word forms. The plain one matches a word still
    // being typed, whose stem differs from the full word's ("runn", "running").
    id: "016-search",
    sql: `
      create table searchDocuments (
        id integer primary key,
        kind text not null check (kind in ('artifact', 'version', 'comment')),
        refId text not null,
        title text not null default '',
        body text not null,
        unique (kind, refId)
      );
      create virtual table searchStemmed using fts5(
        title, body, content = 'searchDocuments', content_rowid = 'id',
        tokenize = 'porter unicode61 remove_diacritics 2'
      );
      create virtual table searchPrefix using fts5(
        title, body, content = 'searchDocuments', content_rowid = 'id',
        tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
      );

      create trigger searchDocuments_insert after insert on searchDocuments begin
        insert into searchStemmed (rowid, title, body) values (new.id, new.title, new.body);
        insert into searchPrefix (rowid, title, body) values (new.id, new.title, new.body);
      end;
      create trigger searchDocuments_delete after delete on searchDocuments begin
        insert into searchStemmed (searchStemmed, rowid, title, body)
          values ('delete', old.id, old.title, old.body);
        insert into searchPrefix (searchPrefix, rowid, title, body)
          values ('delete', old.id, old.title, old.body);
      end;
      create trigger searchDocuments_update after update on searchDocuments begin
        insert into searchStemmed (searchStemmed, rowid, title, body)
          values ('delete', old.id, old.title, old.body);
        insert into searchPrefix (searchPrefix, rowid, title, body)
          values ('delete', old.id, old.title, old.body);
        insert into searchStemmed (rowid, title, body) values (new.id, new.title, new.body);
        insert into searchPrefix (rowid, title, body) values (new.id, new.title, new.body);
      end;

      create trigger artifacts_search_insert after insert on artifacts begin
        insert into searchDocuments (kind, refId, title, body)
          values ('artifact', new.id, new.title, coalesce(new.description, ''));
      end;
      create trigger artifacts_search_update after update of title, description on artifacts begin
        update searchDocuments set title = new.title, body = coalesce(new.description, '')
          where kind = 'artifact' and refId = new.id;
      end;
      create trigger artifacts_search_delete after delete on artifacts begin
        delete from searchDocuments where kind = 'artifact' and refId = old.id;
      end;
      create trigger artifactVersions_search_delete after delete on artifactVersions begin
        delete from searchDocuments where kind = 'version' and refId = old.id;
      end;
      create trigger artifactComments_search_insert after insert on artifactComments begin
        insert into searchDocuments (kind, refId, body) values ('comment', new.id, new.body);
      end;
      create trigger artifactComments_search_delete after delete on artifactComments begin
        delete from searchDocuments where kind = 'comment' and refId = old.id;
      end;

      insert into searchDocuments (kind, refId, title, body)
        select 'artifact', id, title, coalesce(description, '') from artifacts;
      insert into searchDocuments (kind, refId, body)
        select 'comment', id, body from artifactComments;
    `,
  },
  {
    // For a version: what produced its text, so a change to that code
    // reindexes it. Text indexed before this has none and is reindexed.
    id: "017-search-text-version",
    sql: "alter table searchDocuments add column textVersion text;",
  },
  {
    // A token in a link that opens the artifact without signing in.
    id: "018-artifact-share-token",
    sql: `
      alter table artifacts add column shareToken text;
      create unique index artifacts_share_token on artifacts (shareToken);
    `,
  },
  {
    // Entries from people who opened a public link and gave a name. They
    // have no user row, so they cannot share artifactEntries and its key.
    id: "019-artifact-guest-entries",
    sql: `
      create table artifactGuestEntries (
        artifactId text not null references artifacts ("id") on delete cascade,
        guestId text not null,
        guestName text not null,
        key text not null,
        value text not null,
        updatedAt integer not null,
        primary key (artifactId, guestId, key)
      );
    `,
  },
  {
    // Each public link made or revoked, for the activity feed.
    id: "020-artifact-link-changes",
    sql: `
      create table artifactLinkChanges (
        id text not null primary key,
        artifactId text not null references artifacts ("id") on delete cascade,
        change text not null check (change in ('created', 'revoked')),
        actorId text not null references "user" ("id"),
        createdAt integer not null,
        inApp integer not null default 0
      );
      create index artifactLinkChanges_created_at on artifactLinkChanges (createdAt);
    `,
  },
  {
    // The newest version each user has seen on an artifact's page, for the bell.
    id: "021-artifact-reads",
    sql: `
      create table artifactReads (
        userId text not null references "user" ("id") on delete cascade,
        artifactId text not null references artifacts (id) on delete cascade,
        versionNumber integer not null,
        primary key (userId, artifactId)
      );
    `,
  },
  {
    // Events for the Varda integration until Varda acknowledges them.
    // autoincrement keeps ids from repeating after deletes: the stream's
    // event ids must only increase.
    id: "022-varda-outbox",
    sql: `
      create table vardaOutbox (
        id integer primary key autoincrement,
        data text not null,
        delivery text unique,
        createdAt integer not null
      );
    `,
  },
  {
    // Agents that sign in with a key pair. Each account has a user row and an
    // OAuth client, which hold its name and its one public key.
    id: "023-service-accounts",
    sql: `
      create table serviceAccounts (
        userId text not null primary key references "user" ("id"),
        clientId text not null unique,
        name text not null,
        approvedBy text not null references "user" ("id"),
        createdAt integer not null,
        renewedAt integer not null,
        expiresAt integer not null,
        disabledAt integer
      );
      create table serviceAccountEnrollments (
        id text not null primary key,
        userCode text not null,
        name text not null,
        publicJwk text not null,
        accountId text references serviceAccounts (userId),
        createdAt integer not null,
        expiresAt integer not null,
        approvedAt integer
      );
      create index serviceAccountEnrollments_expires_at on serviceAccountEnrollments (expiresAt);
    `,
  },
  {
    // Read only with TEAMS=true. A folder with teams is readable only by
    // their members, and a guest reads nothing else. A team that restricts a
    // folder cannot be deleted, so a folder never loses a restriction by accident.
    id: "024-teams",
    sql: `
      create table teams (
        id text not null primary key,
        name text not null unique collate nocase,
        createdBy text not null references "user" ("id"),
        createdAt integer not null
      );
      create table teamMembers (
        teamId text not null references teams (id) on delete cascade,
        userId text not null references "user" ("id") on delete cascade,
        addedBy text not null references "user" ("id"),
        addedAt integer not null,
        primary key (teamId, userId)
      );
      create index teamMembers_user on teamMembers (userId);
      create table folderTeams (
        folderId text not null references folders (id) on delete cascade,
        teamId text not null references teams (id) on delete restrict,
        addedBy text not null references "user" ("id"),
        addedAt integer not null,
        primary key (folderId, teamId)
      );
      create index folderTeams_team on folderTeams (teamId);
      create table guests (
        userId text not null primary key references "user" ("id") on delete cascade,
        invitedBy text not null references "user" ("id"),
        createdAt integer not null
      );
      create table invitations (
        id text not null primary key,
        email text not null collate nocase,
        teamIds text not null,
        invitedBy text not null references "user" ("id"),
        createdAt integer not null,
        expiresAt integer not null,
        acceptedAt integer,
        acceptedBy text references "user" ("id")
      );
      create index invitations_email on invitations (email);
    `,
  },
  {
    // Only a root comment is ever solved: the state belongs to its thread.
    // A change row cascades with its thread, so removing the thread also
    // removes it from the activity feed.
    id: "025-solved-comment-threads",
    sql: `
      alter table artifactComments add column solvedAt integer;
      alter table artifactComments add column solvedBy text references "user" ("id");
      create table commentStatusChanges (
        id text not null primary key,
        artifactId text not null references artifacts (id) on delete cascade,
        commentId text not null references artifactComments (id) on delete cascade,
        change text not null check (change in ('solved', 'reopened')),
        actorId text not null references "user" ("id"),
        createdAt integer not null,
        inApp integer not null default 0
      );
      create index commentStatusChanges_created_at on commentStatusChanges (createdAt);
      create index commentStatusChanges_comment on commentStatusChanges (commentId);
    `,
  },
  {
    // Earlier versions stay 0: a Markdown upload and an HTML upload with a
    // Markdown companion left the same rows, so they cannot be told apart.
    id: "026-version-from-markdown",
    sql: `
      alter table artifactVersions add column fromMarkdown integer not null default 0;
    `,
  },
  {
    // seenAt: the reader's last visit in the web app. Null when the row comes
    // only from their own upload.
    //
    // The backfill marks everything seen now, so the folder view marks nothing
    // on the first day. Folder and team rules cannot be written here, so it
    // also writes rows for artifacts that a user cannot read yet.
    id: "027-artifact-visits",
    sql: `
      alter table artifactReads add column seenAt integer;
      insert into artifactReads (userId, artifactId, versionNumber, seenAt)
      select "user".id, artifacts.id,
        (select max(number) from artifactVersions where artifactVersions.artifactId = artifacts.id),
        cast((julianday('now') - 2440587.5) * 86400000 as integer)
      from "user" join artifacts
        on artifacts.visibility = 'shared' or artifacts.createdBy = "user".id
      where exists (select 1 from artifactVersions where artifactVersions.artifactId = artifacts.id)
      on conflict (userId, artifactId) do update
        set versionNumber = excluded.versionNumber, seenAt = excluded.seenAt;
    `,
  },
  {
    // What agents report about the MCP tools. An admin files each item as an
    // issue elsewhere and records its URL here.
    id: "028-feedback",
    sql: `
      create table feedback (
        id text not null primary key,
        summary text not null,
        details text not null,
        tool text,
        proposedFix text,
        severity text not null check (severity in ('blocker', 'friction', 'idea')),
        createdBy text not null references "user" ("id"),
        createdAt integer not null,
        issueUrl text,
        filedBy text references "user" ("id"),
        filedAt integer
      );
    `,
  },
  {
    // Reactions follow their comment, so merging artifacts moves them with it.
    id: "029-comment-reactions",
    sql: `
      create table commentReactions (
        commentId text not null references artifactComments (id) on delete cascade,
        authorId text not null references "user" ("id"),
        emoji text not null,
        createdAt integer not null,
        primary key (commentId, authorId, emoji)
      );
      create index commentReactions_created_at on commentReactions (createdAt);
    `,
  },
  {
    // A comment is read once it appeared on screen in the comments panel. A
    // reader's own comments have no row: they are always read.
    //
    // The backfill counts comments from before the reader's last visit as
    // read, which is what the folder view showed until now.
    id: "030-comment-reads",
    sql: `
      create table commentReads (
        userId text not null references "user" ("id") on delete cascade,
        commentId text not null references artifactComments (id) on delete cascade,
        readAt integer not null,
        primary key (userId, commentId)
      );
      insert into commentReads (userId, commentId, readAt)
      select artifactReads.userId, artifactComments.id, artifactReads.seenAt
      from artifactComments join artifactReads
        on artifactReads.artifactId = artifactComments.artifactId
      where artifactReads.seenAt is not null
        and artifactComments.createdAt <= artifactReads.seenAt
        and artifactComments.authorId != artifactReads.userId;
    `,
  },
  {
    // Trashed folders and artifacts stay until they are purged. One delete
    // gives the same trashBatch to everything it trashed, so a restore brings
    // back that delete only. A trashed folder no longer holds its name.
    id: "031-trash",
    sql: `
      alter table folders add column trashedAt integer;
      alter table folders add column trashedBy text references "user" ("id");
      alter table folders add column trashBatch text;
      alter table artifacts add column trashedAt integer;
      alter table artifacts add column trashedBy text references "user" ("id");
      alter table artifacts add column trashBatch text;
      create index folders_trash_batch on folders (trashBatch);
      create index artifacts_trash_batch on artifacts (trashBatch);
      drop index folders_parent_name;
      create unique index folders_parent_name on folders (coalesce(parentId, ''), name collate nocase)
        where trashedAt is null;
      create table artifactTrashChanges (
        id text not null primary key,
        artifactId text not null references artifacts ("id") on delete cascade,
        change text not null check (change in ('trashed', 'restored')),
        batch text not null,
        actorId text not null references "user" ("id"),
        createdAt integer not null,
        inApp integer not null default 0
      );
      create index artifactTrashChanges_created_at on artifactTrashChanges (createdAt);
    `,
  },
  {
    // Links made before this keep taking entries.
    id: "032-read-only-links",
    sql: `
      alter table artifacts add column shareReadOnly integer not null default 0;
    `,
  },
  {
    // Read only with PR_AUTHOR_ACCESS=true. githubId is GitHub's numeric user
    // id: a login can change owner.
    id: "033-artifact-pr-authors",
    sql: `
      create table artifactPrAuthors (
        artifactId text not null primary key references artifacts ("id") on delete cascade,
        githubId text not null,
        setBy text not null references "user" ("id"),
        setAt integer not null
      );
      create index artifactPrAuthors_github_id on artifactPrAuthors (githubId);
    `,
  },
];

function ensureMigrationTable(database: Database): void {
  database.exec(`
    create table if not exists schema_migrations (
      id text not null primary key,
      appliedAt integer not null
    );
  `);
}

export function appliedMigrations(database: Database): string[] {
  ensureMigrationTable(database);
  const rows = database.query("select id from schema_migrations order by id").all() as {
    id: string;
  }[];
  return rows.map((row) => row.id);
}

/**
 * Applies the migrations that have not run yet, each in its own transaction,
 * and returns their ids. Running it again applies nothing.
 */
export function applyMigrations(database: Database): string[] {
  const applied = new Set(appliedMigrations(database));
  const ran: string[] = [];

  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;
    const run = database.transaction(() => {
      database.exec(migration.sql);
      database
        .query("insert into schema_migrations (id, appliedAt) values (?, ?)")
        .run(migration.id, Date.now());
    });
    run();
    ran.push(migration.id);
  }

  return ran;
}
