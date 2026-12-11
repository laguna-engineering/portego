import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mintUploadTicket } from "../artifacts/tickets.ts";
import { TEST_BASE_URL } from "../auth/testing.ts";
import { createActivityStore } from "../storage/activity.ts";
import { createArtifactStore } from "../storage/artifacts.ts";
import { createTestServer, htmlFile, type TestServer, WORKSPACE_USER } from "../testing.ts";
import { ACTIVITY_WINDOW_MS } from "./routes.ts";

let server: TestServer;
/** A Person, who does things in the web app. */
let cookie: string;
/** B Person, who reads about them. */
let reader: string;

beforeEach(async () => {
  server = await createTestServer();
  cookie = await server.signIn();
  reader = await server.signIn({
    ...WORKSPACE_USER,
    sub: "google-subject-2",
    email: "other@acme.example",
    name: "B Person",
  });
});

afterEach(() => {
  server.cleanup();
});

const DAY_MS = 24 * 60 * 60 * 1000;

type Item = {
  id: string;
  kind: string;
  createdAt: string;
  actor: { id: string; name: string };
  artifact: { id: string; title: string };
  versionNumber?: number;
  reply?: boolean;
  change?: string;
  key?: string;
  commentId?: string;
  commentBody?: string;
  emoji?: string[];
  reactors?: number;
  reason: { kind: string; folder?: { id: string; name: string } } | null;
  seen: boolean;
};

