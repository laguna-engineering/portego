import { DEFAULT_GALLERY_SORT, type GallerySort } from "./router.ts";

export type User = {
  id: string;
  /** The name others see: `displayName` if set, else `defaultName`. */
  name: string;
  /** The name the user chose, or null if they have not chosen one. */
  displayName: string | null;
  /** The name sign-in recorded. */
  defaultName: string;
  email: string;
  image: string | null;
  /** The URL of the avatar the user uploaded, or null if they have none. */
  avatar: string | null;
  /** Named in PORTEGO_ADMINS. */
  admin?: boolean;
  /** Set when the deployment has teams. A guest reads only their teams' folders. */
  guest?: boolean;
};

export type Provider = { id: string; label: string };

export type ArtifactStatus = "open" | "solved";

/** A private artifact is visible only to its creator. */
export type ArtifactVisibility = "shared" | "private";

export type Artifact = {
  id: string;
  title: string;
  description: string | null;
  originalFilename: string;
  sha256: string;
  byteSize: number;
  /** A guest gets no email address. */
  creator: { id: string; name: string; email: string | null };
  createdAt: string;
  updatedAt: string;
  status: ArtifactStatus;
  archivedAt: string | null;
  visibility: ArtifactVisibility;
  /** Whether anyone with its public link can open it. */
  publicLink: boolean;
  /** Whether that link refuses entries. */
  publicLinkReadOnly: boolean;
  /** The reader opened the pull request it reviews: they comment and set entries, nothing else. */
  reviewOnly?: true;
  versionCount: number;
  currentVersionId: string;
  /** Null when the artifact is unfiled, or the reader cannot read its folder. */
  folder: { id: string; name: string; parentId: string | null } | null;
  tags: { id: string; name: string }[];
  /** Only in a list. The newest version the reader opened or uploaded, null if none. */
  seenVersion?: number | null;
  /** Only in a list. Every comment, solved threads included. */
  commentCount?: number;
  /** Only in a list. Comments by others in open threads that the reader has not read. */
  newCommentCount?: number;
};

/** One upload of an artifact's bytes. `sha256`, `byteSize` and
 * `originalFilename` on the artifact itself describe its current version. */
export type ArtifactVersion = {
  id: string;
  number: number;
  originalFilename: string;
  sha256: string;
  byteSize: number;
  /** A guest gets no email address. */
  creator: { id: string; name: string; email: string | null };
  createdAt: string;
  /** Uploaded in the web app, not by an agent or a ticket. */
  inApp: boolean;
  /** Uploaded as Markdown. False for versions from before Portego recorded it. */
  fromMarkdown: boolean;
};

/** A passage of the artifact's text: the quote and a little of what surrounds it. */
export type CommentAnchor = { quote: string; prefix: string; suffix: string };

export type Comment = {
  id: string;
  body: string;
  createdAt: string;
  /** A guest gets no email address. */
  author: { id: string; name: string; email: string | null };
  /** Null for a comment on the artifact as a whole. */
  anchor: CommentAnchor | null;
  /** The root comment this replies to, or null for a root comment itself. */
  parentId: string | null;
  /** The version this comment was written on. */
  versionId: string;
  versionNumber: number;
  /** Written in the web app, not by an agent. */
  inApp: boolean;
  /** Set on a root comment whose thread is solved. Always null on a reply. */
  solved: { at: string; by: { id: string; name: string } } | null;
  /** One entry per emoji, in the order each was first used; authors oldest first. */
  reactions: Reaction[];
};

export type Reaction = { emoji: string; authors: { id: string; name: string }[] };

/** `artifactCount` counts artifacts filed or tagged directly, including solved and archived ones. */
export type Folder = {
  id: string;
  name: string;
  parentId: string | null;
  artifactCount: number;
  /** Of `artifactCount`, the open and the solved ones the gallery lists with the archived filter the folders were fetched with. */
  listedByStatus?: StatusCounts;
};

export type StatusCounts = { open: number; solved: number };

export type Tag = { id: string; name: string; artifactCount: number };

export type GalleryFilters = {
  query?: string;
  status?: ArtifactStatus | null;
  archived?: boolean;
  sort?: GallerySort;
  /**
   * Matches artifacts filed directly in this folder, not in its children.
   * `ROOT_FOLDER_ID` matches artifacts in no folder, and `null` matches all.
   */
  folderId?: string | null;
  /** Matches artifacts that carry every one of these tags. */
  tagIds?: string[];
};

export type Page = { items: Artifact[]; nextCursor: string | null };

