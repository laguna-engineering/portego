import type { Database } from "bun:sqlite";
import { JOIN_DISPLAY_NAME, USER_NAME } from "./names.ts";

export const FEEDBACK_SEVERITIES = ["blocker", "friction", "idea"] as const;
export type FeedbackSeverity = (typeof FEEDBACK_SEVERITIES)[number];

export type Feedback = {
  id: string;
  summary: string;
  details: string;
  tool: string | null;
  proposedFix: string | null;
  severity: FeedbackSeverity;
  createdBy: { id: string; name: string; email: string };
  createdAt: number;
  /** The issue an admin filed for this item, or null while it is not filed. */
  issueUrl: string | null;
  filedAt: number | null;
};

export type FeedbackInput = {
  summary: string;
  details: string;
  tool?: string | undefined;
  proposedFix?: string | undefined;
  severity: FeedbackSeverity;
  createdBy: string;
};

export type FeedbackStore = {
  submit(input: FeedbackInput): Feedback;
  /** Newest first. `before` is the id of the last item of the previous page. */
  list(options: {
    filed?: boolean | undefined;
    before?: string | undefined;
    limit: number;
  }): Feedback[];
  /** Null when no item has this id. */
  markFiled(id: string, input: { issueUrl: string; filedBy: string }): Feedback | null;
};

type FeedbackRow = {
  id: string;
  summary: string;
  details: string;
  tool: string | null;
  proposedFix: string | null;
  severity: FeedbackSeverity;
  createdBy: string;
  createdByName: string;
  createdByEmail: string;
  createdAt: number;
  issueUrl: string | null;
  filedAt: number | null;
};

const SELECT_FEEDBACK = `
  select feedback.id, feedback.summary, feedback.details, feedback.tool, feedback.proposedFix,
    feedback.severity, feedback.createdBy, ${USER_NAME} as createdByName,
    "user".email as createdByEmail, feedback.createdAt, feedback.issueUrl, feedback.filedAt
  from feedback join "user" on "user".id = feedback.createdBy ${JOIN_DISPLAY_NAME}`;

function toFeedback(row: FeedbackRow): Feedback {
  return {
    id: row.id,
    summary: row.summary,
    details: row.details,
    tool: row.tool,
    proposedFix: row.proposedFix,
    severity: row.severity,
    createdBy: { id: row.createdBy, name: row.createdByName, email: row.createdByEmail },
    createdAt: row.createdAt,
    issueUrl: row.issueUrl,
    filedAt: row.filedAt,
  };
}

export function createFeedbackStore(database: Database): FeedbackStore {
  const get = (id: string) => {
    const row = database
      .query(`${SELECT_FEEDBACK} where feedback.id = ?`)
      .get(id) as FeedbackRow | null;
    return row ? toFeedback(row) : null;
  };

  return {
    submit(input) {
      const id = Bun.randomUUIDv7();
      database
        .query(
          `insert into feedback (id, summary, details, tool, proposedFix, severity, createdBy, createdAt)
           values (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.summary,
          input.details,
          input.tool ?? null,
          input.proposedFix ?? null,
          input.severity,
          input.createdBy,
          Date.now(),
        );
      const feedback = get(id);
      if (!feedback) throw new Error(`Feedback ${id} disappeared right after it was written`);
      return feedback;
    },

    list({ filed, before, limit }) {
      const conditions: string[] = [];
      const params: string[] = [];
      if (filed !== undefined) {
        conditions.push(filed ? "feedback.issueUrl is not null" : "feedback.issueUrl is null");
      }
      // Ids are UUIDv7, so they sort by creation time.
      if (before !== undefined) {
        conditions.push("feedback.id < ?");
        params.push(before);
      }
      const where = conditions.length > 0 ? `where ${conditions.join(" and ")}` : "";
      const rows = database
        .query(`${SELECT_FEEDBACK} ${where} order by feedback.id desc limit ${limit}`)
        .all(...params) as FeedbackRow[];
      return rows.map(toFeedback);
    },

    markFiled(id, { issueUrl, filedBy }) {
      const result = database
        .query("update feedback set issueUrl = ?, filedBy = ?, filedAt = ? where id = ?")
        .run(issueUrl, filedBy, Date.now(), id);
      return result.changes === 0 ? null : get(id);
    },
  };
}
