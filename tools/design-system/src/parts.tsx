// Static recreations of Portego's UI for the design system, using the class names of
// src/web/app.css. Each one says which app file its markup comes from.
import { Fragment, type ReactNode, useState } from "react";
import { ArtifactCard as AppArtifactCard } from "../../../src/web/ArtifactCard.tsx";
import { Avatar } from "../../../src/web/Avatar.tsx";
import type { Artifact } from "../../../src/web/api.ts";
import { CommentText } from "../../../src/web/CommentText.tsx";
import * as Icons from "../../../src/web/Icons.tsx";

// Set by build.ts: the app's logos as data URIs, so the bundle works on any origin.
declare const __LOGO_MARK__: string;
declare const __LOGO_FULL__: string;

export const ASSETS = { logoMark: __LOGO_MARK__, logoFull: __LOGO_FULL__ };

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/* ---------- Core ---------- */

export type ButtonProps = {
  variant?: "default" | "primary" | "danger" | "link";
  icon?: ReactNode;
  iconOnly?: boolean;
  pressed?: boolean;
  /** Accent border without aria-pressed, e.g. a watched folder. */
  active?: boolean;
  /** The unread dot on an icon-only button. */
  dot?: boolean;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  onClick?: () => void;
  children?: ReactNode;
};

export function Button({
  variant = "default",
  icon,
  iconOnly,
  pressed,
  active,
  dot,
  disabled,
  type = "button",
  className,
  onClick,
  children,
}: ButtonProps) {
  const classes = [
    variant === "default" ? null : variant,
    icon ? "icon-button" : null,
    icon && iconOnly ? "icon-only" : null,
    className ?? null,
  ].filter(Boolean);
  return (
    <button
      type={type}
      className={classes.join(" ") || undefined}
      aria-pressed={pressed === undefined ? undefined : pressed}
      data-active={active ? "" : undefined}
      data-dot={dot ? "" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      {icon && iconOnly ? <span>{children}</span> : children}
    </button>
  );
}

export function Badge({
  variant = "default",
  children,
}: {
  variant?: "default" | "solved" | "change" | "unread";
  children?: ReactNode;
}) {
  return <span className={variant === "default" ? "badge" : `badge ${variant}`}>{children}</span>;
}

export function Chip({
  selected = false,
  onClick,
  children,
}: {
  selected?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={selected ? "chip selected" : "chip"}
      aria-pressed={selected}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** A row of chips with a visually hidden legend. */
export function Chips({ legend, children }: { legend: string; children?: ReactNode }) {
  return (
    <fieldset className="chips">
      <legend>{legend}</legend>
      {children}
    </fieldset>
  );
}

const ICONS = Object.entries(Icons).filter(([name]) => name.endsWith("Icon"));

/** Every glyph of src/web/Icons.tsx, with its name. */
export function IconSet() {
  return (
    <ul className="ds-icon-grid">
      {ICONS.map(([name, Glyph]) => (
        <li key={name}>
          <Glyph />
          <code>{name}</code>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Forms ---------- */

type FieldProps = {
  label?: string;
  id?: string;
  placeholder?: string;
  defaultValue?: string;
  disabled?: boolean;
};

export function TextField({
  label,
  id = "field",
  type = "text",
  placeholder,
  defaultValue,
  disabled,
}: FieldProps & { type?: string }) {
  return (
    <div>
      {label ? <label htmlFor={id}>{label}</label> : null}
      <input
        id={id}
        type={type}
        placeholder={placeholder}
        defaultValue={defaultValue}
        disabled={disabled}
      />
    </div>
  );
}

export function TextArea({
  label,
  id = "area",
  placeholder,
  defaultValue,
  disabled,
  rows = 3,
}: FieldProps & { rows?: number }) {
  return (
    <div>
      {label ? <label htmlFor={id}>{label}</label> : null}
      <textarea
        id={id}
        rows={rows}
        placeholder={placeholder}
        defaultValue={defaultValue}
        disabled={disabled}
      />
    </div>
  );
}

export function Select({
  label,
  id = "select",
  options,
  defaultValue,
  disabled,
}: FieldProps & { options: { value: string; label: string }[] }) {
  return (
    <div>
      {label ? <label htmlFor={id}>{label}</label> : null}
      <select id={id} defaultValue={defaultValue} disabled={disabled}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A checkbox with its label after it ("Show archived"), or a switch ("Show solved"). */
export function Toggle({
  checked,
  switch: isSwitch = false,
  disabled,
  children,
}: {
  checked?: boolean;
  switch?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const [on, setOn] = useState(Boolean(checked));
  return (
    <label className={isSwitch ? "solved-switch" : "toggle"}>
      <input
        type="checkbox"
        role={isSwitch ? "switch" : undefined}
        aria-checked={isSwitch ? on : undefined}
        checked={on}
        disabled={disabled}
        onChange={(event) => setOn(event.target.checked)}
      />
      {children}
    </label>
  );
}

/* ---------- Chrome ---------- */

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

function relative(minutes: number): string {
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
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

/* ---------- Overlays ---------- */

/** From src/web/UploadDialog.tsx: a modal on a dimmed overlay. */
export function Dialog({
  title,
  children,
  actions,
}: {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="overlay">
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-header">
          <h2>{title}</h2>
          <button type="button" aria-label="Close">
            ×
          </button>
        </div>
        {children}
        {actions ? <div className="dialog-actions">{actions}</div> : null}
      </div>
    </div>
  );
}

/** From src/web/UploadDialog.tsx. */
export function UploadDialog({ fileName, problem }: { fileName?: string; problem?: string }) {
  return (
    <Dialog
      title="Upload an artifact"
      actions={
        <>
          <button type="button">Cancel</button>
          <button type="submit" className="primary" disabled={!fileName}>
            Upload
          </button>
        </>
      }
    >
      <form>
        <div className="dropzone">
          <label htmlFor="upload-file">Drop a self-contained HTML file here, or choose one</label>
          <input id="upload-file" type="file" accept=".html,.htm,text/html" />
        </div>
        {fileName ? (
          <p className="chosen">
            Ready to upload <strong>{fileName}</strong>, 48.2 KiB.
          </p>
        ) : null}
        <TextField
          label="Title"
          id="upload-title"
          placeholder="Taken from the document when left empty"
        />
        <TextArea label="Description (optional)" id="upload-description" rows={2} />
        <Select
          label="Folder"
          id="upload-folder"
          options={[
            { value: "", label: "No folder" },
            { value: "reports", label: "Reports" },
            { value: "new", label: "New folder..." },
          ]}
        />
        {problem ? (
          <p className="problem" role="alert">
            {problem}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

export type PopoverOption = { name: string; hint?: string; selected?: boolean | "mixed" };

/**
 * From src/web/Organize.tsx, Share.tsx and Watch.tsx: a small dialog under a
 * header button, with a list of options. `kind` picks the share or watch layout.
 */
export function Popover({
  label,
  kind,
  search,
  options,
  children,
}: {
  label: string;
  kind?: "share" | "watch";
  search?: string;
  options: PopoverOption[];
  children?: ReactNode;
}) {
  return (
    <div
      className={kind ? `popover ${kind}` : "popover"}
      role="dialog"
      aria-label={label}
      style={{ position: "static" }}
    >
      {search ? (
        <form>
          <label htmlFor="popover-search">{label}</label>
          <input id="popover-search" type="search" placeholder={search} autoComplete="off" />
        </form>
      ) : null}
      <div className="popover-options">
        {options.map((option) => (
          <button
            type="button"
            key={option.name}
            className={kind ? `popover-option ${kind}-option` : "popover-option"}
            aria-pressed={option.selected ?? false}
          >
            {option.hint ? (
              <span className={`${kind ?? "share"}-option-text`}>
                <span>{option.name}</span>
                <span className="hint">{option.hint}</span>
              </span>
            ) : (
              <span className="popover-option-name">{option.name}</span>
            )}
            {option.selected === true ? <Icons.TickIcon /> : null}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}

/** From src/web/Share.tsx. */
export function SharePopover({ audience = "link" }: { audience?: "private" | "shared" | "link" }) {
  return (
    <Popover
      label="Share"
      kind="share"
      options={[
        { name: "Only me", hint: "Nobody else can see it.", selected: audience === "private" },
        {
          name: "Everyone signed in",
          hint: "Everyone who can sign in here can see it.",
          selected: audience === "shared",
        },
        {
          name: "Anyone with the link",
          hint: "Everyone signed in, and anyone you send the link to, without signing in.",
          selected: audience === "link",
        },
      ]}
    >
      {audience === "link" ? (
        <div className="share-link">
          <input
            type="text"
            readOnly
            aria-label="Public link"
            value="https://share.acme.example/s/k3v9q2"
          />
          <div className="share-link-actions">
            <button type="button">Copy link</button>
            <button type="button">Revoke link</button>
          </div>
          <p className="hint">Revoking stops this link working. A new link is a different one.</p>
        </div>
      ) : null}
    </Popover>
  );
}

/* ---------- Gallery ---------- */

export type CardData = {
  id: string;
  title: string;
  description?: string;
  creator?: string;
  createdMinutesAgo?: number;
  updatedMinutesAgo?: number;
  byteSize?: number;
  versionCount?: number;
  solved?: boolean;
  archived?: boolean;
  private?: boolean;
  publicLink?: boolean;
  comments?: number;
  newComments?: number;
  /** "not-opened", or the version the reader saw last. */
  seen?: "not-opened" | number;
  change?: "new" | "version" | null;
};

/** src/web/ArtifactCard.tsx itself, fed from plain fields. */
export function ArtifactCard({
  card,
  selected = false,
  onOpen,
}: {
  card: CardData;
  selected?: boolean;
  onOpen?: (id: string) => void;
}) {
  const created = ago(card.createdMinutesAgo ?? 60 * 26);
  const artifact: Artifact = {
    id: card.id,
    title: card.title,
    description: card.description ?? null,
    originalFilename: "artifact.html",
    sha256: "",
    byteSize: card.byteSize ?? 34_120,
    creator: { id: "u1", name: card.creator ?? "Ana Ruiz", email: null },
    createdAt: created,
    updatedAt: card.updatedMinutesAgo === undefined ? created : ago(card.updatedMinutesAgo),
    status: card.solved ? "solved" : "open",
    archivedAt: card.archived ? created : null,
    visibility: card.private ? "private" : "shared",
    publicLink: Boolean(card.publicLink),
    versionCount: card.versionCount ?? 1,
    currentVersionId: `${card.id}-v`,
    folder: null,
    tags: [],
    commentCount: card.comments ?? 0,
    newCommentCount: card.newComments ?? 0,
    seenVersion: card.seen === "not-opened" ? null : (card.seen ?? card.versionCount ?? 1),
  };
  return (
    <AppArtifactCard
      artifact={artifact}
      change={card.change ?? null}
      onOpen={onOpen ?? (() => {})}
      selection={selected ? [card.id] : []}
      onToggleSelected={() => {}}
      onSelectionMoved={() => {}}
    />
  );
}

/** From src/web/Gallery.tsx: the status chips, sort, archived toggle and Upload. */
export function GalleryFilters({ status = "all" }: { status?: "all" | "open" | "solved" }) {
  return (
    <div className="filters">
      <Chips legend="Filter by status">
        <Chip selected={status === "all"}>All</Chip>
        <Chip selected={status === "open"}>Open</Chip>
        <Chip selected={status === "solved"}>Solved</Chip>
      </Chips>
      <div className="sort">
        <label htmlFor="sort">Sort by</label>
        <select id="sort" defaultValue="updated-desc">
          <option value="updated-desc">Last updated, newest first</option>
          <option value="created-desc">Created, newest first</option>
          <option value="title-asc">Title, A to Z</option>
        </select>
      </div>
      <Toggle>Show archived</Toggle>
      <button type="button" className="primary filters-upload">
        Upload
      </button>
    </div>
  );
}

/** From src/web/Gallery.tsx. */
export function EmptyState({
  message = "No artifacts yet.",
  action = "Upload the first one",
}: {
  message?: string;
  action?: string | null;
}) {
  return (
    <div className="empty">
      <p>{message}</p>
      {action ? (
        <button type="button" className="primary">
          {action}
        </button>
      ) : null}
    </div>
  );
}

/* ---------- Artifact view ---------- */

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

/* ---------- People ---------- */

/** From src/web/Profile.tsx: a year of activity as a grid of cells, levels 0 to 4. */
export function ActivityGraph({ seed = 7, weeks = 30 }: { seed?: number; weeks?: number }) {
  let state = seed;
  const random = () => {
    state = (state * 9301 + 49297) % 233280;
    return state / 233280;
  };
  const levels = Array.from({ length: weeks * 7 }, () => {
    const r = random();
    return r < 0.45 ? 0 : r < 0.7 ? 1 : r < 0.85 ? 2 : r < 0.95 ? 3 : 4;
  });
  const months = ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const days = ["Mon", "", "Wed", "", "Fri", "", ""];
  return (
    <section className="profile-panel activity-panel" aria-labelledby="activity-heading">
      <div className="activity-head">
        <h2 id="activity-heading">Activity</h2>
        <p className="hint">{levels.filter((l) => l > 0).length * 2} actions in the last year</p>
      </div>
      <div className="activity-scroll">
        <div
          className="activity-grid"
          style={{ gridTemplateColumns: `auto repeat(${weeks}, 1fr)` }}
        >
          <span />
          {Array.from({ length: weeks }, (_, w) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the grid's cells never reorder
            <span className="activity-month" key={`m${w}`}>
              {w % 4 === 0 ? months[(w / 4) % months.length] : ""}
            </span>
          ))}
          {days.map((day, d) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the grid's cells never reorder
            <Fragment key={`d${d}`}>
              <span className="activity-dow">{day}</span>
              {Array.from({ length: weeks }, (_, w) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the grid's cells never reorder
                <span className={`activity-cell l${levels[w * 7 + d]}`} key={`c${w}-${d}`} />
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      <div className="activity-foot">
        <dl className="activity-totals">
          <div>
            <dt>Artifacts uploaded</dt>
            <dd>38</dd>
          </div>
          <div>
            <dt>New versions</dt>
            <dd>112</dd>
          </div>
          <div>
            <dt>Comments</dt>
            <dd>254</dd>
          </div>
        </dl>
        <div className="activity-legend" aria-hidden="true">
          <span>Less</span>
          {[0, 1, 2, 3, 4].map((l) => (
            <span key={l} className={`activity-cell l${l}`} />
          ))}
          <span>More</span>
        </div>
      </div>
    </section>
  );
}

export type HistoryItem = {
  when: string;
  kind: "created" | "updated" | "commented";
  version?: number;
  title: string;
  file: string;
};

/** From src/web/Member.tsx: the activity list on profiles. */
export function ActivityList({
  heading = "Recent activity",
  items,
  filter = "All",
}: {
  heading?: string;
  items: HistoryItem[];
  filter?: string;
}) {
  return (
    <section className="history" aria-label={heading}>
      <div className="history-bar">
        <h2>{heading}</h2>
        <Chips legend="Filter by kind">
          {["All", "Created", "Updated", "Commented"].map((kind) => (
            <Chip key={kind} selected={kind === filter}>
              {kind}
            </Chip>
          ))}
        </Chips>
      </div>
      {items.length === 0 ? <p className="empty">No activity yet.</p> : null}
      <ol className="history-list">
        {items.map((item) => (
          <li key={item.title + item.when}>
            <time>{item.when}</time>
            <span className={`history-kind kind-${item.kind}`}>
              {item.kind === "created"
                ? "Created"
                : item.kind === "updated"
                  ? `Updated to v${item.version}`
                  : "Commented"}
            </span>
            <a className="history-title" href="#artifact">
              {item.title}
            </a>
            <span className="history-file">{item.file}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** From src/web/Profile.tsx: avatar, email, display name and account links. */
export function ProfileAccount({
  email = "ana@acme.example",
  name = "Ana Ruiz",
}: {
  email?: string;
  name?: string;
}) {
  return (
    <section className="profile-panel profile-account" aria-label="Account">
      <Avatar email={email} src={null} size="5rem" />
      <div className="profile-identity">
        <dl>
          <dt>Email</dt>
          <dd>{email}</dd>
        </dl>
        <div className="profile-actions">
          <button type="button">Upload avatar</button>
        </div>
        <p className="hint profile-note">You can zoom and position the image before it is saved.</p>
        <form className="profile-name">
          <label htmlFor="display-name">Display name</label>
          <div className="profile-name-row">
            <input id="display-name" defaultValue={name} />
            <button type="submit">Save</button>
          </div>
          <p className="hint profile-note">
            Shown on your profile, artifacts, and comments. Leave it empty to use {name}.
          </p>
        </form>
      </div>
      <div className="profile-signout">
        <button type="button">Teams</button>
        <button type="button">Sign out</button>
      </div>
    </section>
  );
}

/** From src/web/Teams.tsx: one team with its members and restricted folders. */
export function TeamCard({
  name,
  members,
  folders,
}: {
  name: string;
  members: { name: string; email: string; guest?: boolean }[];
  folders: string[];
}) {
  return (
    <article className="team-card" aria-label={name}>
      <div className="team-row">
        <h2>{name}</h2>
        <button type="button">Rename</button>
        <button type="button">Delete</button>
      </div>
      <h3>Members</h3>
      <ul className="team-list">
        {members.map((member) => (
          <li className="team-row" key={member.email}>
            <span className="team-entry">
              {member.name} <span className="hint">{member.email}</span>
              {member.guest ? <span className="team-badge">Guest</span> : null}
            </span>
            <button type="button">Remove</button>
          </li>
        ))}
      </ul>
      <div className="team-row">
        <select aria-label={`Add a member to ${name}`} defaultValue="">
          <option value="">Add a member...</option>
        </select>
        <button type="button">Add</button>
      </div>
      <h3>Folders</h3>
      {folders.length === 0 ? <p className="hint">This team restricts no folder.</p> : null}
      <ul className="team-list">
        {folders.map((folder) => (
          <li className="team-row" key={folder}>
            <span className="team-entry">{folder}</span>
            <button type="button">Remove</button>
          </li>
        ))}
      </ul>
    </article>
  );
}

/** From src/web/ServiceAccounts.tsx and Teams.tsx: the settings tables. */
export function DataTable({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) {
  return (
    <div className="service-account-table">
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} aria-label={column === "" ? "Actions" : undefined}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: preview rows never reorder
            <tr key={r}>
              {row.map((cell, c) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: preview rows never reorder
                <td key={c}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Pages ---------- */

/** From src/web/SignIn.tsx. */
export function SignInPage({
  providers = ["Google"],
  logoSrc = ASSETS.logoFull,
}: {
  providers?: string[];
  logoSrc?: string;
}) {
  return (
    <main className="signin">
      <h1>
        <img className="signin-logo" src={logoSrc} alt="Portego" width="160" height="160" />
      </h1>
      <p>Sign in to browse and share artifacts.</p>
      <ul className="providers">
        {providers.map((provider) => (
          <li key={provider}>
            <button type="button">Continue with {provider}</button>
          </li>
        ))}
      </ul>
    </main>
  );
}

/** From src/web/App.tsx and Gallery.tsx: masthead, library and the card grid. */
export function GalleryPage({
  cards,
  folders = [],
  homeCount = 0,
}: {
  cards: CardData[];
  folders?: FolderRow[];
  homeCount?: number;
}) {
  return (
    <>
      <Masthead unread>
        <SearchField />
      </Masthead>
      <main className="shell wide">
        <div className="library-layout">
          <Library
            folders={folders}
            homeCount={homeCount}
            tags={[{ name: "q4" }, { name: "decision" }, { name: "draft" }]}
          />
          <section className="gallery">
            <GalleryFilters />
            <ul className="cards">
              {cards.map((card) => (
                <ArtifactCard key={card.id} card={card} />
              ))}
            </ul>
          </section>
        </div>
      </main>
    </>
  );
}

/** From src/web/ArtifactFull.tsx: header, the artifact's frame and the side panel. */
export function ArtifactPage({
  title,
  children,
  panel,
}: {
  title: string;
  children?: ReactNode;
  panel?: ReactNode;
}) {
  return (
    <div className="full" style={{ height: "100%" }}>
      <Masthead>
        <ArtifactHeader
          title={title}
          version={2}
          folder="Reports"
          panelOpen={Boolean(panel)}
          comments={2}
          meta="2 hours ago · 1.2 KiB"
        />
      </Masthead>
      <div
        className="full-body"
        style={{ display: "grid", gridTemplateColumns: panel ? "minmax(0,1fr) 22rem" : "1fr" }}
      >
        <div className="ds-frame">{children}</div>
        {panel}
      </div>
    </div>
  );
}

export const data = {
  cards: [
    {
      id: "a1",
      title: "Q4 retention report",
      description: "Monthly cohorts, churn by plan, and the three changes that moved retention.",
      versionCount: 3,
      comments: 4,
      newComments: 2,
      seen: 2,
      updatedMinutesAgo: 40,
    },
    {
      id: "b2",
      title: "Checkout redesign proposal",
      description: "Two-step checkout with saved addresses. Asks for a decision on guest checkout.",
      comments: 1,
      seen: "not-opened",
      creator: "Ben Okafor",
    },
    {
      id: "c3",
      title: "Incident review: search latency",
      description:
        "Timeline, cause and follow-ups for the 40-minute search slowdown on 3 December.",
      solved: true,
      versionCount: 2,
    },
    {
      id: "d4",
      title: "API migration plan",
      description: "Moving v1 clients to v2 by March, with the endpoints that change.",
      change: "version",
      versionCount: 4,
      publicLink: true,
    },
    {
      id: "e5",
      title: "Onboarding flow audit",
      description: "Seven screens, four with a drop-off above 10%.",
      private: true,
      creator: "Chen Wei",
    },
    {
      id: "f6",
      title: "Release notes 0.9",
      description: "What is new in the upload plugin.",
      archived: true,
    },
  ] as CardData[],
  folders: [
    { name: "Reports", count: 12, children: true, expanded: true },
    { name: "Quarterly", count: 4, depth: 1 },
    { name: "Proposals", count: 7 },
    { name: "Incidents", count: 3 },
  ] as FolderRow[],
  comments: [
    {
      author: "Ana Ruiz",
      minutesAgo: 95,
      quote: "Retention rose from 71% to 76%",
      body: "Can we split Starter churn by signup channel? The *paid-search* cohort looks different.",
      replies: [
        { author: "Ben Okafor", minutesAgo: 60, body: "Yes. I will add it to the next version." },
      ],
    },
    {
      author: "Chen Wei",
      minutesAgo: 600,
      body: "Plan names are out of date.",
      solvedBy: "Ana Ruiz",
      replies: [{ author: "Ana Ruiz", minutesAgo: 400, body: "Fixed in v3." }],
    },
  ] as CommentData[],
  versions: [
    {
      number: 3,
      creator: "Ana Ruiz",
      meta: "40 minutes ago · 1.2 KiB",
      current: true,
      selected: true,
    },
    { number: 2, creator: "Ana Ruiz", meta: "yesterday · 1.1 KiB" },
    { number: 1, creator: "Ben Okafor", meta: "3 days ago · 582 B" },
  ] as Version[],
};
