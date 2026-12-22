# Isolating uploaded HTML

An artifact is untrusted code. It arrives from a person, it runs its own
JavaScript, and the point of this service is that it renders. The design keeps
that from mattering.

## Two hostnames

| Host | Serves |
| --- | --- |
| `share.acme.example` | The application, the API, authentication, and MCP |
| `content.share.acme.example` | Artifact previews, and nothing else |

One process answers both. A request is checked against the hostname it asked
for: the content host serves `/preview/...` and answers 404 for everything
else, and the application host answers 404 for `/preview/...`. Uploaded HTML
therefore never renders on the origin that holds the session.

Session cookies carry no `Domain` attribute, so they are host-only and the
browser never sends them to the content host. The preview route reads no
cookie in any case.

In development the two origins are `http://localhost:5173` and
`http://127.0.0.1:5173`. The browser treats those as different hosts with
separate cookie jars, which reproduces the production separation without a
second DNS name. The Vite proxy passes the browser's `Host` header through for
`/preview`, and a production reverse proxy has to do the same.

## Preview URLs

The application mints a preview URL for a signed-in user who can already see
the artifact. The token in it:

- is signed with a key derived from `SESSION_SECRET`, not with the session key
  itself,
- names one artifact and one of its versions, and both ids are part of what
  is signed,
- expires five minutes after it is issued,
- carries no session and grants nothing else. The API accepts session cookies
  only, so a preview token cannot be presented to it.

An invalid, expired, forged, or swapped token gets the same refusal, which says
nothing about whether the artifact exists.

The URL ends in a slash, `/preview/<token>/`, so a relative `images/<name>` in
the document resolves to `/preview/<token>/images/<name>`. Each image request
carries the same token and is checked the same way. It can only name an image
of the version the token was issued for.

## Preview response

```
Content-Type: text/html; charset=utf-8
Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:;
  style-src 'unsafe-inline';
  img-src data: blob: https://content.share.acme.example/preview/<token>/images/;
  font-src data:; media-src data: blob:;
  connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none';
  form-action 'none'; base-uri 'none'; object-src 'none';
  frame-ancestors https://share.acme.example; sandbox allow-scripts
Permissions-Policy: accelerometer=(), camera=(), geolocation=(), microphone=(), …
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Cross-Origin-Resource-Policy: same-site
Cache-Control: private, no-store
```

`sandbox allow-scripts` without `allow-same-origin` is what makes the rest
meaningful: the document lands in an opaque origin with no cookies, no storage,
and no access to the page framing it. The browser also applies the `sandbox`
attribute on the iframe, so both the framing page and the response ask for the
same restriction.

Artifacts are self-contained, so every resource they need is inline or a
`data:`/`blob:` URL. The one exception is the version's own images: `img-src`
names the `images/` path under this preview's token, so the document can load
those images and nothing else from the network. `connect-src 'none'` still
applies, so a script cannot `fetch` them or anything else. `unsafe-eval` is allowed
because bundlers emit code that needs it; inside an opaque origin with no
network it gives a document nothing it did not already have over its own bytes.

The document is served as uploaded, plus one inline script at the end of its
head: the comment bridge described below. Nothing else rewrites or sanitizes
it. The headers are what make it harmless.

## Preview images

```
Content-Type: image/png
Content-Security-Policy: default-src 'none'; sandbox
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Cross-Origin-Resource-Policy: cross-origin
Cache-Control: private, no-store
```

- The server detects the type from the image's first bytes when it is
  uploaded, and accepts only PNG, JPEG, GIF, WebP, and AVIF. The declared MIME
  type and the file name are ignored, and a name whose extension does not match
  the bytes is refused. SVG is refused because it is a document that can run
  script. The upload tool embeds SVG files as data URIs, where an `<img>`
  renders them without running anything.
- `nosniff`, the empty policy, and `sandbox` keep a file that is more than an
  image from running if someone opens its URL directly.
- `Cross-Origin-Resource-Policy` is `cross-origin` because the preview document
  has an opaque origin, which is not same-site with anything. Firefox blocks a
  `same-site` image for it. The token in the URL is what grants access.
- An image name is one path segment of letters, digits, `.`, `-`, and `_`. It
  selects a row in the database and never becomes a path on disk.

## The comment bridge

