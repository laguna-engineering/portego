import { Fragment, type ReactNode } from "react";
import { CommentText } from "../../../../src/web/CommentText.tsx";
import * as Icons from "../../../../src/web/Icons.tsx";
import { Badge, Button } from "./core.tsx";
import { Toggle } from "./forms.tsx";
import { relative } from "./time.ts";

/** From src/web/ArtifactFull.tsx: title, badges, version pill, meta and the action buttons. */
export function ArtifactHeader({
  title,
  folder,
  version,
  badges = [],
  creator = "Ana Ruiz",
  meta = "2 hours ago · 34.1 KiB",
  filename = "report.html",
  panelOpen = false,
  comments = 0,
}: {
  title: string;
  folder?: string;
  version?: number;
  badges?: { label: string; variant?: "default" | "solved" }[];
  creator?: string;
  meta?: string;
  filename?: string;
  panelOpen?: boolean;
  comments?: number;
}) {
  const actions: [ReactNode, string][] = [
    [<Icons.LinkIcon key="l" />, "Copy link"],
    [<Icons.CheckIcon key="c" />, "Mark solved"],
    [<Icons.ArchiveIcon key="a" />, "Archive"],
    [<Icons.ShareIcon key="s" />, "Share"],
    [<Icons.DownloadIcon key="d" />, "Download source"],
    [<Icons.TextIcon key="t" />, "View markdown"],
    [<Icons.TagIcon key="g" />, "Tags"],
    [<Icons.FolderIcon key="f" />, "Move to folder"],
    [<Icons.EyeIcon key="e" />, "Watch"],
  ];
  return (
    <div className="full-header">
      <div className="full-title">
        <div className="full-name">
          {folder ? (
            <>
              <button type="button" className="icon-button icon-only folder-link">
                <Icons.FolderIcon size={20} />
                <span>Open folder {folder}</span>
              </button>
              <Icons.ChevronRightIcon />
            </>
          ) : null}
          <h1 title={title}>
            {title}
            {badges.map((badge) => (
              <Badge key={badge.label} variant={badge.variant}>
                {badge.label}
              </Badge>
            ))}
          </h1>
          {version ? (
            <button type="button" className="version-pill" title="Show versions">
              v{version}
            </button>
          ) : null}
        </div>
        <p className="detail-meta">
          <a className="member-link" href="#member">
            {creator}
          </a>{" "}
          · {meta.split(" · ")[0]}
          <span className="meta-extra">
            {" "}
            · {meta.split(" · ").slice(1).join(" · ")} ·{" "}
            <span className="filename">{filename}</span>
          </span>
        </p>
      </div>
      <div className="full-actions">
        {actions.map(([icon, label]) => (
          <Button key={label} icon={icon} iconOnly>
            {label}
          </Button>
        ))}
        <span className="full-actions-divider" aria-hidden="true" />
        <button
          type="button"
          className="icon-button icon-only"
          aria-pressed={panelOpen}
          aria-expanded={panelOpen}
        >
          <Icons.CommentIcon />
          <span>Versions &amp; comments</span>
          {comments > 0 ? (
            <b className="count-badge" aria-hidden="true">
              {comments > 99 ? "99+" : comments}
            </b>
          ) : null}
        </button>
        <Button icon={<Icons.SearchIcon />} iconOnly>
          Search
        </Button>
      </div>
    </div>
  );
}

export type Version = {
  number: number;
  creator: string;
  meta: string;
  current?: boolean;
  selected?: boolean;
};

/** From src/web/CommentsPanel.tsx: one entry in the Versions list. */
export function VersionRow({ version, compare = false }: { version: Version; compare?: boolean }) {
  return (
    <li className={version.selected ? "version-row selected" : "version-row"}>
      <button
        type="button"
        className="row-button version-select"
        aria-pressed={Boolean(version.selected)}
      >
        <span className="version-number">v{version.number}</span>
        {version.current ? <span className="badge">current</span> : null}
      </button>
      <span className="version-meta">
        <a className="member-link" href="#member">
          {version.creator}
        </a>{" "}
        · {version.meta}
      </span>
      {compare ? (
        <button type="button" className="version-compare">
          Compare
        </button>
      ) : null}
    </li>
  );
}

export type CommentData = {
  author: string;
  minutesAgo: number;
  body: string;
  quote?: string;
  replies?: { author: string; minutesAgo: number; body: string }[];
  solvedBy?: string;
};