export type Preview = {
  url: string;
  expiresAt: string;
  /** The version was uploaded as Markdown, so its page runs no script of the author's. */
  fromMarkdown: boolean;
};

/** The shape every failing API response carries. */
export type ApiErrorBody = { error: { code: string; message: string; artifactId?: string } };

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    /** With TITLE_EXISTS: the artifact that already has the title. */
    readonly artifactId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * The banner text for an entry write the server refused. A validation message is about the
 * page, which the reader did not write, so it goes to the console for the page's author.
 */
export function entryWriteProblem(error: unknown): string {
  if (!(error instanceof ApiError)) return "This page could not save your change.";
  if (error.code !== "INVALID_INPUT") return error.message;
  console.warn(`The server refused the page's entry write: ${error.message}`);
  return "This page could not save your change.";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError("OFFLINE", "Could not reach the server.", 0);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(
      body?.error.code ?? "UNKNOWN",
      body?.error.message ?? "Something went wrong.",
      res.status,
      body?.error.artifactId,
    );
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export type Session = {
  user: User;
  limits: { maxUploadBytes: number };
  /** Optional features the deployment turned on. */
  features: {
    privateArtifacts: boolean;
    /** Who can see a new artifact whose upload does not say. */
    defaultVisibility: ArtifactVisibility;
    publicLinks: boolean;
    serviceAccounts?: boolean;
    teams?: boolean;
    githubAccounts?: boolean;
  };
  appName: string;
};

/** The session, or null when nobody is signed in. */
export async function fetchSession(): Promise<Session | null> {
  try {
    return await request<Session>("/api/me");
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export type SignInOptions = {
  providers: Provider[];
  /** Set when a sign-in proxy has to end its own session on sign-out. */
  signOutUrl: string | null;
};

export function fetchSignInOptions(): Promise<SignInOptions> {
  return request<{ providers: Provider[]; signOutUrl?: string | null }>("/api/auth-providers").then(
    (body) => ({ providers: body.providers, signOutUrl: body.signOutUrl ?? null }),
  );
}

/** The provider id of sign-in through the deployment's reverse proxy. */
export const PROXY_PROVIDER_ID = "proxy";

/**
 * The proxy sign-in route. It has to be a top-level navigation: the proxy may
 * send the browser to the identity provider first, which a fetch cannot follow.
 */
export function proxySignInURL(callbackURL = "/"): string {
  return `/api/auth/proxy/sign-in?${new URLSearchParams({ callbackURL })}`;
}

export function fetchArtifacts(
  options: GalleryFilters & { cursor?: string | null; limit?: number },
): Promise<Page> {
  const search = new URLSearchParams();
  if (options.query) search.set("q", options.query);
  if (options.status) search.set("status", options.status);
  if (options.archived) search.set("archived", "true");
  if (options.sort && options.sort !== DEFAULT_GALLERY_SORT) search.set("sort", options.sort);
  if (options.folderId) search.set("folderId", options.folderId);
  for (const tagId of options.tagIds ?? []) search.append("tagId", tagId);
  if (options.cursor) search.set("cursor", options.cursor);
  if (options.limit) search.set("limit", String(options.limit));
  const suffix = search.size > 0 ? `?${search}` : "";
  return request<Page>(`/api/artifacts${suffix}`);
}

/** A run of text, marked when it is part of a word the query matched. */
export type TextSegment = { text: string; match?: true };

export type SearchResults = {
  /** Every artifact, text, and comment match, beyond the few each group shows. */
  total: number;
  artifacts: { artifact: Artifact; title: TextSegment[]; snippet: TextSegment[] | null }[];
  content: { artifact: Artifact; snippet: TextSegment[]; matches: number }[];
  comments: {
    artifact: Artifact;
    comment: { id: string; author: { id: string; name: string }; createdAt: string };
    snippet: TextSegment[];
  }[];
  tags: { id: string; name: string; count: number }[];
  folders: { id: string; name: string; count: number }[];
};

export function searchArtifacts(options: {
  query: string;
  folderId?: string | null;
  artifactId?: string | null;
  archived?: boolean;
}): Promise<SearchResults> {
  const search = new URLSearchParams({ q: options.query });
  if (options.folderId) search.set("folderId", options.folderId);
  if (options.artifactId) search.set("artifactId", options.artifactId);
  if (options.archived) search.set("archived", "true");
  return request<SearchResults>(`/api/artifacts/search?${search}`);
}

export type FolderTree = {
  folders: Folder[];
  rootArtifactCount: number;
  /** Like `Folder.listedByStatus`, for the artifacts filed in no folder. */
  rootListedByStatus?: StatusCounts;
};

export function fetchFolderTree(): Promise<FolderTree> {
  return request<FolderTree>("/api/folders");
}

export function fetchFolders(): Promise<Folder[]> {
  return fetchFolderTree().then((tree) => tree.folders);
}

/** The tree with `listedByStatus` counts, for a gallery with or without archived artifacts. */
export function fetchListedFolderTree(archived: boolean): Promise<FolderTree> {
  return request<FolderTree>(`/api/folders?archived=${archived}`);
}

export function fetchTags(): Promise<Tag[]> {
  return request<{ tags: Tag[] }>("/api/tags").then((body) => body.tags);
}

export function fetchArtifact(id: string): Promise<Artifact> {
  return request<{ artifact: Artifact }>(`/api/artifacts/${encodeURIComponent(id)}`).then(
    (body) => body.artifact,
  );
}

/**
 * `artifactId` turns the upload into a new version of an existing artifact
 * instead of creating one. `newArtifact` in the response is false in that case.
 * Without it, a title another artifact has is refused with TITLE_EXISTS unless
 * `allowDuplicateTitle` is set.
 */
export function uploadArtifact(input: {
  file: File;
  title: string;
  description: string;
  artifactId?: string;
  allowDuplicateTitle?: boolean;
  folderId?: string;
  visibility?: ArtifactVisibility;
}): Promise<{ artifact: Artifact; newArtifact: boolean }> {
  const form = new FormData();
  form.set("file", input.file);
  form.set("title", input.title);
  form.set("description", input.description);
  if (input.artifactId) form.set("artifactId", input.artifactId);
  if (input.allowDuplicateTitle) form.set("allowDuplicateTitle", "true");
  if (input.folderId) form.set("folderId", input.folderId);
  if (input.visibility) form.set("visibility", input.visibility);
  return request<{ artifact: Artifact; newArtifact: boolean }>("/api/artifacts", {
    method: "POST",
    body: form,
  });
}

/**
 * Asks for a short-lived URL on the isolated content host. The URL is a
 * capability: it works without a session and only for this one artifact.
 * `versionId` defaults to the current version on the server.
 */
export function mintPreview(artifactId: string, versionId?: string | null): Promise<Preview> {
  const suffix = versionId ? `?version=${encodeURIComponent(versionId)}` : "";
  return request<Preview>(`/api/artifacts/${encodeURIComponent(artifactId)}/preview${suffix}`, {
    method: "POST",
  });
}

/** Every version of one artifact, highest number (the current one) first. */
export function fetchVersions(id: string): Promise<ArtifactVersion[]> {
  return request<{ versions: ArtifactVersion[] }>(
    `/api/artifacts/${encodeURIComponent(id)}/versions`,
  ).then((body) => body.versions);
}

/**
 * Starts the provider's browser flow. Returns the URL to send the user to.
 * `callbackURL` is where the browser lands afterwards, which the MCP
 * authorization pages use to resume the flow they interrupted.
 */
export async function startSignIn(providerId: string, callbackURL = "/"): Promise<string> {
  const body = await request<{ url?: string }>("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: providerId, callbackURL, errorCallbackURL: "/" }),
  });
  if (!body.url) throw new ApiError("NO_URL", "The provider returned no sign-in URL.", 500);
  return body.url;
}

/**
 * Starts GitHub's approval page. Returns the URL to send the user to. The
 * browser comes back to the profile with `github=connected`, or with
 * `github=error` and Better Auth's `error` code.
 */
export async function startGithubConnection(): Promise<string> {
  const body = await request<{ url?: string }>("/api/auth/link-social", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider: "github",
      callbackURL: "/profile?github=connected",
      errorCallbackURL: "/profile?github=error",
    }),
  });
  if (!body.url) throw new ApiError("NO_URL", "GitHub returned no URL to approve access.", 500);
  return body.url;
}

