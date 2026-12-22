import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { appliedMigrations, applyMigrations, migrations } from "./migrations.ts";

function database(): Database {
  const db = new Database(":memory:");
  // The artifacts table references the user table Better Auth owns.
  db.exec('create table "user" ("id" text not null primary key)');
  return db;
}

describe("applyMigrations", () => {
  test("applies every migration on a new database", () => {
    const db = database();
    expect(applyMigrations(db)).toEqual(migrations.map((migration) => migration.id));
    expect(appliedMigrations(db)).toEqual(migrations.map((migration) => migration.id));
  });

  test("applies nothing the second time, so deployment can run it every release", () => {
    const db = database();
    applyMigrations(db);
    expect(applyMigrations(db)).toEqual([]);
  });

  test("creates the artifacts table the store expects", () => {
    const db = database();
    applyMigrations(db);
    const columns = (db.query("pragma table_info(artifacts)").all() as { name: string }[]).map(
      (column) => column.name,
    );
    expect(columns).toEqual([
      "id",
      "title",
      "description",
      "originalFilename",
      "storageKey",
      "sha256",
      "byteSize",
      "createdBy",
      "createdAt",
      "updatedAt",
      "status",
      "statusChangedAt",
      "statusChangedBy",
      "archivedAt",
      "archivedBy",
      "folderId",
      "visibility",
      "shareToken",
      "trashedAt",
      "trashedBy",
      "trashBatch",
      "shareReadOnly",
    ]);
  });

  test("gives artifacts that predate the status column a usable status", () => {
    const db = database();
    // Apply only the first migration, so the row is written by the old schema.
    const [first] = migrations;
    if (!first) throw new Error("expected a first migration");
    db.exec(first.sql);
    appliedMigrations(db);
    db.query('insert into "user" (id) values (?)').run("u1");
    db.query(
      `insert into artifacts
         (id, title, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt, updatedAt)
       values ('old', 't', 'f.html', 'ab/cd/key.html', 'sha', 1, 'u1', 1, 1)`,
    ).run();
    db.query("insert into schema_migrations (id, appliedAt) values (?, ?)").run(first.id, 1);

    applyMigrations(db);

    const row = db.query("select status, archivedAt from artifacts where id = 'old'").get() as {
      status: string;
      archivedAt: number | null;
    };
    expect(row.status).toBe("open");
    expect(row.archivedAt).toBeNull();
  });

  test("refuses a status the application does not define, whatever writes it", () => {
    const db = database();
    applyMigrations(db);
    db.query('insert into "user" (id) values (?)').run("u1");
    db.query(
      `insert into artifacts
         (id, title, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt, updatedAt)
       values ('a1', 't', 'f.html', 'ab/cd/key.html', 'sha', 1, 'u1', 1, 1)`,
    ).run();

    // The column has exactly two legal values, and a migration or a repair
    // script reaches the table without passing the service.
    expect(() => db.exec("update artifacts set status = 'in progress'")).toThrow();
    expect(() => db.exec("update artifacts set status = 'solved'")).not.toThrow();
  });

  test("refuses a second row for one storage key, so two artifacts cannot share a file", () => {
    const db = database();
    applyMigrations(db);
    db.query('insert into "user" (id) values (?)').run("u1");
    const insert = db.query(
      `insert into artifacts
         (id, title, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt, updatedAt)
       values (?, 't', 'f.html', 'ab/cd/key.html', 'sha', 1, 'u1', 1, 1)`,
    );
    insert.run("a1");
    expect(() => insert.run("a2")).toThrow();
  });
});

