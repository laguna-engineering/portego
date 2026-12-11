// Portego component types: documentation, not type-checked. Every export is on window.Portego.
import type { ReactNode } from "react";

/** Quiet bordered button; primary, danger and link variants; icon buttons when `icon` is given. */
export interface ButtonProps {
  variant?: "default" | "primary" | "danger" | "link";
  /** A 16px icon, e.g. <Portego.LinkIcon/>. */
  icon?: ReactNode;
  /** Shows only the icon; the children become the tooltip and the accessible name. */
  iconOnly?: boolean;
  /** Sets aria-pressed, for toggles. */
  pressed?: boolean;
  /** Accent border for a set state, without aria-pressed. */
  active?: boolean;
  /** The unread dot on an icon-only button. */
  dot?: boolean;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  onClick?: () => void;
  children?: ReactNode;
}

/** Pill after a title. */
export interface BadgeProps {
  variant?: "default" | "solved" | "change" | "unread";
  children?: ReactNode;
}

/** Filter chip; the selected one takes the accent border. */
export interface ChipProps {
  selected?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}

/** A row of chips in a fieldset with a hidden legend. */
export interface ChipsProps {
  legend: string;
  children?: ReactNode;
}

/** All icons with their names. Each icon is also exported, e.g. Portego.CommentIcon. */
export type IconsProps = Record<string, never>;

/** src/web/Avatar.tsx: a photo, or the email's first letter on an accent tile. */
export interface AvatarProps {
  email: string;
  src: string | null;
  /** A CSS length, e.g. "4.5rem". */
  size?: string;
}

export interface TextFieldProps {
  label?: string;
  id?: string;
  type?: string;
  placeholder?: string;
  defaultValue?: string;
  disabled?: boolean;
}

export interface SelectProps {
  label?: string;
  id?: string;
  options: { value: string; label: string }[];
  defaultValue?: string;
  disabled?: boolean;
}

export interface TextAreaProps {
  label?: string;
  id?: string;
  rows?: number;
  placeholder?: string;
  defaultValue?: string;
  disabled?: boolean;
}

/** Checkbox with a trailing label, or the Show solved switch. */
export interface ToggleProps {
  checked?: boolean;
  switch?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}

/** The sticky top bar. */
export interface MastheadProps {
  email?: string;
  avatar?: string | null;
  /** The page's own content: SearchField, or ArtifactHeader. */
  children?: ReactNode;
  unread?: boolean;
  /** Replaces the inline logo-mark.png. */
  logoSrc?: string;
  alert?: { message: string; action: string } | null;
  notice?: string | null;
}

export interface SearchResult {
  kind: "artifact" | "comment" | "folder";
  title: string;
  snippet?: string;
  meta?: string;
}

/** The masthead search; with a query it shows its results. */
export interface SearchFieldProps {
  query?: string;
  results?: SearchResult[];
}

export interface NotificationItem {
  actor: string;
  /** The rest of the sentence after the actor, e.g. "uploaded version 3 of Q4 retention report". */
  text: string;
  minutesAgo: number;
  /** Why the reader sees it, e.g. "You watch this". */
  why: string;
  /** One action, e.g. "Stop watching". */
  action: string;
  unread?: boolean;
}

/** The bell with its panel open. */
export interface NotificationBellProps {
  items?: NotificationItem[];
  everyone?: boolean;
}

export interface FolderRow {
  name: string;
  count: number;
  depth?: number;
  children?: boolean;
  expanded?: boolean;
}

/** Folder and tag sidebar of the gallery. */
export interface LibraryProps {
  folders?: FolderRow[];
  tags?: { name: string; selected?: boolean }[];
  /** "Home", a folder name, or null for All artifacts. */
  selected?: string | null;
  homeCount?: number;
  collapsed?: boolean;
}

export interface GalleryFiltersProps {
  status?: "all" | "open" | "solved";
}

export interface CardData {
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
  /** A change that arrived while the gallery was open. */
  change?: "new" | "version" | null;
}