export async function signOut(): Promise<void> {
  await request("/api/auth/sign-out", { method: "POST" });
}

export function setArtifactStatus(id: string, status: ArtifactStatus): Promise<Artifact> {
  return request<{ artifact: Artifact }>(`/api/artifacts/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status }),
  }).then((body) => body.artifact);
}

export function setArtifactArchived(id: string, archived: boolean): Promise<Artifact> {
  return request<{ artifact: Artifact }>(`/api/artifacts/${encodeURIComponent(id)}/archived`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ archived }),
  }).then((body) => body.artifact);
}

export function setArtifactVisibility(
  id: string,
  visibility: ArtifactVisibility,
): Promise<Artifact> {
  return request<{ artifact: Artifact }>(`/api/artifacts/${encodeURIComponent(id)}/visibility`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ visibility }),
  }).then((body) => body.artifact);
}

/** `url` is null without a link. Only the person who made the link can make it read-only. */
export type ShareLink = { url: string | null; canMakeReadOnly: boolean };

export function fetchShareLink(id: string): Promise<ShareLink> {
  return request(`/api/artifacts/${encodeURIComponent(id)}/link`);
}

/**
 * Keeps the link the artifact has, and with `readOnly` stops it taking entries.
 * Shares a private artifact with everyone signed in.
 */
export function createShareLink(
  id: string,
  options: { readOnly?: boolean } = {},
): Promise<{ artifact: Artifact; url: string }> {
  return request(`/api/artifacts/${encodeURIComponent(id)}/link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(options),
  });
}

