import { afterEach, describe, expect, test } from "bun:test";
import { createTestServer, TEST_CONTENT_ORIGIN, type TestServer } from "../testing.ts";
import type { ResolvedProvider } from "./providers/index.ts";
import { PROXY_SECRET_HEADER, proxyProvider } from "./providers/proxy.ts";
import { googleTestProvider, TEST_BASE_URL } from "./testing.ts";

const SECRET = "proxy-secret-proxy-secret-proxy-secret";
const SIGN_IN = "/api/auth/proxy/sign-in";

const PERSON = { subject: "subject-1", email: "person@acme.example" };

function proxyTestProvider(env: Record<string, string> = {}): ResolvedProvider {
  const resolved = proxyProvider.resolve({ AUTH_PROXY_SECRET: SECRET, ...env });
  if (!resolved.ok) throw new Error(`proxy settings: ${resolved.missing.join(", ")}`);
  return { id: proxyProvider.id, label: proxyProvider.defaultLabel, wiring: resolved.wiring };
}

let server: TestServer | null = null;

async function start(providers: ResolvedProvider[]): Promise<TestServer> {
  server = await createTestServer({ providers });
  return server;
}

afterEach(() => {
  server?.cleanup();
  server = null;
});

type Identity = { subject?: string; email?: string; name?: string };

/** A request as the proxy forwards it: the secret plus the identity headers. */
function proxied(identity: Identity, options: { secret?: string | null; path?: string } = {}) {
  const headers = new Headers();
  const secret = options.secret === undefined ? SECRET : options.secret;
  if (secret !== null) headers.set(PROXY_SECRET_HEADER, secret);
  if (identity.subject !== undefined) headers.set("x-auth-request-user", identity.subject);
  if (identity.email !== undefined) headers.set("x-auth-request-email", identity.email);
  if (identity.name !== undefined) headers.set("x-auth-request-preferred-username", identity.name);
  return new Request(`${TEST_BASE_URL}${options.path ?? SIGN_IN}`, { headers });
}

function sessionCookie(res: Response): string | null {
  const cookie = res.headers
    .getSetCookie()
    .find((entry) => entry.startsWith("portego.session_token="));
  return cookie?.split(";")[0] ?? null;
}

function count(app: TestServer, table: "user" | "account"): number {
  const row = app.database.query(`select count(*) as count from "${table}"`).get() as {
    count: number;
  };
  return row.count;
}

/** Where the redirect sends the browser, and the error it names, if any. */
function landing(res: Response): { path: string; error: string | null } {
  const location = new URL(res.headers.get("location") ?? "", TEST_BASE_URL);
  expect(location.origin).toBe(TEST_BASE_URL);
  return {
    path: `${location.pathname}${location.search}`,
    error: location.searchParams.get("error"),
  };
}

describe("signing in through the proxy", () => {
  // PR_AUTHOR_ACCESS adds a Better Auth check that refuses a sign-in which does
  // not say where it comes from.
  test("works with PR_AUTHOR_ACCESS on, the first time and again", async () => {
    server = await createTestServer({
      // Varda's test account signs in with Google.
      providers: [googleTestProvider(), proxyTestProvider()],
      teams: true,
      varda: {},
      prAuthorAccess: true,
    });
    for (const _visit of ["first", "again"]) {
      const res = await server.app.fetch(proxied(PERSON));
      expect(landing(res).error).toBeNull();
      expect(sessionCookie(res)).not.toBeNull();
    }
  });

  test("turns the proxy's identity into a session and goes back to the page asked for", async () => {
    const app = await start([proxyTestProvider()]);
    const res = await app.app.fetch(
      proxied(PERSON, { path: `${SIGN_IN}?callbackURL=${encodeURIComponent("/a/artifact-1")}` }),
    );

    expect(res.status).toBe(302);
    expect(landing(res)).toEqual({ path: "/a/artifact-1", error: null });
    const cookie = sessionCookie(res);
    expect(cookie).not.toBeNull();

    const me = await app.app.fetch(
      new Request(`${TEST_BASE_URL}/api/me`, { headers: { cookie: cookie ?? "" } }),
    );
    expect(me.status).toBe(200);
    const body = (await me.json()) as { user: { email: string; name: string } };
    expect(body.user.email).toBe("person@acme.example");
  });

  test("stores the proxy subject as the identity, not the email address", async () => {
    const app = await start([proxyTestProvider()]);
    await app.app.fetch(proxied(PERSON));

    const account = app.database.query("select providerId, accountId from account").get();
    expect(account).toEqual({ providerId: "proxy", accountId: "subject-1" });
  });

  test("finds the same person again by their subject", async () => {
    const app = await start([proxyTestProvider()]);
    expect(sessionCookie(await app.app.fetch(proxied(PERSON)))).not.toBeNull();
    expect(sessionCookie(await app.app.fetch(proxied(PERSON)))).not.toBeNull();
    expect(count(app, "user")).toBe(1);
    expect(count(app, "account")).toBe(1);
  });

  test("names the person from the name header when the deployment sets one", async () => {
    const app = await start([
      proxyTestProvider({ AUTH_PROXY_NAME_HEADER: "X-Auth-Request-Preferred-Username" }),
    ]);
    await app.app.fetch(proxied({ ...PERSON, name: "A Person" }));
    const user = app.database.query('select name from "user"').get();
    expect(user).toEqual({ name: "A Person" });
  });

  test("keeps the return path and query, which an interrupted MCP sign-in needs", async () => {
    const app = await start([proxyTestProvider()]);
    const back = "/mcp/login?client_id=abc&exp=1&sig=xyz";
    const res = await app.app.fetch(
      proxied(PERSON, { path: `${SIGN_IN}?callbackURL=${encodeURIComponent(back)}` }),
    );
    expect(landing(res).path).toBe(back);
  });
});

