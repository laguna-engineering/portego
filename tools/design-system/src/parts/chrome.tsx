import type { ReactNode } from "react";
import { Avatar } from "../../../../src/web/Avatar.tsx";
import * as Icons from "../../../../src/web/Icons.tsx";
import { ASSETS, Button, Chip } from "./core.tsx";
import { relative } from "./time.ts";

export type MastheadProps = {
  email?: string;
  avatar?: string | null;
  /** Between the wordmark and the bell: the search field, or the artifact header. */
  children?: ReactNode;
  unread?: boolean;
  logoSrc?: string;
  alert?: { message: string; action: string } | null;
  notice?: string | null;
};

/** From src/web/Masthead.tsx. */
export function Masthead({
  email = "ana@acme.example",
  avatar = null,
  children,
  unread = false,
  logoSrc = ASSETS.logoMark,
  alert,
  notice,
}: MastheadProps) {
  return (
    <header className="masthead">
      <button type="button" className="wordmark">
        <img src={logoSrc} alt="" width="22" height="22" />
        <span className="wordmark-label" role="img" aria-label="Portego" />
      </button>
      {children}
      <div className="bell">
        <Button icon={<Icons.BellIcon />} iconOnly dot={unread}>
          {unread ? "Notifications, unread" : "Notifications"}
        </Button>
      </div>
      <div className="masthead-end">
        <button type="button" className="icon-button icon-only avatar-button">
          <Avatar email={email} src={avatar} />
          <span>Profile</span>
        </button>
      </div>
      {notice || alert ? (
        <div className="masthead-notices">
          {alert ? (
            <div className="masthead-alert" role="status">
              <span>{alert.message}</span>
              <button type="button">{alert.action}</button>
            </div>
          ) : null}
          {notice ? (
            <div className="masthead-notice" role="status">
              <button type="button">{notice}</button>
            </div>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}

export type SearchResult = {
  kind: "artifact" | "comment" | "folder";
  title: string;
  snippet?: string;
  meta?: string;
};

/** From src/web/Search.tsx: the masthead field, with its results panel when a query is given. */
export function SearchField({
  query = "",
  results = [],
}: {
  query?: string;
  results?: SearchResult[];
}) {
  const groups: [string, SearchResult[]][] = [
    ["Artifacts", results.filter((r) => r.kind === "artifact")],
    ["Comments", results.filter((r) => r.kind === "comment")],
    ["Folders", results.filter((r) => r.kind === "folder")],
  ];
  const mark = (text: string) => {
    const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
    if (at < 0) return text;
    return (
      <>
        {text.slice(0, at)}
        <strong className="search-match">{text.slice(at, at + query.length)}</strong>
        {text.slice(at + query.length)}
      </>
    );
  };
  return (
    <div className="masthead-search">
      <span className="search-field">
        <Icons.SearchIcon />
        <input
          type="search"
          role="combobox"
          aria-label="Search everything"
          aria-expanded={query !== ""}
          placeholder="Search artifacts, content, and comments"
          defaultValue={query}
        />
      </span>
      {query ? (
        <div className="search-dropdown">
          <div className="search-panel">
            <div className="search-scopes">
              <span className="search-total">
                {results.length} {results.length === 1 ? "result" : "results"}
              </span>
            </div>
            {results.length === 0 ? <p className="hint">Nothing matches “{query}”.</p> : null}
            <div role="listbox" aria-label="Search results" className="search-groups">
              {groups
                .filter(([, items]) => items.length > 0)
                .map(([label, items]) => (
                  <div className="search-group" key={label}>
                    <p className="search-group-label">{label}</p>
                    <ul>
                      {items.map((item, index) => (
                        <li role="presentation" key={item.title}>
                          <button
                            type="button"
                            role="option"
                            aria-selected={label === "Artifacts" && index === 0}
                            className="search-option"
                          >
                            {item.kind === "artifact" ? (
                              <span className="search-mark" aria-hidden="true">
                                {item.title.slice(0, 2).toUpperCase()}
                              </span>
                            ) : (
                              <span className="search-mark search-icon" aria-hidden="true">
                                {item.kind === "comment" ? (
                                  <Icons.CommentIcon />
                                ) : (
                                  <Icons.FolderIcon />
                                )}
                              </span>
                            )}
                            <span className="search-text">
                              <span className="search-title">{mark(item.title)}</span>
                              {item.snippet ? (
                                <span className="search-snippet">{mark(item.snippet)}</span>
                              ) : null}
                              {item.meta ? <span className="search-meta">{item.meta}</span> : null}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
            {results.length > 0 ? (
              <div className="search-footer">
                <span>↑ ↓ to move · Enter to open · Esc to close</span>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export type NotificationItem = {
  actor: string;
  text: string;
  minutesAgo: number;
  why: string;
  action: string;
  unread?: boolean;
};

/** From src/web/NotificationBell.tsx: the bell with its popover open. */
export function NotificationBell({
  items = [],
  everyone = false,
}: {
  items?: NotificationItem[];
  everyone?: boolean;
}) {
  const unread = items.some((item) => item.unread);
  return (
    <div className="bell">
      <button
        type="button"
        className="icon-button icon-only"
        aria-expanded="true"
        data-dot={unread ? "" : undefined}
      >
        <Icons.BellIcon />
        <span>{unread ? "Notifications, unread" : "Notifications"}</span>
      </button>
      <div className="popover activity" role="dialog" aria-label="Notifications">
        <div className="activity-heading">
          <h2>Notifications</h2>
          <Chip selected={!everyone}>Watching</Chip>
          <Chip selected={everyone}>Everyone</Chip>
        </div>
        {items.length === 0 ? (
          <p className="hint">
            {everyone
              ? "Nothing in the last 7 days."
              : "Nothing you watch changed in the last 7 days."}
          </p>
        ) : (
          <ul>
            {items.map((item) => (
              <li
                className="activity-item"
                data-unread={item.unread ? "true" : undefined}
                key={item.text}
              >
                <span>
                  <a className="member-link" href="#member">
                    {item.actor}
                  </a>{" "}
                  {item.text}
                </span>
                <button
                  type="button"
                  className="row-button"
                  aria-label={`${item.actor} ${item.text}`}
                >
                  <time>{relative(item.minutesAgo)}</time>
                </button>
                <span className="activity-why">
                  <span>{item.why}</span>
                  <button type="button" className="link">
                    {item.action}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export type FolderRow = {
  name: string;
  count: number;
  depth?: number;
  children?: boolean;
  expanded?: boolean;
};

/** From src/web/Library.tsx: the folder and tag sidebar of the gallery. */
export function Library({
  folders = [],
  tags = [],
  selected = "Home",
  homeCount = 0,
  collapsed = false,
}: {
  folders?: FolderRow[];
  tags?: { name: string; selected?: boolean }[];
  selected?: string | null;
  homeCount?: number;
  collapsed?: boolean;
}) {
  return (
    <nav aria-label="Folders and tags" className={collapsed ? "library collapsed" : "library"}>
      <div className="library-panel" inert={collapsed ? true : undefined}>
        <div className="library-panel-content">
          <div className="library-heading">
            <h2>Folders</h2>
            <button type="button" className="icon-button icon-only" aria-expanded="true">
              <Icons.FolderIcon />
              <Icons.ChevronLeftIcon />
              <span>Hide folders</span>
            </button>
          </div>
          <button type="button" className="library-all" aria-pressed={selected === null}>
            All artifacts
          </button>
          <ul className="library-folders">
            <li>
              <button type="button" className="library-folder" aria-pressed={selected === "Home"}>
                <Icons.HomeIcon />
                <span className="library-folder-name">Home</span>
                <span className="library-count">{homeCount}</span>
              </button>
            </li>
            {folders.map((folder) => (
              <li
                key={folder.name}
                style={{ paddingInlineStart: `${(folder.depth ?? 0) * 0.9}rem` }}
              >
                {folder.children ? (
                  <button
                    type="button"
                    className="library-disclosure"
                    aria-expanded={Boolean(folder.expanded)}
                    aria-label={`Subfolders of ${folder.name}`}
                  >
                    {folder.expanded ? <Icons.ChevronRightIcon /> : <Icons.ChevronRightIcon />}
                  </button>
                ) : (
                  <span className="library-disclosure" aria-hidden="true" />
                )}
                <button
                  type="button"
                  className="library-folder"
                  aria-pressed={selected === folder.name}
                >
                  <Icons.FolderIcon />
                  <span className="library-folder-name">{folder.name}</span>
                  <span className="library-count">{folder.count}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="library-new">
            New folder
          </button>
          {tags.length > 0 ? (
            <>
              <h2>Tags</h2>
              <div className="library-tags">
                {tags.map((tag) => (
                  <Chip key={tag.name} selected={tag.selected}>
                    {tag.name}
                  </Chip>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </div>
      <div className="library-rail" inert={collapsed ? undefined : true}>
        <button type="button" className="icon-button icon-only" aria-expanded="false">
          <Icons.FolderIcon />
          <Icons.ChevronRightIcon />
          <span>Show folders</span>
        </button>
      </div>
    </nav>
  );
}