export function revokeShareLink(id: string): Promise<Artifact> {
  return request<{ artifact: Artifact }>(`/api/artifacts/${encodeURIComponent(id)}/link`, {
    method: "DELETE",
  }).then((body) => body.artifact);
}

/** What a public link opens, read without a session. */
export type SharedArtifact = {
  /** Only for a signed-in member, who can open the artifact itself. */
  artifactId?: string;
  artifact: {
    title: string;
    description: string | null;
    creator: { name: string };
    updatedAt: string;
  };
  /** The link takes no entries. */
  readOnly: boolean;
  preview: Preview;
};

export function fetchSharedArtifact(token: string): Promise<SharedArtifact> {
  return request(`/api/shared/${encodeURIComponent(token)}`);
}

/** Someone with a public link who gave a name. `token` goes with each of their writes. */
export type Guest = { id: string; name: string; token: string };

export function joinAsGuest(shareToken: string, name: string): Promise<Guest> {
  return request<{ guest: { id: string; name: string }; token: string }>(
    `/api/shared/${encodeURIComponent(shareToken)}/guest`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    },
  ).then((body) => ({ ...body.guest, token: body.token }));
}

export function fetchSharedEntries(shareToken: string): Promise<{
  entries: Entry[];
  schema: unknown;
  varda: VardaStatus | null;
  prAuthorId: string | null;
}> {
  return request(`/api/shared/${encodeURIComponent(shareToken)}/entries`);
}

export function setSharedEntry(
  shareToken: string,
  guest: Guest,
  key: string,
  value: unknown,
): Promise<Entry> {
  return request<{ entry: Entry }>(`/api/shared/${encodeURIComponent(shareToken)}/entries`, {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: `Guest ${guest.token}` },
    body: JSON.stringify({ key, value }),
  }).then((body) => body.entry);
}

export async function clearSharedEntry(shareToken: string, guest: Guest, key: string) {
  const res = await fetch(
    `/api/shared/${encodeURIComponent(shareToken)}/entries?key=${encodeURIComponent(key)}`,
    { method: "DELETE", headers: { authorization: `Guest ${guest.token}` } },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(
      body?.error.code ?? "UNKNOWN",
      body?.error.message ?? "Could not remove that entry.",
      res.status,
    );
  }
}

export type ServiceAccount = {
  id: string;
  clientId: string;
  name: string;
  /** The admin who last approved a key for the account. */
  approvedBy: { id: string; name: string };
  createdAt: string;
  /** The last time the key changed. */
  renewedAt: string;
  expiresAt: string;
  disabledAt: string | null;
  /** Set when the deployment has teams. */
  guest?: boolean;
};

/** A key an agent sent, waiting for an admin. */
export type Enrollment = {
  id: string;
  name: string;
  userCode: string;
  createdAt: string;
  expiresAt: string;
};

export function fetchServiceAccounts(): Promise<ServiceAccount[]> {
  return request<{ accounts: ServiceAccount[] }>("/api/service-accounts").then(
    (body) => body.accounts,
  );
}

export function fetchEnrollment(id: string): Promise<Enrollment> {
  return request<{ enrollment: Enrollment }>(
    `/api/service-accounts/enrollments/${encodeURIComponent(id)}/approval`,
  ).then((body) => body.enrollment);
}

/**
 * `accountId` gives an existing account the new key; without it, a new account
 * is created, as a guest in `teamIds` when `guest` is set.
 */
