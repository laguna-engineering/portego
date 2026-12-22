import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ArtifactService } from "../artifacts/service.ts";
import { parseEnv } from "../env.ts";
import { authorizeClient, callTool, registerClient } from "../mcp/testing.ts";
import {
  createLiveTestServer,
  htmlFile,
  type LiveTestServer,
  type TestServerOptions,
  VARDA_USER,
  WORKSPACE_USER,
} from "../testing.ts";
import { parseAuthConfig } from "./config.ts";
import { cookiesFrom, fakeGithub, GITHUB, returnFromGithub } from "./github-testing.ts";
import { googleTestProvider } from "./testing.ts";

const AUTHOR_ID = "101";
const OUTSIDER = { ...WORKSPACE_USER, sub: "subject-outsider", email: "outsider@acme.example" };

let server: LiveTestServer;
let github: ReturnType<typeof fakeGithub>;
let admin: string;
let varda: string;
let folder: string;
/** Names the author's GitHub id, in a folder restricted to Varda's team. */
let review: string;
/** In the same folder, and names nobody. */
let otherReview: string;
/** In no folder, so every member reads it. */
let unfiled: string;

function call(cookie: string, path: string, method = "GET", body?: unknown) {
  return server.app.request(`${server.baseURL}${path}`, {
    method,
    headers: { cookie, origin: server.baseURL, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function json<T>(cookie: string, path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await call(cookie, path, method, body);
  expect(response.ok, `${method} ${path}: ${await response.clone().text()}`).toBe(true);
  return (await response.json()) as T;
}

async function upload(cookie: string, fields: Record<string, string>): Promise<string> {
  const form = new FormData();
  form.set("file", htmlFile("<p>walrus</p>"));
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  const response = await server.app.request(`${server.baseURL}/api/artifacts`, {
    method: "POST",
    headers: { cookie, origin: server.baseURL },
    body: form,
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { artifact: { id: string } }).artifact.id;
}

const visitGithub = (code: string) =>
  returnFromGithub(
    server.app,
    call("", "/api/auth/sign-in/social", "POST", {
      provider: "github",
      callbackURL: "/",
      errorCallbackURL: "/",
    }),
    code,
  );

/** The session cookie, or null when sign-in was refused. */
async function signInWithGithub(code: string): Promise<string | null> {
  const response = await visitGithub(code);
  const refused = (response.headers.get("location") ?? "").includes("error=");
  return refused ? null : cookiesFrom(response);
}

async function author(): Promise<string> {
  const cookie = await signInWithGithub("author");
  if (cookie === null) throw new Error("The author was refused");
  return cookie;
}

const userId = async (cookie: string) =>
  (await json<{ user: { id: string } }>(cookie, "/api/me")).user.id;

const name = (id: string, githubId: string | null = AUTHOR_ID) =>
  server.artifacts.setPrAuthor(id, githubId, server.vardaAccount ?? "");

async function start(options: TestServerOptions = {}) {
  server = await createLiveTestServer({
    providers: [googleTestProvider(), GITHUB],
    admins: [WORKSPACE_USER.email ?? ""],
    teams: true,
    varda: {},
    publicLinks: true,
    prAuthorAccess: true,
    ...options,
  });
  admin = await server.signIn();
  varda = await server.signIn(VARDA_USER);
  const created = await json<{ folder: { id: string } }>(admin, "/api/folders", "POST", {
    name: "Reviews",
  });
  folder = created.folder.id;
  const { team } = await json<{ team: { id: string } }>(admin, "/api/teams", "POST", {
    name: "Reviewers",
  });
  await json(admin, `/api/teams/${team.id}/members/${await userId(varda)}`, "PUT");
  await json(admin, `/api/teams/${team.id}/folders/${folder}`, "PUT");
  review = await upload(varda, { title: "Review of theirs", folderId: folder });
  otherReview = await upload(varda, { title: "Review of another", folderId: folder });
  unfiled = await upload(admin, { title: "Unfiled" });
}

beforeEach(() => {
  github = fakeGithub({
    author: { id: 101, login: "octocat", email: "octo@home.example", verified: true },
    // Took over the login after the author renamed their account.
    sameLogin: { id: 202, login: "octocat", email: "taker@home.example", verified: true },
    unverified: { id: 101, login: "octocat", email: "octo@home.example", verified: false },
  });
});

afterEach(() => {
  server?.cleanup();
  github.restore();
});

describe("the PR_AUTHOR_ACCESS setting", () => {
  const base = {
    AUTH_ALLOWED_EMAIL_DOMAINS: "acme.example",
    AUTH_PROVIDERS: "github",
    GITHUB_CLIENT_ID: "id",
    GITHUB_CLIENT_SECRET: "secret",
    PORTEGO_ADMINS: "admin@acme.example",
    TEAMS: "true",
    VARDA_ACCOUNT: "varda",
    PR_AUTHOR_ACCESS: "true",
  };
  const parse = (source: Record<string, string>) => parseAuthConfig(parseEnv(source), source);

  test("is off unless set", () => {
    const { PR_AUTHOR_ACCESS: _off, ...unset } = base;
    expect(parse(unset).prAuthorAccess).toBe(false);
    expect(parse(base).prAuthorAccess).toBe(true);
  });

  test("stops startup without what it depends on", () => {
    expect(() => parse({ ...base, TEAMS: "false" })).toThrow("needs TEAMS=true");
    expect(() => parse({ ...base, VARDA_ACCOUNT: "" })).toThrow("needs VARDA_ACCOUNT");
    expect(() =>
      parse({
        ...base,
        AUTH_PROVIDERS: "google",
        GOOGLE_CLIENT_ID: "id",
        GOOGLE_CLIENT_SECRET: "secret",
      }),
    ).toThrow("needs github in AUTH_PROVIDERS");
  });
});

describe("signing in as a pull request's author", () => {
  test("is refused until an artifact names the GitHub id", async () => {
    await start();
    expect(await signInWithGithub("author")).toBeNull();
    name(review);
    const cookie = await author();
    expect((await call(cookie, `/api/artifacts/${review}`)).status).toBe(200);
  });

  test("makes them a guest who reads that review and nothing else", async () => {
    await start();
    name(review);
    const cookie = await author();
    const me = await json<{ user: { guest: boolean } }>(cookie, "/api/me");
    expect(me.user.guest).toBe(true);

    const { items } = await json<{ items: { id: string; folder: unknown }[] }>(
      cookie,
      "/api/artifacts",
    );
    expect(items.map((item) => item.id)).toEqual([review]);
    // The folder's name can say what else is reviewed.
    expect(items[0]?.folder).toBeNull();
    expect((await json<{ folders: unknown[] }>(cookie, "/api/folders")).folders).toEqual([]);
    for (const id of [otherReview, unfiled]) {
      expect((await call(cookie, `/api/artifacts/${id}`)).status).toBe(404);
      expect((await call(cookie, `/api/artifacts/${id}/entries`)).status).toBe(404);
    }

    const search = await (await call(cookie, "/api/artifacts/search?q=walrus")).text();
    expect(search).toContain(review);
    expect(search).not.toContain(otherReview);
    expect(search).not.toContain(unfiled);
    const activity = await (await call(cookie, "/api/activity?scope=everyone")).text();
    expect(activity).toContain(review);
    expect(activity).not.toContain(otherReview);
    expect(activity).not.toContain(unfiled);
  });

  test("goes by the GitHub id, not the login", async () => {
    await start();
    name(review);
    expect(await signInWithGithub("sameLogin")).toBeNull();
  });

  test("needs an address GitHub verified", async () => {
    await start();
    name(review);
    expect(await signInWithGithub("unverified")).toBeNull();
  });

  test("is refused when the review is private or in the trash", async () => {
    await start();
    name(review);
    server.artifacts.setVisibility(review, "private", server.vardaAccount ?? "");
    expect(await signInWithGithub("author")).toBeNull();
    server.artifacts.setVisibility(review, "shared", server.vardaAccount ?? "");
    server.trash.trashArtifacts([review], server.vardaAccount ?? "");
    expect(await signInWithGithub("author")).toBeNull();
  });

  test("a review made private or deleted disappears for an author who is signed in", async () => {
    await start();
    name(review);
    const cookie = await author();
    const seen = async () => ({
      open: (await call(cookie, `/api/artifacts/${review}`)).status,
      list: (await (await call(cookie, "/api/artifacts")).text()).includes(review),
      search: (await (await call(cookie, "/api/artifacts/search?q=walrus")).text()).includes(
        review,
      ),
    });
    const gone = { open: 404, list: false, search: false };
    expect(await seen()).toEqual({ open: 200, list: true, search: true });
    server.artifacts.setVisibility(review, "private", server.vardaAccount ?? "");
    expect(await seen()).toEqual(gone);
    server.artifacts.setVisibility(review, "shared", server.vardaAccount ?? "");
    server.trash.trashArtifacts([review], server.vardaAccount ?? "");
    expect(await seen()).toEqual(gone);
  });

  test("ends access when the author is removed", async () => {
    await start();
    name(review);
    const cookie = await author();
    name(review, null);
    expect((await call(cookie, `/api/artifacts/${review}`)).status).toBe(404);
  });

  test("is refused with the setting off, even for a recorded author", async () => {
    await start({ prAuthorAccess: false });
    server.database
      .query(
        "insert into artifactPrAuthors (artifactId, githubId, setBy, setAt) values (?, ?, ?, 0)",
      )
      .run(review, AUTHOR_ID, server.vardaAccount ?? "");
    expect(await signInWithGithub("author")).toBeNull();
    expect(() => name(review)).toThrow("Only Varda's account");
  });
});

test("a member outside the team opens the review of their own pull request", async () => {
  await start();
  const cookie = await server.signIn(OUTSIDER);
  const id = await userId(cookie);
  const open = () => call(cookie, `/api/artifacts/${review}`);
  expect((await open()).status).toBe(404);
  const context = await server.auth.$context;
  await context.internalAdapter.createAccount({
    userId: id,
    providerId: "github",
    accountId: AUTHOR_ID,
  });
  name(review);
  const { artifact } = (await (await open()).json()) as {
    artifact: { reviewOnly?: boolean; folder: unknown };
  };
  expect(artifact).toMatchObject({ reviewOnly: true, folder: null });
  expect((await call(cookie, `/api/artifacts/${otherReview}`)).status).toBe(404);
  // They stay a member, so they keep what members read.
  expect((await call(cookie, `/api/artifacts/${unfiled}`)).status).toBe(200);
  const move = await call(cookie, `/api/artifacts/${review}/organization`, "PATCH", {
    folderId: null,
  });
  expect(move.status).toBe(403);
});

test("Varda and the page learn who the author is once they sign in", async () => {
  await start();
  name(review);
  const viewer = { userId: server.vardaAccount ?? null };
  expect(server.artifacts.entries(review, viewer).prAuthorId).toBeNull();
  const cookie = await author();
  expect(server.artifacts.entries(review, viewer).prAuthorId).toBe(await userId(cookie));
  expect(server.artifacts.entries(otherReview, viewer).prAuthorId).toBeNull();
});

test("the author's marks reach Varda", async () => {
  await start();
  const schema = JSON.stringify({
    keys: { "status:{item}": { varda: true, value: { enum: ["confirmed", "wrong"] } } },
  });
  const { artifact } = await server.artifacts.upload({
    bytes: new TextEncoder().encode(
      `<!doctype html><title>Marked</title><script type="application/json" id="portego-entries">${schema}</script>`,
    ),
    filename: "marked.html",
    createdBy: server.vardaAccount ?? "",
    folderId: folder,
  });
  name(artifact.id);
  const mark = await call(await author(), `/api/artifacts/${artifact.id}/entries`, "PUT", {
    key: "status:I-01",
    value: "confirmed",
  });
  expect(mark.status).toBe(200);
  const events = server.vardaOutbox.backlog().map((row) => JSON.parse(row.data));
  expect(events).toMatchObject([{ artifactId: artifact.id, key: "status:I-01", change: "set" }]);
});

describe("what the author can do with the review", () => {
  type Method = {
    [K in keyof ArtifactService]: ArtifactService[K] extends (...args: never[]) => unknown
      ? K
      : never;
  }[keyof ArtifactService];

  // Every service method is listed, so a new one does not compile until
  // someone decides whether a pull request's author may use it.
  const METHODS: Record<Method, "allowed" | "refused" | "elsewhere"> = {
    get: "allowed",
    versions: "allowed",
    source: "allowed",
    markdown: "allowed",
    image: "allowed",
    comments: "allowed",
    readCommentIds: "allowed",
    markCommentsRead: "allowed",
    addComment: "allowed",
    deleteComment: "allowed",
    setCommentSolved: "allowed",
    reactToComment: "allowed",
    entries: "allowed",
    setEntry: "allowed",
    clearEntry: "allowed",
    requireEdit: "refused",
    upload: "refused",
    setVisibility: "refused",
    setStatus: "refused",
    setArchived: "refused",
    shareToken: "refused",
    canMakeLinkReadOnly: "refused",
    createShareLink: "refused",
    revokeShareLink: "refused",
    setPrAuthor: "refused",
    // Filters or answers per reader, tested above.
    list: "elsewhere",
    search: "elsewhere",
    canRead: "elsewhere",
    audience: "elsewhere",
    canSetPrAuthor: "elsewhere",
    // Takes no signed-in reader.
    reindexVersions: "elsewhere",
    sharedArtifact: "elsewhere",
    startGuest: "elsewhere",
    sharedEntries: "elsewhere",
    setGuestEntry: "elsewhere",
    clearGuestEntry: "elsewhere",
  };

  test("reads, comments, and answers, and changes nothing else", async () => {
    await start();
    name(review);
    const id = await userId(await author());
    const viewer = { userId: id };
    const service = server.artifacts;
    const version = service.get(review, viewer).currentVersionId;
    const thread = service.addComment(review, { authorId: id, body: "Why?" });
    const own = service.addComment(review, { authorId: id, body: "Mine" });
    const calls: Partial<Record<Method, () => unknown>> = {
      get: () => service.get(review, viewer),
      versions: () => service.versions(review, viewer),
      source: () => service.source(review, viewer),
      markdown: () => service.markdown(review, viewer),
      image: () => service.image(review, viewer, version, "none.png"),
      comments: () => service.comments(review, viewer),
      readCommentIds: () => service.readCommentIds(review, viewer),
      markCommentsRead: () => service.markCommentsRead(review, id, [thread.id]),
      addComment: () => service.addComment(review, { authorId: id, body: "Hello" }),
      deleteComment: () => service.deleteComment(review, own.id, id),
      setCommentSolved: () => service.setCommentSolved(review, thread.id, true, id),
      reactToComment: () =>
        service.reactToComment(review, thread.id, { emoji: "👍", reacted: true, actorId: id }),
      entries: () => service.entries(review, viewer),
      setEntry: () => service.setEntry(review, { authorId: id, key: "k", value: 1 }),
      clearEntry: () => service.clearEntry(review, { authorId: id, key: "k" }),
      requireEdit: () => service.requireEdit(review, id),
      upload: () =>
        service.upload({
          artifactId: review,
          bytes: new TextEncoder().encode("<!doctype html><title>x</title><p>x</p>"),
          filename: "x.html",
          createdBy: id,
        }),
      setVisibility: () => service.setVisibility(review, "private", id),
      setStatus: () => service.setStatus(review, "solved", id),
      setArchived: () => service.setArchived(review, true, id),
      shareToken: () => service.shareToken(review, id),
      canMakeLinkReadOnly: () => service.canMakeLinkReadOnly(review, id),
      createShareLink: () => service.createShareLink(review, id),
      revokeShareLink: () => service.revokeShareLink(review, id),
      setPrAuthor: () => service.setPrAuthor(review, "999", id),
    };

    const results: Record<string, string> = {};
    for (const [method, expected] of Object.entries(METHODS)) {
      const run = calls[method as Method];
      if (expected === "elsewhere") continue;
      try {
        if (!run) throw new Error(`${method} has no call`);
        await run();
        results[method] = "allowed";
      } catch (error) {
        const code = (error as { code?: string }).code;
        // The review has no image. Getting that far means the review opened.
        const missingImage = method === "image" && String(error).includes("No such image");
        results[method] = missingImage ? "allowed" : code === "FORBIDDEN" ? "refused" : `${error}`;
      }
    }
    expect(results).toEqual(
      Object.fromEntries(Object.entries(METHODS).filter(([, how]) => how !== "elsewhere")),
    );
    expect(() => server.trash.trashArtifacts([review], id)).toThrow("No such artifact");
  });

  test("hears about changes to that review only", async () => {
    await start();
    name(review);
    const id = await userId(await author());
    expect(server.artifacts.audience(review)(id)).toBe(true);
    expect(server.artifacts.audience(otherReview)(id)).toBe(false);
    expect(server.artifacts.canRead(review, { userId: id })).toBe(true);
    expect(server.artifacts.canRead(otherReview, { userId: id })).toBe(false);
  });
});

describe("set_artifact_pr_author", () => {
  const connect = async (cookie: string) =>
    authorizeClient(server, { cookie, clientId: await registerClient(server, cookie) });

  test("exists for Varda's account only, and takes a numeric id", async () => {
    await start();
    const vardaClient = await connect(varda);
    const login = await callTool(vardaClient, "set_artifact_pr_author", {
      id: review,
      githubId: "octocat",
    });
    expect(login.result?.isError).toBe(true);
    const set = await callTool(vardaClient, "set_artifact_pr_author", {
      id: review,
      githubId: AUTHOR_ID,
    });
    expect(set.result?.structuredContent).toEqual({ id: review, githubId: AUTHOR_ID });
    const cookie = await author();
    const entries = await callTool(vardaClient, "list_artifact_entries", { id: review });
    expect(entries.result?.structuredContent?.prAuthorId).toBe(await userId(cookie));

    for (const other of [admin, cookie]) {
      const client = await connect(other);
      const response = await client.call({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      const { result } = (await response.json()) as { result: { tools: { name: string }[] } };
      expect(result.tools.map((tool) => tool.name)).not.toContain("set_artifact_pr_author");
    }
  });

  test("an author's agent reads the review and cannot move or delete it", async () => {
    await start();
    name(review);
    const client = await connect(await author());
    const read = await callTool(client, "get_artifact_metadata", { id: review });
    expect(read.result?.structuredContent).toMatchObject({ id: review, folder: null });
    const refused = [
      ["set_artifact_organization", { id: review, folderId: null }],
      ["set_artifact_organization", { id: review, tagIds: [] }],
      ["set_artifact_status", { id: review, status: "solved" }],
      ["delete_artifact", { id: review }],
      ["create_public_link", { id: review }],
      ["get_artifact_metadata", { id: otherReview }],
    ] as const;
    for (const [tool, args] of refused) {
      const response = await callTool(client, tool, args);
      expect(response.result?.isError, `${tool} ${JSON.stringify(args)}`).toBe(true);
    }
  });
});