A comment can point at a passage of the rendered artifact. The page framing
the preview cannot read a selection made inside an opaque origin, so the
server adds `src/server/preview/bridge.ts` to every preview. It reports the
selected text (the quote and a few characters on each side), where that
selection sits in the frame so the page can put a control beside it, and
paints highlights for existing comments, over `postMessage` and nothing else.

The document is still untrusted, and it can remove, replace, or imitate the
bridge. That grants it nothing:

- The application accepts messages only from the frame's own window, checks
  the shape of each one, and cuts every string to a fixed length
  (`src/web/preview-bridge.ts`). A message is a suggestion for a passage, never
  an action: a comment exists only when the person writes and posts it.
- What the application sends the frame is a mode flag, the quotes of comments
  the reader can already see, comment ids, and the artifact's entries with
  their authors' names and opaque ids. No token, session, or email crosses.
- Links are passed up the same way. A link click inside the frame would load
  the other site into the frame, and most sites refuse to be framed, so the
  bridge cancels the click and sends the URL. The page accepts only an absolute
  `http:` or `https:` URL, opens it only while the reader's click is still
  active, and opens it with `noopener,noreferrer`. The new tab gets no handle
  on the page and no referrer, and the frame never gets a window of its own.
- A link to the application itself, such as another artifact or another
  version of this one, opens in the reader's own tab, unless they asked for a
  new one with a modifier key or the middle button. The page decides this,
  not the frame: it checks that the URL is on its own origin and leads to a
  page to read (the gallery, an artifact or its public link, a profile, the
  trash), and moves only while the reader's click is still active. The
  sign-in, consent, and approval pages act on a query the link's author wrote,
  so a link to one still opens in a new tab.
- A link to a part of the document, such as `#item-42`, stays in the frame.
  The bridge reports the frame's new fragment, and the page puts it on its own
  address, so a copied address opens the artifact at that part. The page
  accepts only an empty string or one that starts with `#`, at most 256
  characters, and changes only the fragment of its address. The page passes
  its fragment to the frame when it loads the preview.
- A document can ask to set or clear the reader's entries
  ([entries.md](entries.md)). The application makes the write only while the
  reader's click is still active, and a browser that cannot report that gets
  no writes, so a document cannot record anything as whoever opens it without
  a click. The
  reader sees what was saved and can remove it in the comments panel. The
  document receives every entry with its author's name and an opaque id, never
  an email.
- A version uploaded as Markdown gets a copy button on each code block. The
  frame has no clipboard (`clipboard-write=()`), so the bridge sends the
  block's text and the page writes it, only while the reader's click is still
  active. The page honors this only for a version the server recorded as a
  Markdown upload: Portego wrote all of that page's HTML and escaped the
  author's, so no script but the bridge runs there. On such a page the bridge
  also stops links that would load another document from the content host
  into the frame, so the frame keeps the document the server described. Any
  other document could
  imitate the button and fill the reader's clipboard on their next click, so
  its copy requests are ignored. A text longer than 200,000 characters is
  refused whole, never cut.
- The bridge does not change what the document can reach. The headers above
  still apply to it, and the frame still has no origin, storage, or network.

## What each restriction stops

| Attempt | What stops it |
| --- | --- |
| Read the framing page's DOM | Opaque origin from `sandbox` without `allow-same-origin` |
| Read cookies or storage | Opaque origin, and a host-only cookie the browser never sends here |
| Call the application API | `connect-src 'none'`, no cookie, and a different origin |
| Submit a form | `form-action 'none'` and no `allow-forms` |
| Open a window | No `allow-popups` |
| Navigate the top page | No `allow-top-navigation` |
| Navigate its own frame to another site | `frame-src` on the application page names only the content origin |
| Get a tab opened without a click | The page opens a link only during the reader's click |
| Record entries as the reader without a click | The page writes an entry only during the reader's click |
| Register a service worker | `worker-src 'none'`, and an opaque origin cannot register one |
| Load a remote script, image, or font | `default-src 'none'` with only inline and `data:`/`blob:` allowed |
| Frame another page | `frame-src 'none'` and `child-src 'none'` |
| Rewrite relative URLs | `base-uri 'none'` |
| Use a preview link for another artifact | The artifact id is signed into the token |
| Reuse an old link | Five-minute expiry |

`src/server/preview/fixtures/hostile.ts` holds a document for each attempt.
The route tests assert that each one is served with the headers above and is
returned as uploaded, with only the bridge added. The browser tests in #10 drive the same documents in a real
browser, which is where the enforcement itself is observed.