export function approveEnrollment(
  id: string,
  decision: { accountId?: string; guest?: true; teamIds?: string[] },
): Promise<ServiceAccount> {
  return request<{ account: ServiceAccount }>(
    `/api/service-accounts/enrollments/${encodeURIComponent(id)}/approval`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(decision),
    },
  ).then((body) => body.account);
}

export function disableServiceAccount(id: string): Promise<ServiceAccount> {
  return request<{ account: ServiceAccount }>(
    `/api/service-accounts/${encodeURIComponent(id)}/disable`,
    { method: "POST" },
  ).then((body) => body.account);
}

export type TeamMember = { id: string; name: string; email: string; guest: boolean };

export type Team = {
  id: string;
  name: string;
  createdAt: string;
  members: TeamMember[];
  /** The folders the team restricts. */
  folderIds: string[];
};

/** Every account an admin can add to a team. */
export type Account = {
  id: string;
  name: string;
  email: string;
  guest: boolean;
  serviceAccount: boolean;
};

export type TeamOverview = {
  teams: Team[];
  people: Account[];
  /** Every folder, including those the admin cannot read. */
  folders: { id: string; name: string; parentId: string | null }[];
};

export type Invitation = {
  id: string;
  email: string;
  teamIds: string[];
  invitedBy: { id: string; name: string };
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
};

export function fetchTeams(): Promise<TeamOverview> {
  return request<TeamOverview>("/api/teams");
}