function send(method: string, path: string, body: unknown, as = cookie) {
  return server.app.request(path, {
    method,
    headers: { cookie: as, origin: TEST_BASE_URL, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function upload(title: string, artifactId?: string, html = "<p>x</p>"): Promise<string> {
  const form = new FormData();
  form.set("file", htmlFile(html));
  form.set("title", title);
  if (artifactId) form.set("artifactId", artifactId);
  const res = await server.app.request("/api/artifacts", {
    method: "POST",
    headers: { cookie, origin: TEST_BASE_URL },
    body: form,
  });
  expect(res.status).toBeLessThan(300);
  return ((await res.json()) as { artifact: { id: string } }).artifact.id;
}

async function comment(
  artifactId: string,
  body: string,
  parentId?: string,
  as = cookie,
): Promise<string> {
  const res = await send("POST", `/api/artifacts/${artifactId}/comments`, { body, parentId }, as);
  expect(res.status).toBe(201);
  return ((await res.json()) as { comment: { id: string } }).comment.id;
}

async function userId(sessionCookie: string): Promise<string> {
  const session = await server.auth.api.getSession({
    headers: new Headers({ cookie: sessionCookie }),
  });
  return session?.user.id ?? "";
}

/** Defaults to everything visible, whatever the reader follows. */
async function feed(
  sessionCookie = reader,
  scope: "everyone" | "following" = "everyone",
): Promise<{ items: Item[]; readAt: string | null }> {
  const res = await server.app.request(`/api/activity?scope=${scope}`, {
    headers: { cookie: sessionCookie },
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { items: Item[]; readAt: string | null };
}

/** What a reader of the menu would be told, without ids and times. */
function told(item: Item): string {
  const detail =
    item.kind === "version.created"
      ? ` v${item.versionNumber}`
      : item.kind === "comment.created"
        ? item.reply
          ? " reply"
          : " root"
        : item.kind === "status.changed"
          ? ` ${item.change}`
          : item.kind === "entry.changed"
            ? ` ${item.key}`
            : item.kind === "link.changed" || item.kind === "thread.changed"
              ? ` ${item.change}`
              : "";
  return `${item.actor.name} ${item.kind}${detail} on ${item.artifact.title}`;
}

describe("feed", () => {
  test("lists new artifacts, versions, comments, and status changes, with who and where", async () => {
    const id = await upload("Plan");
    await upload("Plan", id);
    const root = await comment(id, "Looks right");
    await comment(id, "Agreed", root);
    await send("PATCH", `/api/artifacts/${id}/status`, { status: "solved" });
    await send("PATCH", `/api/artifacts/${id}/status`, { status: "open" });
    await send("PATCH", `/api/artifacts/${id}/archived`, { archived: true });
    await send("PATCH", `/api/artifacts/${id}/archived`, { archived: false });

    const { items } = await feed();

    expect(items.map(told).sort()).toEqual(
      [
        "A Person artifact.created on Plan",
        "A Person version.created v2 on Plan",
        "A Person comment.created root on Plan",
        "A Person comment.created reply on Plan",
        "A Person status.changed solved on Plan",
        "A Person status.changed reopened on Plan",
        "A Person status.changed archived on Plan",
        "A Person status.changed restored on Plan",
      ].sort(),
    );
  });

  test("puts the newest first", async () => {
    const id = await upload("Plan");
    const first = await comment(id, "First");
    const second = await comment(id, "Second");
    const now = Date.now();
    const setAt = server.database.query("update artifactComments set createdAt = ? where id = ?");
    setAt.run(now - 2000, first);
    setAt.run(now - 1000, second);
    server.database.query("update artifactVersions set createdAt = ?").run(now - 3000);

    const { items } = await feed();

    expect(items.map((item) => item.id)).toEqual([second, first, id]);
  });

  test("records a status change only when the status actually changes", async () => {
    const id = await upload("Plan");
    await send("PATCH", `/api/artifacts/${id}/status`, { status: "solved" });
    await send("PATCH", `/api/artifacts/${id}/status`, { status: "solved" });
    await send("PATCH", `/api/artifacts/${id}/archived`, { archived: false });

    const { items } = await feed();

    expect(items.filter((item) => item.kind === "status.changed").map(told)).toEqual([
      "A Person status.changed solved on Plan",
    ]);
  });

  test("records solving and reopening a thread only when its state changes", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?");
    const path = `/api/artifacts/${id}/comments/${root}`;
    await send("PATCH", path, { solved: true });
    await send("PATCH", path, { solved: true });
    await send("PATCH", path, { solved: false });

    const { items } = await feed();

    expect(items.filter((item) => item.kind === "thread.changed").map(told)).toEqual([
      "A Person thread.changed reopened on Plan",
      "A Person thread.changed solved on Plan",
    ]);
  });

  // The reply already reaches the thread's author; a second item for the
  // reopen would tell them the same thing twice.
  test("records no separate reopen when a reply reopens a thread", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?");
    await send("PATCH", `/api/artifacts/${id}/comments/${root}`, { solved: true });
    await comment(id, "Still unclear", root);

    const { items } = await feed();

    expect(items.filter((item) => item.kind === "thread.changed").map(told)).toEqual([
      "A Person thread.changed solved on Plan",
    ]);
  });

  test("drops a thread's changes once the thread is deleted", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Oops");
    await send("PATCH", `/api/artifacts/${id}/comments/${root}`, { solved: true });
    await server.app.request(`/api/artifacts/${id}/comments/${root}`, {
      method: "DELETE",
      headers: { cookie, origin: TEST_BASE_URL },
    });

    expect((await feed()).items.filter((item) => item.kind === "thread.changed")).toEqual([]);
  });

  test("leaves out anything older than the window", async () => {
    const id = await upload("Plan");
    const old = await comment(id, "Last week");
    const recent = await comment(id, "This week");
    const now = Date.now();
    const setAt = server.database.query("update artifactComments set createdAt = ? where id = ?");
    setAt.run(now - ACTIVITY_WINDOW_MS - DAY_MS, old);
    setAt.run(now - ACTIVITY_WINDOW_MS + DAY_MS, recent);

    const ids = (await feed()).items.map((item) => item.id);

    expect(ids).toContain(recent);
    expect(ids).not.toContain(old);
  });

  test("drops a comment once it is removed", async () => {
    const id = await upload("Plan");
    const removed = await comment(id, "Oops");
    await server.app.request(`/api/artifacts/${id}/comments/${removed}`, {
      method: "DELETE",
      headers: { cookie, origin: TEST_BASE_URL },
    });

    expect((await feed()).items.map((item) => item.id)).not.toContain(removed);
  });

  test("keeps the status history of an artifact merged into another", async () => {
    const into = await upload("Plan");
    const from = await upload("Plan, again");
    await send("PATCH", `/api/artifacts/${from}/status`, { status: "solved" });

    createArtifactStore({ database: server.database, dataDir: server.dataDir }).mergeInto(
      into,
      from,
    );

    const changes = (await feed()).items.filter((item) => item.kind === "status.changed");
    expect(changes.map(told)).toEqual(["A Person status.changed solved on Plan"]);
  });

  test("keeps the thread history of an artifact merged into another", async () => {
    const into = await upload("Plan");
    const from = await upload("Plan, again");
    const root = await comment(from, "Why this order?");
    await send("PATCH", `/api/artifacts/${from}/comments/${root}`, { solved: true });

    createArtifactStore({ database: server.database, dataDir: server.dataDir }).mergeInto(
      into,
      from,
    );

    const changes = (await feed()).items.filter((item) => item.kind === "thread.changed");
    expect(changes.map(told)).toEqual(["A Person thread.changed solved on Plan"]);
  });

  test("leaves out what the reader did in the web app, and only for them", async () => {
    const id = await upload("Plan");
    await upload("Plan", id);
    await comment(id, "Looks right");
    await send("PATCH", `/api/artifacts/${id}/status`, { status: "solved" });
    await send("PATCH", `/api/artifacts/${id}/archived`, { archived: true });

    expect((await feed(cookie)).items).toEqual([]);
    expect((await feed(reader)).items.map(told).sort()).toEqual(
      [
        "A Person artifact.created on Plan",
        "A Person version.created v2 on Plan",
        "A Person comment.created root on Plan",
        "A Person status.changed solved on Plan",
        "A Person status.changed archived on Plan",
      ].sort(),
    );
  });

  test("keeps what the reader's agent did under their account", async () => {
    const { ticket } = mintUploadTicket(server.signingSecret, await userId(cookie));
    const form = new FormData();
    form.set("file", htmlFile("<p>x</p>"));
    form.set("title", "Plan");
    const res = await server.app.request("/api/uploads", {
      method: "POST",
      headers: { authorization: `Bearer ${ticket}` },
      body: form,
    });
    const id = ((await res.json()) as { artifact: { id: string } }).artifact.id;
    // The MCP tools call the service directly, without the web app's flag.
    server.artifacts.addComment(id, { authorId: await userId(cookie), body: "Done" });
    server.artifacts.setStatus(id, "solved", await userId(cookie));

    expect((await feed(cookie)).items.map(told).sort()).toEqual(
      [
        "A Person artifact.created on Plan",
        "A Person comment.created root on Plan",
        "A Person status.changed solved on Plan",
      ].sort(),
    );
  });

  test("requires a signed-in user", async () => {
    expect((await server.app.request("/api/activity")).status).toBe(401);
  });
});

describe("following", () => {
  const following = async (sessionCookie = reader) =>
    (await feed(sessionCookie, "following")).items;

  async function watch(kind: "artifacts" | "folders", id: string, level: string, as = reader) {
    const res = await send("PUT", `/api/activity/subscriptions/${kind}/${id}`, { level }, as);
    expect(res.status).toBe(200);
    return ((await res.json()) as { subscription: unknown }).subscription;
  }

  async function folder(name: string, parentId?: string): Promise<string> {
    const res = await send("POST", "/api/folders", { name, parentId });
    expect(res.status).toBe(201);
    return ((await res.json()) as { folder: { id: string } }).folder.id;
  }

  async function file(artifactId: string, folderId: string) {
    const res = await send("PATCH", `/api/artifacts/${artifactId}/organization`, { folderId });
    expect(res.status).toBe(200);
  }

  test("is the default, and leaves out what the reader does not follow", async () => {
    await upload("Plan");

    expect(await following()).toEqual([]);
    const [item] = (await feed(reader)).items;
    expect(item?.reason).toBeNull();
  });

  test("follows what the reader uploaded, including through their agent", async () => {
    const { ticket } = mintUploadTicket(server.signingSecret, await userId(cookie));
    const form = new FormData();
    form.set("file", htmlFile("<p>x</p>"));
    form.set("title", "Plan");
    const res = await server.app.request("/api/uploads", {
      method: "POST",
      headers: { authorization: `Bearer ${ticket}` },
      body: form,
    });
    const id = ((await res.json()) as { artifact: { id: string } }).artifact.id;
    await comment(id, "Have a look", undefined, reader);

    const items = await following(cookie);
    expect(items.map((item) => [told(item), item.reason?.kind])).toEqual([
      ["B Person comment.created root on Plan", "uploaded"],
      ["A Person artifact.created on Plan", "uploaded"],
    ]);
  });

  test("follows what the reader commented on, from the comment on", async () => {
    const id = await upload("Plan");
    await comment(id, "Looks right", undefined, reader);
    await upload("Plan", id);

    expect((await following()).map((item) => [told(item), item.reason?.kind])).toEqual([
      ["A Person version.created v2 on Plan", "commented"],
      // Version 1 is in the window too. Following covers the whole artifact.
      ["A Person artifact.created on Plan", "commented"],
    ]);
  });

  test("keeps only new versions at the versions level", async () => {
    const id = await upload("Plan");
    await watch("artifacts", id, "versions");
    await comment(id, "Looks right");
    await send("PATCH", `/api/artifacts/${id}/status`, { status: "solved" });
    await upload("Plan", id);

    expect((await following()).map(told)).toEqual([
      "A Person version.created v2 on Plan",
      "A Person artifact.created on Plan",
    ]);
  });

  test("still brings replies to the reader's comments after they stop watching", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?", undefined, reader);
    await watch("artifacts", id, "none");
    await comment(id, "Another thread");
    await comment(id, "Because of the API", root);

    expect((await following()).map((item) => [told(item), item.reason?.kind])).toEqual([
      ["A Person comment.created reply on Plan", "reply"],
    ]);
  });

  test("tells the thread's author when someone solves it, whatever they follow", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?", undefined, reader);
    await watch("artifacts", id, "none");
    await send("PATCH", `/api/artifacts/${id}/comments/${root}`, { solved: true });

    expect((await following()).map((item) => [told(item), item.reason?.kind])).toEqual([
      ["A Person thread.changed solved on Plan", "thread"],
    ]);
  });

  test("keeps a level the reader chose when they comment", async () => {
    const id = await upload("Plan");
    await watch("artifacts", id, "versions");
    await comment(id, "One remark", undefined, reader);
    await comment(id, "Noted");

    // Still versions only, so the other comment stays out.
    expect((await following()).map(told)).toEqual(["A Person artifact.created on Plan"]);
  });

  test("lets a comment bring back someone who stopped watching", async () => {
    const id = await upload("Plan");
    await watch("artifacts", id, "none");
    await comment(id, "Back again", undefined, reader);

    const res = await server.app.request(`/api/activity/subscriptions/artifacts/${id}`, {
      headers: { cookie: reader },
    });
    expect(((await res.json()) as { subscription: unknown }).subscription).toMatchObject({
      level: "all",
      reason: "commented",
    });
  });

  test("covers a watched folder's subfolders, including artifacts filed there later", async () => {
    const research = await folder("Research");
    const pricing = await folder("Pricing", research);
    await watch("folders", research, "all");
    const id = await upload("Matrix");
    await file(id, pricing);

    const [item] = await following();
    expect(item?.reason).toEqual({ kind: "folder", folder: { id: research, name: "Research" } });
  });

  test("lets a subfolder or an artifact set its own level inside a watched folder", async () => {
    const research = await folder("Research");
    const noisy = await folder("Noisy", research);
    const kept = await folder("Kept", noisy);
    await watch("folders", research, "all");
    await watch("folders", noisy, "none");
    const muted = await upload("Muted");
    await file(muted, kept);
    const picked = await upload("Picked");
    await file(picked, kept);
    await watch("artifacts", picked, "all");

    expect((await following()).map(told)).toEqual(["A Person artifact.created on Picked"]);
  });

  test("reports where a level comes from, so the control can show an inherited one", async () => {
    const research = await folder("Research");
    const pricing = await folder("Pricing", research);
    await watch("folders", research, "versions");
    const id = await upload("Matrix");
    await file(id, pricing);
    const get = async (path: string) =>
      (
        (await (await server.app.request(path, { headers: { cookie: reader } })).json()) as {
          subscription: unknown;
        }
      ).subscription;

    const inherited = { folder: { id: research, name: "Research" }, level: "versions" };
    expect(await get(`/api/activity/subscriptions/artifacts/${id}`)).toEqual({
      level: null,
      reason: null,
      inherited,
    });
    expect(await get(`/api/activity/subscriptions/folders/${pricing}`)).toEqual({
      level: null,
      reason: null,
      inherited,
    });
  });

  test("keeps the reader following an artifact merged into another", async () => {
    const into = await upload("Plan");
    const from = await upload("Plan, again");
    await watch("artifacts", from, "all");

    createArtifactStore({ database: server.database, dataDir: server.dataDir }).mergeInto(
      into,
      from,
    );
    await upload("Plan", into);

    expect((await following()).map(told)).toContain("A Person version.created v3 on Plan");
  });

  test("hides someone else's private artifact and refuses an unknown level", async () => {
    const form = new FormData();
    form.set("file", htmlFile("<p>x</p>"));
    form.set("title", "Mine");
    form.set("visibility", "private");
    const res = await server.app.request("/api/artifacts", {
      method: "POST",
      headers: { cookie, origin: TEST_BASE_URL },
      body: form,
    });
    const id = ((await res.json()) as { artifact: { id: string } }).artifact.id;

    expect(
      (await send("PUT", `/api/activity/subscriptions/artifacts/${id}`, { level: "all" }, reader))
        .status,
    ).toBe(404);
    expect(
      (await send("PUT", `/api/activity/subscriptions/artifacts/${id}`, { level: "loud" })).status,
    ).toBe(400);
  });
});

describe("reactions", () => {
  async function react(artifactId: string, commentId: string, emoji: string, as: string) {
    return send(
      "PUT",
      `/api/artifacts/${artifactId}/comments/${commentId}/reactions`,
      { emoji, reacted: true },
      as,
    );
  }

  async function third(): Promise<string> {
    return server.signIn({
      ...WORKSPACE_USER,
      sub: "google-subject-3",
      email: "third@acme.example",
      name: "C Person",
    });
  }

  test("tells the comment's author in one item, naming who reacted last, whatever they follow", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?", undefined, reader);
    await send("PUT", `/api/activity/subscriptions/artifacts/${id}`, { level: "none" }, reader);
    const other = await third();
    await react(id, root, "👍", cookie);
    await react(id, root, "👍", other);
    await react(id, root, "🎉", other);

    const items = (await feed(reader, "following")).items;

    expect(items.map((item) => [item.id, item.kind, item.actor.name, item.reason?.kind])).toEqual([
      [`reaction:${root}`, "comment.reacted", "C Person", "reaction"],
    ]);
    expect(items[0]).toMatchObject({
      commentId: root,
      commentBody: "Why this order?",
      emoji: ["🎉", "👍"],
      reactors: 2,
    });
  });

  test("reaches nobody but the comment's author, not even someone watching everything", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?");
    await send("PUT", `/api/activity/subscriptions/artifacts/${id}`, { level: "all" }, reader);
    await react(id, root, "👍", await third());

    expect((await feed(reader, "following")).items.map(told)).toEqual([
      "A Person comment.created root on Plan",
      "A Person artifact.created on Plan",
    ]);
    expect((await feed(reader, "everyone")).items.map((item) => item.kind)).not.toContain(
      "comment.reacted",
    );
  });

  test("leaves out the author's own reactions", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?", undefined, reader);
    await react(id, root, "👍", reader);

    expect((await feed(reader)).items.map((item) => item.kind)).not.toContain("comment.reacted");
  });

  test("drops the item once every reaction is taken back", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?", undefined, reader);
    await react(id, root, "👍", cookie);
    await send(
      "PUT",
      `/api/artifacts/${id}/comments/${root}/reactions`,
      { emoji: "👍", reacted: false },
      cookie,
    );

    expect((await feed(reader)).items.map((item) => item.kind)).not.toContain("comment.reacted");
  });

  test("moves up and reads unread again when someone reacts after the author last looked", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Why this order?", undefined, reader);
    await react(id, root, "👍", cookie);
    const now = Date.now();
    server.database.query("update commentReactions set createdAt = ?").run(now - 2000);
    await send("POST", "/api/activity/read", {}, reader);
    await comment(id, "Another thread", undefined, cookie);
    server.database
      .query("update artifactComments set createdAt = ? where body = ?")
      .run(now - 1000, "Another thread");

    await react(id, root, "🙏", await third());

    const { items, readAt } = await feed(reader);
    expect(items[0]?.id).toBe(`reaction:${root}`);
    expect(Date.parse(items[0]?.createdAt ?? "")).toBeGreaterThan(Date.parse(readAt ?? ""));
  });
});