describe("trusting only the proxy", () => {
  test("refuses a request without the secret, before reading any identity", async () => {
    const app = await start([proxyTestProvider()]);
    const res = await app.app.fetch(proxied(PERSON, { secret: null }));

    expect(landing(res).error).toBe("PROXY_NOT_TRUSTED");
    expect(sessionCookie(res)).toBeNull();
    expect(count(app, "user")).toBe(0);
  });

  test("refuses a wrong secret, including one that only shares a prefix", async () => {
    const app = await start([proxyTestProvider()]);
    for (const secret of ["wrong", SECRET.slice(0, -1), `${SECRET}x`, ""]) {
      const res = await app.app.fetch(proxied(PERSON, { secret }));
      expect(landing(res).error).toBe("PROXY_NOT_TRUSTED");
      expect(sessionCookie(res)).toBeNull();
    }
    expect(count(app, "user")).toBe(0);
  });

  test("refuses an identity without a subject, rather than falling back to the email", async () => {
    const app = await start([proxyTestProvider()]);
    const res = await app.app.fetch(proxied({ email: PERSON.email }));
    expect(landing(res).error).toBe("PROXY_IDENTITY_MISSING");
    expect(count(app, "user")).toBe(0);
  });

  test("refuses an identity without an email address", async () => {
    const app = await start([proxyTestProvider()]);
    const res = await app.app.fetch(proxied({ subject: PERSON.subject }));
    expect(landing(res).error).toBe("PROXY_IDENTITY_MISSING");
  });

  test("refuses a header the client sent again, which arrives joined with a comma", async () => {
    const app = await start([proxyTestProvider()]);
    const request = proxied(PERSON);
    request.headers.append("x-auth-request-user", "someone-else");
    const res = await app.app.fetch(request);
    expect(landing(res).error).toBe("PROXY_IDENTITY_MISSING");
    expect(count(app, "user")).toBe(0);
  });

  test("ignores the identity headers on every other route", async () => {
    const app = await start([proxyTestProvider()]);
    const me = await app.app.fetch(proxied(PERSON, { path: "/api/me" }));
    expect(me.status).toBe(401);
    expect(count(app, "user")).toBe(0);
  });

  test("does not answer on the content host", async () => {
    const app = await start([proxyTestProvider()]);
    const request = proxied(PERSON);
    const res = await app.app.fetch(new Request(`${TEST_CONTENT_ORIGIN}${SIGN_IN}`, request));
    expect(res.status).toBe(404);
    expect(sessionCookie(res)).toBeNull();
  });

  test("does not exist when the deployment did not enable the provider", async () => {
    const app = await start([googleTestProvider()]);
    const res = await app.app.fetch(proxied(PERSON));
    expect(res.status).toBe(404);
    expect(count(app, "user")).toBe(0);
  });

  test("requires the secret on variants of the path too", async () => {
    const app = await start([proxyTestProvider()]);
    for (const path of [`${SIGN_IN}/`, "/api/auth/proxy/%73ign-in", "/api/auth//proxy/sign-in"]) {
      const res = await app.app.fetch(proxied(PERSON, { secret: null, path }));
      expect(sessionCookie(res)).toBeNull();
    }
    expect(count(app, "user")).toBe(0);
  });
});

