import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { TestClaims } from "../auth/testing.ts";
import { authorizeClient, callTool, registerClient } from "../mcp/testing.ts";
import { createArtifactStore } from "../storage/artifacts.ts";
import { pngBytes } from "../storage/testing.ts";
import {
  createLiveTestServer,
  createTestServer,
  htmlFile,
  type LiveTestServer,
  type TestServer,
  WORKSPACE_USER,
} from "../testing.ts";

const OTHER: TestClaims = {
  ...WORKSPACE_USER,
  sub: "subject-other",
  email: "other@acme.example",
  name: "Other",
};

let server: TestServer;
let mine: string;
let theirs: string;

beforeEach(async () => {
  server = await createTestServer({ publicLinks: true, privateArtifacts: true });
  mine = await server.signIn();
  theirs = await server.signIn(OTHER);
});

afterEach(() => server.cleanup());

type Init = { method?: string; body?: unknown };

function call(cookie: string, path: string, init: Init = {}) {
  return server.app.request(path, {
    method: init.method ?? "GET",
    headers: { cookie, origin: server.baseURL, "content-type": "application/json" },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

async function json<T>(cookie: string, path: string, init: Init = {}): Promise<T> {
  const res = await call(cookie, path, init);
  expect(res.status, `${init.method ?? "GET"} ${path}`).toBeLessThan(300);
  return (await res.json()) as T;
}

async function remove(cookie: string, path: string) {
  expect((await call(cookie, path, { method: "DELETE" })).status, path).toBe(204);
}

async function restore(cookie: string, path: string) {
  const res = await call(cookie, path, { method: "POST" });
  expect(res.status, `${path} ${res.status === 204 ? "" : await res.text()}`).toBe(204);
}

function uploadForm(cookie: string, fields: Record<string, string>) {
  const form = new FormData();
  form.set("file", htmlFile("<p>quarterly figures</p>"));
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return server.app.request("/api/artifacts", {
    method: "POST",
    headers: { cookie, origin: server.baseURL },
    body: form,
  });
}

async function upload(cookie: string, fields: Record<string, string>): Promise<string> {
  const res = await uploadForm(cookie, fields);
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { artifact: { id: string } }).artifact.id;
}

async function createFolder(name: string, parentId?: string): Promise<string> {
  const { folder } = await json<{ folder: { id: string } }>(mine, "/api/folders", {
    method: "POST",
    body: { name, ...(parentId ? { parentId } : {}) },
  });
  return folder.id;
}

async function titles(cookie: string): Promise<string[]> {
  const page = await json<{ items: { title: string }[] }>(cookie, "/api/artifacts");
  return page.items.map((item) => item.title).sort();
}

async function folders(cookie: string) {
  return (
    await json<{ folders: { id: string; name: string; parentId: string | null }[] }>(
      cookie,
      "/api/folders",
    )
  ).folders;
}

async function trash(cookie: string) {
  return json<{
    folders: { id: string; name: string }[];
    artifacts: { id: string; title: string }[];
  }>(cookie, "/api/trash");
}

describe("a deleted artifact", () => {
  test("is gone from every route until it is restored, then works again with its link", async () => {
    const id = await upload(mine, { title: "Figures" });
    const { url } = await json<{ url: string }>(mine, `/api/artifacts/${id}/link`, {
      method: "POST",
    });
    const token = new URL(url).pathname.split("/").at(-1);

    await remove(theirs, `/api/artifacts/${id}`);

    for (const path of [
      `/api/artifacts/${id}`,
      `/api/artifacts/${id}/versions`,
      `/api/artifacts/${id}/comments`,
      `/api/artifacts/${id}/entries`,
      `/api/artifacts/${id}/markdown`,
      `/api/artifacts/${id}/source`,
      `/api/artifacts/${id}/link`,
      `/api/shared/${token}`,
    ]) {
      expect((await call(mine, path)).status, path).toBe(404);
    }
    for (const [method, path, body] of [
      ["PATCH", `/api/artifacts/${id}/status`, { status: "solved" }],
      ["PATCH", `/api/artifacts/${id}/archived`, { archived: true }],
      ["POST", `/api/artifacts/${id}/comments`, { body: "hello" }],
      ["DELETE", `/api/artifacts/${id}`, undefined],
    ] as const) {
      expect((await call(mine, path, { method, body })).status, `${method} ${path}`).toBe(404);
    }
    expect((await uploadForm(mine, { title: "Figures", artifactId: id })).status).toBe(404);
    expect(await titles(mine)).toEqual([]);
    const search = await json<{ total: number; content: unknown[] }>(
      mine,
      "/api/artifacts/search?q=quarterly",
    );
    expect(search).toMatchObject({ total: 0, content: [] });
    expect(
      (await json<{ rootArtifactCount: number }>(mine, "/api/folders")).rootArtifactCount,
    ).toBe(0);
    // Its title is free while it is in the trash.
    expect((await uploadForm(mine, { title: "Figures" })).status).toBe(201);

    expect((await trash(mine)).artifacts.map((artifact) => artifact.id)).toEqual([id]);
    await restore(mine, `/api/trash/artifacts/${id}/restore`);
    expect((await call(mine, `/api/artifacts/${id}`)).status).toBe(200);
    expect((await call(mine, `/api/shared/${token}`)).status).toBe(200);
    expect((await trash(mine)).artifacts).toEqual([]);
  });

  test("tells its creator, whatever they follow, that someone deleted it and restored it", async () => {
    const id = await upload(mine, { title: "Figures" });
    await json(mine, `/api/activity/subscriptions/artifacts/${id}`, {
      method: "PUT",
      body: { level: "none" },
    });
    await remove(theirs, `/api/artifacts/${id}`);
    await restore(theirs, `/api/trash/artifacts/${id}/restore`);

    const feed = await json<{
      items: { kind: string; change?: string; actor: { name: string } }[];
    }>(mine, "/api/activity");
    expect(
      feed.items
        .filter((item) => item.kind === "trash.changed")
        .map((item) => [item.change, item.actor.name]),
    ).toEqual([
      ["restored", "Other"],
      ["trashed", "Other"],
    ]);
  });

  test("is not in the trash of someone who could not read it", async () => {
    const id = await upload(mine, { title: "Diary", visibility: "private" });
    await remove(mine, `/api/artifacts/${id}`);
    expect((await trash(theirs)).artifacts).toEqual([]);
    expect(
      (await call(theirs, `/api/trash/artifacts/${id}/restore`, { method: "POST" })).status,
    ).toBe(403);
  });
});

describe("a deleted folder", () => {
  test("takes its subfolders and their artifacts, and sends other people's private ones to their Home", async () => {
    const reports = await createFolder("Reports");
    const q3 = await createFolder("Q3", reports);
    await upload(mine, { title: "Summary", folderId: q3 });
    await upload(theirs, { title: "Notes", folderId: reports });
    await upload(theirs, { title: "Budget", folderId: reports, visibility: "private" });

    await remove(mine, `/api/folders/${reports}`);

    expect(await folders(mine)).toEqual([]);
    expect(await titles(mine)).toEqual([]);
    expect(await titles(theirs)).toEqual(["Budget"]);
    const budget = await json<{ artifact: { folder: unknown } }>(
      theirs,
      `/api/artifacts/${(await json<{ items: { id: string }[] }>(theirs, "/api/artifacts")).items[0]?.id}`,
    );
    expect(budget.artifact.folder).toBeNull();
    // The folder stands for what was deleted with it.
    expect(await trash(mine)).toMatchObject({ folders: [{ name: "Reports" }], artifacts: [] });

    await restore(theirs, `/api/trash/folders/${reports}/restore`);
    expect((await folders(mine)).map((folder) => folder.name).sort()).toEqual(["Q3", "Reports"]);
    expect(await titles(mine)).toEqual(["Notes", "Summary"]);
    expect(await titles(theirs)).toEqual(["Budget", "Notes", "Summary"]);
  });

  test("shows in the feed as one item for everything one delete trashed", async () => {
    const reports = await createFolder("Reports");
    for (const title of ["One", "Two", "Three"]) await upload(mine, { title, folderId: reports });
    await remove(theirs, `/api/folders/${reports}`);

    const feed = await json<{ items: { kind: string; count?: number }[] }>(mine, "/api/activity");
    expect(feed.items.filter((item) => item.kind === "trash.changed")).toMatchObject([
      { count: 3 },
    ]);
    // Done in the app, so the person who did it does not see it.
    const own = await json<{ items: { kind: string }[] }>(theirs, "/api/activity?scope=everyone");
    expect(own.items.filter((item) => item.kind === "trash.changed")).toEqual([]);
  });

  test("is not found by search", async () => {
    const reports = await createFolder("Reports");
    await remove(mine, `/api/folders/${reports}`);
    const search = await json<{ folders: unknown[] }>(mine, "/api/artifacts/search?q=reports");
    expect(search.folders).toEqual([]);
  });

  test("brings back only what was deleted with it, so an artifact deleted earlier stays in the trash", async () => {
    const reports = await createFolder("Reports");
    const early = await upload(mine, { title: "Early", folderId: reports });
    await upload(mine, { title: "Later", folderId: reports });
    await remove(mine, `/api/artifacts/${early}`);
    await remove(mine, `/api/folders/${reports}`);

    await restore(mine, `/api/trash/folders/${reports}/restore`);
    expect(await titles(mine)).toEqual(["Later"]);
    expect((await trash(mine)).artifacts.map((artifact) => artifact.title)).toEqual(["Early"]);
  });

  test("frees its name, and is not restored next to a folder that took it", async () => {
    const reports = await createFolder("Reports");
    await remove(mine, `/api/folders/${reports}`);
    const replacement = await createFolder("reports");

    const clash = await call(mine, `/api/trash/folders/${reports}/restore`, { method: "POST" });
    expect(clash.status).toBe(400);
    const { error } = (await clash.json()) as { error: { message: string } };
    expect(error.message).toBe(
      "A folder named Reports already exists there. Rename it, then restore this one.",
    );

    await json(mine, `/api/folders/${replacement}`, { method: "PATCH", body: { name: "New" } });
    await restore(mine, `/api/trash/folders/${reports}/restore`);
    expect((await folders(mine)).map((folder) => folder.name).sort()).toEqual(["New", "Reports"]);
  });

  test("lets a subfolder or an artifact in it be restored alone, at the top level or in Home", async () => {
    const reports = await createFolder("Reports");
    const q3 = await createFolder("Q3", reports);
    const memo = await upload(mine, { title: "Memo", folderId: reports });
    await remove(mine, `/api/artifacts/${memo}`);
    await remove(mine, `/api/folders/${q3}`);
    await remove(mine, `/api/folders/${reports}`);

    await restore(mine, `/api/trash/folders/${q3}/restore`);
    await restore(mine, `/api/trash/artifacts/${memo}/restore`);
    expect(await folders(mine)).toMatchObject([{ id: q3, parentId: null }]);
    const restored = await json<{ artifact: { folder: unknown } }>(mine, `/api/artifacts/${memo}`);
    expect(restored.artifact.folder).toBeNull();
    expect((await trash(mine)).folders.map((folder) => folder.name)).toEqual(["Reports"]);
  });

  test("cannot be renamed, filed into or deleted again while it is in the trash", async () => {
    const reports = await createFolder("Reports");
    const id = await upload(mine, { title: "Memo" });
    await remove(mine, `/api/folders/${reports}`);

    for (const [method, path, body] of [
      ["PATCH", `/api/folders/${reports}`, { name: "Renamed" }],
      ["POST", "/api/folders", { name: "Inside", parentId: reports }],
      ["PATCH", `/api/artifacts/${id}/organization`, { folderId: reports }],
      ["DELETE", `/api/folders/${reports}`, undefined],
    ] as const) {
      expect((await call(mine, path, { method, body })).status, `${method} ${path}`).toBe(404);
    }
  });
});

describe("the web app's view", () => {
  test("previews a folder delete with what the person can see, never other people's private artifacts", async () => {
    const reports = await createFolder("Reports");
    const q3 = await createFolder("Q3", reports);
    await upload(mine, { title: "Summary", folderId: q3 });
    await upload(theirs, { title: "Notes", folderId: reports });
    await upload(theirs, { title: "Budget", folderId: reports, visibility: "private" });

    expect(await json(mine, `/api/folders/${reports}/deletion`)).toEqual({
      folderCount: 1,
      artifactCount: 2,
      othersArtifactCount: 1,
    });
  });

  test("lists a deleted folder with where it was and what went with it", async () => {
    const research = await createFolder("Research");
    const reports = await createFolder("Reports", research);
    await createFolder("Q3", reports);
    await upload(mine, { title: "Summary", folderId: reports });
    const memo = await upload(mine, { title: "Memo", folderId: research });
    await remove(mine, `/api/artifacts/${memo}`);
    await remove(mine, `/api/folders/${reports}`);

    expect(await trash(mine)).toMatchObject({
      folders: [{ name: "Reports", parentName: "Research", folderCount: 1, artifactCount: 1 }],
      artifacts: [{ title: "Memo", folderName: "Research" }],
    });
  });

  test("counts in a deleted folder only what each reader could read", async () => {
    const reports = await createFolder("Reports");
    await upload(mine, { title: "Summary", folderId: reports });
    await upload(mine, { title: "Diary", folderId: reports, visibility: "private" });
    await remove(mine, `/api/folders/${reports}`);

    expect((await trash(mine)).folders).toMatchObject([{ name: "Reports", artifactCount: 2 }]);
    expect((await trash(theirs)).folders).toMatchObject([{ name: "Reports", artifactCount: 1 }]);
  });

  test("deletes and restores several artifacts as one change", async () => {
    const one = await upload(mine, { title: "One" });
    const two = await upload(mine, { title: "Two" });
    const body = { ids: [one, two] };
    expect((await call(theirs, "/api/trash/artifacts", { method: "POST", body })).status).toBe(204);
    expect(await titles(mine)).toEqual([]);
    expect(
      (await call(theirs, "/api/trash/artifacts/restore", { method: "POST", body })).status,
    ).toBe(204);
    expect(await titles(mine)).toEqual(["One", "Two"]);

    const feed = await json<{ items: { kind: string; change?: string; count?: number }[] }>(
      mine,
      "/api/activity",
    );
    expect(
      feed.items
        .filter((item) => item.kind === "trash.changed")
        .map((item) => [item.change, item.count]),
    ).toEqual([
      ["restored", 2],
      ["trashed", 2],
    ]);
  });

  test("deletes none of several artifacts when one of them cannot be read", async () => {
    const one = await upload(mine, { title: "One" });
    const diary = await upload(mine, { title: "Diary", visibility: "private" });
    const res = await call(theirs, "/api/trash/artifacts", {
      method: "POST",
      body: { ids: [one, diary] },
    });
    expect(res.status).toBe(403);
    expect(await titles(mine)).toEqual(["Diary", "One"]);
  });
});

describe("agents", () => {
  let live: LiveTestServer;

  beforeEach(async () => {
    server.cleanup();
    live = await createLiveTestServer();
    server = live;
    mine = await live.signIn();
  });
  afterEach(() => live.stop());

  test("delete a folder with write access only, list the trash, and restore it", async () => {
    const reports = await createFolder("Reports");
    await upload(mine, { title: "Summary", folderId: reports });
    const reader = await authorizeClient(live, {
      cookie: mine,
      clientId: await registerClient(live, mine, "artifacts:read"),
      scope: "artifacts:read",
    });
    expect((await callTool(reader, "delete_folder", { id: reports })).result?.isError).toBe(true);
    expect(await titles(mine)).toEqual(["Summary"]);

    const writer = await authorizeClient(live, {
      cookie: mine,
      clientId: await registerClient(live, mine),
    });
    await callTool(writer, "delete_folder", { id: reports });
    expect(await titles(mine)).toEqual([]);
    const listed = await callTool(writer, "list_trash");
    expect(listed.result?.structuredContent).toMatchObject({
      folders: [{ id: reports, name: "Reports" }],
      artifacts: [],
    });
    await callTool(writer, "restore_folder", { id: reports });
    expect(await titles(mine)).toEqual(["Summary"]);
  });
});

describe("purging the trash", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  beforeEach(async () => {
    server.cleanup();
    server = await createTestServer({
      publicLinks: true,
      privateArtifacts: true,
      admins: [WORKSPACE_USER.email ?? ""],
    });
    mine = await server.signIn();
    theirs = await server.signIn(OTHER);
  });

  async function uploadWithImage(
    cookie: string,
    title: string,
    seed: string,
    folderId?: string,
  ): Promise<string> {
    const form = new FormData();
    form.set("file", htmlFile('<p>quarterly figures</p><img src="images/chart.png">'));
    form.set("title", title);
    if (folderId) form.set("folderId", folderId);
    form.append("image", new File([pngBytes(seed)], "chart.png", { type: "image/png" }));
    const res = await server.app.request("/api/artifacts", {
      method: "POST",
      headers: { cookie, origin: server.baseURL },
      body: form,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as { artifact: { id: string } }).artifact.id;
  }

  function age(days: number) {
    const at = Date.now() - days * DAY_MS;
    server.database.query("update artifacts set trashedAt = ? where trashedAt is not null").run(at);
    server.database.query("update folders set trashedAt = ? where trashedAt is not null").run(at);
  }

  function files(artifactId: string) {
    const column = (sql: string) =>
      (server.database.query(sql).values(artifactId) as [string][]).map(([key]) => key);
    return {
      versions: column("select storageKey from artifactVersions where artifactId = ?").map((key) =>
        join(server.dataDir, "artifacts", key),
      ),
      images: column(
        `select artifactImages.storageKey from artifactImages
         join artifactVersions on artifactVersions.id = artifactImages.versionId
         where artifactVersions.artifactId = ?`,
      ).map((key) => join(server.dataDir, "images", key)),
    };
  }

  function count(sql: string, ...params: string[]): number {
    return (server.database.query(sql).get(...params) as { n: number }).n;
  }

  test("deletes for good, with files and search text, what was deleted over 30 days ago, and keeps the rest", async () => {
    const reports = await createFolder("Reports");
    const q3 = await createFolder("Q3", reports);
    const old = await uploadWithImage(mine, "Old figures", "a", q3);
    await json(mine, `/api/artifacts/${old}/comments`, { method: "POST", body: { body: "hello" } });
    const oldFiles = files(old);
    await remove(mine, `/api/folders/${reports}`);
    age(31);
    const recent = await upload(mine, { title: "Recent" });
    await remove(mine, `/api/artifacts/${recent}`);
    server.database
      .query("update artifacts set trashedAt = ? where id = ?")
      .run(Date.now() - 29 * DAY_MS, recent);

    expect(await server.trash.purgeExpired()).toEqual({ folderCount: 2, artifactCount: 1 });

    expect(count("select count(*) as n from artifacts where id = ?", old)).toBe(0);
    expect(count("select count(*) as n from folders where id in (?, ?)", reports, q3)).toBe(0);
    expect(count("select count(*) as n from artifactTrashChanges where artifactId = ?", old)).toBe(
      0,
    );
    // Cascade deletes must fire the triggers that keep the search index in step.
    expect(count("select count(*) as n from searchDocuments where body like '%hello%'")).toBe(0);
    expect(count("select count(*) as n from searchDocuments where title = 'Old figures'")).toBe(0);
    expect(count("select count(*) as n from searchDocuments where body like '%quarterly%'")).toBe(
      1,
    );
    for (const path of [...oldFiles.versions, ...oldFiles.images])
      expect(existsSync(path)).toBe(false);
    expect(existsSync(join(server.dataDir, "images", old))).toBe(false);

    expect((await trash(mine)).artifacts.map((artifact) => artifact.id)).toEqual([recent]);
    for (const path of files(recent).versions) expect(existsSync(path)).toBe(true);
  });

  test("removes the images a merged artifact left under its own id", async () => {
    const into = await uploadWithImage(mine, "Plan", "a");
    const from = await uploadWithImage(mine, "Plan, again", "b");
    createArtifactStore({ database: server.database, dataDir: server.dataDir }).mergeInto(
      into,
      from,
    );
    const { images } = files(into);
    expect(images.some((path) => path.includes(from))).toBe(true);

    await remove(mine, `/api/artifacts/${into}`);
    age(31);
    await server.trash.purgeExpired();

    for (const path of images) expect(existsSync(path)).toBe(false);
    expect(existsSync(join(server.dataDir, "images", from))).toBe(false);
  });

  test("keeps an expired folder that still holds a live artifact, so it does not move to Home", async () => {
    const reports = await createFolder("Reports");
    await remove(mine, `/api/folders/${reports}`);
    age(31);
    const live = await upload(mine, { title: "Live" });
    server.database.query("update artifacts set folderId = ? where id = ?").run(reports, live);

    expect(await server.trash.purgeExpired()).toEqual({ folderCount: 0, artifactCount: 0 });
    expect(
      count("select count(*) as n from artifacts where id = ? and folderId = ?", live, reports),
    ).toBe(1);
  });

  test("lets only an admin empty the trash, which takes what the admin cannot read too", async () => {
    const own = await upload(mine, { title: "Mine" });
    const diary = await upload(theirs, { title: "Diary", visibility: "private" });
    await remove(mine, `/api/artifacts/${own}`);
    await remove(theirs, `/api/artifacts/${diary}`);
    expect((await trash(mine)).artifacts.map((artifact) => artifact.id)).toEqual([own]);

    expect((await call(theirs, "/api/trash/empty", { method: "POST" })).status).toBe(403);
    expect((await trash(theirs)).artifacts.map((artifact) => artifact.id)).toContain(diary);

    expect(await json(mine, "/api/trash/empty", { method: "POST" })).toEqual({
      folderCount: 0,
      artifactCount: 2,
    });
    expect(await trash(theirs)).toEqual({ folders: [], artifacts: [] });
    expect(count("select count(*) as n from artifacts")).toBe(0);
  });
});