## The artifact page

`/a/<id>` is a page on the application origin holding the masthead and one
frame under it. The frame is `ArtifactPreview`, so the artifact reaches the
browser the same way a preview does: a short-lived signed URL on the content
host, `sandbox allow-scripts` on both the attribute and the response.

The masthead sits outside the frame and the frame cannot reach it. An artifact
can still draw a masthead of its own inside the frame and invite a click on it,
so the real one keeps its border and the page background around it.

The gallery reaches this page through a plain card link with no `target`. A
left click stays in the tab and the application routes it. A modified click is the
reader's own, and `rel="noopener noreferrer"` covers the tab the browser opens
for it.

The artifact is framed here rather than opened directly at its preview URL,
and the reason is narrow. A sandboxed document that is itself the top-level
page can navigate its own tab to any URL. `allow-top-navigation` stops a
sandboxed document from navigating a top-level context it is not, and a
top-level document navigating itself is outside what the flag covers. No CSP
directive fills the gap either; `navigate-to` was removed from the
specification. So a tab pointed straight at a preview URL can be turned into
any page by the artifact in it, seconds after the user clicked a link in a
trusted application.

Framing the artifact inside a page on the application origin keeps the
restriction: the document is no longer the top-level context, and the tab stays
where the user put it. The browser tests in `e2e/sandbox.test.ts` run the
hostile documents through this route as well as through the preview URL.

A framed document can still navigate its own frame; the sandbox allows that.
A navigation to another site would carry whatever the document knows in the
URL. Every page the application serves therefore sends
`Content-Security-Policy: frame-src <content origin>`, and the browser applies
the framing page's `frame-src` to each navigation of the frame. The document
can load another preview and nothing else. The Vite dev server sends the same
header. That other preview then runs in this artifact's frame: it receives
this artifact's entries and can ask to write them after a click. It has no
way to send them anywhere else, and any admitted person could put the same
code in a version of this artifact.

The wrapper page carries the masthead and nothing else of the application. The
reader's own email is on it, and the opaque origin the frame runs in is what
keeps the frame from reading it. `frame-ancestors` already names the application
origin, which is where the wrapper is served.

The server also sets Open Graph and Twitter card tags on `/a/<id>`, so a link
to the page unfurls in chat apps. An unfurler sends no cookie. An anonymous
request gets the artifact's title and the Portego logo, and none of
its content. A signed-in request also gets a description: the artifact's own
description, or the opening of its Markdown text. An archived or unknown id
gets the generic Portego tags.

Anyone who holds a link to an artifact can therefore read its title, and can
tell whether the id exists. Artifact ids are UUIDv7 with 74 random bits, so a
title is visible only to someone who was given the link.

## Public links

With `PUBLIC_LINKS=true`, an artifact's creator can give it a public link,
`/s/<token>`, with a token of 192 random bits. The link is a capability: anyone
who has it can read the artifact's current version, its entries with author
names, and the title, description, and creator's name. They can add entries
under a name they give. They get no id, no email, no comments, and no other
version.

- Any member who can see a shared artifact can make, read, or revoke its link.
  The creator is notified when someone else does. Listings and search never
  carry the link, only that one exists. With `TEAMS=true`, a guest cannot make
  or revoke one, and a folder's first team revokes the links under it.
- A read-only link takes no entries. The server refuses them, also from a guest
  token issued before the link became read-only. No request makes the link
  writable again, so its URL can be posted in public. Only the
  person who made a link can make it read-only. Entries guests added before stay, and later versions and entries
  show through the link.
- An agent with the `artifacts:write` scope can make a read-only link with
  `create_public_link`. No tool makes a link that takes entries.
- The page served for `/s/*` sends `Referrer-Policy: no-referrer`, so a link
  followed from it does not carry the token to another site.
- The page for a working link carries the artifact's title and description in
  its social tags, so the link unfurls in chat apps. A revoked link gets the
  generic tags, but a chat app may keep a preview it already made.
- A preview issued through a link names the link, and the content host looks
  the link up again on every request. Revoking the link, making the artifact
  private, archiving it, or turning `PUBLIC_LINKS` off stops it at once rather
  than after the preview expires.
- A guest's name is signed into a guest token with a key derived from the
  session secret, so a guest cannot write as someone else. The token does not
  expire. It works only while the link does.
