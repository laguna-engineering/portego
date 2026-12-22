import { useCallback, useEffect, useState } from "react";
import { ApiError, clearEntry, type Entry, fetchEntries, type VardaStatus } from "./api.ts";
import { CommentText } from "./CommentText.tsx";
import { useLiveEvents } from "./live.ts";
import { MemberLink } from "./Member.tsx";
import { RelativeTime } from "./RelativeTime.tsx";

const VALUE_PREVIEW_LIMIT = 80;

/** A value on one line, as JSON unless it is plain text. */
function describeValue(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > VALUE_PREVIEW_LIMIT ? `${text.slice(0, VALUE_PREVIEW_LIMIT)}…` : text;
}

export type EntriesProps = {
  artifactId: string;
  currentUserId: string;
  /** Reports what the artifact's page needs whenever it changes. */
  onEntries?: (entries: Entry[], varda: VardaStatus | null, prAuthorId: string | null) => void;
};

/**
 * The data the artifact's page and agents recorded, apart from the discussion.
 * Collapsed, because it is usually read through the page itself. A person can
 * remove their own entries here, including one a page recorded for them.
 */
export function Entries({ artifactId, currentUserId, onEntries }: EntriesProps) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [varda, setVarda] = useState<VardaStatus | null>(null);
  const [prAuthorId, setPrAuthorId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await fetchEntries(artifactId);
      setEntries(loaded.entries);
      setVarda(loaded.varda);
      setPrAuthorId(loaded.prAuthorId);
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Could not read the responses.");
    }
  }, [artifactId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    onEntries?.(entries, varda, prAuthorId);
  }, [entries, varda, prAuthorId, onEntries]);

  useLiveEvents((event) => {
    if (
      event.type === "reconnected" ||
      event.type === "varda.changed" ||
      (event.type === "entry.changed" && event.artifactId === artifactId)
    ) {
      void load();
    }
  });

  async function remove(key: string) {
    try {
      await clearEntry(artifactId, key);
      setEntries((current) =>
        current.filter((entry) => !(entry.key === key && entry.author.id === currentUserId)),
      );
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Could not remove that response.");
    }
  }

  if (entries.length === 0 && problem === null) return null;

  return (
    <details className="entries">
      <summary>{entries.length === 1 ? "1 response" : `${entries.length} responses`}</summary>
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
      <ul>
        {entries.map((entry) => (
          <li key={`${entry.author.id} ${entry.key}`} className="entry">
            <p className="entry-data">
              <code>{entry.key}</code>{" "}
              {entry.format === "comment" && typeof entry.value === "string" ? (
                <span className="comment-body">
                  <CommentText text={entry.value} />
                </span>
              ) : (
                describeValue(entry.value)
              )}
            </p>
            <p className="comment-meta">
              {entry.author.guest ? (
                <span>{entry.author.name} (guest)</span>
              ) : (
                <MemberLink id={entry.author.id}>{entry.author.name}</MemberLink>
              )}{" "}
              · <RelativeTime iso={entry.updatedAt} />
              {entry.author.id === currentUserId ? (
                <button type="button" className="link" onClick={() => void remove(entry.key)}>
                  Remove
                </button>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