function teamRequest(path: string, method: string, body?: unknown): Promise<Team> {
  return request<{ team: Team }>(`/api/teams${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  }).then((result) => result.team);
}

export function createTeam(name: string): Promise<Team> {
  return teamRequest("", "POST", { name });
}

export function renameTeam(id: string, name: string): Promise<Team> {
  return teamRequest(`/${encodeURIComponent(id)}`, "PATCH", { name });
}

export function deleteTeam(id: string): Promise<void> {
  return request<void>(`/api/teams/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function setTeamMember(teamId: string, userId: string, member: boolean): Promise<Team> {
  return teamRequest(
    `/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    member ? "PUT" : "DELETE",
  );
}

/** Restricting a folder that had no team revokes the public links under it. */
export function setTeamFolder(teamId: string, folderId: string, restricts: boolean): Promise<Team> {
  return teamRequest(
    `/${encodeURIComponent(teamId)}/folders/${encodeURIComponent(folderId)}`,
    restricts ? "PUT" : "DELETE",
  );
}

export function fetchInvitations(): Promise<Invitation[]> {
  return request<{ invitations: Invitation[] }>("/api/invitations").then(
    (body) => body.invitations,
  );
}

export function createInvitation(email: string, teamIds: string[]): Promise<Invitation> {
  return request<{ invitation: Invitation }>("/api/invitations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, teamIds }),
  }).then((body) => body.invitation);
}

export function revokeInvitation(id: string): Promise<void> {
  return request<void>(`/api/invitations/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Without `parentId` the folder is created at the top level. */
export function createFolder(name: string, parentId?: string): Promise<Folder> {
  return request<{ folder: Folder }>("/api/folders", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(parentId ? { name, parentId } : { name }),
  }).then((body) => body.folder);
}

/** `parentId: null` moves the folder to the top level. */
export function setFolderParent(id: string, parentId: string | null): Promise<Folder> {
  return request<{ folder: Folder }>(`/api/folders/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ parentId }),
  }).then((body) => body.folder);
}

export function renameFolder(id: string, name: string): Promise<Folder> {
  return request<{ folder: Folder }>(`/api/folders/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  }).then((body) => body.folder);
}

/** What deleting a folder would take, counted as the caller sees it. */
export type FolderDeletion = {
  folderCount: number;
  artifactCount: number;
  /** Of `artifactCount`, the ones someone else made. */
  othersArtifactCount: number;
};

export function fetchFolderDeletion(id: string): Promise<FolderDeletion> {
  return request<FolderDeletion>(`/api/folders/${encodeURIComponent(id)}/deletion`);
}

/**
 * Moves the folder, its subfolders and the artifacts in them to the trash.
 * Other people's private artifacts go to their creator's Home instead.
 */
export function deleteFolder(id: string): Promise<void> {
  return request<void>(`/api/folders/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Moves the artifacts to the trash, as one delete. */
export function deleteArtifacts(ids: string[]): Promise<void> {
  return request<void>("/api/trash/artifacts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

export type TrashFolder = {
  id: string;
  name: string;
  /** Null at the top level, or when the reader cannot read the folder it was in. */
  parentName: string | null;
  folderCount: number;
  artifactCount: number;
  trashedAt: string;
  trashedByName: string;
};

export type TrashArtifact = {
  id: string;
  title: string;
  /** Null in Home, or when the reader cannot read the folder it was in. */
  folderName: string | null;
  trashedAt: string;
  trashedByName: string;
};

export function fetchTrash(): Promise<{ folders: TrashFolder[]; artifacts: TrashArtifact[] }> {
  return request("/api/trash");
}

/** Restores the folder with what was deleted together with it. */
export function restoreFolder(id: string): Promise<void> {
  return request<void>(`/api/trash/folders/${encodeURIComponent(id)}/restore`, {
    method: "POST",
  });
}

/** Deletes everything in the trash for good. For admins. */
export function emptyTrash(): Promise<{ folderCount: number; artifactCount: number }> {
  return request("/api/trash/empty", { method: "POST" });
}

export function restoreArtifacts(ids: string[]): Promise<void> {
  return request<void>("/api/trash/artifacts/restore", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

export function createTag(name: string): Promise<Tag> {
  return request<{ tag: Tag }>("/api/tags", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  }).then((body) => body.tag);
}

/** `folderId: null` unfiles the artifact. `tagIds` replaces the whole set. */
export function setArtifactOrganization(
  id: string,
  organization: { folderId?: string | null; tagIds?: string[] },
): Promise<Artifact> {
  return request<{ artifact: Artifact }>(`/api/artifacts/${encodeURIComponent(id)}/organization`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(organization),
  }).then((body) => body.artifact);
}

/**
 * Something that happened to an artifact. `id` is the version's, comment's,
 * change's, or entry write's.
 */
export type ActivityItem = {
  id: string;
  createdAt: string;
  actor: { id: string; name: string };
  artifact: { id: string; title: string };
  /** Why the item reaches the reader's bell. Null when it does not. */
  reason: ActivityReason | null;
  /** An upload the reader has seen on the artifact's page. It is read whatever `readAt` says. */
  seen: boolean;
} & (
  | { kind: "artifact.created" }
  | { kind: "version.created"; versionNumber: number }
  | { kind: "comment.created"; reply: boolean }
  | { kind: "status.changed"; change: "solved" | "reopened" | "archived" | "restored" }
  | { kind: "entry.changed"; key: string }
  | { kind: "link.changed"; change: "created" | "revoked" }
  /** `count`: the artifacts one delete or restore changed, this one included. */
  | { kind: "trash.changed"; change: "trashed" | "restored"; count: number }
  /** `commentId` is the thread's root comment. */
  | { kind: "thread.changed"; change: "solved" | "reopened"; commentId: string }
  /** Reactions to the reader's comment. `actor` reacted last; `emoji` is newest first. */
  | {
      kind: "comment.reacted";
      commentId: string;
      commentBody: string;
      emoji: string[];
      reactors: number;
    }
);

/** The last seven days, newest first. `readAt` is when the reader last opened the list. */
export type ActivityFeed = { items: ActivityItem[]; readAt: string | null };

export type ActivityReason =
  | { kind: "uploaded" | "commented" | "chosen" | "reply" | "thread" | "reaction" }
  | { kind: "folder"; folder: { id: string; name: string } };

/** "following" is what reaches the bell. "everyone" is everything the reader can see. */
export function fetchActivity(
  scope: "following" | "everyone" = "following",
): Promise<ActivityFeed> {
  return request<ActivityFeed>(
    scope === "everyone" ? "/api/activity?scope=everyone" : "/api/activity",
  );
}

export type SubscriptionLevel = "all" | "versions" | "none";

/** `inherited` is the nearest folder above with a level. It applies when `level` is null. */
export type Subscription = {
  level: SubscriptionLevel | null;
  reason: "uploaded" | "commented" | "chosen" | null;
  inherited: { folder: { id: string; name: string }; level: SubscriptionLevel } | null;
};

export type SubscriptionTarget = { kind: "artifacts" | "folders"; id: string };

function subscriptionPath(target: SubscriptionTarget): string {
  return `/api/activity/subscriptions/${target.kind}/${encodeURIComponent(target.id)}`;
}

export function fetchSubscription(target: SubscriptionTarget): Promise<Subscription> {
  return request<{ subscription: Subscription }>(subscriptionPath(target)).then(
    (body) => body.subscription,
  );
}

export function setSubscription(
  target: SubscriptionTarget,
  level: SubscriptionLevel,
): Promise<Subscription> {
  return request<{ subscription: Subscription }>(subscriptionPath(target), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ level }),
  }).then((body) => body.subscription);
}

export function markActivityRead(): Promise<{ readAt: string }> {
  return request<{ readAt: string }>("/api/activity/read", { method: "POST" });
}

/** Records a visit to an artifact's page that shows version `versionNumber`. */
export function markVersionsSeen(
  artifactId: string,
  versionNumber: number,
): Promise<{ versionNumber: number }> {
  return request<{ versionNumber: number }>(
    `/api/activity/read/artifacts/${encodeURIComponent(artifactId)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ versionNumber }),
    },
  );
}