/** From src/web/Comments.tsx: one thread, open or solved. Bodies go through the app's CommentText. */
export function CommentThread({
  comment,
  focused = false,
  expanded = false,
}: {
  comment: CommentData;
  focused?: boolean;
  expanded?: boolean;
}) {
  const solved = comment.solvedBy !== undefined;
  const replies = comment.replies ?? [];
  const classes = ["comment", solved ? "solved" : null, focused ? "focused" : null]
    .filter(Boolean)
    .join(" ");
  const meta = (author: string, minutes: number) => (
    <p className="comment-meta">
      <a className="member-link" href="#member">
        {author}
      </a>{" "}
      · <time>{relative(minutes)}</time>
    </p>
  );
  const replyList =
    replies.length > 0 && (!solved || expanded) ? (
      <ul className="comment-replies">
        {replies.map((reply) => (
          <li className="comment reply" key={reply.body}>
            {meta(reply.author, reply.minutesAgo)}
            <p className="comment-body">
              <CommentText text={reply.body} />
            </p>
          </li>
        ))}
      </ul>
    ) : null;
  return (
    <li className={classes}>
      {solved ? (
        <p className="comment-solved">
          <Icons.CheckIcon />
          <span>
            Solved by {comment.solvedBy} · {relative(comment.minutesAgo)}
          </span>
        </p>
      ) : (
        <button type="button" className="icon-button icon-only comment-solve">
          <Icons.CheckIcon />
          <span>Mark as solved</span>
        </button>
      )}
      {comment.quote ? (
        <button type="button" className="comment-quote">
          {comment.quote}
        </button>
      ) : null}
      {solved && !expanded ? (
        <p className="comment-body comment-summary">
          {comment.author}: {comment.body}
        </p>
      ) : (
        <>
          {meta(comment.author, comment.minutesAgo)}
          <p className="comment-body">
            <CommentText text={comment.body} />
          </p>
        </>
      )}
      {replyList}
      <div className="comment-actions">
        {solved && replies.length > 0 ? (
          <button type="button" className="link" aria-expanded={expanded}>
            {expanded
              ? "Hide replies"
              : `Show ${replies.length} ${replies.length === 1 ? "reply" : "replies"}`}
          </button>
        ) : null}
        <button type="button" className="link">
          Reply
        </button>
        {solved ? (
          <button type="button" className="link">
            Reopen
          </button>
        ) : null}
      </div>
    </li>
  );
}

/** From src/web/Comments.tsx: the form at the bottom of the panel. */
export function CommentComposer({ quote, problem }: { quote?: string; problem?: string }) {
  return (
    <form>
      {quote ? (
        <div className="pending-selection">
          <blockquote className="comment-quote">{quote}</blockquote>
          <button type="button" className="link" aria-label="Remove selection">
            ×
          </button>
        </div>
      ) : null}
      <label htmlFor="comment-draft">Add a comment</label>
      <textarea id="comment-draft" rows={3} aria-describedby="comment-hint" />
      <p className="hint submit-hint" id="comment-hint">
        <kbd>Ctrl</kbd> + <kbd>Enter</kbd> to post
      </p>
      {problem ? (
        <p className="problem" role="alert">
          {problem}
        </p>
      ) : null}
      <button type="submit" className="primary">
        Comment
      </button>
    </form>
  );
}

