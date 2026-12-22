import type { ArtifactStatus, Folder } from "./api.ts";

/** The folder tree in display order: each folder is followed by its children. */
export function folderRows(folders: Folder[]): { folder: Folder; depth: number }[] {
  const children = new Map<string | null, Folder[]>();
  for (const folder of folders) {
    const siblings = children.get(folder.parentId) ?? [];
    siblings.push(folder);
    children.set(folder.parentId, siblings);
  }
  const rows: { folder: Folder; depth: number }[] = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const folder of children.get(parentId) ?? []) {
      rows.push({ folder, depth });
      visit(folder.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

/** Folder and tag names are unique regardless of case. */
export function sameName(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
}

type FolderName = Pick<Folder, "id" | "name" | "parentId">;

/** A folder's name after its ancestors', e.g. "Lampo › Launch". */
export function folderPath(folder: FolderName, folders: FolderName[]): string {
  const byId = new Map(folders.map((other) => [other.id, other]));
  const names = [folder.name];
  let parent = folder.parentId ? byId.get(folder.parentId) : undefined;
  while (parent) {
    names.unshift(parent.name);
    parent = parent.parentId ? byId.get(parent.parentId) : undefined;
  }
  return names.join(" › ");
}

export type FolderRow = { folder: Folder; depth: number; hasChildren: boolean };

/** `folderRows` without the descendants of folders missing from `expanded`. */
export function visibleFolderRows(folders: Folder[], expanded: ReadonlySet<string>): FolderRow[] {
  const parents = new Set(folders.map((folder) => folder.parentId));
  const rows: FolderRow[] = [];
  let hiddenBelow = Number.POSITIVE_INFINITY;
  for (const { folder, depth } of folderRows(folders)) {
    if (depth > hiddenBelow) continue;
    hiddenBelow = Number.POSITIVE_INFINITY;
    const hasChildren = parents.has(folder.id);
    rows.push({ folder, depth, hasChildren });
    if (hasChildren && !expanded.has(folder.id)) hiddenBelow = depth;
  }
  return rows;
}

/** The ids of a folder's ancestors, nearest first. */
export function folderAncestors(id: string, folders: Folder[]): string[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const ids: string[] = [];
  let parentId = byId.get(id)?.parentId ?? null;
  while (parentId && !ids.includes(parentId)) {
    ids.push(parentId);
    parentId = byId.get(parentId)?.parentId ?? null;
  }
  return ids;
}

export type Subfolder = { folder: Folder; subfolderCount: number };

/**
 * A folder's direct children, or the top-level folders for a null parent, in
 * alphabetical order, each with how many folders it holds directly.
 */
export function subfolders(parentId: string | null, folders: Folder[]): Subfolder[] {
  return folders
    .filter((folder) => folder.parentId === parentId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((folder) => ({
      folder,
      subfolderCount: folders.filter((other) => other.parentId === folder.id).length,
    }));
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * What a folder holds directly, e.g. "4 artifacts, 1 subfolder", or "3 open
 * artifacts" with a status. Artifacts are counted as the gallery lists them,
 * when the folder has `listedByStatus`.
 */
export function folderContents(
  { folder, subfolderCount }: Subfolder,
  status: ArtifactStatus | null = null,
): string {
  if (folder.artifactCount === 0 && subfolderCount === 0) return "Empty";
  const counts = folder.listedByStatus;
  const listed = !counts
    ? folder.artifactCount
    : status
      ? counts[status]
      : counts.open + counts.solved;
  const noun = counts && status ? `${status} artifact` : "artifact";
  const parts = [];
  // A folder whose artifacts are all filtered out is not empty, so it says 0.
  if (listed > 0 || subfolderCount === 0) parts.push(plural(listed, noun));
  if (subfolderCount > 0) parts.push(plural(subfolderCount, "subfolder"));
  return parts.join(", ");
}
