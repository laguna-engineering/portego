import { useCallback, useEffect, useRef, useState } from "react";
import {
  type ActivityFeed,
  type ActivityItem,
  fetchActivity,
  markActivityRead,
  type SubscriptionLevel,
  type SubscriptionTarget,
  setSubscription,
} from "./api.ts";
import { BellIcon } from "./Icons.tsx";
import { useLiveEvents } from "./live.ts";
import { MemberLink } from "./Member.tsx";
import { RelativeTime } from "./RelativeTime.tsx";
import type { ArtifactTarget } from "./router.ts";

/** What the actor did, to follow their name. `count` is how many uploads the row stands for. */
function describe(item: ActivityItem, count = 1): string {
  const { artifact } = item;
  if (count > 1) return `uploaded ${count} versions of ${artifact.title}`;
  switch (item.kind) {
    case "artifact.created":
      return `uploaded ${artifact.title}`;
    case "version.created":
      return `uploaded version ${item.versionNumber} of ${artifact.title}`;
    case "comment.created":
      return `${item.reply ? "replied" : "commented"} on ${artifact.title}`;
    case "status.changed":
      return item.change === "solved"
        ? `marked ${artifact.title} solved`
        : `${item.change} ${artifact.title}`;
    case "entry.changed":
      return `responded to ${artifact.title}`;
    case "link.changed":
      return item.change === "created"
        ? `shared ${artifact.title} with anyone who has the link`
        : `revoked the public link to ${artifact.title}`;
    case "trash.changed": {
      const others = item.count - 1;
      const what =
        others === 0
          ? artifact.title
          : `${artifact.title} and ${others} other ${others === 1 ? "artifact" : "artifacts"}`;
      return item.change === "trashed" ? `deleted ${what}` : `restored ${what} from the trash`;
    }
    case "thread.changed":
      return item.change === "solved"
        ? `marked a thread on ${artifact.title} solved`
        : `reopened a thread on ${artifact.title}`;
    case "comment.reacted": {
      const others = item.reactors - 1;
      const who = others === 0 ? "" : `and ${others} ${others === 1 ? "other" : "others"} `;
      const extra = item.emoji.length > 3 ? ` +${item.emoji.length - 3}` : "";
      return `${who}reacted ${item.emoji.slice(0, 3).join(" ")}${extra} to your comment on ${artifact.title}`;
    }
  }
}

function targetOf(item: ActivityItem): ArtifactTarget | undefined {
  if (item.kind === "version.created") return { versionId: item.id };
  if (item.kind === "comment.created") return { commentId: item.id };
  if (item.kind === "thread.changed" || item.kind === "comment.reacted") {
    return { commentId: item.commentId };
  }
  return undefined;
}

/** Why the item is in the list, and the change that would take it out or bring it in. */
function why(item: ActivityItem): {
  text: string;
  /** Absent when no watch level changes whether such items arrive. */
  action?: { label: string; target: SubscriptionTarget; level: SubscriptionLevel };
} {
  const artifact: SubscriptionTarget = { kind: "artifacts", id: item.artifact.id };
  const stop = { label: "Stop watching", target: artifact, level: "none" as const };
  const watch = { label: "Watch", target: artifact, level: "all" as const };
  switch (item.reason?.kind) {
    case "uploaded":
      return { text: "You uploaded this", action: stop };
    case "commented":
      return { text: "You commented", action: stop };
    case "chosen":
      return { text: "You watch this", action: stop };
    case "folder": {
      const { folder } = item.reason as { folder: { id: string; name: string } };
      return {
        text: `Watching ${folder.name}`,
        action: {
          label: `Stop watching ${folder.name}`,
          target: { kind: "folders", id: folder.id },
          level: "none",
        },
      };
    }
    case "reply":
      return { text: "A reply to your comment", action: watch };
    case "thread":
      return { text: "Your thread", action: watch };
    case "reaction":
      return { text: "You wrote this comment" };
    default:
      return { text: "Not watching", action: watch };
  }
}

function Why({
  reason,
  onAct,
}: {
  reason: ReturnType<typeof why>;
  onAct: (action: NonNullable<ReturnType<typeof why>["action"]>) => void;
}) {
  const { text, action } = reason;
  return (
    <span className="activity-why">
      <span>{text}</span>
      {action ? (
        <button type="button" className="link" onClick={() => onAct(action)}>
          {action.label}
        </button>
      ) : null}
    </span>
  );
}

function isUnread(item: ActivityItem, readAt: string | null): boolean {
  return !item.seen && (readAt === null || Date.parse(item.createdAt) > Date.parse(readAt));
}

function isUpload(item: ActivityItem): boolean {
  return item.kind === "artifact.created" || item.kind === "version.created";
}

/**
 * Folds consecutive uploads by one person to one artifact into a row that shows the newest.
 * A row never mixes read and unread items, so what is new stays marked.
 */
function group(
  items: ActivityItem[],
  since: string | null,
): { item: ActivityItem; count: number }[] {
  const rows: { item: ActivityItem; count: number }[] = [];
  for (const item of items) {
    const last = rows.at(-1);
    if (
      last &&
      isUpload(item) &&
      isUpload(last.item) &&
      item.actor.id === last.item.actor.id &&
      item.artifact.id === last.item.artifact.id &&
      isUnread(item, since) === isUnread(last.item, since)
    ) {
      last.count += 1;
    } else {
      rows.push({ item, count: 1 });
    }
  }
  return rows;
}