describe("006-artifact-versions", () => {
  test("turns every existing artifact into version 1 of itself and keeps its comments", () => {
    const db = database();
    appliedMigrations(db);
    for (const migration of migrations.slice(0, 5)) {
      db.exec(migration.sql);
      db.query("insert into schema_migrations (id, appliedAt) values (?, ?)").run(migration.id, 1);
    }
    db.query('insert into "user" (id) values (?)').run("u1");
    db.query(
      `insert into artifacts
         (id, title, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt, updatedAt)
       values ('a1', 't', 'f.html', 'ab/cd/key.html', 'sha', 1, 'u1', 5, 5)`,
    ).run();
    db.query(
      `insert into artifactComments (id, artifactId, authorId, body, createdAt)
       values ('c1', 'a1', 'u1', 'hello', 6)`,
    ).run();

    applyMigrations(db);

    expect(db.query("select * from artifactVersions").all()).toEqual([
      {
        id: "a1",
        artifactId: "a1",
        number: 1,
        originalFilename: "f.html",
        storageKey: "ab/cd/key.html",
        sha256: "sha",
        byteSize: 1,
        createdBy: "u1",
        createdAt: 5,
        // Added by 008. A version from before it declares no entry schema.
        entrySchema: null,
        // Added by 010. Nothing from before it counts as made in the web app.
        inApp: 0,
        // Added by 026. Nothing from before it counts as rendered from Markdown.
        fromMarkdown: 0,
      },
    ]);
    expect(db.query("select versionId from artifactComments where id = 'c1'").get()).toEqual({
      versionId: "a1",
    });
  });

  test("refuses two versions with one number, so concurrent uploads cannot collide", () => {
    const db = database();
    applyMigrations(db);
    db.query('insert into "user" (id) values (?)').run("u1");
    db.query(
      `insert into artifacts
         (id, title, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt, updatedAt)
       values ('a1', 't', 'f.html', 'ab/cd/key.html', 'sha', 1, 'u1', 1, 1)`,
    ).run();
    const insert = db.query(
      `insert into artifactVersions
         (id, artifactId, number, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt)
       values (?, 'a1', 2, 'f.html', ?, 'sha', 1, 'u1', 1)`,
    );
    insert.run("v2", "ab/cd/v2.html");
    expect(() => insert.run("v2b", "ab/cd/v2b.html")).toThrow();
  });
});

describe("015-subscriptions", () => {
  test("has everyone follow what they uploaded to or commented on, so the bell keeps working after the upgrade", () => {
    const db = database();
    appliedMigrations(db);
    const before = migrations.findIndex((migration) => migration.id === "015-subscriptions");
    for (const migration of migrations.slice(0, before)) {
      db.exec(migration.sql);
      db.query("insert into schema_migrations (id, appliedAt) values (?, ?)").run(migration.id, 1);
    }
    for (const id of ["owner", "editor", "commenter", "bystander"]) {
      db.query('insert into "user" (id) values (?)').run(id);
    }
    db.query(
      `insert into artifacts
         (id, title, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt, updatedAt)
       values ('a1', 't', 'f.html', 'ab/cd/key.html', 'sha', 1, 'owner', 1, 1)`,
    ).run();
    const version = db.query(
      `insert into artifactVersions
         (id, artifactId, number, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt)
       values (?, 'a1', ?, 'f.html', ?, 'sha', 1, ?, ?)`,
    );
    version.run("v1", 1, "ab/cd/v1.html", "owner", 1);
    version.run("v2", 2, "ab/cd/v2.html", "editor", 2);
    const comment = db.query(
      `insert into artifactComments (id, artifactId, versionId, authorId, body, createdAt)
       values (?, 'a1', 'v1', ?, 'hi', ?)`,
    );
    comment.run("c1", "commenter", 3);
    comment.run("c2", "owner", 4);

    applyMigrations(db);

    expect(
      db.query("select userId, level, reason from artifactSubscriptions order by userId").all(),
    ).toEqual([
      { userId: "commenter", level: "all", reason: "commented" },
      { userId: "editor", level: "all", reason: "uploaded" },
      { userId: "owner", level: "all", reason: "uploaded" },
    ]);
  });
});

