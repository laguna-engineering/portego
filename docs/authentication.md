# Authentication and admission

Two separate decisions run on every sign-in.

1. **Authentication.** An identity provider proves who the person is and
   returns a verified email address plus a stable subject.
2. **Admission.** The deployment decides whether that identity may use this
   installation.

Provider code never decides admission, and admission code never learns which
provider signed the user in. A deployment can swap providers without touching
the access rules, and can change the access rules without touching provider
code.

## Configuration

| Variable | Purpose |
| --- | --- |
| `AUTH_PROVIDERS` | Enabled provider ids, comma separated. Known ids: `google`, `microsoft`, `github`, `oidc`, `proxy`. |
| `AUTH_ALLOWED_EMAIL_DOMAINS` | Admit verified addresses in these domains. |
| `AUTH_ALLOW_ALL_AUTHENTICATED` | `true` admits every authenticated identity. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client credentials. |
| `GOOGLE_HOSTED_DOMAIN` | Google Workspace domain, enforced against the `hd` claim. |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | Microsoft Entra ID app credentials. |
| `MICROSOFT_TENANT_ID` | Entra ID tenant GUID, or `organizations` or `common`. See [Microsoft](#microsoft). |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub OAuth app credentials. |
| `GITHUB_ACCOUNTS` | `true` lets people connect GitHub accounts to their profile. Needs `github` in `AUTH_PROVIDERS`. See [Connected GitHub accounts](#connected-github-accounts). |
| `PR_AUTHOR_ACCESS` | `true` lets a pull request's author open its Varda review with their GitHub account, without an invitation. Needs `github` in `AUTH_PROVIDERS`, `TEAMS=true`, and `VARDA_ACCOUNT`. See [varda-integration.md](varda-integration.md#pull-request-authors). |
| `APP_URL` | Public origin. Callback URLs are built from it. |
| `SESSION_SECRET` | Signing key. Required in production. |
| `PORTEGO_ADMINS` | Addresses of the admins, comma separated. Required by `SERVICE_ACCOUNTS`, `TEAMS`, and `AGENT_FEEDBACK`. |
| `SERVICE_ACCOUNTS` | `true` lets agents sign in with a key pair. See [Service accounts](#service-accounts). |
| `TEAMS` | `true` lets admins restrict folders to teams and invite guests. See [Invited guests](#invited-guests). |
| `AGENT_FEEDBACK` | `true` lets agents report problems with the MCP tools, and admins read the reports. See [Agent feedback](mcp.md#agent-feedback). |

Startup fails, with every problem listed at once, when an enabled provider has
no credentials, when a provider id is unknown, or when the admission policy
would admit nobody. Open admission has to be requested explicitly: an empty
`AUTH_ALLOWED_EMAIL_DOMAINS` is a configuration error, not permission to let
everyone in.

A deployment that admits one Google Workspace sets:

```sh
AUTH_PROVIDERS=google
AUTH_ALLOWED_EMAIL_DOMAINS=acme.example
GOOGLE_HOSTED_DOMAIN=acme.example
```

## Admission rules

An identity is admitted when all of these hold:

- the provider returned an email address,
- the provider reported that address as verified,
- the domain of that address is on the allowlist, compared after lowercasing
  and after removing a trailing dot,
- the domain is not `service.invalid`, which only service accounts use. This
  holds under `AUTH_ALLOW_ALL_AUTHENTICATED` too.

Comparison is exact on the whole domain. `evil-acme.example`,
`acme.example.evil`, and `mail.acme.example` are all different domains and
none of them is admitted by `acme.example`. An address with
more than one `@` is refused instead of guessed at.

The policy runs when an account is created and again every time a session is
issued. Removing a domain from the allowlist therefore locks out accounts that
were admitted under the previous configuration.

## Service accounts

`SERVICE_ACCOUNTS=true` lets an agent sign in without a browser. The agent
holds an Ed25519 key pair, and the server stores only the public key. People
still sign in with Google or OpenID Connect only. With the setting unset, the
routes under `/api/service-accounts` do not exist and the MCP endpoint refuses
every token that is not a person's.

Only admins approve and disable service accounts. An admin is a signed-in
person whose verified address is listed in `PORTEGO_ADMINS`. The server does
not start with `SERVICE_ACCOUNTS=true` and no admin.

### Enrollment

1. The agent runs `portego-upload service-key enroll <origin> --name <name>`.
   It generates a key pair, sends the public key, and prints an approval URL
   and an eight-letter code.
2. An admin opens the URL. The page shows the name, the code, and when the
   request was made. The admin checks that the code matches the agent's
   terminal, picks a new account or an existing account to give the key to,
   and approves. With `TEAMS=true`, a new account is a member or a guest in
   the teams the admin picks. Each existing account shows its status, because names are
   not unique and giving the key to an active account locks out the agent
   that uses it.
3. The agent polls with a request signed by the new key, so only the holder of
   the key learns the client id. It then writes the private key to its key
   file.

An enrollment expires after 15 minutes. At most 10 can wait for approval at
once, because the endpoint takes no authentication.

Without teams, a service account sees what a member sees. With `TEAMS=true`,
a guest service account sees only its teams' folders, as
[organization.md](organization.md#teams) describes.

### Renewal and expiry

The agent replaces its key every day. A renewal is signed by the current key
and replaces every other key on the account, so a copy of the key stops
working at the next renewal by the real agent. An account whose key was not
renewed for 7 days expires, and needs a new enrollment approved by an admin.
Disabling an account in the admin page takes effect at the next request,
including for access tokens already issued.

### What a service account is

Each account is a user row whose address is `<client id>@service.invalid`,
unverified, with no linked provider account. `.invalid` is reserved (RFC 2606),
so no provider can prove a person owns such an address, and admission refuses
the domain under every policy. A service account never gets a browser session,
even if its user row is changed: session creation refuses any user that has a
service account row.

Its admission is the service account row, not the email policy: the MCP
endpoint accepts its token while the account is neither disabled nor expired.
This is the one place where admission does not go through
`src/server/auth/policy.ts`.

The OAuth client of each account is written by Portego, not by Better Auth's
admin endpoints, because those need a session and cannot replace a key.
`src/server/auth/client-credentials.test.ts` compares the row with one that
Better Auth's own registration endpoint writes, so an upgrade that changes the
row's shape fails there.

## Google

Create an OAuth client of type **Web application** in the Google Cloud console
for the project that owns the Workspace. Set the consent screen to **Internal**
when the deployment serves a single Workspace: Google then refuses accounts
outside it before the browser ever reaches this application.

Authorized redirect URIs:

| Environment | URL |
| --- | --- |
| Local | `http://localhost:5173/api/auth/callback/google` |
| Production | `https://share.acme.example/api/auth/callback/google` |

Local development goes through the Vite dev server, which proxies `/api` to
Hono, so the browser-visible origin is port 5173 and that is what Google must
be told.

`GOOGLE_HOSTED_DOMAIN` is used twice. It travels to Google as the `hd`
authorization hint, which pre-selects the right Workspace account chooser. It
is also checked against the `hd` claim of the verified id token, because the
hint is part of a URL the user can edit and proves nothing on its own. An
identity that fails the claim check is mapped as unverified, and the admission
policy refuses unverified identities.

The stored identity is the provider id plus the provider's stable subject
(`sub` for Google). Email addresses can be reassigned inside a Workspace, so
they are treated as attributes, never as the identity key.

## Microsoft

Register an application in Microsoft Entra ID with a **Web** platform and a
client secret. Authorized redirect URIs:

| Environment | URL |
| --- | --- |
| Local | `http://localhost:5173/api/auth/callback/microsoft` |
| Production | `https://share.acme.example/api/auth/callback/microsoft` |

`MICROSOFT_TENANT_ID` is required. It decides which accounts can sign in and
when their email address counts as verified:

| Value | Who can sign in | Email counts as verified when |
| --- | --- | --- |
| A tenant GUID | Accounts in that tenant | The id token's `tid` claim is that tenant. |
| `organizations` | Work and school accounts of any tenant | The id token carries `xms_edov=true`. |
| `common` | Any Microsoft account | The id token carries `xms_edov=true`. |

Entra ID sends no verified-email claim by default, and a tenant admin can set
any address on a user. With one tenant, that tenant's admin is trusted for its
own users. With `organizations` or `common`, any tenant could claim any
address, so only `xms_edov` counts: it says the tenant admin has verified the
domain of the user's email. Add `xms_edov` as an optional claim of the id
token, under **Token configuration** in the app registration or in the
`optionalClaims.idToken` list of its manifest. Without it every multi-tenant
sign-in is refused. A domain name such as `acme.onmicrosoft.com` and
`consumers` are refused at startup.

Sign-in asks for the `openid`, `profile`, and `email` scopes only. A user with
no email address in Entra ID gets no `email` claim, and admission refuses an
identity without an address.

Microsoft accounts are stored under the `oid` claim.

## GitHub

Create an OAuth app in the GitHub developer settings. Authorization callback
URL:

| Environment | URL |
| --- | --- |
| Local | `http://localhost:5173/api/auth/callback/github` |
| Production | `https://share.acme.example/api/auth/callback/github` |

Sign-in asks for `read:user` and `user:email`. The email address is the
account's public email, or its primary email when none is public. It counts as
verified when GitHub's email list marks it verified. GitHub accounts are stored
under the numeric user id.

## One person, several providers

When a deployment enables more than one provider, a person who signs in with a
second provider is linked to the existing user with the same email address.
Both addresses must be verified: the existing user's, and the one the new
provider returns. Otherwise the sign-in is refused, and no second user is
created. After linking, the person can sign in with either provider.

## Connected GitHub accounts

With `GITHUB_ACCOUNTS=true`, a signed-in person can connect one or more GitHub
accounts on their profile. The GitHub address can differ from the Portego one.
The stored GitHub id says which Portego user is behind a GitHub user.

The `account.githubLogin` column exists with the setting on or off, so every
deployment runs `bun run migrate` before it starts the version that adds it.

- A connected account is also a way to sign in to that Portego user.
- GitHub must report the account's address as verified.
- One GitHub account belongs to one Portego user. Connecting it to a second
  one is refused.
- `account.accountId` holds GitHub's numeric id, which identifies the account.
  `account.githubLogin` is for display. It is read again on every connection
  and sign-in, and is null when GitHub did not answer.
- `GET /api/me/github-accounts` lists the accounts, and
  `DELETE /api/me/github-accounts/:id` disconnects one. It refuses to remove
  the only account that can sign in.
- Better Auth's `/link-social` is refused for every provider except GitHub, and
  its `/unlink-account` is refused.

## Sessions, cookies, and CSRF

Sessions are cookies: `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` in
production, where Better Auth also adds the `__Secure-` prefix. No `Domain`
attribute is ever set, so the cookie is host-only and is never sent to
`content.share.acme.example`, the isolated host that serves uploaded
artifacts.

The stricter `__Host-` prefix is not used: Better Auth composes cookie names as
`__Secure-<prefix>.<name>` and its own readers expect that shape. The property
`__Host-` guarantees, a cookie that no sibling host can set or receive, is what
the absent `Domain` attribute already provides here.

Mutating requests that carry a cookie must also carry an `Origin` header that
matches `APP_URL`. A cross-site page can make the browser send the cookie, but
it cannot set that header. Requests without a cookie are left alone, so
token-authenticated clients are unaffected.

## OpenID Connect

`oidc` is a generic OpenID Connect provider for a deployment that does not use
Google. Enable it with:

```sh
AUTH_PROVIDERS=oidc
OIDC_ISSUER_URL=https://sso.example.com
OIDC_CLIENT_ID=portego
OIDC_CLIENT_SECRET=…
OIDC_LABEL=Example SSO
```

`OIDC_ISSUER_URL` accepts the issuer or its discovery URL; the
`/.well-known/openid-configuration` suffix is added when it is absent. It has
to be `https` outside local testing. The document is read when the application
starts, so a deployment pointed at an issuer it cannot read fails there rather
than at the first sign-in.

Redirect URI to register with the provider:

| Environment | URL |
| --- | --- |
| Local | `http://localhost:5173/api/auth/callback/oidc` |
| Production | `https://share.acme.example/api/auth/callback/oidc` |

Authorization Code with PKCE is required, and so is id token verification:
signature against the issuer's published keys, plus issuer, audience, expiry,
and the nonce this application generated for that one sign-in. A token minted
for another client, by another issuer, with another key, or for another
sign-in attempt is refused.

Claims map like any other provider: `sub` is the identity, `email` and
`email_verified` feed the admission policy, and `name` is display only. An
issuer that does not report an address as verified produces an identity the
policy refuses.

Both providers can be enabled at once (`AUTH_PROVIDERS=google,oidc`). A person
who signs in through both keeps one account with one identity per provider,
because Better Auth links a second provider to an existing account when the
address is verified on both sides.

### Example: Keycloak

Create a client in the realm with **Client authentication** on, **Standard
flow** enabled, and the redirect URI above. Copy the client id and secret into
the settings, and set `OIDC_ISSUER_URL` to
`https://keycloak.example.com/realms/<realm>`. The realm's discovery document
is what this application reads; nothing else has to be configured here.

### Secrets, and what signing out does not do

`OIDC_CLIENT_SECRET` is a deployment setting. It is never stored in SQLite,
never sent to the browser, and never included in the provider metadata the
sign-in page reads. There is no way to configure a provider at runtime, which
is deliberate: the secret lives where the process gets its environment.

Signing out ends the session here. It does not sign the user out of the
identity provider, and this application does not call an end-session endpoint,
so a fresh sign-in may complete without a password prompt. A deployment that
needs single logout should configure it at the provider.

## Sign-in through a reverse proxy

A deployment that already runs a sign-in proxy for its other internal tools,
such as oauth2-proxy, can let Portego use that proxy's sign-in. A person who is
signed in to the proxy then opens Portego without a second sign-in.

| Variable | Purpose |
| --- | --- |
| `AUTH_PROXY_SECRET` | Required. At least 32 characters. The proxy sends it in `X-Portego-Proxy-Secret` on the sign-in route. |
| `AUTH_PROXY_SUBJECT_HEADER` | Header with the person's stable subject. Default `X-Auth-Request-User`. |
| `AUTH_PROXY_EMAIL_HEADER` | Header with the verified address. Default `X-Auth-Request-Email`. |
| `AUTH_PROXY_NAME_HEADER` | Optional header with the display name, for example `X-Auth-Request-Preferred-Username`. Without it, the name is the part of the address before `@`. |
| `AUTH_PROXY_ACCOUNT_PROVIDER` | `proxy` (default), `google`, or `oidc`. The provider id the subject is stored under. See [Existing accounts](#existing-accounts). |
| `AUTH_PROXY_SIGN_OUT_URL` | Optional https URL that ends the proxy's session, for example oauth2-proxy's `/oauth2/sign_out`. |
| `AUTH_PROXY_LABEL` | Optional label for the sign-in page. Default "Company sign-in". |

oauth2-proxy sends the identity provider's `sub` in `X-Auth-Request-User` and
the address in `X-Auth-Request-Email`, so the defaults need no change for it.
Another proxy needs the subject header pointed at a value that never changes
for a person. An address is not one.

### How it works

The proxy covers one route: `GET /api/auth/proxy/sign-in`. The rest of
Portego stays outside the proxy, so the MCP, OAuth, upload, and preview routes
need no rules to skip it.

1. A browser with no session loads Portego. When `proxy` is the only enabled
   provider, the page goes to the sign-in route by itself. Next to other
   providers it is one more button.
2. The proxy signs the person in if it has to, then forwards the request with
   the secret and the identity headers.
3. Portego checks the secret, reads the subject and the address, and creates a
   session. Admission applies as for any provider: the address must be in
   `AUTH_ALLOWED_EMAIL_DOMAINS`, or the person must be invited.
4. The browser goes back to the page it asked for, with an ordinary session
   cookie. From then on, nothing reads the proxy's headers.

Without the secret, the route ignores the headers and sends the browser back
with an error. A subject or address that arrives twice is refused rather than
guessed at.

Signing out ends the Portego session and then sends the browser to
`AUTH_PROXY_SIGN_OUT_URL`. Without that setting, the person stays signed out of
Portego in that tab, but the next visit signs them in again through the proxy.

### Existing accounts

The identity is the provider id plus the subject, as for every provider. The
address is never used to find a person. A proxy sign-in whose address belongs
to an account with no identity for that subject is refused with
`ACCOUNT_NOT_LINKED`, because a reassigned address would otherwise open the
previous owner's account.

When the proxy signs in through the same identity provider that Portego's own
sign-in uses, set `AUTH_PROXY_ACCOUNT_PROVIDER` to that provider's id. The
proxy's subject is then the same `sub` that Portego already stores, and people
who signed in before keep their account. With oauth2-proxy and Google:

```sh
AUTH_PROVIDERS=proxy
AUTH_PROXY_ACCOUNT_PROVIDER=google
```

Only set it when that is true: Portego then accepts the proxy's subject as a
proof of that provider's identity.

### Proxy rules

The proxy must, on the sign-in route only:

- remove every identity header and `X-Portego-Proxy-Secret` that the client
  sent, before it adds its own;
- answer a person with no proxy session by signing them in, and forward only
  requests it signed in;
- add `X-Portego-Proxy-Secret` with the value of `AUTH_PROXY_SECRET`.

Add the secret inside the block that matches the sign-in route, never for the
whole site. A request that reaches Portego without passing the proxy then
carries no secret, whatever path it uses.

A Caddy example with oauth2-proxy at `oauth2-proxy:4180`, whose cookie covers
the app host. oauth2-proxy sends the identity headers only with
`--set-xauthrequest`.

```caddy
share.acme.example {
	# oauth2-proxy's own sign-in and callback pages.
	handle /oauth2/* {
		reverse_proxy oauth2-proxy:4180
	}

	@proxySignIn path /api/auth/proxy/sign-in
	handle @proxySignIn {
		# route keeps the order written here. Caddy would otherwise run
		# request_header after forward_auth and delete the proxy's headers.
		route {
			request_header -X-Portego-Proxy-Secret
			request_header -X-Auth-Request-User
			request_header -X-Auth-Request-Email
			request_header -X-Auth-Request-Preferred-Username
			forward_auth oauth2-proxy:4180 {
				uri /oauth2/auth
				copy_headers X-Auth-Request-User X-Auth-Request-Email X-Auth-Request-Preferred-Username
				@signedOut status 401
				handle_response @signedOut {
					redir * /oauth2/sign_in?rd={scheme}://{hostport}{uri}
				}
			}
			reverse_proxy app:3000 {
				header_up X-Portego-Proxy-Secret {$PORTEGO_PROXY_SECRET}
			}
		}
	}

	handle {
		reverse_proxy app:3000
	}
}
```

The content host keeps its own site block with no proxy rules. The sign-in
route does not answer there.

## Adding a provider

A provider is one module under `src/server/auth/providers/` that satisfies
`ProviderDefinition`:

```ts
export type ProviderWiring =
  | { kind: "social"; options: object }
  | { kind: "oidc"; config: object }
  | { kind: "proxy"; options: object };

export type ProviderDefinition = {
  id: string;
  defaultLabel: string;
  resolve: (
    source: EnvSource,
  ) =>
    | { ok: true; wiring: ProviderWiring; label?: string }
    | { ok: false; missing: readonly string[] };
};
```

- `id` is the Better Auth provider key and the last segment of the callback
  URL.
- `defaultLabel` is what the sign-in page shows when the deployment configures
  no label of its own. The client asks `GET /api/auth-providers` for the
  enabled ids and labels, so no provider name is written into client code.
- `resolve` reads the provider's own environment variables and returns either
  the wiring or the names of the variables that are missing.

A `social` provider is a built-in Better Auth provider; an `oidc` provider is
one entry in the generic OAuth plugin. Both are signed in through the same
endpoint, so nothing outside these modules has to tell them apart. The `proxy`
provider has its own endpoint, because its identity arrives in request headers.

Register the definition in `providerRegistry` in
`src/server/auth/providers/index.ts`. Nothing else changes: the admission
policy, the routes, the MCP layer, and the artifact code do not know which
providers exist.

## Testing without a provider

`src/server/auth/testing.ts` builds an auth instance whose Google provider
accepts a locally minted id token. Every claim in that token, including the
hosted domain, is processed by the real code path.

`src/server/auth/providers/mock-issuer.ts` goes further for OpenID Connect: it
is a local issuer that serves a discovery document and a JWKS, and signs real
id tokens with a real key. The conformance tests drive the whole browser flow
against it, so signature, issuer, audience, and nonce checks are exercised
without a public identity service.

## Invited guests

With `TEAMS=true`, an admin can invite an email address from any domain into
one or more teams. Admission then has one more way in, after the checks every
identity passes: the address must be verified, and an address at
`service.invalid` is refused under every policy, invited or not. A verified
address with an open invitation is admitted even though its domain is not
allowed. An invitation is open until it is used, revoked, or 7 days old.

The first session after the invitation uses it up. In the same transaction,
the person becomes a guest, unless the email policy alone admits them, and
joins the invited teams. From then on the `guests` row admits them, at every
sign-in and on every MCP request, as the email policy admits a member. A
guest reads only their teams' folders; [organization.md](organization.md#teams)
lists what else a guest cannot do.

`/api/me` reports `features.teams` and `user.guest` when teams are on.

## Known limitations

- Signing out ends the session here. It does not sign the user out of the
  identity provider. With the `proxy` provider it can end the proxy's session
  too, through `AUTH_PROXY_SIGN_OUT_URL`.
- A session made through the proxy lasts as long as any other session. Ending
  the proxy's session does not end it.
- Session revocation is not immediate for the cookie's lifetime unless the
  session row is deleted; there is no separate revocation list.
- Admins are the only role: they approve and disable service accounts, and
  with `TEAMS=true` they manage teams, folder restrictions, and invitations.
  Teams limit who reads a folder. There are no per-artifact permissions
  beyond private artifacts.
- Turning `TEAMS` off leaves an invited guest's existing browser session
  working, with a member's access, until it expires.
  [organization.md](organization.md#turning-teams-off) shows how to end those
  sessions first.