/** When each of the user's own actions happened in the last 53 weeks, in epoch ms. */
export type ProfileActivity = { uploads: number[]; versions: number[]; comments: number[] };

export function fetchProfileActivity(): Promise<ProfileActivity> {
  return request<ProfileActivity>("/api/me/activity");
}

export type MemberProfile = {
  user: { id: string; name: string; joinedAt: number; avatar: string | null };
  /** Artifacts the viewer can open that the member uploaded to or commented on. */
  artifactCount: number;
};

export type HistoryKind = "created" | "updated" | "commented";

export type HistoryEntry = {
  /** The id of the version or comment. */
  id: string;
  kind: HistoryKind;
  versionNumber: number | null;
  createdAt: number;
  artifact: { id: string; title: string; filename: string };
};

export type HistoryPage = { entries: HistoryEntry[]; total: number; pageSize: number };

export function fetchMemberProfile(userId: string): Promise<MemberProfile> {
  return request<MemberProfile>(`/api/users/${encodeURIComponent(userId)}`);
}

export function fetchMemberHistory(
  userId: string,
  options: { kind: HistoryKind | null; page: number },
): Promise<HistoryPage> {
  const search = new URLSearchParams({ page: String(options.page) });
  if (options.kind) search.set("kind", options.kind);
  return request<HistoryPage>(`/api/users/${encodeURIComponent(userId)}/activity?${search}`);
}

export type DisplayName = Pick<User, "name" | "displayName" | "defaultName">;

/** An empty name goes back to the one sign-in recorded. */
export function saveDisplayName(displayName: string): Promise<DisplayName> {
  return request<DisplayName>("/api/me/display-name", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ displayName }),
  });
}

/** Returns the new avatar's URL. */
export function uploadAvatar(image: Blob): Promise<string> {
  return request<{ avatar: string }>("/api/me/avatar", {
    method: "PUT",
    headers: { "content-type": image.type || "application/octet-stream" },
    body: image,
  }).then((body) => body.avatar);
}

export async function removeAvatar(): Promise<void> {
  await request<{ avatar: null }>("/api/me/avatar", { method: "DELETE" });
}

/** Times are epoch ms. `login` is null when GitHub did not give it. */
export type GithubAccount = {
  id: string;
  githubId: string;
  login: string | null;
  connectedAt: number;
  updatedAt: number;
};

/** `canDisconnect` is false when the person has no other way to sign in. */
export type GithubAccountList = { accounts: GithubAccount[]; canDisconnect: boolean };

export function fetchGithubAccounts(): Promise<GithubAccountList> {
  return request<GithubAccountList>("/api/me/github-accounts");
}

/** Returns the accounts left. */
export function disconnectGithubAccount(id: string): Promise<GithubAccountList> {
  return request<GithubAccountList>(`/api/me/github-accounts/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/** `readIds` lists the comments the reader has read, not counting their own. */
export function fetchComments(id: string): Promise<{ comments: Comment[]; readIds: string[] }> {
  return request<{ comments: Comment[]; readIds: string[] }>(
    `/api/artifacts/${encodeURIComponent(id)}/comments`,
  );
}

export function markCommentsRead(artifactId: string, ids: string[]): Promise<void> {
  return request<void>(`/api/artifacts/${encodeURIComponent(artifactId)}/comments/read`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

/**
 * A reply carries `parentId` and never `anchor`; a root comment may carry
 * `anchor`. `versionId` defaults to the artifact's current version and is
 * ignored by the server for a reply, which always takes its parent's version.
 */
export function addComment(
  id: string,
  body: string,
  options: {
    anchor?: CommentAnchor | null;
    parentId?: string | null;
    versionId?: string | null;
  } = {},
): Promise<Comment> {
  const { anchor = null, parentId = null, versionId = null } = options;
  const payload: { body: string; anchor?: CommentAnchor; parentId?: string; versionId?: string } = {
    body,
  };
  if (anchor) payload.anchor = anchor;
  if (parentId) payload.parentId = parentId;
  if (versionId) payload.versionId = versionId;
  return request<{ comment: Comment }>(`/api/artifacts/${encodeURIComponent(id)}/comments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }).then((response) => response.comment);
}