describe("entries", () => {
  const SCHEMA = {
    keys: {
      "note:{item}": { value: { type: "string", format: "comment" } },
      "quiet:{item}": { notify: false, value: { type: "string", format: "comment" } },
      "vote:{item}": { value: { enum: ["up", "down"] } },
      "pick:{item}": { notify: true, value: { enum: ["A", "B"] } },
    },
  };
  const PAGE = `<script type="application/json" id="portego-entries">${JSON.stringify(SCHEMA)}</script>`;

  const page = () => upload("Board", undefined, PAGE);

  async function write(artifactId: string, key: string, value: unknown) {
    const res = await send("PUT", `/api/artifacts/${artifactId}/entries`, { key, value });
    expect(res.status).toBe(200);
  }

  const entryItems = async (sessionCookie = reader) =>
    (await feed(sessionCookie)).items.filter((item) => item.kind === "entry.changed");

  test("lists text written like a comment and keys the page opts in, and nothing else", async () => {
    const id = await page();
    await write(id, "note:P-01", "Needs a test");
    await write(id, "quiet:P-01", "Seen it");
    await write(id, "vote:P-01", "up");
    await write(id, "pick:P-01", "A");

    expect((await entryItems()).map(told).sort()).toEqual(
      [
        "A Person entry.changed note:P-01 on Board",
        "A Person entry.changed pick:P-01 on Board",
      ].sort(),
    );
  });

  test("moves an entry up under a new id when its value changes, but not when the same value is written again", async () => {
    const id = await page();
    await write(id, "note:P-01", "First");
    const at = Date.now() - 60_000;
    server.database.query("update artifactEntries set notifiedAt = ?").run(at);

    const [first] = await entryItems();

    await write(id, "note:P-01", "First");
    const [same] = await entryItems();
    expect(same?.id).toBe(first?.id);
    expect(Date.parse(same?.createdAt ?? "")).toBe(at);

    // A new id tells a client that has seen the first value that this one is new.
    await write(id, "note:P-01", "Second");
    const items = await entryItems();
    expect(items).toHaveLength(1);
    expect(items[0]?.id).not.toBe(first?.id);
    expect(Date.parse(items[0]?.createdAt ?? "")).toBeGreaterThan(at);
  });

  test("drops an entry once it is cleared", async () => {
    const id = await page();
    await write(id, "note:P-01", "Oops");
    await server.app.request(`/api/artifacts/${id}/entries?key=note:P-01`, {
      method: "DELETE",
      headers: { cookie, origin: TEST_BASE_URL },
    });

    expect(await entryItems()).toEqual([]);
  });

  test("leaves out what the reader wrote in the page, but keeps what their agent wrote", async () => {
    const id = await page();
    await write(id, "note:P-01", "From the page");
    expect(await entryItems(cookie)).toEqual([]);

    // The MCP tools call the service directly, without the web app's flag.
    server.artifacts.setEntry(id, { authorId: await userId(cookie), key: "note:P-02", value: "x" });
    expect((await entryItems(cookie)).map(told)).toEqual([
      "A Person entry.changed note:P-02 on Board",
    ]);
  });

  test("announces which changes reach the feed, so open bells reload only for those", async () => {
    const id = await page();
    const events: unknown[] = [];
    const stop = server.events.subscribe((event) => events.push(event));
    await write(id, "vote:P-01", "up");
    await write(id, "note:P-01", "Hello");
    await write(id, "note:P-01", "Hello");
    stop();

    expect(events).toEqual([
      { type: "entry.changed", artifactId: id },
      { type: "entry.changed", artifactId: id, activity: true },
      { type: "entry.changed", artifactId: id },
    ]);
  });
});