/** From src/web/Entries.tsx: data an artifact stored, under the comments. */
export function Entries({
  entries,
}: {
  entries: { key: string; value: string; author: string; minutesAgo: number; guest?: boolean }[];
}) {
  return (
    <details className="entries" open>
      <summary>
        {entries.length} {entries.length === 1 ? "data entry" : "data entries"}
      </summary>
      <ul>
        {entries.map((entry) => (
          <li className="entry" key={entry.key + entry.author}>
            <p className="entry-data">
              <code>{entry.key}</code> {entry.value}
            </p>
            <p className="comment-meta">
              {entry.guest ? (
                <span>{entry.author} (guest)</span>
              ) : (
                <a className="member-link" href="#member">
                  {entry.author}
                </a>
              )}{" "}
              · <time>{relative(entry.minutesAgo)}</time>
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** From src/web/CommentsPanel.tsx: versions, comments and entries in one side panel. */
export function CommentsPanel({
  versions,
  comments,
  entries = [],
  statusBar,
}: {
  versions: Version[];
  comments: CommentData[];
  entries?: { key: string; value: string; author: string; minutesAgo: number; guest?: boolean }[];
  statusBar?: boolean;
}) {
  const solved = comments.filter((c) => c.solvedBy !== undefined).length;
  return (
    <aside
      className="comments-panel open"
      role="dialog"
      aria-label="Versions and comments"
      style={{ position: "static", transform: "none" }}
    >
      <div className="comments-panel-header">
        <h2>Versions &amp; comments</h2>
        <button type="button" className="icon-button" aria-label="Close comments">
          <Icons.CloseIcon />
        </button>
      </div>
      <section className="versions" aria-label="Versions">
        <h3>Versions</h3>
        <ul>
          {versions.map((version) => (
            <VersionRow key={version.number} version={version} compare={!version.selected} />
          ))}
        </ul>
      </section>
      <p className="hint">Select text in the artifact to comment on it.</p>
      <section className="comments">
        {statusBar && solved > 0 ? (
          <div className="comments-bar">
            <span>
              {comments.length - solved} open · {solved} solved
            </span>
            <Toggle switch checked>
              Show solved
            </Toggle>
          </div>
        ) : null}
        <ul>
          {comments.map((comment, index) => (
            <CommentThread key={comment.body} comment={comment} focused={index === 0} />
          ))}
        </ul>
        <CommentComposer />
      </section>
      {entries.length > 0 ? <Entries entries={entries} /> : null}
    </aside>
  );
}

export type DiffRow = {
  kind?: "same" | "added" | "removed" | "changed";
  left?: string;
  right?: string;
  from?: string;
  to?: string;
};

/** From src/web/ArtifactDiff.tsx: the comparison controls, the text and the minimap. */
export function DiffView({
  mode = "inline",
  rows,
  from = 2,
  to = 3,
}: {
  mode?: "inline" | "split";
  rows: DiffRow[];
  from?: number;
  to?: number;
}) {
  const changes = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.kind && row.kind !== "same");
  const inline = (
    <pre className="text-view diff-inline">
      {rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: preview rows never reorder
        <Fragment key={index}>
          <span data-row={index}>
            {row.kind === "added" ? <ins>{row.right}</ins> : null}
            {row.kind === "removed" ? <del>{row.left}</del> : null}
            {row.kind === "changed" ? (
              <>
                {row.left}
                <del>{row.from}</del>
                <ins>{row.to}</ins>
                {row.right}
              </>
            ) : null}
            {!row.kind || row.kind === "same" ? row.left : null}
          </span>
          {"\n"}
        </Fragment>
      ))}
    </pre>
  );
  const split = (
    <div className="diff-split">
      {rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: preview rows never reorder
        <div className="diff-row" key={index}>
          <pre
            className={row.kind === "added" ? "diff-cell missing" : "diff-cell"}
            data-row={index}
          >
            {row.kind === "removed" ? <del>{row.left}</del> : null}
            {row.kind === "changed" ? (
              <>
                {row.left}
                <del>{row.from}</del>
                {row.right}
              </>
            ) : null}
            {!row.kind || row.kind === "same" ? row.left : null}
          </pre>
          <pre className={row.kind === "removed" ? "diff-cell missing" : "diff-cell"}>
            {row.kind === "added" ? <ins>{row.right}</ins> : null}
            {row.kind === "changed" ? (
              <>
                {row.left}
                <ins>{row.to}</ins>
                {row.right}
              </>
            ) : null}
            {!row.kind || row.kind === "same" ? row.left : null}
          </pre>
        </div>
      ))}
    </div>
  );
  return (
    <section className="diff" aria-label="Changes between versions">
      <div className="diff-controls">
        <div className="diff-title">
          Changes from{" "}
          <select aria-label="From version" defaultValue={String(from)}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                v{n}
              </option>
            ))}
          </select>{" "}
          to{" "}
          <select aria-label="To version" defaultValue={String(to)}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                v{n}
              </option>
            ))}
          </select>
          <button type="button" className="icon-button">
            Close comparison
          </button>
        </div>
        <fieldset className="chips">
          <legend>Show changes</legend>
          <Button icon={<Icons.HighlightIcon />} iconOnly pressed={mode === "inline"}>
            Highlight changes
          </Button>
          <Button icon={<Icons.SideBySideIcon />} iconOnly pressed={mode === "split"}>
            Side by side
          </Button>
        </fieldset>
      </div>
      <div className="diff-main">
        <div className="diff-scroll">{mode === "inline" ? inline : split}</div>
        <nav className="diff-minimap" aria-label="Changes">
          <div className="diff-minimap-viewport" style={{ top: "0%", height: "60%" }} />
          {changes.map(({ row, index }, i) => (
            <button
              type="button"
              key={index}
              className={`diff-minimap-mark ${row.kind}`}
              aria-label={`Change ${i + 1} of ${changes.length}, ${row.kind}`}
              style={{ top: `${(index / rows.length) * 100}%`, height: `${100 / rows.length}%` }}
            />
          ))}
        </nav>
      </div>
    </section>
  );
}