export async function deleteComment(artifactId: string, commentId: string): Promise<void> {
  const res = await fetch(
    `/api/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) throw new ApiError("DELETE_FAILED", "Could not remove that comment.", res.status);
}

/** Marks a thread solved or open again, by its root comment. */
export function setCommentSolved(
  artifactId: string,
  commentId: string,
  solved: boolean,
): Promise<Comment> {
  return request<{ comment: Comment }>(
    `/api/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(commentId)}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ solved }),
    },
  ).then((response) => response.comment);
}

/** Adds or removes the reader's emoji on a comment or a reply. */
export function setReaction(
  artifactId: string,
  commentId: string,
  emoji: string,
  reacted: boolean,
): Promise<Comment> {
  return request<{ comment: Comment }>(
    `/api/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(commentId)}/reactions`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ emoji, reacted }),
    },
  ).then((response) => response.comment);
}

/** One person's value for one key on an artifact. */
export type Entry = {
  key: string;
  value: unknown;
  updatedAt: string;
  /** A guest wrote through a public link and has no email. A public link's reader sees no emails. */
  author: { id: string; name: string; email?: string | null; guest?: true };
  /** Set when the artifact's schema formats this value like a comment. */
  format?: "comment";
};

/** Varda's user id and whether its listener is connected. */
export type VardaStatus = { account: string; connected: boolean };

/**
 * Every person's entries, and the schema the current version declares, if any.
 * `varda` is null unless the artifact's changes can reach Varda. `prAuthorId`
 * is the user who opened the pull request the artifact reviews.
 */
export function fetchEntries(id: string): Promise<{
  entries: Entry[];
  schema: unknown;
  varda: VardaStatus | null;
  prAuthorId: string | null;
}> {
  return request(`/api/artifacts/${encodeURIComponent(id)}/entries`);
}

export function setEntry(id: string, key: string, value: unknown): Promise<Entry> {
  return request<{ entry: Entry }>(`/api/artifacts/${encodeURIComponent(id)}/entries`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key, value }),
  }).then((body) => body.entry);
}

export async function clearEntry(id: string, key: string): Promise<void> {
  const res = await fetch(
    `/api/artifacts/${encodeURIComponent(id)}/entries?key=${encodeURIComponent(key)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(
      body?.error.code ?? "UNKNOWN",
      body?.error.message ?? "Could not remove that entry.",
      res.status,
    );
  }
}

export type Markdown = {
  markdown: string;
  empty: boolean;
  source: "provided" | "generated";
  converterVersion: string;
  generatedAt: string;
};

/**
 * The artifact's supplied Markdown or static content. HTML is parsed without
 * running scripts. `versionId` defaults to the current version on the server.
 */
export function fetchMarkdown(artifactId: string, versionId?: string | null): Promise<Markdown> {
  const suffix = versionId ? `?version=${encodeURIComponent(versionId)}` : "";
  return request<Markdown>(`/api/artifacts/${encodeURIComponent(artifactId)}/markdown${suffix}`);
}

export type OAuthClient = { clientId: string; clientName?: string; clientUri?: string };

/** The client asking for access, so the consent page can name it. */
export async function fetchOAuthClient(clientId: string): Promise<OAuthClient> {
  return await request<OAuthClient>(
    `/api/auth/oauth2/get-client?client_id=${encodeURIComponent(clientId)}`,
  );
}

/** Approves or denies an MCP authorization request. Returns where to go next. */
export async function decideConsent(input: {
  accept: boolean;
  oauthQuery: string;
}): Promise<string> {
  const body = await request<{ url?: string; redirect_uri?: string }>("/api/auth/oauth2/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accept: input.accept, oauth_query: input.oauthQuery }),
  });
  const redirect = body.url ?? body.redirect_uri;
  if (!redirect)
    throw new ApiError("NO_REDIRECT", "The authorization server returned no redirect.", 500);
  return redirect;
}

/** `versionId` defaults to the current version on the server. */
export function sourceUrl(artifactId: string, versionId?: string | null): string {
  const suffix = versionId ? `?version=${encodeURIComponent(versionId)}` : "";
  return `/api/artifacts/${encodeURIComponent(artifactId)}/source${suffix}`;
}
