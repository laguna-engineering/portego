import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { TEST_BASE_URL } from "../auth/testing.ts";
import { createTestServer, htmlFile, type TestServer } from "../testing.ts";

let server: TestServer;
let cookie: string;

beforeEach(async () => {
  server = await createTestServer();
  cookie = await server.signIn();
});

afterEach(() => {
  server.cleanup();
});

const jsonHeaders = { cookie: "", origin: TEST_BASE_URL, "content-type": "application/json" };

function headers() {
  return { ...jsonHeaders, cookie };
}

async function upload(title: string): Promise<string> {
  const form = new FormData();
  form.set("file", htmlFile("<p>x</p>"));
  form.set("title", title);
  const response = await server.app.request("/api/artifacts", {
    method: "POST",
    headers: { cookie, origin: TEST_BASE_URL },
    body: form,
  });
  const body = (await response.json()) as { artifact: { id: string } };
  return body.artifact.id;
}

async function createFolder(name: string, parentId?: string | null): Promise<string> {
  const response = await server.app.request("/api/folders", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ name, ...(parentId === undefined ? {} : { parentId }) }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { folder: { id: string } }).folder.id;
}

async function createTag(name: string): Promise<string> {
  const response = await server.app.request("/api/tags", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ name }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { tag: { id: string } }).tag.id;
}

describe("folders", () => {
  test("creates a nested, shared tree and prevents cycles", async () => {
    const parent = await createFolder("Research");
    const child = await createFolder("Experiments", parent);

    const folders = await server.app.request("/api/folders", { headers: { cookie } });
    await expect(folders.json()).resolves.toMatchObject({
      folders: [
        { id: child, name: "Experiments", parentId: parent, artifactCount: 0 },
        { id: parent, name: "Research", parentId: null, artifactCount: 0 },
      ],
    });

    const cycle = await server.app.request(`/api/folders/${parent}`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ parentId: child }),
    });
    expect(cycle.status).toBe(400);
    await expect(cycle.json()).resolves.toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  test("keeps folder names unique among siblings, ignoring case", async () => {
    await createFolder("Research");
    const duplicate = await server.app.request("/api/folders", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ name: "research" }),
    });
    expect(duplicate.status).toBe(400);
  });
});

