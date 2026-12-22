import type { Database } from "bun:sqlite";

export type PrAuthorStore = {
  /** Records the author's GitHub user id on an artifact. Null removes it. */
  set: (input: { artifactId: string; githubId: string | null; setBy: string; now: number }) => void;
  /** The user who has the recorded GitHub account. Null when nobody has. */
  userIdOf: (artifactId: string) => string | null;
  /** Artifacts that name one of the user's GitHub accounts. */
  artifactIdsOf: (userId: string) => string[];
  /** Whether an artifact names this GitHub user id. */
  names: (githubId: string) => boolean;
  /** Whether an artifact names one of the user's GitHub accounts. */
  namesUser: (userId: string) => boolean;
  /** Makes the user a guest when an artifact names one of their GitHub accounts. */
  addGuest: (userId: string, now: number) => void;
};

// A private or trashed artifact gives its PR's author nothing to open, so it
// admits nobody.
const OPEN = "artifacts.trashedAt is null and artifacts.visibility = 'shared'";

const NAMED = `
  from account
    join artifactPrAuthors on artifactPrAuthors.githubId = account.accountId
    join artifacts on artifacts.id = artifactPrAuthors.artifactId
  where account.userId = ? and account.providerId = 'github'`;

export function createPrAuthorStore(database: Database): PrAuthorStore {
  return {
    set({ artifactId, githubId, setBy, now }) {
      if (githubId === null) {
        database.query("delete from artifactPrAuthors where artifactId = ?").run(artifactId);
        return;
      }
      database
        .query(
          `insert into artifactPrAuthors (artifactId, githubId, setBy, setAt) values (?, ?, ?, ?)
           on conflict (artifactId) do update
             set githubId = excluded.githubId, setBy = excluded.setBy, setAt = excluded.setAt`,
        )
        .run(artifactId, githubId, setBy, now);
    },

    userIdOf(artifactId) {
      const row = database
        .query(
          `select account.userId from artifactPrAuthors
             join account on account.accountId = artifactPrAuthors.githubId
               and account.providerId = 'github'
           where artifactPrAuthors.artifactId = ?`,
        )
        .get(artifactId) as { userId: string } | null;
      return row?.userId ?? null;
    },

    artifactIdsOf(userId) {
      const rows = database
        .query(`select artifacts.id ${NAMED} and artifacts.trashedAt is null`)
        .all(userId) as { id: string }[];
      return rows.map((row) => row.id);
    },

    names(githubId) {
      return (
        database
          .query(
            `select 1 from artifactPrAuthors
               join artifacts on artifacts.id = artifactPrAuthors.artifactId
             where artifactPrAuthors.githubId = ? and ${OPEN}`,
          )
          .get(githubId) !== null
      );
    },

    namesUser(userId) {
      return database.query(`select 1 ${NAMED} and ${OPEN}`).get(userId) !== null;
    },

    addGuest(userId, now) {
      database
        .query(
          `insert or ignore into guests (userId, invitedBy, createdAt)
           select account.userId, artifactPrAuthors.setBy, ? ${NAMED} and ${OPEN} limit 1`,
        )
        .run(now, userId);
    },
  };
}