describe("read marker", () => {
  test("starts unset, is set on read, and belongs to one person", async () => {
    expect((await feed(cookie)).readAt).toBeNull();

    const res = await send("POST", "/api/activity/read", {});
    expect(res.status).toBe(200);
    const { readAt } = (await res.json()) as { readAt: string };

    expect((await feed(cookie)).readAt).toBe(readAt);
    expect((await feed(reader)).readAt).toBeNull();
  });

  test("tells the person's other pages, so their bells reload", async () => {
    const events: unknown[] = [];
    const stop = server.events.subscribe((event) => events.push(event));
    await send("POST", "/api/activity/read", {});
    stop();

    expect(events).toEqual([{ type: "activity.read", userId: await userId(cookie) }]);
  });

  test("never moves back, so a slow request cannot mark read items unread again", async () => {
    const store = createActivityStore({ database: server.database });
    const id = await userId(cookie);

    store.markRead(id, 2000);
    store.markRead(id, 1000);

    expect(store.readAt(id)?.getTime()).toBe(2000);
  });
});

describe("seen versions", () => {
  function markSeen(artifactId: string, versionNumber: unknown, as = reader) {
    return send("POST", `/api/activity/read/artifacts/${artifactId}`, { versionNumber }, as);
  }

  async function seen(sessionCookie = reader): Promise<string[]> {
    return (await feed(sessionCookie)).items.filter((item) => item.seen).map(told);
  }

  test("reads what the reader saw on the page, and not what came after the visit", async () => {
    const id = await upload("Plan");
    await upload("Plan", id);
    await comment(id, "Looks right");
    await upload("Other");

    const res = await markSeen(id, 2);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ versionNumber: 2 });
    // The visit and the next comment must not share a millisecond.
    await Bun.sleep(2);
    await upload("Plan", id);
    await comment(id, "One more thing");

    expect((await seen()).sort()).toEqual([
      "A Person artifact.created on Plan",
      "A Person comment.created root on Plan",
      "A Person version.created v2 on Plan",
    ]);
  });

  test("leaves a newer upload unread when the page still shows an older version", async () => {
    const id = await upload("Plan");
    await upload("Plan", id);
    await markSeen(id, 1);
    await Bun.sleep(2);

    // The page records a visit again when a comment arrives, still on version 1.
    await comment(id, "Looks right");
    await Bun.sleep(2);
    await markSeen(id, 1);

    expect((await seen()).sort()).toEqual([
      "A Person artifact.created on Plan",
      "A Person comment.created root on Plan",
    ]);
  });

  test("counts the reader's own uploads seen, from any channel", async () => {
    const id = await upload("Plan");
    const { ticket } = mintUploadTicket(server.signingSecret, await userId(cookie));
    const form = new FormData();
    form.set("file", htmlFile("<p>y</p>"));
    form.set("title", "Plan");
    form.set("artifactId", id);
    const res = await server.app.request("/api/uploads", {
      method: "POST",
      headers: { authorization: `Bearer ${ticket}` },
      body: form,
    });
    expect(res.status).toBeLessThan(300);
    await comment(id, "Done", undefined, reader);

    // An upload is not a visit, so the reader's comment stays unread.
    expect((await feed(cookie)).items.filter((item) => item.seen).map(told)).toEqual([
      "A Person version.created v2 on Plan",
    ]);
  });

  test("belongs to one person", async () => {
    const id = await upload("Plan");
    await upload("Plan", id);

    expect((await markSeen(id, 2, cookie)).status).toBe(200);

    expect(await seen()).toEqual([]);
  });

  test("forgets what was seen on merged artifacts, so a renumbered upload never reads as seen", async () => {
    const into = await upload("Plan");
    const from = await upload("Plan, again");
    await upload("Plan", into);
    await markSeen(into, 2);

    // The upload of "Plan, again" falls between the two of "Plan" and becomes version 2.
    createArtifactStore({ database: server.database, dataDir: server.dataDir }).mergeInto(
      into,
      from,
    );

    expect(await seen()).toEqual([]);
  });

  test("never moves back, so a slow request cannot mark seen versions unread again", async () => {
    const id = await upload("Plan");
    await upload("Plan", id);
    await markSeen(id, 2);

    const res = await markSeen(id, 1);

    expect(await res.json()).toEqual({ versionNumber: 2 });
    expect(await seen()).toContain("A Person version.created v2 on Plan");
  });

  test("refuses a version that does not exist, someone else's private artifact, and a bad number", async () => {
    const id = await upload("Plan");
    const form = new FormData();
    form.set("file", htmlFile("<p>x</p>"));
    form.set("title", "Mine");
    form.set("visibility", "private");
    const res = await server.app.request("/api/artifacts", {
      method: "POST",
      headers: { cookie, origin: TEST_BASE_URL },
      body: form,
    });
    const hidden = ((await res.json()) as { artifact: { id: string } }).artifact.id;

    expect((await markSeen(id, 2)).status).toBe(404);
    expect((await markSeen(hidden, 1)).status).toBe(404);
    expect((await markSeen(id, 0)).status).toBe(400);
    expect((await markSeen(id, "1")).status).toBe(400);
    expect((await markSeen(id, undefined)).status).toBe(400);
  });

  test("tells the reader's other pages, and says nothing when it refuses", async () => {
    const id = await upload("Plan");
    const events: unknown[] = [];
    const stop = server.events.subscribe((event) => events.push(event));
    await markSeen(id, 2);
    await markSeen(id, 0);
    await markSeen(id, 1);
    stop();

    expect(events).toEqual([{ type: "activity.read", userId: await userId(reader) }]);
  });
});