describe("tags and artifact organization", () => {
  test("assigns shared tags and one folder, while the default listing stays global", async () => {
    const folder = await createFolder("Research");
    const urgent = await createTag("Urgent");
    const client = await createTag("Client");
    const first = await upload("First");
    await upload("Second");

    const assigned = await server.app.request(`/api/artifacts/${first}/organization`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ folderId: folder, tagIds: [urgent, client] }),
    });
    expect(assigned.status).toBe(200);
    await expect(assigned.json()).resolves.toMatchObject({
      artifact: {
        folder: { id: folder, name: "Research" },
        tags: [
          { id: client, name: "Client" },
          { id: urgent, name: "Urgent" },
        ],
      },
    });

    const all = await server.app.request("/api/artifacts", { headers: { cookie } });
    expect(((await all.json()) as { items: unknown[] }).items).toHaveLength(2);

    const inFolder = await server.app.request(`/api/artifacts?folderId=${folder}`, {
      headers: { cookie },
    });
    await expect(inFolder.json()).resolves.toMatchObject({ items: [{ id: first }] });

    const allTags = await server.app.request(`/api/artifacts?tagId=${urgent}&tagId=${client}`, {
      headers: { cookie },
    });
    await expect(allTags.json()).resolves.toMatchObject({ items: [{ id: first }] });
  });

  test("lists and counts the artifacts in no folder at the root", async () => {
    const folder = await createFolder("Research");
    const filed = await upload("Filed");
    const loose = await upload("Loose");
    await server.app.request(`/api/artifacts/${filed}/organization`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ folderId: folder }),
    });

    const root = await server.app.request("/api/artifacts?folderId=root", { headers: { cookie } });
    expect(root.status).toBe(200);
    await expect(root.json()).resolves.toMatchObject({ items: [{ id: loose }] });

    const folders = await server.app.request("/api/folders", { headers: { cookie } });
    await expect(folders.json()).resolves.toMatchObject({
      folders: [{ id: folder, artifactCount: 1 }],
      rootArtifactCount: 1,
    });
  });

  test("counts, when asked, what an artifact list with the same filters shows in each folder", async () => {
    server.cleanup();
    server = await createTestServer({ privateArtifacts: true });
    cookie = await server.signIn();
    const other = await server.signIn({
      sub: "subject-other",
      email: "other@acme.example",
      email_verified: true,
      name: "Other",
    });
    const folder = await createFolder("Research");
    const empty = await createFolder("Empty");
    const send = (who: string, method: string, path: string, body?: unknown) =>
      server.app.request(path, {
        method,
        headers: { ...jsonHeaders, cookie: who },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const file = async (
      who: string,
      title: string,
      fields: Record<string, string> = {},
      folderId: string | null = folder,
    ) => {
      const form = new FormData();
      form.set("file", htmlFile("<p>x</p>"));
      form.set("title", title);
      if (folderId) form.set("folderId", folderId);
      for (const [name, value] of Object.entries(fields)) form.set(name, value);
      const response = await server.app.request("/api/artifacts", {
        method: "POST",
        headers: { cookie: who, origin: TEST_BASE_URL },
        body: form,
      });
      expect(response.status).toBe(201);
      return ((await response.json()) as { artifact: { id: string } }).artifact.id;
    };
    await file(cookie, "Open");
    const solved = await file(cookie, "Solved");
    const archived = await file(cookie, "Archived");
    const trashed = await file(cookie, "Trashed");
    await file(other, "Their diary", { visibility: "private" });
    await file(cookie, "Unfiled open", {}, null);
    const unfiledSolved = await file(cookie, "Unfiled solved", {}, null);
    await file(other, "Their unfiled diary", { visibility: "private" }, null);
    expect(
      (await send(cookie, "PATCH", `/api/artifacts/${unfiledSolved}/status`, { status: "solved" }))
        .status,
    ).toBe(200);
    expect(
      (
        await send(cookie, "PATCH", `/api/artifacts/${unfiledSolved}/archived`, {
          archived: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (await send(cookie, "PATCH", `/api/artifacts/${solved}/status`, { status: "solved" })).status,
    ).toBe(200);
    expect(
      (await send(cookie, "PATCH", `/api/artifacts/${archived}/archived`, { archived: true }))
        .status,
    ).toBe(200);
    expect((await send(cookie, "DELETE", `/api/artifacts/${trashed}`)).status).toBe(204);

    const counts = async (query: string) => {
      const response = await server.app.request(`/api/folders${query}`, { headers: { cookie } });
      expect(response.status, query).toBe(200);
      const body = (await response.json()) as {
        folders: {
          id: string;
          artifactCount: number;
          listedArtifactCount?: number;
          listedByStatus?: { open: number; solved: number };
        }[];
        rootListedByStatus?: { open: number; solved: number };
      };
      const listed = body.folders.find((each) => each.id === folder);
      const emptyFolder = body.folders.find((each) => each.id === empty);
      // A folder with nothing to list counts 0 whatever the filters.
      if (query !== "") {
        expect(emptyFolder, query).toMatchObject({
          artifactCount: 0,
          listedArtifactCount: 0,
          listedByStatus: { open: 0, solved: 0 },
        });
      }
      const list = await server.app.request(`/api/artifacts?folderId=${folder}&${query.slice(1)}`, {
        headers: { cookie },
      });
      const items = ((await list.json()) as { items: unknown[] }).items;
      return {
        total: listed?.artifactCount,
        listed: listed?.listedArtifactCount,
        items: items.length,
        byStatus: listed?.listedByStatus,
        root: body.rootListedByStatus,
      };
    };

    // Without filters the count stays the total, as the sidebar shows it.
    expect(await counts("")).toMatchObject({ total: 3, listed: undefined, byStatus: undefined });
    // Each count equals what the gallery then lists in the folder. The status
    // counts let the gallery label its status chips whichever one is selected,
    // so they follow the archived filter only. Other people's private
    // artifacts stay out of them.
    const withoutArchived = { open: 1, solved: 1 };
    const withArchived = { open: 2, solved: 1 };
    const rootWithoutArchived = { open: 1, solved: 0 };
    const rootWithArchived = { open: 1, solved: 1 };
    expect(await counts("?archived=false")).toEqual({
      total: 3,
      listed: 2,
      items: 2,
      byStatus: withoutArchived,
      root: rootWithoutArchived,
    });
    expect(await counts("?archived=true")).toEqual({
      total: 3,
      listed: 3,
      items: 3,
      byStatus: withArchived,
      root: rootWithArchived,
    });
    expect(await counts("?status=open&archived=false")).toEqual({
      total: 3,
      listed: 1,
      items: 1,
      byStatus: withoutArchived,
      root: rootWithoutArchived,
    });
    expect(await counts("?status=solved&archived=false")).toEqual({
      total: 3,
      listed: 1,
      items: 1,
      byStatus: withoutArchived,
      root: rootWithoutArchived,
    });
    expect(await counts("?status=open&archived=true")).toEqual({
      total: 3,
      listed: 2,
      items: 2,
      byStatus: withArchived,
      root: rootWithArchived,
    });

    for (const query of ["?status=closed", "?archived=yes"]) {
      const response = await server.app.request(`/api/folders${query}`, { headers: { cookie } });
      expect(response.status, query).toBe(400);
    }
  });

  test("can match any selected tag and rejects unknown or duplicate assignments", async () => {
    const firstTag = await createTag("One");
    const secondTag = await createTag("Two");
    const first = await upload("First");
    const second = await upload("Second");
    for (const [id, tagIds] of [
      [first, [firstTag]],
      [second, [secondTag]],
    ] as const) {
      await server.app.request(`/api/artifacts/${id}/organization`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({ tagIds }),
      });
    }

    const either = await server.app.request(
      `/api/artifacts?tagId=${firstTag}&tagId=${secondTag}&tagMatch=any`,
      { headers: { cookie } },
    );
    expect(((await either.json()) as { items: unknown[] }).items).toHaveLength(2);

    const duplicate = await server.app.request(`/api/artifacts/${first}/organization`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ tagIds: [firstTag, firstTag] }),
    });
    expect(duplicate.status).toBe(400);

    const unknown = await server.app.request(`/api/artifacts/${first}/organization`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ tagIds: ["missing"] }),
    });
    expect(unknown.status).toBe(404);
  });

  test("removes tag assignments without removing artifacts", async () => {
    const tag = await createTag("Urgent");
    const artifactId = await upload("First");
    await server.app.request(`/api/artifacts/${artifactId}/organization`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ tagIds: [tag] }),
    });

    const deleted = await server.app.request(`/api/tags/${tag}`, {
      method: "DELETE",
      headers: headers(),
    });
    expect(deleted.status).toBe(204);

    const artifact = await server.app.request(`/api/artifacts/${artifactId}`, {
      headers: { cookie },
    });
    await expect(artifact.json()).resolves.toMatchObject({ artifact: { tags: [] } });
  });
});

describe("organization authorization", () => {
  test("requires a session before a folder or tag lookup", async () => {
    for (const path of ["/api/folders", "/api/tags"]) {
      expect((await server.app.request(path)).status).toBe(401);
    }
  });
});
