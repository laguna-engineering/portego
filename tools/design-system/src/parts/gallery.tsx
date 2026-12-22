import { ArtifactCard as AppArtifactCard } from "../../../../src/web/ArtifactCard.tsx";
import type { Artifact } from "../../../../src/web/api.ts";
import { Chip, Chips } from "./core.tsx";
import { Toggle } from "./forms.tsx";
import { ago } from "./time.ts";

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
    publicLinkReadOnly: false,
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