describe("what the folder view shows the reader", () => {
  type Listed = {
    title: string;
    seenVersion: number | null;
    commentCount: number;
    newCommentCount: number;
  };

  async function listed(as = reader): Promise<Listed[]> {
    const res = await server.app.request("/api/artifacts", { headers: { cookie: as } });
    expect(res.status).toBe(200);
    const page = (await res.json()) as { items: Listed[] };
    return page.items.map(({ title, seenVersion, commentCount, newCommentCount }) => ({
      title,
      seenVersion,
      commentCount,
      newCommentCount,
    }));
  }

  test("counts an artifact the reader never opened as unread, with every comment new", async () => {
    const id = await upload("Plan");
    await comment(id, "Looks right");

    expect(await listed()).toEqual([
      { title: "Plan", seenVersion: null, commentCount: 1, newCommentCount: 1 },
    ]);
  });

  test("counts comments by others in open threads as new, and the reader's own never", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Looks right");
    server.artifacts.setCommentSolved(id, root, true, await userId(cookie));
    await upload("Plan", id);
    await comment(id, "One more thing");
    await comment(id, "Mine", undefined, reader);

    expect(await listed()).toEqual([
      { title: "Plan", seenVersion: null, commentCount: 3, newCommentCount: 1 },
    ]);
  });

  // The comments badge in the artifact counts the same way, so the two agree.
  test("keeps a comment new after a visit, until it appeared in the reader's comments panel", async () => {
    const id = await upload("Plan");
    const first = await comment(id, "Looks right");
    await comment(id, "One more thing");
    await send("POST", `/api/activity/read/artifacts/${id}`, { versionNumber: 1 }, reader);
    expect((await listed())[0]?.newCommentCount).toBe(2);

    const res = await send("POST", `/api/artifacts/${id}/comments/read`, { ids: [first] }, reader);
    expect(res.status).toBe(204);

    expect((await listed())[0]?.newCommentCount).toBe(1);
    const thread = await server.app.request(`/api/artifacts/${id}/comments`, {
      headers: { cookie: reader },
    });
    expect(((await thread.json()) as { readIds: string[] }).readIds).toEqual([first]);
    // Read state is the reader's own: the uploader still has nothing new.
    expect((await listed(cookie))[0]?.newCommentCount).toBe(0);
  });

  test("counts a new reply as new even when its thread's root was read", async () => {
    const id = await upload("Plan");
    const root = await comment(id, "Looks right");
    await send("POST", `/api/artifacts/${id}/comments/read`, { ids: [root] }, reader);
    await comment(id, "Actually, one thing", root);

    expect((await listed())[0]?.newCommentCount).toBe(1);
  });

  test("ignores the id of a comment on another artifact", async () => {
    const plan = await upload("Plan");
    const other = await upload("Other");
    const elsewhere = await comment(other, "Elsewhere");

    const res = await send(
      "POST",
      `/api/artifacts/${plan}/comments/read`,
      { ids: [elsewhere] },
      reader,
    );

    expect(res.status).toBe(204);
    expect((await listed()).find((item) => item.title === "Other")?.newCommentCount).toBe(1);
  });

  test("refuses to mark comments read on an artifact that does not exist", async () => {
    const res = await send("POST", "/api/artifacts/nope/comments/read", { ids: [] }, reader);
    expect(res.status).toBe(404);
  });

  test("refuses ids that are not a list of strings", async () => {
    const id = await upload("Plan");
    const res = await send("POST", `/api/artifacts/${id}/comments/read`, { ids: "all" }, reader);
    expect(res.status).toBe(400);
  });

  test("counts the uploader's own upload seen without counting it a visit", async () => {
    const id = await upload("Plan");
    await comment(id, "Have a look", undefined, reader);

    expect(await listed(cookie)).toEqual([
      { title: "Plan", seenVersion: 1, commentCount: 1, newCommentCount: 1 },
    ]);
  });
});
