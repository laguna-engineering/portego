import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { parseEnv } from "../env.ts";
import { createTestServer, type TestServer, WORKSPACE_USER } from "../testing.ts";
import { parseAuthConfig } from "./config.ts";
import {
  cookiesFrom,
  fakeGithub,
  GITHUB,
  type GithubUser,
  returnFromGithub,
} from "./github-testing.ts";
import { googleTestProvider } from "./testing.ts";

const APP = "http://localhost:5173";
const SECOND_USER = { ...WORKSPACE_USER, sub: "google-subject-2", email: "other@acme.example" };

let server: TestServer;
let github: ReturnType<typeof fakeGithub>;

const start = (path: string, cookie = "", provider = "github") =>
  server.app.request(`${APP}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP, cookie },
    body: JSON.stringify({
      provider,
      callbackURL: "/profile?github=connected",
      errorCallbackURL: "/profile?github=error",
    }),
  });

const visitGithub = (path: "/link-social" | "/sign-in/social", code: string, session = "") =>
  returnFromGithub(server.app, start(path, session), code, session);
const connect = (session: string, code: string) => visitGithub("/link-social", code, session);
const signInWithGithub = (code: string) => visitGithub("/sign-in/social", code);

async function list(session: string) {
  const response = await server.app.request(`${APP}/api/me/github-accounts`, {
    headers: { cookie: session },
  });
  expect(response.status).toBe(200);
  return (await response.json()) as {
    accounts: { id: string; githubId: string; login: string | null }[];
    canDisconnect: boolean;
  };
}
const logins = async (session: string) => (await list(session)).accounts.map((a) => a.login);

const disconnect = (session: string, id = "") =>
  server.app.request(`${APP}/api/me/github-accounts/${id}`, {
    method: "DELETE",
    headers: { origin: APP, cookie: session },
  });

async function emailOf(session: string) {
  const response = await server.app.request(`${APP}/api/me`, { headers: { cookie: session } });
  if (response.status !== 200) return null;
  return ((await response.json()) as { user: { email: string } }).user.email;
}

const githubRows = () =>
  (
    server.database
      .query("select count(*) as n from account where providerId = 'github'")
      .get() as { n: number }
  ).n;

beforeEach(async () => {
  github = fakeGithub({
    octo: { id: 101, login: "octocat", email: "octo@home.example", verified: true },
    hubot: { id: 202, login: "hubot", email: "hubot@home.example", verified: true },
    colleague: { id: 303, login: "colleague", email: "new@acme.example", verified: true },
    impostor: { id: 404, login: "impostor", email: WORKSPACE_USER.email, verified: false },
  });
  server = await createTestServer({
    providers: [googleTestProvider(), GITHUB],
    githubAccounts: true,
  });
});

afterEach(() => {
  server.cleanup();
  github.restore();
});

describe("the GITHUB_ACCOUNTS setting", () => {
  const base = {
    AUTH_ALLOWED_EMAIL_DOMAINS: "acme.example",
    AUTH_PROVIDERS: "github",
    GITHUB_CLIENT_ID: "id",
    GITHUB_CLIENT_SECRET: "secret",
  };
  const parse = (source: Record<string, string>) => parseAuthConfig(parseEnv(source), source);

  test("is off unless set to true, also with GitHub sign-in on", () => {
    expect(parse(base).githubAccounts).toBe(false);
    expect(parse({ ...base, GITHUB_ACCOUNTS: "true" }).githubAccounts).toBe(true);
  });

  test("refuses to start without the GitHub provider", () => {
    expect(() => parse({ ...base, AUTH_PROVIDERS: "", GITHUB_ACCOUNTS: "true" })).toThrow(
      /GITHUB_ACCOUNTS=true needs github in AUTH_PROVIDERS/,
    );
  });

  test("off, an account with another address cannot be connected", async () => {
    server.cleanup();
    server = await createTestServer({ providers: [googleTestProvider(), GITHUB] });
    const session = await server.signIn();
    await connect(session, "octo");
    expect(githubRows()).toBe(0);
    const response = await server.app.request(`${APP}/api/me/github-accounts`, {
      headers: { cookie: session },
    });
    expect(response.status).toBe(404);
  });
});

describe("connecting", () => {
  test("records the account's id and login, though its address is not the Portego one", async () => {
    const session = await server.signIn();
    const callback = await connect(session, "octo");
    expect(callback.headers.get("location")).toBe("/profile?github=connected");
    // Other tools match a PR author against the numeric id; the login can change.
    expect((await list(session)).accounts).toMatchObject([{ githubId: "101", login: "octocat" }]);
  });

  test("a connected account signs in as the person who connected it", async () => {
    await connect(await server.signIn(), "octo");
    expect(await emailOf(cookiesFrom(await signInWithGithub("octo")))).toBe(WORKSPACE_USER.email);
  });

  test("one person can connect several accounts", async () => {
    const session = await server.signIn();
    await connect(session, "octo");
    await connect(session, "hubot");
    expect(await logins(session)).toEqual(["octocat", "hubot"]);
  });

  test("an account connected to someone else is refused, so it names one person only", async () => {
    await connect(await server.signIn(), "octo");
    const other = await server.signIn(SECOND_USER);
    const callback = await connect(other, "octo");
    const location = new URL(callback.headers.get("location") ?? "", APP);
    expect(location.searchParams.get("error")).toBe("account_already_linked_to_different_user");
    expect(await logins(other)).toEqual([]);
  });

  test("a login GitHub did not give is filled in by the next sign-in", async () => {
    github.failLoginLookup("octo");
    const session = await server.signIn();
    await connect(session, "octo");
    expect(await logins(session)).toEqual([null]);

    // The same GitHub account, renamed, on a day GitHub answers.
    github.users.again = { ...(github.users.octo as GithubUser), login: "octocat-renamed" };
    await signInWithGithub("again");
    expect(await logins(session)).toEqual(["octocat-renamed"]);
  });

  test("an account whose address GitHub has not verified is refused", async () => {
    const session = await server.signIn();
    const callback = await connect(session, "impostor");
    expect(callback.headers.get("location")).toContain("error=unable_to_link_account");
    expect(await logins(session)).toEqual([]);
  });

  // A personal Google account would otherwise become a way into the work account.
  test("no other provider can be connected", async () => {
    const response = await start("/link-social", await server.signIn(), "google");
    expect(response.status).toBe(403);
  });
});

describe("signing in with GitHub", () => {
  // Anyone can add someone else's address to a GitHub account, unverified.
  test("an unverified address does not open the account that has it", async () => {
    await server.signIn();
    const callback = await signInWithGithub("impostor");
    expect(await emailOf(cookiesFrom(callback))).toBeNull();
    expect(githubRows()).toBe(0);
  });

  test("a failed login lookup does not stop a new person's sign-in", async () => {
    github.failLoginLookup("colleague");
    const session = cookiesFrom(await signInWithGithub("colleague"));
    expect(await emailOf(session)).toBe("new@acme.example");
    expect(await logins(session)).toEqual([null]);
  });
});

describe("disconnecting", () => {
  test("removes one account, which then no longer signs in", async () => {
    const session = await server.signIn();
    await connect(session, "octo");
    await connect(session, "hubot");
    const [first] = (await list(session)).accounts;
    expect((await disconnect(session, first?.id)).status).toBe(200);
    expect(await logins(session)).toEqual(["hubot"]);
    expect(await emailOf(cookiesFrom(await signInWithGithub("octo")))).toBeNull();
  });

  test("the only way to sign in cannot be removed", async () => {
    const session = cookiesFrom(await signInWithGithub("colleague"));
    const { accounts, canDisconnect } = await list(session);
    expect(canDisconnect).toBe(false);
    expect((await disconnect(session, accounts[0]?.id)).status).toBe(400);
    expect(githubRows()).toBe(1);
  });

  test("an account of a provider that is turned off is no way to sign in", async () => {
    const session = cookiesFrom(await signInWithGithub("colleague"));
    server.database
      .query(
        `insert into account (id, accountId, providerId, userId, createdAt, updatedAt)
         select 'old', 'm-1', 'microsoft', userId, createdAt, updatedAt from account limit 1`,
      )
      .run();
    expect((await list(session)).canDisconnect).toBe(false);
  });

  test("someone else's account and other providers' accounts are not found", async () => {
    const owner = await server.signIn();
    await connect(owner, "octo");
    const [connected] = (await list(owner)).accounts;
    expect((await disconnect(await server.signIn(SECOND_USER), connected?.id)).status).toBe(404);
    const google = server.database
      .query("select id from account where providerId = 'google' and accountId = ?")
      .get(WORKSPACE_USER.sub) as { id: string };
    expect((await disconnect(owner, google.id)).status).toBe(404);
    expect(githubRows()).toBe(1);
  });

  test("Better Auth's own unlink is closed", async () => {
    const session = await server.signIn();
    await connect(session, "octo");
    expect((await start("/unlink-account", session)).status).toBe(403);
  });
});
