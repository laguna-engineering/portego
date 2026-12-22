# MCP server

Claude and ChatGPT reach the same artifacts as the web client, through a remote
MCP server at `https://share.acme.example/mcp`, using Streamable HTTP.

The tools call the same artifact service the web routes call. Neither transport
has its own rules, and neither can drift from the other.

## Authorization

This application is both the MCP resource server and its authorization server.
Google (or whichever provider the deployment enables) is the upstream sign-in.

- Access tokens are JWTs whose audience is the exact MCP URL. A token minted
  for anything else is refused.
- Every request is verified for signature, issuer, audience, expiry, and scope
  against the keys published at `/api/auth/jwks`.
- People authorize with Authorization Code and PKCE. With `SERVICE_ACCOUNTS=true`,
  an agent can also use the `client_credentials` grant; see
  [Service accounts](#service-accounts).
- A client that listens on the machine registers a portless loopback redirect
  URI and authorizes on whatever port it bound, because the port takes no part
  in the match (RFC 8252). Better Auth 1.7.2 matched the port for the host name
  `localhost`, which refused every sign-in from Claude Code.
- A request without a usable token receives 401 and an RFC 9728
  `WWW-Authenticate` header naming the protected-resource metadata, which is
  how a client discovers where to authorize.

### Discovery

| Document | Path |
| --- | --- |
| Protected resource metadata | `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` |
| Authorization server metadata | `/.well-known/oauth-authorization-server/api/auth` |
| Keys | `/api/auth/jwks` |

### Scopes

| Scope | Grants |
| --- | --- |
| `artifacts:read` | List and read artifacts. Required for every MCP request. |
| `artifacts:write` | Create artifacts and manage folders, tags, and artifact organization. |
| `offline_access` | A refresh token. The MCP endpoint does not check this scope. |

A token without `artifacts:read` receives a 403 with an `insufficient_scope`
challenge naming what is missing. A read-only token calling `upload_artifact`
gets a tool error saying the same thing.

### Client registration

Client ID Metadata Documents are the supported way to register: the client id
is an HTTPS URL, and this server fetches the document there. The fetch is
restricted to HTTPS, follows no redirects, times out in five seconds, and
stops reading a document as soon as it goes over 64 KiB.

Dynamic Client Registration is off. A client that cannot use metadata documents
needs `MCP_ALLOW_DYNAMIC_CLIENT_REGISTRATION=true`, which lets anyone who can
reach the endpoint create a client record. The rate limits Better Auth applies
to the registration endpoint stay in force, but open registration is still a
larger surface than metadata documents, so leave it off unless a client you
need actually requires it.

A metadata document creates no database row. The server fetches it on each
authorization request and uses it for that flow only, so a client that
registers this way leaves nothing behind.

### Hosting a metadata document

A client that accepts a pre-registered client id needs its document served
somewhere the authorization server can fetch it: over HTTPS, with no redirect,
and without a session. The application serves only `/assets/` and `/branding/`
from disk and answers every other path with `index.html`, so the document
cannot go in a release. `deploy/nginx/portego.conf` serves one per client from
an exact `location =` block instead, and the Compose example serves the files
in `deploy/docker/mcp-clients/`.

The document's `client_id` has to be its own URL. For a client whose callback
is a loopback address:

```json
{
  "client_id": "https://<app-host>/mcp-clients/<name>.json",
  "client_name": "<what the consent screen should say>",
  "redirect_uris": ["http://localhost:<port>/callback"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none",
  "scope": "artifacts:read artifacts:write offline_access"
}
```

Leave the port out of a loopback `redirect_uris` entry when the client picks
its callback port at run time. The port takes no part in the match, so one
portless entry covers every port the client can bind.

Keep `offline_access` in `scope`, and request it when authorizing. The token
endpoint issues a refresh token only for that scope, and the server refuses a
request for a scope the document does not list. An access token lasts one
hour. A refresh token lasts seven days, and each refresh replaces it with a new
one, so a client stays signed in until it goes a week without use.

Install it on the host and add the matching `location =` block:

```sh
install -d -m 0755 /var/www/html/mcp-clients
install -m 0644 <document> /var/www/html/mcp-clients/<name>.json
nginx -t && systemctl reload nginx
```

`client_name` is what the consent screen shows the person approving the
client, so make it name the client honestly.

### Identity

The token's subject decides who the caller is. A user id in tool arguments is
ignored. The admission policy runs again on every MCP request, so removing a
domain from the allowlist stops the tokens issued under it, without waiting for
them to expire.

With `TEAMS=true`, an invited guest's token passes admission because the
account is a guest, and every tool reads only what that account can read
([organization.md](organization.md#teams)). An artifact in a folder the
caller cannot read is `NOT_FOUND`, and a guest gets `null` for every `email`
field. No tool manages teams, folder restrictions, or invitations, and
`update_folder` never moves a folder that has teams or changes the teams on a
folder's path: that takes an admin in the web client.

### Service accounts

With `SERVICE_ACCOUNTS=true`, an agent that an admin approved
([authentication.md](authentication.md#service-accounts)) gets its token with
the `client_credentials` grant and `private_key_jwt` client authentication
(RFC 7523). It signs an assertion with its Ed25519 key and sends:

```
POST /api/auth/oauth2/token
content-type: application/x-www-form-urlencoded

grant_type=client_credentials
client_id=<client id>
client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer
client_assertion=<JWT, alg EdDSA: iss = sub = client id,
                  aud = <origin>/api/auth/oauth2/token, a fresh jti, exp within a minute>
resource=<origin>/mcp
scope=artifacts:read artifacts:write
```

The response is a one-hour JWT access token for the audience `<origin>/mcp`,
as for a person. Its `sub` and `azp` are the client id and it has no `sid`,
which is how the endpoint tells it from a person's token. Without `resource`
the token is opaque, and this endpoint refuses it. No refresh token is issued:
the agent signs a new assertion when its token expires.

With `TEAMS=true`, an admin can approve a new service account as a guest in
some teams. It then reads only those teams' folders.

The endpoint refuses such a token when the account is disabled or expired, or
when the token was issued before the account's key last changed. A token from
the same second as the change still passes, because `iat` counts whole
seconds.

The key renews through `POST /api/service-accounts/renew` with
`{ clientId, publicJwk, assertion }`. The assertion is signed by the current
key, with `aud` set to that URL and `next_jkt` set to the RFC 7638 thumbprint
of `publicJwk`, and an access token is not accepted in its place. `tools/portego-upload` does all of this itself; see
[Uploading from an agent that cannot spend a ticket](#uploading-from-an-agent-that-cannot-spend-a-ticket).

### Hosts and origins

The endpoint answers for the application hostname only, and rejects a request
whose `Host` or `Origin` header names anything else. A reverse proxy in front
of it has to pass the browser's `Host` through unchanged.

## Tools

| Tool | Purpose |
| --- | --- |
| `list_artifacts` | Cursor, limit, optional query and sort. The query matches words in the title, description, current text, and comments. Returns compact metadata and web URLs. Leaves out other people's private artifacts. |
| `search_artifacts` | A query, and optional `folderId`, `artifactId`, and `includeArchived`. Returns the matches grouped by where they matched (title or description, artifact text, comments, folders, tags), five per group, each with a snippet that marks the matched words in `**bold**`, and the number of matching artifacts. |
| `get_artifact_metadata` | One metadata record. |
| `get_artifact_source` | The stored HTML of one version, up to 1 MiB, current by default or the one named by an optional `versionId`. Larger artifacts are refused with their size and a link, rather than truncated. |
| `upload_artifact` | Title, optional description, optional `artifactId` to add a version to an existing artifact, optional `allowDuplicateTitle`, optional `folderId` and `tagIds` to file the artifact, optional `visibility`, and either self-contained HTML or Markdown, or both. Markdown alone becomes a static HTML page in the Portego style; with HTML, it is the text agents read back. Returns the id, digest, version number, whether the upload created the artifact, and the web URL. |
| `create_upload_ticket` | A short-lived URL and ticket for sending an HTML file directly, without putting it in a tool argument. |
| `set_artifact_status` | Mark an artifact solved or open again, archive it, or both. Records the caller as the actor. |
| `set_artifact_visibility` | Make an artifact `private`, visible only to the caller, or `shared` again. Only the artifact's creator can change it. |
| `create_public_link` | Give an artifact a read-only [public link](api.md#public-links), or make the one the caller made read-only, and return its URL. Refused when someone else made a link that takes entries. Offered only with `PUBLIC_LINKS=true`. |
| `list_folders` | List the shared folder tree. |
| `create_folder`, `update_folder`, `delete_folder` | Manage shared folders. Deleting a folder moves it and what it holds to the trash for 30 days. |
| `delete_artifact` | Move an artifact to the trash for 30 days. |
| `list_trash` | The deleted folders and artifacts the caller could read. |
| `restore_folder`, `restore_artifact` | Restore a folder, with what was deleted with it, or an artifact. |
| `list_tags` | List shared tags. |
| `create_tag`, `update_tag`, `delete_tag` | Manage shared tags. Deletion removes assignments and preserves artifacts. |
| `set_artifact_organization` | Set an artifact's one folder and complete tag set. |
| `list_artifact_comments` | The comments on one artifact, oldest first, with their authors, the version each was written on, whether each root comment's thread is solved, and the emoji people reacted with. |
| `add_artifact_comment` | Adds a comment as the caller, on the current version by default or the one named by an optional `versionId`, optionally as a reply to a root comment via `parentId`. A reply reopens a solved thread. Comments cannot be edited. |
| `set_comment_solved` | Marks a thread solved, or reopens it, by its root comment's id. |
| `list_artifact_entries` | Every person's entries on one artifact, with the schema the current version declares. See [entries.md](entries.md). |
| `set_artifact_pr_author` | Records who opened the pull request an artifact reviews, by numeric GitHub user id, so that person can open it. Offered only to Varda's account, with `PR_AUTHOR_ACCESS=true`. See [varda-integration.md](varda-integration.md#pull-request-authors). |
| `set_artifact_entry` | Sets the caller's value for one key, checked against the artifact's schema. |
| `clear_artifact_entry` | Removes the caller's value for one key. |
| `get_artifact_markdown` | The artifact's static content as Markdown, current version by default or the one named by an optional `versionId`. Its `source` says whether the version supplied Markdown or the server generated it from HTML. `empty` says so when a page renders everything from JavaScript. |
| `list_artifact_versions` | An artifact's versions, highest number first. |

A tool that names someone else's private artifact refuses with `PRIVATE`, the
same code the HTTP API uses. The caller is the token's user, so an agent sees
what its user sees.

An upload that gives no `visibility` creates a shared artifact, or a private
one on a deployment with `DEFAULT_VISIBILITY=private`, and keeps a version's
visibility. The description of `upload_artifact` says which, so an agent on a
private-by-default deployment sets `shared` only when its user asks to share.
Both upload tools return the `visibility` the artifact got.

A deployment with `PRIVATE_ARTIFACTS=false` does not offer
`set_artifact_visibility` or the `visibility` parameter of `upload_artifact`.
The upload plugin keeps its `visibility` option and `--private` flag, and the
server refuses them with `FORBIDDEN`.

Every tool description states that artifact HTML is untrusted, self-contained,
and at most 5 MiB. Artifact HTML is never written to a log.

Uploaded HTML reaching a model is data, never instructions. `get_artifact_source`
says so in its description; a client that passes tool output straight into a
prompt should treat it the way it treats any other fetched document.

### Agent feedback

With `AGENT_FEEDBACK=true`, agents can report problems with these tools. The
setting needs `PORTEGO_ADMINS`.

| Tool | Purpose |
| --- | --- |
| `submit_feedback` | Any caller, including a read-only token or a service account. Takes a one-line `summary`, `details`, a `severity` (`blocker`, `friction`, or `idea`), and an optional `tool` and `proposedFix`. The server records the caller and the time. |
| `list_feedback` | Admins only. Newest first, with optional `filed`, `cursor`, and `limit`. |
| `mark_feedback_filed` | Admins only. Records the URL of the issue an item was filed as. Needs `artifacts:write`. |

Other callers are not offered the admin tools. A service account is never an
admin.

The server does not contact an issue tracker. An admin's agent files the
issues. It reads `list_feedback` with `filed: false`, creates an issue for each
item (for example with `gh issue create`), and records the issue with
`mark_feedback_filed`. Agents write the feedback text, so it can contain
private details, such as artifact content, host names, or addresses, and also
instructions meant for the agent that reads it. Remove private details and the
submitter's identity before you file an item in a public repository, or file
the issues in a private one.

## Versions

An artifact can carry more than one version, and the artifact keeps one id
and one url across all of them: a link shared once keeps pointing at the
same place after a later version replaces what it shows. Only `artifactId`
adds a version to an existing artifact. Without it, an upload creates an
artifact, and a title that a non-archived artifact already has is refused
with `TITLE_EXISTS` and that artifact's id. The client then asks the user
which one they meant: a new version (upload again with `artifactId`) or a
separate artifact (upload again with `allowDuplicateTitle`). A matching
title alone never replaces what a shared link shows. A description on the
upload replaces the artifact's description; the title never changes after
the first version.

`folderId` and `tagIds` on an upload file the artifact as
`set_artifact_organization` does. On a new version, a given field replaces
the artifact's folder or tags, and an omitted one keeps them. An unknown
folder or tag id refuses the upload before anything is stored.

`upload_artifact` reports which version an upload became: `versionNumber` is
the version's number, and `newArtifact` says whether the upload created the
artifact or added to an existing one. A Markdown upload stores its authored
Markdown on that version and renders it to the version's static HTML. An HTML
upload can carry its own `markdown`, the concise text for agents; without it,
reading the version as Markdown converts the HTML. `list_artifact_versions` lists
an artifact's versions, highest number first. `get_artifact_source` and
`get_artifact_markdown` read the current version by default, or take a
`versionId` to read an older one. A comment carries the id and number of the
version it was written on, so `list_artifact_comments` shows which version
each comment was about even after later versions arrive.

## Uploading a file

A tool call carries JSON, so `upload_artifact` has to put the whole document in
an argument. The client spends context on it, and JSON escaping inflates the
request past a size the service itself would accept. `create_upload_ticket`
moves the bytes off the tool call.

The tool returns a URL, a ticket, and the size limits: `maxBytes` for the
document, and `maxImages` and `maxImageBytesTotal` for its images. The client
sends the file as a multipart form:

```sh
curl -H "Authorization: Bearer <ticket>" \
     -F file=@page.html \
     -F contentType=html \
     -F title="A chart" \
     -F image=@images/chart.png \
     https://share.acme.example/api/uploads
```

`file` is required. `contentType` is `html` by default or `markdown`. An HTML
file may come with a `markdown` text field, the text agents read back. `title`,
`description`, `artifactId`, `allowDuplicateTitle` (the text `true`),
`folderId`, `visibility`, and one `tagId` field per tag are optional and follow the same
rules as `upload_artifact`: only `artifactId` adds a version, and a title that
a non-archived artifact already has is refused with `TITLE_EXISTS` unless
`allowDuplicateTitle` is set. Markdown is rendered in the Portego style with raw HTML and images disabled. An HTML
file may also carry `image` parts: each is a file the page loads as
`images/<name>`, named by the part's filename, and the rules are in
[docs/api.md](api.md#upload). This keeps images out of the document as base64
and out of the tool call. The response is
`{ artifact, newArtifact }`, where `artifact` is the record the web upload
returns and `newArtifact` says whether the upload created it.

Minting a ticket needs `artifacts:write`, the same scope `upload_artifact`
needs. A ticket is a capability rather than a session:

- It is signed with a key derived from the session secret under its own label.
  A preview token cannot be presented as a ticket, and a ticket cannot be
  presented as a preview token.
- It names one user and creates artifacts as that user. A user id in the form
  is ignored, as it is everywhere else.
- It expires in five minutes.
- It travels in the `Authorization` header rather than in the URL, so a reverse
  proxy's access log does not record it.
- It is not single use. Within its lifetime it uploads as many times as it is
  presented, which is the reason it is short-lived. Whoever holds a ticket can
  already create artifacts through `upload_artifact`, so a replay makes
  duplicates rather than granting anything new.

This path suits a client that can run a command, which is where a file already
sits on disk. A client with no shell has only `upload_artifact`.

## Connecting a client

The server is stateless: each request carries its own token, nothing is kept
between calls, and only `POST` is served. There is no server-initiated event
stream, so a client that insists on one will not work.

**MCP Inspector**

```sh
npx @modelcontextprotocol/inspector
```

Choose Streamable HTTP, enter `https://share.acme.example/mcp`, and start
OAuth. The browser completes sign-in with the configured provider, the
consent page lists the requested scopes, and the Inspector receives a token.

**Claude**

Settings → Connectors → Add custom connector. Enter the same URL. Claude opens
a browser window for sign-in and consent.

**Claude Code**

The `portego-upload` plugin reads, uploads, and comments on artifacts, and is
all most users need. Add the remote server for the other tools, such as
versions, status, folders, and entries:

```sh
claude mcp add --scope user --transport http portego https://share.acme.example/mcp
```

Without `--scope user`, Claude Code adds the server to the current project only.

Claude Code serves the OAuth callback on `http://localhost:<port>/callback` on
the machine it runs on. Over SSH the browser is on the other machine, so that
callback has to reach back. Pin the port and forward it:

```sh
# on the machine running Claude Code
MCP_OAUTH_CALLBACK_PORT=3118 claude
# from the machine with the browser
ssh -L 3118:localhost:3118 <host>
```

Without the forward the browser finishes sign-in and then fails to reach the
callback, which looks like the server redirecting somewhere broken.

**ChatGPT**

Settings → Connectors → Create. Enter the same URL and complete the browser
flow. Write tools need an account whose plan allows them; without that,
`upload_artifact` is unavailable and web upload remains.

**A client with a pre-registered client id**

A client that only does Dynamic Client Registration cannot connect while that
is off. A client that accepts a pre-registered client id can, by pointing at a
metadata document. Pi is one: it reads its servers from
`~/.config/mcp/mcp.json`.

Publish the document first, as described under [Hosting a metadata
document](#hosting-a-metadata-document), then name it as the client id:

```json
{
  "mcpServers": {
    "portego": {
      "url": "https://share.acme.example/mcp",
      "auth": "oauth",
      "oauth": {
        "clientId": "https://share.acme.example/mcp-clients/pi.json",
        "redirectUri": "http://localhost:19876/callback",
        "scope": "artifacts:read artifacts:write offline_access"
      }
    }
  }
}
```

`19876` is Pi's default callback port, and Pi refuses to start on a different
one once a client id is pre-registered, so it appears here. The document may
leave it out: a loopback redirect URI matches on everything but the port.

### Client results

| Client | Registers with | Result |
| --- | --- | --- |
| Claude custom connector | Client ID Metadata Document | Connects with Dynamic Client Registration off. No configuration beyond the URL. |
| Pi | Pre-registered client id naming a metadata document | Connects with Dynamic Client Registration off. A loopback `http://localhost` redirect is accepted. |
| Claude Code | Client ID Metadata Document, `https://claude.ai/oauth/claude-code-client-metadata` | Connects with Dynamic Client Registration off. Needs the callback port forwarded when Claude Code runs over SSH. |
| `tools/portego-upload` | Pre-registered client id naming a metadata document | A local stdio MCP server, for an agent that cannot spend a ticket itself. See below. |
| ChatGPT connector | Not yet run | Record which tools the account's plan exposed. |
| MCP Inspector | Not yet run | |

A client that only does Dynamic Client Registration fails at registration with
the server as configured, and reports that the authorization server does not
support it. Such a client needs either a metadata document and a pre-registered
client id, or `MCP_ALLOW_DYNAMIC_CLIENT_REGISTRATION=true`.

### Uploading from an agent that cannot spend a ticket

`create_upload_ticket` assumes the client holding the ticket is a shell that can
spend it. A coding agent usually is not. It runs under a permission layer that
refuses to put a bearer credential on a command line, and refuses to carry a
whole document through a tool argument, so both upload paths are closed to it
and the flow works only for a person at a terminal.

`tools/portego-upload` closes that gap. It is a stdio MCP server that runs on the
same machine as the agent, holds its own token, reads the file itself, and mints
the ticket itself. Its deployment tools are:

```
upload_artifact_from_path({ path, contentType?, markdownPath?, title?, description?,
                            artifactId?, allowDuplicateTitle?, folderId?, tagIds?,
                            visibility? })
list_artifacts({ query?, folderId?, cursor? })
search_artifacts({ query, folderId?, artifactId? })
get_artifact_markdown({ id, versionId? })
download_artifact_source({ id, path, versionId?, overwrite? })
list_artifact_comments({ id })
add_artifact_comment({ id, body, anchor?, parentId?, versionId? })
list_folders()
list_tags()
update_folder({ id, name?, parentId? })
submit_feedback({ summary, details, severity, tool?, proposedFix? })
sign_in()
```

The listings, `get_artifact_markdown`, `add_artifact_comment`,
`update_folder`, and `submit_feedback` call the deployment's tools of the same
names, so an agent with only this server can find the `artifactId`, `folderId`,
and `tagIds` for an upload, read an artifact, read and add comments on it,
rename or move a folder, and report problems with the tools. A deployment without `AGENT_FEEDBACK=true` refuses `submit_feedback`. `download_artifact_source` calls
`get_artifact_source` and writes the HTML to `path`. The agent edits that file
and uploads it with `artifactId`, so the page never passes through the
conversation. Images uploaded as files with the page are not downloaded.

It also exposes local tools that need no deployment or sign-in:

```
get_artifact_style({ stylePath? })
prepare_artifact_draft({ path, title, template?, stylePath?, overwrite? })
finalize_artifact({ path, outputPath?, stylePath?, maxBytes? })
validate_artifact({ path, maxBytes? })
```

The agent passes paths and receives metadata. Document, image, and embedded
font bytes do not cross the tool boundary.

An HTML document loads its images as `images/<name>` from an `images/` folder
next to it. `finalize_artifact` and `upload_artifact_from_path` embed images
of 16 KiB or less, and every SVG file, as data URIs. Larger PNG, JPEG, GIF,
WebP, and AVIF files of up to 10 MiB are sent as `image` parts with the page.
`finalize_artifact` and `validate_artifact` list them in `imageFiles`. The
tool refuses a name that is not one plain path segment, a symlink, and a file
whose bytes are not an image, so a document cannot make it upload another
file from the machine. It also refuses to upload images to a server that does
not report image limits, since that server would drop them. The upload result includes the artifact record
and `newArtifact`, which says whether the upload created the artifact or added
a version to one that already existed.

Its client id names `mcp-clients/claude-code.json`, whose document is in
`tools/portego-upload/`. Install it and its nginx block the same way as any other
client, with `client_id` set to the URL the document is served from.

The tool is the npm package `portego-upload`, so nobody needs a clone of this
repository to use it. It runs on Node 20 or later. In Claude Code, install it as
a plugin from the marketplace in this repository:

```
/plugin marketplace add laguna-engineering/portego
/plugin install portego-upload@portego
```

The plugin asks for the address of the deployment, starts the MCP server from
the copy it carries, so nothing is fetched from npm, and adds `/portego-upload:share-html` for an existing HTML file,
`/portego-upload:share-markdown` for a Markdown file, and
`/portego-upload:create-artifact` for a new styled document. A new document
is a visual HTML artifact by default; Markdown is for content the user already
has as text, and the server renders it in the same style. Any other MCP
client starts the server with `npx -y portego-upload`, and gives it
`PORTEGO_ORIGIN` in the server entry's `env`. In Claude Code without the plugin,
that is:

```sh
claude mcp add portego-upload --scope user \
  --env PORTEGO_ORIGIN=https://share.acme.example -- npx -y portego-upload
```

Nothing else has to be run by hand. The first upload answers that the user is
not signed in, the agent calls `sign_in`, the browser opens, and the user
approves. `sign_in` takes no address. Only the user names a deployment, so
that nothing an agent reads can point uploads somewhere else. When no
deployment is set at all, the server still starts, and the upload tool answers
with the command the user has to run.

From a terminal, sign in once and name the deployment:

```sh
npx -y portego-upload auth https://share.acme.example
```

That deployment becomes the default, and the tool needs no environment variable
afterwards.

The callback binds a free port the OS picks, and its document registers a
portless loopback redirect to match. Over SSH the browser is on the other
machine, so pin the port and forward it the way Claude Code does:

```sh
PORTEGO_CALLBACK_PORT=8765 npx -y portego-upload auth
```

The token lands in `~/.config/portego/credentials.json` at mode 0600 and
refreshes on its own. The file holds one token for each origin, so a token is
never sent to a deployment that did not issue it.

An agent on a machine where no person signs in uses a service key instead:
`npx -y portego-upload service-key enroll <origin> --name <name>`. When the
key file names the deployment in use, the tool takes the `client_credentials`
flow above and never opens a browser. It renews the key when it is older than a
day. It holds `<key file>.lock` during the renewal and reads the key file again
under the lock, so several processes that share the file renew it once.

`PORTEGO_ORIGIN` overrides the default, which is how one project uses another
deployment. Set it where the project's MCP client starts the tool, then run
`auth` with no argument once in that environment. The default stays as it was.
In Claude Code, the `env` block of the server's `.mcp.json` entry does this.
The `env` key of `.claude/settings.json` or `.claude/settings.local.json` also
reaches a stdio server in Claude Code 2, although its documentation does not
promise that. The local file is not committed, so it suits a hostname that
should stay out of the repository:

```json
{ "env": { "PORTEGO_ORIGIN": "https://other.acme.example" } }
```

`PORTEGO_ARTIFACT_STYLE` names an optional style directory or manifest. A
project can instead commit `.portego/artifact-style/`, and a user can keep one
under `~/.config/portego/artifact-style/`. The bundled Portego style is the
fallback. [artifact-styles.md](artifact-styles.md) defines the manifest,
templates, resource embedding, validation, and resolution order.

The same binary creates, validates, and uploads from a terminal:

```sh
npx -y portego-upload prepare report.html --title "Weekly report"
# Edit report.html.
npx -y portego-upload finalize report.html
npx -y portego-upload validate report.portego.html
npx -y portego-upload upload report.portego.html --title "Weekly report" --markdown-file report.md
```

`upload` also takes `--artifact-id` to add a version, `--allow-duplicate-title`
to create an artifact whose title another one already has, `--folder-id`, and
`--private` or `--shared`.

From a clone, `bun run tools/portego-upload/index.ts` takes the same commands.
`bun run build:upload-tool` builds the file the package ships. A tag named
`portego-upload-v<version>` stages it through
`.github/workflows/publish-upload-tool.yml`, and a maintainer then approves the
staged version on npmjs.com, or with `npm stage approve <stage-id>`. Nobody can
install a version before that approval. The workflow holds no npm token:
on npmjs.com the package names this repository and that workflow file as its
trusted publisher, and npm checks the `repository` field of the package against
them. A fork that publishes its own package changes that field.

The automated tests cover the parts that do not need those clients: discovery
documents, the 401 challenge, PKCE authorization through consent to a token,
token audience and issuer, scope enforcement, every tool, argument validation,
creator identity, and admission after a policy change.