describe("027-artifact-visits", () => {
  test("marks every artifact a user can see as visited at its current version, so nothing reads as unread on day one", () => {
    const db = database();
    appliedMigrations(db);
    const before = migrations.findIndex((migration) => migration.id === "027-artifact-visits");
    for (const migration of migrations.slice(0, before)) {
      db.exec(migration.sql);
      db.query("insert into schema_migrations (id, appliedAt) values (?, ?)").run(migration.id, 1);
    }
    for (const id of ["owner", "reader"]) {
      db.query('insert into "user" (id) values (?)').run(id);
    }
    const artifact = db.query(
      `insert into artifacts
         (id, title, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt, updatedAt,
          visibility)
       values (?, 't', 'f.html', ?, 'sha', 1, 'owner', 1, 1, ?)`,
    );
    artifact.run("shared", "ab/cd/shared.html", "shared");
    artifact.run("hidden", "ab/cd/hidden.html", "private");
    const version = db.query(
      `insert into artifactVersions
         (id, artifactId, number, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt)
       values (?, ?, ?, 'f.html', ?, 'sha', 1, 'owner', 1)`,
    );
    version.run("shared", "shared", 1, "ab/cd/shared.html");
    version.run("shared-2", "shared", 2, "ab/cd/shared-2.html");
    version.run("hidden", "hidden", 1, "ab/cd/hidden.html");
    // Seen on the page before the upgrade, one version behind.
    db.query(
      "insert into artifactReads (userId, artifactId, versionNumber) values ('reader', 'shared', 1)",
    ).run();
    const started = Date.now();

    applyMigrations(db);

    const rows = db
      .query(
        "select userId, artifactId, versionNumber, seenAt from artifactReads order by userId, artifactId",
      )
      .all() as { userId: string; artifactId: string; versionNumber: number; seenAt: number }[];
    expect(rows.map(({ seenAt: _, ...row }) => row)).toEqual([
      { userId: "owner", artifactId: "hidden", versionNumber: 1 },
      { userId: "owner", artifactId: "shared", versionNumber: 2 },
      { userId: "reader", artifactId: "shared", versionNumber: 2 },
    ]);
    for (const row of rows) {
      expect(row.seenAt).toBeGreaterThanOrEqual(started - 1000);
      expect(row.seenAt).toBeLessThanOrEqual(Date.now() + 1000);
    }
  });
});

describe("030-comment-reads", () => {
  test("counts comments from before the reader's last visit as read, so the folder view keeps its marks", () => {
    const db = database();
    appliedMigrations(db);
    const before = migrations.findIndex((migration) => migration.id === "030-comment-reads");
    for (const migration of migrations.slice(0, before)) {
      db.exec(migration.sql);
      db.query("insert into schema_migrations (id, appliedAt) values (?, ?)").run(migration.id, 1);
    }
    for (const id of ["owner", "reader", "stranger"]) {
      db.query('insert into "user" (id) values (?)').run(id);
    }
    db.query(
      `insert into artifacts
         (id, title, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt, updatedAt,
          visibility)
       values ('a', 't', 'f.html', 'ab/cd/a.html', 'sha', 1, 'owner', 1, 1, 'shared')`,
    ).run();
    db.query(
      `insert into artifactVersions
         (id, artifactId, number, originalFilename, storageKey, sha256, byteSize, createdBy, createdAt)
       values ('v1', 'a', 1, 'f.html', 'ab/cd/a.html', 'sha', 1, 'owner', 1)`,
    ).run();
    const comment = db.query(
      `insert into artifactComments (id, artifactId, authorId, body, createdAt, versionId)
       values (?, 'a', ?, 'b', ?, 'v1')`,
    );
    comment.run("before-visit", "owner", 100);
    comment.run("own", "reader", 100);
    comment.run("after-visit", "owner", 300);
    const read = db.query(
      "insert into artifactReads (userId, artifactId, versionNumber, seenAt) values (?, 'a', 1, ?)",
    );
    read.run("reader", 200);
    // A row from an upload alone, never a visit.
    read.run("stranger", null);

    applyMigrations(db);

    expect(db.query("select userId, commentId, readAt from commentReads").all()).toEqual([
      { userId: "reader", commentId: "before-visit", readAt: 200 },
    ]);
  });
});