/**
 * The masthead's bell. A dot marks activity the reader watches that is newer
 * than the last time they opened the list, and opening it clears the dot
 * everywhere the reader is signed in. An upload the reader already saw on the
 * artifact's page does not count. The Everyone tab lists everything the
 * reader can see and never sets the dot. The lists follow the change stream
 * while the page is open.
 */
export function NotificationBell({
  onOpenArtifact,
  onOpenTrash,
}: {
  onOpenArtifact: (id: string, target?: ArtifactTarget) => void;
  /** Where a deleted artifact is, since its own page no longer opens. */
  onOpenTrash?: () => void;
}) {
  const [feed, setFeed] = useState<ActivityFeed | null>(null);
  const [everyone, setEveryone] = useState<ActivityItem[] | null>(null);
  const [tab, setTab] = useState<"watching" | "everyone">("watching");
  const [open, setOpen] = useState(false);
  /** The read marker as it was when the list opened, so what was new stays marked while it is open. */
  const [openedSince, setOpenedSince] = useState<string | null>(null);
  const request = useRef(0);
  const everyoneRequest = useRef(0);
  const button = useRef<HTMLButtonElement>(null);
  const showingEveryone = open && tab === "everyone";

  const loadEveryone = useCallback(async () => {
    const attempt = ++everyoneRequest.current;
    try {
      const found = await fetchActivity("everyone");
      if (attempt === everyoneRequest.current) setEveryone(found.items);
    } catch {
      // The tab keeps what it had.
    }
  }, []);

  const load = useCallback(async () => {
    const attempt = ++request.current;
    try {
      const found = await fetchActivity();
      if (attempt === request.current) setFeed(found);
    } catch {
      // The bell keeps what it had. The next change or reconnect tries again.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (showingEveryone) void loadEveryone();
  }, [showingEveryone, loadEveryone]);

  useLiveEvents((event) => {
    if (
      event.type === "artifact.created" ||
      event.type === "artifact.changed" ||
      event.type === "comment.changed" ||
      (event.type === "entry.changed" && event.activity) ||
      event.type === "reconnected" ||
      event.type === "activity.read"
    ) {
      void load();
      if (showingEveryone) void loadEveryone();
    }
  });

  async function act(action: NonNullable<ReturnType<typeof why>["action"]>) {
    try {
      await setSubscription(action.target, action.level);
    } catch {
      // Nothing changed, and the row still offers the same action.
      return;
    }
    await Promise.all([load(), showingEveryone ? loadEveryone() : undefined]);
  }

  const items = tab === "everyone" ? everyone : (feed?.items ?? null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const unread = feed ? feed.items.some((item) => isUnread(item, feed.readAt)) : false;

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpenedSince(feed?.readAt ?? null);
    setOpen(true);
    if (!unread) return;
    // A load already on its way may carry the old marker and bring the dot back.
    request.current += 1;
    try {
      const { readAt } = await markActivityRead();
      setFeed((current) => current && { ...current, readAt });
    } catch {
      // The dot stays, which is true: the server still counts these as unread.
    }
  }

  return (
    <div className="bell">
      <button
        ref={button}
        type="button"
        className="icon-button icon-only"
        aria-expanded={open}
        data-dot={unread || undefined}
        onClick={() => void toggle()}
      >
        <BellIcon />
        <span>{unread ? "Notifications, unread" : "Notifications"}</span>
      </button>
      {open ? (
        <>
          <button
            type="button"
            className="popover-backdrop"
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => setOpen(false)}
          />
          <div className="popover activity" role="dialog" aria-label="Notifications">
            <div className="activity-heading">
              <h2>Notifications</h2>
              {(["watching", "everyone"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={tab === value ? "chip selected" : "chip"}
                  aria-pressed={tab === value}
                  onClick={() => setTab(value)}
                >
                  {value === "watching" ? "Watching" : "Everyone"}
                </button>
              ))}
            </div>
            {items === null || items.length === 0 ? (
              <p className="hint">
                {tab === "watching"
                  ? "Nothing you watch changed in the last 7 days."
                  : "Nothing in the last 7 days."}
              </p>
            ) : (
              <ul>
                {group(items, openedSince).map(({ item, count }) => (
                  <li
                    key={item.id}
                    className="activity-item"
                    data-unread={(item.reason && isUnread(item, openedSince)) || undefined}
                  >
                    <span>
                      <MemberLink id={item.actor.id} onFollow={() => setOpen(false)}>
                        {item.actor.name}
                      </MemberLink>{" "}
                      {describe(item, count)}
                    </span>
                    <button
                      type="button"
                      className="row-button"
                      aria-label={`${item.actor.name} ${describe(item, count)}`}
                      onClick={() => {
                        setOpen(false);
                        if (
                          item.kind === "trash.changed" &&
                          item.change === "trashed" &&
                          onOpenTrash
                        )
                          onOpenTrash();
                        else onOpenArtifact(item.artifact.id, targetOf(item));
                      }}
                    >
                      <RelativeTime iso={item.createdAt} />
                    </button>
                    {item.kind === "comment.reacted" ? (
                      <span className="activity-quote">“{item.commentBody}”</span>
                    ) : null}
                    <Why reason={why(item)} onAct={(action) => void act(action)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