/** src/web/ArtifactCard.tsx. Put cards in <ul class="cards">. */
export interface ArtifactCardProps {
  card: CardData;
  selected?: boolean;
  onOpen?: (id: string) => void;
}

export interface EmptyStateProps {
  message?: string;
  /** The primary button's label, or null for none. */
  action?: string | null;
}

/** Modal on a 45% black overlay. */
export interface DialogProps {
  title: string;
  children?: ReactNode;
  /** Buttons, Cancel first. */
  actions?: ReactNode;
}

export interface UploadDialogProps {
  fileName?: string;
  problem?: string;
}

export interface PopoverOption {
  name: string;
  hint?: string;
  selected?: boolean | "mixed";
}

/** A small dialog under a header button. */
export interface PopoverProps {
  label: string;
  kind?: "share" | "watch";
  /** Placeholder of a filter field at the top. */
  search?: string;
  options: PopoverOption[];
  children?: ReactNode;
}

export interface SharePopoverProps {
  audience?: "private" | "shared" | "link";
}

export interface ArtifactHeaderProps {
  title: string;
  folder?: string;
  version?: number;
  badges?: { label: string; variant?: "default" | "solved" }[];
  creator?: string;
  /** "<time> · <size>", e.g. "2 hours ago · 34.1 KiB". */
  meta?: string;
  filename?: string;
  panelOpen?: boolean;
  /** Open threads, shown on the comments button. */
  comments?: number;
}

export interface Version {
  number: number;
  creator: string;
  meta: string;
  current?: boolean;
  selected?: boolean;
}

export interface VersionRowProps {
  version: Version;
  compare?: boolean;
}

export interface CommentData {
  author: string;
  minutesAgo: number;
  /** Supports *bold*, _italic_, ~struck~, `code` and links. */
  body: string;
  quote?: string;
  replies?: { author: string; minutesAgo: number; body: string }[];
  /** Set for a solved thread. */
  solvedBy?: string;
}

export interface CommentThreadProps {
  comment: CommentData;
  focused?: boolean;
  /** Shows a solved thread's replies. */
  expanded?: boolean;
}

export interface CommentComposerProps {
  quote?: string;
  problem?: string;
}

export interface Entry {
  key: string;
  value: string;
  author: string;
  minutesAgo: number;
  guest?: boolean;
}

export interface EntriesProps {
  entries: Entry[];
}

export interface CommentsPanelProps {
  versions: Version[];
  comments: CommentData[];
  entries?: Entry[];
  /** Shows the open and solved counts with the Show solved switch. */
  statusBar?: boolean;
}

export interface DiffRow {
  kind?: "same" | "added" | "removed" | "changed";
  /** Unchanged text before a change, or the whole row. */
  left?: string;
  /** Unchanged text after a change, or an added row. */
  right?: string;
  /** Removed and added text of a changed row. */
  from?: string;
  to?: string;
}

export interface DiffViewProps {
  mode?: "inline" | "split";
  rows: DiffRow[];
  from?: number;
  to?: number;
}

export interface ActivityGraphProps {
  /** Seed for the sample data. */
  seed?: number;
  weeks?: number;
}

export interface HistoryItem {
  when: string;
  kind: "created" | "updated" | "commented";
  version?: number;
  title: string;
  file: string;
}

export interface ActivityListProps {
  heading?: string;
  items: HistoryItem[];
  filter?: string;
}

export interface ProfileAccountProps {
  email?: string;
  name?: string;
}

export interface TeamCardProps {
  name: string;
  members: { name: string; email: string; guest?: boolean }[];
  folders: string[];
}

export interface DataTableProps {
  /** An empty string is the actions column. */
  columns: string[];
  rows: ReactNode[][];
}

export interface GalleryPageProps {
  cards: CardData[];
  folders?: FolderRow[];
  homeCount?: number;
}

export interface ArtifactPageProps {
  title: string;
  /** The artifact's own content, shown in a white frame. */
  children?: ReactNode;
  /** Usually a CommentsPanel. */
  panel?: ReactNode;
}

export interface SignInPageProps {
  providers?: string[];
  logoSrc?: string;
}