- The name is whatever the guest typed, and nothing checks it. The entries
  panel shows it with "(guest)", and an artifact's page receives it as
  "<name> (guest)", so a guest cannot pass for a member there.

## Service account keys

With `SERVICE_ACCOUNTS=true`, an agent signs in with an Ed25519 key pair
([authentication.md](authentication.md#service-accounts)).

- The private key never crosses the network. Enrollment and renewal send the
  public key, and every other request carries a short-lived JWT signed by the
  private key. Portego stores public keys only.
- A stolen key works until the real agent next renews, which is at most 24
  hours while the agent runs. The renewal replaces the key on the server, and
  the copy is refused from then on. If the thief renews first, the real agent
  is refused instead and reports that its key was replaced. That is the signal
  for an admin to disable the account and enroll the agent again.
- A stolen access token works for at most an hour. It stops at the next
  renewal, because the endpoint refuses a service account's token issued
  before its key last changed, and at once when an admin disables the account.
  It cannot renew the key: renewal accepts only an assertion signed by the
  key.
- A token assertion is single use. Better Auth records the `jti` of each
  assertion the token endpoint accepts in its `oauthClientAssertion` table, so
  a restart does not reopen a replay window. That table is never pruned and
  grows by one row per token request, about 24 a day for each running agent.
- A renewal assertion names the RFC 7638 thumbprint of the new key in
  `next_jkt`, and the server refuses any other key. Someone who captures the
  request can at most send it first, which installs the key the agent chose.
  Once the key changes, the assertion fails on its signature, so renewal needs
  no `jti` record.
- The enrollment endpoint takes no authentication. An enrollment expires after
  15 minutes, at most 10 can wait at once, and a poll returns the client id
  only when it is signed by the enrolled key. Someone who only sees the
  approval URL learns nothing they can use.
- An approval link sent by someone else is the remaining risk: an attacker can
  enroll a key and ask an admin to approve it. The approval page shows the
  code the enrolling terminal printed, and the admin has to compare the two.

## Teams

With `TEAMS=true`, folders can be restricted to teams and admins can invite
guests from any domain ([organization.md](organization.md#teams)).

- One rule decides who reads an artifact: its visibility and its folder's
  path. The service computes the folders an account can read from the
  database for each call and applies it to every read: the artifact SQL
  filter, folder and tag lists, search, counts, the activity feed, profiles,
  subscriptions, the Varda outbox, and the change stream. Nothing is cached
  between requests, so removing a member from a team takes effect at their
  next request.
- An artifact the account cannot read answers `NOT_FOUND`, the same as an id
  that does not exist, so a guest cannot learn that it exists.
- Admins do not bypass teams. To read a restricted folder, an admin adds
  themselves to its team, which records who did it. An admin who empties the
  trash deletes trashed items in restricted folders too, without reading them.
- An invitation admits one verified address. Admission refuses an
  unverified address and `service.invalid` before it looks at invitations.
  After the first sign-in the guest is admitted by their `guests` row, on
  every session and every MCP request; with `TEAMS` unset nothing admits them.
- A guest sees no email address, and sees another person's profile only when
  that person worked on an artifact the guest can read.
- A guest can upload into their teams' folders. Their pages reach the team
  members who open them, with the limits below that apply to every page.
- A public link works in every folder. A folder's first team revokes the
  links under it, because they were made for a wider audience.
- Who can read a folder changes when its teams, its path, or a team's members
  change. The change stream sends the folder's event before and after such a
  change, and checks each stream when the event is sent, so the old readers
  and the new both hear of it.

## Sign-in through a reverse proxy

With the `proxy` provider, one route, `GET /api/auth/proxy/sign-in`, turns an
identity that the operator's sign-in proxy sends in request headers into a
session. [authentication.md](authentication.md#sign-in-through-a-reverse-proxy)
describes the setup. These rules make the headers safe to read:

- **The secret decides whether the headers count.** The route reads no identity
  header until the request carries `AUTH_PROXY_SECRET` in
  `X-Portego-Proxy-Secret`. The comparison hashes both values first and takes
  the same time whatever they hold. The secret never reaches the browser.
- **The proxy strips what the client sent.** A client can send any header. The
  proxy removes the identity headers and the secret header from the request
  before it adds its own, and adds the secret only on the sign-in route.
- **One value per header.** A header that arrives twice is joined with a comma,
  and a value with a comma or whitespace is refused.
- **The subject is the identity.** An address never finds an account. A proxy
  sign-in with an address that already belongs to an account without that
  subject is refused, so a reassigned address cannot open someone else's
  account.
- **Admission still applies.** The proxy says who the person is; the admission
  policy still decides whether they may use Portego. A service account's
  address is refused.
- **Only the sign-in route reads the headers.** Every other route uses the
  session cookie, and the content host does not serve the route.
- **The return path stays on the app.** The route sends the browser back only
  to a path on the app's own origin.

## Known limitations

- With more than one OAuth provider enabled, a verified address from any of
  them opens the existing account with that address. Every enabled provider is
  therefore trusted to verify addresses for every admitted domain. With
  Microsoft, a single-tenant setting trusts that tenant's admin, who can set any
  address on a user in the tenant.
- With `GITHUB_ACCOUNTS=true`, a connected GitHub account signs in as the
  Portego user, whatever its own address is. Admission checks the Portego
  user's address. A person removed from the company's identity provider can
  therefore still sign in through a GitHub account they connected before.
  Someone who gets hold of a session can also connect an account of their own.
  Turning the setting off keeps the connected accounts, and they still sign in.
  Disconnecting an account does not end the sessions it started.
- With `PR_AUTHOR_ACCESS=true`, Varda's account decides which GitHub accounts
  from outside the allowed domains are admitted. Each one reads only the
  artifacts that name it. Someone who controls Varda's account can admit
  others to any artifact Varda's account can read. These people are guests, so
  the limitation of turning `TEAMS` off, below, applies to them too.
- With the `proxy` provider, anyone who can reach the application directly and
  knows `AUTH_PROXY_SECRET` can sign in as any admitted identity. Keep the
  application reachable only through the proxy, and keep the secret where the
  proxy's configuration is.
- With `TEAMS=true`, folder names are unique among siblings the account
  cannot read too, so naming a folder can reveal that a hidden sibling has
  that name.
- Turning `TEAMS` off keeps an invited guest's existing browser session
  working with a member's access until it expires, because a session is not
  admitted again on each request.
  [organization.md](organization.md#turning-teams-off) shows how to end those
  sessions first.
- Anyone who can reach the server can hold all 10 enrollment slots, 10
  requests every 15 minutes, which blocks real enrollments while it lasts. A
  deployment that sees this can rate-limit
  `POST /api/service-accounts/enrollments` at its reverse proxy.
- A preview URL is a capability. Anyone holding it can read that one artifact
  and its images for five minutes. It should be treated like any other
  short-lived link.
- An image the document adds after the token expires fails to load. Images in
  the page when it loads are not affected.
- Nothing stops a person from copying a preview URL out of the page and opening
  it directly, which gives up the framing described above for those five
  minutes. The application never produces such a link itself.
- A reader's click anywhere in an artifact lets it ask for one `http:` or
  `https:` page in a new tab, as a link on any web page can, or move the
  reader's tab to another page to read in the application.
- A reader's click lets an artifact set or clear that reader's entries on that
  artifact for a few seconds, within the rate limit. The browser reports that
  the page was clicked, not where, so a click on Portego itself counts too,
  including the gallery click that opens the artifact. A stricter rule would
  gain little: an artifact decides what its own controls do, so any click
  inside it can already be turned into a write. The saved notice and the
  entries list are where the reader sees what was recorded.

  In practice an artifact can record a vote as whoever opens it from the
  gallery. This is accepted: everyone who can upload is admitted, and the
  damage is limited to entries on the artifact the hostile page is on, which
  is one its author uploaded or added a version to (any admitted person can
  add a version to any artifact). It cannot read more than it already gets,
  comment, reach other artifacts, or act on the account. Entries are therefore
  not proof of what a reader chose, and nothing that needs that proof, such as
  an approval, should be built on them. A per-artifact consent prompt in
  Portego's own interface would be the step that changes that.
- A document can put what it knows, including the entries, into the URL of
  a link the reader clicks. That needs the click and opens a visible tab.
- An artifact can still consume CPU and memory in the tab that renders it. The
  sandbox limits what it can reach, not what it can spend.
- The protections are browser-enforced. A client that ignores CSP, or an
  outdated browser, does not get them.
- `unsafe-inline` and `unsafe-eval` are deliberate. They are what lets a
  self-contained artifact run at all, and the opaque origin is what makes them
  acceptable.
- Uploaded HTML is never executed on the server.
