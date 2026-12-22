# Artifact API

Every route under `/api/artifacts` needs a session. Requests without one
receive 401 before any lookup, so an anonymous request cannot learn whether
an artifact id exists. `POST /api/uploads` is the exception: it takes a signed
upload ticket, which is how an MCP client sends a file rather than putting the
document in a tool argument.

The rules live in a transport-independent service
(`src/server/artifacts/service.ts`). The HTTP routes are one caller. The MCP
tools are another, and they call the same methods rather than making HTTP
requests to this application.

An artifact is `shared`, which every signed-in user can see, or `private`,
which only its creator can see. Every route that names someone else's private
artifact refuses with `PRIVATE`; see [Visibility](#visibility).

A shared artifact can also have a public link, which opens it for anyone who
has the link, without a session; see [Public links](#public-links).

`GET /api/me` returns the signed-in user, the limits the client needs to
check an upload before sending it, `features.privateArtifacts`, which is
false when the deployment turned private artifacts off,
`features.publicLinks`, which is true when the deployment turned public links
on, `features.serviceAccounts`, which is true when the deployment turned
service accounts on, and the deployment's `appName`. `user.admin` is true for
a person listed in `PORTEGO_ADMINS`.
With `TEAMS=true`, it also has `features.teams: true` and `user.guest`. With
`GITHUB_ACCOUNTS=true`, it has `features.githubAccounts: true`.

With `TEAMS=true`, an artifact in a folder the caller cannot read answers
`NOT_FOUND` on every route, as if it did not exist, and lists, search, and
counts leave it out. `PRIVATE` stays for another member's private artifact.
With `PR_AUTHOR_ACCESS=true`, a pull request's author reads the artifact that
reviews it although they cannot read its folder. That artifact has
`reviewOnly: true` and `folder: null`, and routes that change it answer
`FORBIDDEN`.
A guest gets `null` for every `email` field. The rules are in
[organization.md](organization.md#teams).

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/artifacts` | List, most recently updated first |
| `POST` | `/api/artifacts` | Upload one HTML document, or a new version of one |
| `GET` | `/api/artifacts/:id` | Metadata for one artifact |
| `GET` | `/api/artifacts/:id/versions` | List an artifact's versions, highest number first |
| `PATCH` | `/api/artifacts/:id/status` | Mark open or solved |
| `PATCH` | `/api/artifacts/:id/archived` | Archive or restore |
| `PATCH` | `/api/artifacts/:id/organization` | Set its folder or tags |
| `PATCH` | `/api/artifacts/:id/visibility` | Make it private or shared (creator only) |
| `GET` | `/api/artifacts/:id/link` | Its public link, or `null` |
| `POST` | `/api/artifacts/:id/link` | Give it a public link, or keep the one it has |
| `DELETE` | `/api/artifacts/:id/link` | Revoke its public link |
| `GET` | `/api/shared/:token` | What a public link opens, without a session |
| `POST` | `/api/shared/:token/guest` | Give a name before adding entries through a public link |
| `GET` | `/api/shared/:token/entries` | The entries of the artifact a public link opens |
| `PUT` | `/api/shared/:token/entries` | Set a guest's entry |
| `DELETE` | `/api/shared/:token/entries?key=…` | Remove a guest's entry |
| `GET` | `/api/folders` | List the shared folder tree |
| `POST` | `/api/folders` | Create a shared folder |
| `PATCH` | `/api/folders/:id` | Rename or move a folder |
| `GET` | `/api/folders/:id/deletion` | What deleting a folder would take, as the caller sees it |
| `DELETE` | `/api/folders/:id` | Move a folder and what it holds to the trash |
| `DELETE` | `/api/artifacts/:id` | Move an artifact to the trash |
| `GET` | `/api/trash` | The deleted folders and artifacts the caller could read |
| `POST` | `/api/trash/artifacts` | Move several artifacts to the trash as one delete |
| `POST` | `/api/trash/artifacts/restore` | Restore several artifacts as one restore |
| `POST` | `/api/trash/folders/:id/restore` | Restore a folder and what was deleted with it |
| `POST` | `/api/trash/artifacts/:id/restore` | Restore an artifact |
| `POST` | `/api/trash/empty` | Delete everything in the trash for good (admins) |
| `GET` | `/api/tags` | List shared tags |
| `POST` | `/api/tags` | Create a shared tag |
| `PATCH` | `/api/tags/:id` | Rename a tag |
| `DELETE` | `/api/tags/:id` | Delete a tag and preserve artifacts |
| `GET` | `/api/artifacts/:id/comments` | The comment thread, across every version |
| `POST` | `/api/artifacts/:id/comments` | Add a comment, optionally anchored to a passage of text, on a version, or replying to a root comment |
| `POST` | `/api/artifacts/:id/comments/read` | Mark comments read, by id |
| `PATCH` | `/api/artifacts/:id/comments/:commentId` | Mark a thread solved or reopen it, by its root comment |
| `DELETE` | `/api/artifacts/:id/comments/:commentId` | Remove your own comment |
| `PUT` | `/api/artifacts/:id/comments/:commentId/reactions` | Add or remove your emoji reaction on a comment or a reply |
| `GET` | `/api/artifacts/:id/entries` | Every entry on the artifact, and the current version's entry schema |
| `PUT` | `/api/artifacts/:id/entries` | Set your value for one key |
| `DELETE` | `/api/artifacts/:id/entries?key=…` | Remove your value for one key |
| `GET` | `/api/artifacts/:id/markdown` | The static content as Markdown, for one version |
| `GET` | `/api/artifacts/:id/source` | Download the stored bytes of one version |
| `POST` | `/api/artifacts/:id/preview` | Mint a short-lived preview URL for one version |
| `POST` | `/api/uploads` | Upload one HTML document with a ticket, no session, or a new version of one |
| `GET` | `/api/artifacts/search` | Search titles, descriptions, artifact text, comments, folders, and tags |
| `GET` | `/api/events` | Subscribe to changes, as Server-Sent Events |
| `GET` | `/api/activity` | Recent activity on every artifact, and when you last read it |
| `POST` | `/api/activity/read` | Mark the activity read up to now |
| `POST` | `/api/activity/read/artifacts/:id` | Record a visit to an artifact's page |
| `POST` | `/api/integrations/varda/github` | GitHub webhook for the Varda integration, signed, no session |
| `GET` | `/api/integrations/varda/stream` | The Varda integration's events, for Varda's account, with a bearer token |
| `POST` | `/api/integrations/varda/ack` | Acknowledge Varda integration events |

### List

Query parameters: `q` matches words in the title, description, current
version's text, and comments, as Search matches them, `status` is `open` or
`solved`, `archived=true` includes archived artifacts (they are left out
otherwise), `folderId` filters to artifacts filed directly in one folder
(`folderId=root` lists the artifacts in no folder), and
repeated `tagId` filters by tags. Tag filters require every selected tag by
default; `tagMatch=any` matches any selected tag. `sort` picks the order,
`cursor` continues a page, and `limit` sets the page size (24 by default, 100
at most).

Omit `folderId` and `tagId` for the global listing, which includes artifacts
regardless of their folder or tags. The web client opens on `folderId=root`
instead and offers the global listing as "All artifacts".

Each listed artifact also says what the caller has seen of it. `seenVersion` is
the newest version they opened in the web app or uploaded themselves, or null
if they have done neither. `commentCount` counts every comment, solved threads
included. `newCommentCount` counts comments by others in open threads that the
caller has not read. The web app marks a comment read when it appears on screen
in the comments panel. Reading comments through the API or MCP does not mark
them read.

`GET /api/folders` returns `folders` and `rootArtifactCount`, the number of
artifacts in no folder.

### Search

`GET /api/artifacts/search?q=…` returns the matches grouped by where the words
matched: `artifacts` (title or description), `content` (the current version's
text), `comments`, `folders`, and `tags` (by name). Each group holds the five
most recent matches. `total` counts the artifacts that match anywhere, each
once, which is how many the list returns for the same `q`, folder, and
archived setting with every status.
Text matches carry a `snippet`, a list of `{ text, match? }` segments with the
matched words marked, and content matches count their `matches`. Folders and
tags carry a `count` of the artifacts in scope they hold, which can be 0.

Every word must match, and words match whole words only: "ego" does not find
"Portego". A word matches the start of a longer one, since it may still be
being typed ("deplo" finds "deploy"), and other forms of a word match too
("rollbacks" finds "rollback"). Only letters and digits count, so a query of
punctuation matches nothing. A folder or tag name matches when it contains
every word. The text searched is the version's Markdown as plain text: link
targets, image paths, and markup never match. `folderId` limits the search to
one folder (`root` for no folder), `artifactId` to one artifact, and
`archived=true` includes archived artifacts.

Versions uploaded before search existed, or indexed by an older server, are
indexed in the background when the server starts.

`sort` is one of `updated-desc` (the default), `updated-asc`, `created-desc`,
`created-asc`, `title-asc`, or `title-desc`. Title order ignores case.

```json
{ "items": [{ "id": "…", "title": "…" }], "nextCursor": "eyJ…" }
```

Rows are ordered by the sort key and then by id, and the cursor carries both
along with the sort that produced it. Rows that share a key still have one fixed
order, so a page boundary cannot skip or repeat a row. A cursor this application
did not produce, or one issued under a different `sort`, is refused with
`INVALID_CURSOR`.

### Change stream

`GET /api/events` holds a Server-Sent Events stream open and announces what
changed. It needs a session, like every other route here.

```
retry: 3000

data: {"type":"artifact.created","id":"01J…"}

: keep-alive
```

Seven event types are sent: `artifact.created`, `artifact.changed`,
`folder.changed`, and `tag.changed` carry `id`; `comment.changed` and
`entry.changed` carry `artifactId`. `activity.read` carries `userId` and goes
only to that user's streams: they marked their activity read, so their bell in
another tab or device can reload.

An event names what changed and carries no content. A client reads the new
state through the ordinary endpoints above, so every answer stays subject to
the checks that route already makes, and the stream itself never holds a body
one recipient may read and another may not.

An event about an artifact (`artifact.created`, `artifact.changed`,
`comment.changed`, `entry.changed`) reaches only the streams of people who can
read that artifact, checked when the event is sent. An id and the time of a
change still tell someone that a private artifact exists and when it changed,
so another person's private artifact sends them nothing. The one exception is
the `artifact.changed` that makes a shared artifact private. It carries
`"madePrivate": true` and reaches every stream, because everyone could read the
artifact until then, and a page that has it open hides it when it hears the
change. With `TEAMS=true`, it reaches only the streams of people who can read
the artifact's folder. `folder.changed` reaches the streams of people who can
read the folder; a change to who can read it is announced before and after
the change, so both the old and the new readers hear of it. `tag.changed`
reaches every stream.

The comment line every 20 seconds is what keeps an idle connection alive
through a proxy, and it is how the server learns that a client has gone. See
[deployment.md](deployment.md) for what the proxy needs.

A client that reconnects is not sent what it missed. There is no event log to
replay from. `EventSource` reconnects by itself, and the client refetches what
it is displaying when the connection returns, which covers the same gap
without keeping a log.

The stream is refused with 503 `TOO_MANY_STREAMS` above 8 connections for one
user or 200 in total.

The Varda integration has a stream of its own, with replay, for one account:
see [varda-integration.md](varda-integration.md).

### Upload

`multipart/form-data` with a `file` part and optional `title`,
`description`, `artifactId`, `allowDuplicateTitle`, `folderId`, `tagId`,
`visibility`, and `image` parts.

- The creator is taken from the session and reported as
  `creator: { id, name, email }`. A `createdBy` field in the form is ignored.
- With `TEAMS=true`, `folderId` must name a folder the caller can read, and a
  guest's new artifact needs one.
- The MIME type and the filename are hints. The document itself has to be
  valid UTF-8 and has to look like HTML: it contains `<!doctype html>` or an
  `<html>` tag, or it starts with a tag or a comment. A fragment such as
  `<title>…</title><style>…</style><main>…</main>` is stored as sent.
- 5 MiB at most, configurable with `ARTIFACT_MAX_BYTES`. The server also
  refuses a larger request body before reading it.
- The title comes from the form. Without one, it comes from the document's
  `<title>`. With neither, the upload is refused: no title is invented.
- A title over 200 characters or a description over 2000 is refused. A title
  taken from the document is truncated instead, because the uploader did not
  write it.
- The filename is reduced to its last segment and recorded for the download.
  No part of any stored path comes from it.
- `artifactId` names an existing artifact to add this upload to as a new
  version, instead of creating one. An `artifactId` naming no artifact is
  refused with `NOT_FOUND`. A version upload replaces the artifact's
  description when one is given and keeps it otherwise; the title never
  changes.
- Without `artifactId`, the upload creates an artifact. A title that a
  non-archived artifact already has (after trimming) is refused with
  `TITLE_EXISTS`, and the error carries that artifact's id as `artifactId`.
  `allowDuplicateTitle` set to `true` creates the artifact anyway. A matching
  title never adds a version by itself. Someone else's private artifact does
  not count, because the error would reveal its id.
- `visibility` is `shared` or `private`. A new artifact without it gets the
  deployment's `DEFAULT_VISIBILITY`, which is shared unless the deployment
  made it private, and a guest's is always shared. A new version without it
  keeps the artifact's visibility. Only the creator can set it on a version.
  `GET /api/me` gives the default as `features.defaultVisibility`.
- `folderId` files the artifact in a folder, and one `tagId` part per tag
  replaces its tags, with the rules of `PATCH /api/artifacts/:id/organization`.
  On a new version, an omitted field keeps the artifact's folder or tags. An
  unknown folder or tag refuses the upload before anything is stored.
- Each `image` part is a file the page loads as `images/<name>`, where the
  part's filename is the name. Names are 1 to 100 letters, digits, `.`, `-`,
  or `_`, starting with a letter or digit, and unique in the upload. Each
  image is a PNG, JPEG, GIF, WebP, or AVIF file of at most 10 MiB, detected
  from its bytes, and its extension has to match. One upload carries at most
  `ARTIFACT_MAX_IMAGES` images (20) and `ARTIFACT_IMAGES_MAX_BYTES` in total
  (50 MiB). Images come only with an HTML upload. One image that fails a check
  refuses the whole upload. The images belong to the new version only: a later
  version sends its own.

The response is `201 { artifact, newArtifact }`: `artifact` is the metadata
and `newArtifact` is `false` when the upload added a version to an existing
artifact instead of creating one. The storage key is never included.

### Upload with a ticket

`POST /api/uploads` takes the same multipart body and applies the same rules.
It reads no cookie. The ticket travels in the `Authorization` header:

```
Authorization: Bearer <ticket>
```

The creator is the user the ticket names. A ticket that is malformed, forged,
or expired is refused with `UNAUTHENTICATED`, and the reason stays on the
server. `create_upload_ticket` on the MCP endpoint issues them; see
[docs/mcp.md](mcp.md).

### Versions

`GET /api/artifacts/:id/versions` returns `{ versions: ArtifactVersion[] }`,
highest version number first:

```json
{
  "id": "…",
  "number": 1,
  "originalFilename": "chart.html",
  "sha256": "…",
  "byteSize": 12345,
  "creator": { "id": "…", "name": "…", "email": "…" },
  "createdAt": "2026-01-01T00:00:00.000Z"
}
```

`GET /api/artifacts/:id/source`, `GET /api/artifacts/:id/markdown`, and
`POST /api/artifacts/:id/preview` each take an optional `version` query
parameter naming a version id. Without one, each acts on the artifact's
current version. A version id that does not belong to the artifact is
refused with `NOT_FOUND`. The source download's `Content-Disposition` names
that version's original filename. `POST /api/artifacts/:id/preview`
responds `{ url, expiresAt, fromMarkdown }`; the URL serves that version's
bytes, and `fromMarkdown` is true when that version was uploaded as Markdown.
Versions uploaded before Portego recorded this report false.

### Organization

`GET /api/folders` returns the shared folders as a flat array. Each record has
`id`, `name`, `parentId`, timestamps, and `artifactCount` for artifacts filed
directly in that folder. Counts cover only the artifacts the caller can see,
here and for tags. `artifactCount` includes solved and archived artifacts. With
`status` (`open` or `solved`) or `archived` (`true` or `false`) in the query,
each record also has `listedArtifactCount`: how many of them
`GET /api/artifacts?folderId=<id>` lists with the same filters. It also has
`listedByStatus`, `{ open, solved }`: how many open and solved artifacts that
list shows with the same `archived` filter, whatever `status` is. The response
then has `rootListedByStatus`, the same two counts for unfiled artifacts. `POST /api/folders` accepts `{ "name", "parentId"? }`;
omit `parentId` for a root folder. `PATCH /api/folders/:id` accepts either or
both fields, with `parentId: null` moving a folder to the root. A folder cannot
be its own parent or descendant. Deleting one moves it, its subfolders, and the
artifacts in them to the trash, except private artifacts someone else created,
which are unfiled.

`GET /api/folders/:id/deletion` returns `{ folderCount, artifactCount,
othersArtifactCount }`: the subfolders and the artifacts that would go to the
trash, counted as the caller sees them, so other people's private artifacts are
left out. `POST /api/trash/artifacts` and `POST /api/trash/artifacts/restore`
take `{ "ids": [...] }`, up to 200, and act on all of them or none.

`GET /api/trash` returns `{ folders, artifacts }`. Each record has `trashedAt`,
`trashedBy`, and `trashedByName`. A folder has `parentName`, `folderCount` and
`artifactCount`; an artifact has `folderName`. A name is null when the caller
cannot read that folder. A folder's contents are not listed apart from it. A restore answers `204`, or `INVALID_INPUT` when a live folder has the name
or when the item's folder, which has teams, is still in the trash.
`POST /api/trash/empty` is for admins only and answers `403` to anyone else. It
deletes every trashed folder and artifact for good, including the ones the
admin cannot read, and returns `{ folderCount, artifactCount }`.
[organization.md](organization.md#changes) has every rule.

With `TEAMS=true`, `GET /api/folders` lists only the folders the caller can
read; one whose parent they cannot read has `parentId: null`. Moving a folder
that has teams, or a move that changes the teams on a folder's path, is for
admins only, and deleting a folder is refused when a folder inside it has teams
the caller is not in; both answer `FORBIDDEN`. A guest sees only the tags on artifacts they can read.
[organization.md](organization.md#changing-restricted-folders) has every
rule.

`GET /api/tags` returns the shared tags with `id`, `name`, timestamps, and
`artifactCount`. `POST /api/tags` accepts `{ "name" }`; `PATCH /api/tags/:id`
accepts the same. Deleting a tag removes its assignments and preserves its
artifacts.

`PATCH /api/artifacts/:id/organization` accepts either or both of:

```json
{ "folderId": "…", "tagIds": ["…", "…"] }
```

Omit a field to keep it. Set `folderId` to `null` to unfile the artifact. Set
`tagIds` to `[]` to remove every tag. `tagIds` replaces the complete set, must
not repeat an id, and has a limit of 20. Folder and tag names are at most 100
characters and are unique without regard to case (folder names only among the
same siblings).

### Visibility

`PATCH /api/artifacts/:id/visibility` accepts:

```json
{ "visibility": "private" }
```

Only the artifact's creator can change it, in either direction. Anyone else
gets `FORBIDDEN` for a shared artifact and `PRIVATE` for a private one.

A deployment with `PRIVATE_ARTIFACTS=false` refuses `private` with
`FORBIDDEN`, here and on upload. It does not start while private artifacts
exist, so every artifact on it is shared.

A private artifact is visible only to its creator. For anyone else:

- every `/api/artifacts/:id` route, reads and writes alike, refuses with
  `PRIVATE`. The error carries no title, description, or creator.
- `GET /api/artifacts`, the activity feed, and folder and tag counts leave it
  out.
- the page's social tags are the site's defaults, so a pasted link shows no
  title.
- a preview URL stops working, including one issued while the artifact was
  shared. Each preview token names the user it was issued to.

Comments and entries other people added while it was shared are kept. They
see them again if the artifact is shared again.

Making an artifact private also revokes its public link.

### Public links

A deployment with `PUBLIC_LINKS=true` lets anyone who can see an artifact give
it a public link, `<APP_URL>/s/<token>`. Only its creator can see a private
artifact, so only they can share one this way. The token is 192 random bits.
Anyone with the link can open the artifact's current version without signing in
and, unless the link is read-only, add entries. Everyone signed in still sees
the artifact as before.

- `POST /api/artifacts/:id/link` returns `{ artifact, url }`. It makes a
  private artifact shared. Asking again returns the same link. The JSON body is
  optional: `{ "readOnly": true }` makes a new link refuse entries, and the
  existing one too if the caller made it. For someone else's link that takes
  entries, it answers `FORBIDDEN`. A read-only link never takes entries again, whatever a later request
  sends. To let people add entries, revoke it and make a new link. An
  artifact's `publicLinkReadOnly` says which kind it has.
- `GET /api/artifacts/:id/link` returns `{ url, canMakeReadOnly }`. `url` is
  `null` when there is no link. `canMakeReadOnly` is true for the person who
  made a link that takes entries. The link appears nowhere else: listings, search, and the
  artifact itself carry only `publicLink` and `publicLinkReadOnly`.
- `DELETE /api/artifacts/:id/link` returns `{ artifact }`. The artifact stays
  shared with everyone signed in. A link made after that is a new one.

Each link made or revoked is a `link.changed` activity item. It reaches the
artifact's creator whatever they watch, because it decides who outside the
company can read what they made.

The public routes take the token from the path and need no session:

- `GET /api/shared/:token` returns `{ artifact, readOnly, preview }`. `artifact` holds
  the title, description, creator's name, and `updatedAt`, and nothing else.
  `preview` is a preview URL for the current version, with `fromMarkdown` as
  above. A signed-in caller
  also gets `artifactId`, and the client opens the artifact page instead.
- `POST /api/shared/:token/guest` takes `{ "name": "…" }` (1 to 80
  characters) and returns `{ guest: { id, name }, token }`. The client sends
  the token as `Authorization: Guest <token>` with each write.
- `GET /api/shared/:token/entries` returns `{ entries, schema }`. Authors
  carry an `id` and a `name`, never an email.
- `PUT` and `DELETE /api/shared/:token/entries` work as the member routes do,
  for the guest the token names.
- On a read-only link, the `guest` route and both writes answer `FORBIDDEN`,
  also for a guest who gave a name before the link became read-only.

A revoked link, an unknown one, an archived or private artifact, and a
deployment with public links off all answer `NOT_FOUND`. A preview opened
through a link checks the link again on each request, so revoking it also
stops previews already issued.

### Comments

`POST /api/artifacts/:id/comments` accepts an optional `versionId` in its
JSON body, defaulting to the artifact's current version. A version id that
does not belong to the artifact is refused with `NOT_FOUND`. A reply
(`parentId` set) is written on its parent's version; a `versionId` given on a
reply is ignored. `GET /api/artifacts/:id/comments` returns every comment
across every version, each carrying `versionId` and `versionNumber`, and
`readIds`, the comments the caller has read. The caller's own comments are
always read and are not listed.

`POST /api/artifacts/:id/comments/read` takes `{ "ids": [...] }`, at most 500
comment ids, and marks them read for the caller. Ids of comments on another
artifact are ignored.

Each comment carries `reactions`: one entry per emoji, in the order each was
first used, with the people who reacted, oldest first:

```json
"reactions": [{ "emoji": "👍", "authors": [{ "id": "…", "name": "A Person" }] }]
```

`PUT /api/artifacts/:id/comments/:commentId/reactions` with
`{ "emoji": "👍", "reacted": true }` adds the caller's reaction, and
`"reacted": false` removes it. It returns `{ "comment": … }`. Each person can
react to a comment with several emoji, each once. The emoji must be one
emoji from Unicode's list, without a skin tone; anything else is
`INVALID_INPUT`. A reaction does not reopen a solved thread, and it does not
make the person watch the artifact.

Comments and versions carry `inApp`: true when they were made in the web app,
false when they came through MCP or an upload ticket. An agent works under its
person's account, so this is what tells the two apart.

Versions also carry `fromMarkdown`: true when the version was uploaded as
Markdown. Versions from before Portego recorded this carry false.

### Activity

`GET /api/activity` lists what happened in the last seven days, newest first,
at most 100 items, that reaches the caller's bell. It covers new artifacts, new
versions, comments and replies, status changes (solved, reopened, archived,
restored), and entries whose key notifies (see
[entries.md](entries.md#notifications)), by anyone, on the artifacts the
caller can see and watches. `GET /api/activity?scope=everyone` lists the same
kinds of item on every artifact the caller can see, whatever they watch. What
the caller did in the web app is left out of both; what they did through MCP or
an upload ticket, such as an agent working under their account, is listed. A
removed comment or cleared entry is no longer listed.

```json
{
  "items": [
    {
      "id": "…",
      "kind": "version.created",
      "versionNumber": 2,
      "createdAt": "2026-09-28T12:00:00.000Z",
      "actor": { "id": "…", "name": "A Person" },
      "artifact": { "id": "…", "title": "Plan" },
      "reason": { "kind": "commented" },
      "seen": false
    }
  ],
  "readAt": "2026-09-28T11:00:00.000Z"
}
```

`kind` is `artifact.created`, `version.created` (with `versionNumber`),
`comment.created` (with `reply`), `status.changed` (with `change`),
`entry.changed` (with `key`), `link.changed` (with `change`: `created` or
`revoked`), `thread.changed` (with `change`: `solved` or `reopened`, and
`commentId`, the thread's root comment), or `comment.reacted` (with
`commentId`, `commentBody`, `emoji`, the distinct emoji newest first, and
`reactors`, how many people reacted). `id` is the id of the version, comment,
status, link, or thread change, or entry write. Reactions by others to one of
the caller's comments make one `comment.reacted` item with the id
`reaction:<commentId>`, dated by the newest reaction, with the person who
reacted last as `actor`. Reactions reach only the comment's author, under
either scope, and a removed reaction is no longer counted. An entry gets a new `id` each time its value changes. `readAt` is when the caller
last called `POST /api/activity/read`, or null if never; items after it are
unread, except those with `seen`. The read marker is per user and only moves forward.

`POST /api/activity/read/artifacts/:id` with `{ "versionNumber": 3 }` records a
visit to the artifact. The web app calls it each time it shows an artifact's
page, with the version the page shows, and again when the page shows a change
that arrived while it was open. It marks versions 1 to 3 seen and returns
`{ "versionNumber": 3 }`, the newest version seen. It also records the time of
the visit. Both markers are per user and artifact, and only move forward. An
unknown version, or an artifact the caller cannot see, is `NOT_FOUND`.

`seen` is true on an upload (`artifact.created` or `version.created`) at or
below the newest version seen, and on any other item made at or before the
last visit. A visit to a page that still shows an older version leaves the
newer uploads unread. A user's own uploads count as seen, from any channel,
but they are not a visit.

`reason` says why an item reaches the caller: `uploaded`, `commented`, or
`chosen` for a level set on the artifact, `folder` (with `folder`, the watched
folder) for a level set on a folder above it, `reply` for a reply to the
caller's comment, `thread` for a solve or reopen of the caller's thread, or
`reaction` for reactions to the caller's comment. It is null on an item that does not reach them, which only
`scope=everyone` lists.

#### Watching

Each person watches an artifact or a folder at one of three levels:

- `all`: every kind of item above.
- `versions`: new artifacts and new versions only.
- `none`: nothing, except replies and reactions to the person's own comments,
  and changes to the public link of an artifact they created, which always
  reach them.

Uploading an artifact or a version, or commenting, sets the person's level on
that artifact to `all`. It does so through MCP and upload tickets too. When the
person had set `none`, it sets `all` again; a `versions` level they chose stays.

A level on a folder covers its subfolders, and artifacts filed in any of them
later, down to the next folder with its own level. A level on an artifact wins
over its folder's.

`GET /api/activity/subscriptions/artifacts/:id` and
`GET /api/activity/subscriptions/folders/:id` return the caller's level:

```json
{
  "subscription": {
    "level": null,
    "reason": null,
    "inherited": { "folder": { "id": "…", "name": "Research" }, "level": "all" }
  }
}
```

`level` is the one set on the artifact or folder itself, null when none is.
`reason` (artifacts only) is `uploaded`, `commented`, or `chosen`. `inherited`
is the nearest folder above with a level; it applies when `level` is null.
`PUT` on the same paths with `{ "level": "all" | "versions" | "none" }` sets
the level and returns the same shape. Another person's private artifact and a
missing folder give `NOT_FOUND`; any other level gives `INVALID_INPUT`.

### Entries

See [entries.md](entries.md) for the contract, the page API, and the entry
schema. A write that does not fit the current version's schema is refused
with `INVALID_INPUT` and a message naming the problem. An upload whose
`portego-entries` schema is broken is refused the same way.

### Source download

The response carries the stored bytes with:

```
Content-Type: application/octet-stream
Content-Disposition: attachment; filename="chart.html"; filename*=UTF-8''chart.html
X-Content-Type-Options: nosniff
Cache-Control: private, no-store
```

The bytes are untrusted HTML, so this origin never offers them as a document
to render. The isolated content host does that, over a short-lived preview URL
that #6 adds.

## Service accounts

These routes exist only with `SERVICE_ACCOUNTS=true`
([authentication.md](authentication.md#service-accounts)). The first three take
no session: each is checked by a signature from the agent's key. The rest need
an admin's session and answer `FORBIDDEN` to anyone else.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/service-accounts/enrollments` | `{ name, publicJwk }`. Starts an enrollment; returns its `id`, `userCode`, `approvalUrl`, and `expiresAt` |
| `GET` | `/api/service-accounts/enrollments/:id` | Polls it, with `Authorization: Bearer <JWT signed by the enrolled key>` (`iss` = the id, `aud` = this URL). `{ status: "pending" }` or `{ status: "approved", clientId }` |
| `POST` | `/api/service-accounts/renew` | `{ clientId, publicJwk, assertion }`. Replaces the key; see [mcp.md](mcp.md#service-accounts) |
| `GET` | `/api/service-accounts` | Every account, with the admin who last approved its key, its last renewal, expiry, and whether it is disabled |
| `GET` | `/api/service-accounts/enrollments/:id/approval` | The enrollment's name, code, and times |
| `POST` | `/api/service-accounts/enrollments/:id/approval` | `{}` creates an account; `{ accountId }` gives an existing one the key. With `TEAMS=true`, `{ guest: true, teamIds }` creates a guest in those teams |
| `POST` | `/api/service-accounts/:id/disable` | Disables the account. Its key and tokens stop working at once |

## Teams and invitations

These routes exist only with `TEAMS=true`
([organization.md](organization.md#teams)). They need an admin's session and
answer `FORBIDDEN` to anyone else.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/teams` | Every team with its members and the ids of the folders it restricts, every account (`people`), and every folder, including those the admin cannot read |
| `POST` | `/api/teams` | `{ name }`. Creates a team |
| `PATCH` | `/api/teams/:id` | `{ name }`. Renames it |
| `DELETE` | `/api/teams/:id` | Deletes it. `FORBIDDEN` while it restricts a folder |
| `PUT` | `/api/teams/:id/members/:userId` | Adds an account to the team |
| `DELETE` | `/api/teams/:id/members/:userId` | Removes it |
| `PUT` | `/api/teams/:id/folders/:folderId` | Restricts the folder to the team. A folder's first team revokes the public links under it |
| `DELETE` | `/api/teams/:id/folders/:folderId` | Removes the restriction |
| `GET` | `/api/invitations` | Every invitation, newest first |
| `POST` | `/api/invitations` | `{ email, teamIds }`. Invites the address for 7 days |
| `DELETE` | `/api/invitations/:id` | Revokes an invitation that was not used yet |

## Errors

Every failure has the same shape:

```json
{ "error": { "code": "NOT_FOUND", "message": "No such artifact." } }
```

| Code | Status | Meaning |
| --- | --- | --- |
| `UNAUTHENTICATED` | 401 | No session, or no usable upload ticket. |
| `NOT_FOUND` | 404 | No artifact with that id, or one in a folder the caller cannot read. |
| `FORBIDDEN` | 403 | The action is not this caller's to take, or the deployment turned it off. |
| `PRIVATE` | 403 | The artifact is someone else's private one. Nothing else about it is sent. |
| `INVALID_INPUT` | 400 | A field is missing, malformed, or too long. |
| `TITLE_REQUIRED` | 400 | No title given and none in the document. |
| `TITLE_EXISTS` | 409 | A new artifact would take the title of an existing one. The error carries its `artifactId`. |
| `UNSUPPORTED_CONTENT` | 400 | Not valid UTF-8, not an HTML document, or an image that is not PNG, JPEG, GIF, WebP, or AVIF. |
| `FILE_TOO_LARGE` | 413 | Over `ARTIFACT_MAX_BYTES`, an image over 10 MiB, or images over `ARTIFACT_IMAGES_MAX_BYTES`. |
| `INVALID_CURSOR` | 400 | The pagination cursor is not one we issued. |
| `RATE_LIMITED` | 429 | Too many entry changes in the last minute, or too many enrollments waiting. |
| `INVALID_CLIENT` | 401 | A service account's key was replaced, or the account is disabled or expired. Retrying with the same key cannot work. |
| `CONTENT_MISSING` | 500 | The metadata exists but its bytes do not. |
| `INTERNAL` | 500 | An unexpected failure. Nothing the caller can fix. |

The codes are part of the contract shared with the MCP tools. Add a code
rather than changing what an existing one means.