describe("returning only to this app", () => {
  for (const target of [
    "https://elsewhere.example/a",
    "//elsewhere.example/a",
    "/\\elsewhere.example/a",
    "\t//elsewhere.example/a",
    "javascript:alert(1)",
  ]) {
    test(`goes home instead of to ${JSON.stringify(target)}`, async () => {
      const app = await start([proxyTestProvider()]);
      const res = await app.app.fetch(
        proxied(PERSON, { path: `${SIGN_IN}?callbackURL=${encodeURIComponent(target)}` }),
      );
      expect(sessionCookie(res)).not.toBeNull();
      expect(landing(res).path).toBe("/");
    });
  }
});

describe("admission", () => {
  test("applies the deployment's policy and creates no account for a refused identity", async () => {
    const app = await start([proxyTestProvider()]);
    const res = await app.app.fetch(proxied({ subject: "subject-2", email: "person@gmail.com" }));
    expect(landing(res).error).toBe("NOT_ADMITTED");
    expect(sessionCookie(res)).toBeNull();
    expect(count(app, "user")).toBe(0);
  });

  test("refuses a service account's address", async () => {
    const app = await start([proxyTestProvider()]);
    const res = await app.app.fetch(
      proxied({ subject: "subject-3", email: "client-1@service.invalid" }),
    );
    expect(landing(res).error).toBe("NOT_ADMITTED");
    expect(count(app, "user")).toBe(0);
  });
});

describe("people who signed in another way", () => {
  const googleUser = {
    sub: "google-subject-1",
    email: "person@acme.example",
    email_verified: true,
  };

  test("never links a proxy identity to an existing person by email address", async () => {
    const app = await start([googleTestProvider(), proxyTestProvider()]);
    await app.signIn(googleUser);

    const res = await app.app.fetch(proxied({ subject: "subject-1", email: googleUser.email }));
    expect(landing(res).error).toBe("ACCOUNT_NOT_LINKED");
    expect(sessionCookie(res)).toBeNull();
    expect(count(app, "user")).toBe(1);
    expect(count(app, "account")).toBe(1);
  });

  test("refuses a second proxy subject that reuses an address", async () => {
    const app = await start([proxyTestProvider()]);
    expect(sessionCookie(await app.app.fetch(proxied(PERSON)))).not.toBeNull();

    const res = await app.app.fetch(proxied({ subject: "subject-new", email: PERSON.email }));
    expect(landing(res).error).toBe("ACCOUNT_NOT_LINKED");
    expect(count(app, "account")).toBe(1);
  });

  test("finds a Google user by their Google subject when the proxy signs in with Google", async () => {
    const app = await start([
      googleTestProvider(),
      proxyTestProvider({ AUTH_PROXY_ACCOUNT_PROVIDER: "google" }),
    ]);
    await app.signIn(googleUser);

    const res = await app.app.fetch(proxied({ subject: googleUser.sub, email: googleUser.email }));
    expect(sessionCookie(res)).not.toBeNull();
    expect(count(app, "user")).toBe(1);
    expect(app.database.query("select providerId, accountId from account").all()).toEqual([
      { providerId: "google", accountId: "google-subject-1" },
    ]);
  });

  test("refuses another Google subject with that person's address", async () => {
    const app = await start([
      googleTestProvider(),
      proxyTestProvider({ AUTH_PROXY_ACCOUNT_PROVIDER: "google" }),
    ]);
    await app.signIn(googleUser);

    const res = await app.app.fetch(
      proxied({ subject: "google-subject-9", email: googleUser.email }),
    );
    expect(landing(res).error).toBe("ACCOUNT_NOT_LINKED");
    expect(count(app, "account")).toBe(1);
  });
});

describe("the sign-in page", () => {
  test("lists the provider and the sign-out URL, and never the secret", async () => {
    const app = await start([
      proxyTestProvider({ AUTH_PROXY_SIGN_OUT_URL: "https://sso.acme.example/oauth2/sign_out" }),
    ]);
    const res = await app.app.fetch(new Request(`${TEST_BASE_URL}/api/auth-providers`));
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      providers: [{ id: "proxy", label: "Company sign-in" }],
      signOutUrl: "https://sso.acme.example/oauth2/sign_out",
    });
    expect(text).not.toContain(SECRET);
  });
});
