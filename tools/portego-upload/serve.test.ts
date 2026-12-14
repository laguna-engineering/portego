import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

let directory: string;
let client: Client;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "portego-upload-"));
  await writeFile(join(directory, "page.html"), "<!doctype html><title>t</title>");
  client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: "bun",
      args: ["run", join(import.meta.dir, "index.ts")],
      // No PORTEGO_ORIGIN and an empty credentials path: a first run.
      env: { PATH: process.env.PATH ?? "", PORTEGO_CREDENTIALS: join(directory, "c.json") },
    }),
  );
});

afterAll(async () => {
  await client.close();
  await rm(directory, { recursive: true, force: true });
});

async function uploadError(): Promise<string> {
  const result = (await client.callTool({
    name: "upload_artifact_from_path",
    arguments: { path: join(directory, "page.html") },
  })) as { isError?: boolean; content: { text: string }[] };
  expect(result.isError).toBe(true);
  return result.content[0]?.text ?? "";
}

test("uses a positional argument after a flag value", async () => {
  const path = join(directory, "draft.html");
  const child = Bun.spawn(
    ["bun", "run", join(import.meta.dir, "index.ts"), "prepare", "--title", "Q3 Report", path],
    { env: { PATH: process.env.PATH ?? "" }, stdout: "pipe", stderr: "pipe" },
  );
  expect(await child.exited).toBe(0);
  expect(await Bun.file(path).exists()).toBe(true);
});

// A client shows this version to the person, who compares it with the npm
// package and with the plugin to see which release is running.
test("reports the version of the package, which the plugin shares", async () => {
  const packageJson = await Bun.file(join(import.meta.dir, "package.json")).json();
  const plugin = await Bun.file(
    join(import.meta.dir, "../../plugins/portego-upload/.claude-plugin/plugin.json"),
  ).json();
  expect(client.getServerVersion()?.version).toBe(packageJson.version);
  expect(plugin.version).toBe(packageJson.version);
});

// An MCP client shows a server that exits at startup as "failed" and the agent
// never learns why, so nobody is told how to set the tool up.
describe("a first run with no deployment set", () => {
  test("the server starts and tells the agent what the user has to run", async () => {
    expect(await uploadError()).toContain("auth <origin>");
  });

  test("offers sign_in, which takes no address an injected prompt could choose", async () => {
    const { tools } = await client.listTools();
    const signIn = tools.find((tool) => tool.name === "sign_in");
    expect(signIn?.inputSchema.properties ?? {}).toEqual({});
  });

  test("offers local style and validation tools before setup", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "add_artifact_comment",
      "download_artifact_source",
      "finalize_artifact",
      "get_artifact_markdown",
      "get_artifact_style",
      "list_artifact_comments",
      "list_artifacts",
      "list_folders",
      "list_tags",
      "prepare_artifact_draft",
      "search_artifacts",
      "sign_in",
      "submit_feedback",
      "update_folder",
      "upload_artifact_from_path",
      "validate_artifact",
    ]);

    const result = (await client.callTool({
      name: "validate_artifact",
      arguments: { path: join(directory, "page.html") },
    })) as { isError?: boolean; structuredContent?: { valid?: boolean } };
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent?.valid).toBe(true);
  });

  test("a setup done while the server runs is picked up without a restart", async () => {
    await writeFile(
      join(directory, "c.json"),
      JSON.stringify({ defaultOrigin: "https://main.example", tokens: {} }),
    );
    expect(await uploadError()).toContain("Not signed in to https://main.example");
  });
});

describe("reading an artifact from a signed-in deployment", () => {
  const html = "<!doctype html><title>Plans</title><p>Acqua alta</p>";
  const calls: { name: string; arguments: Record<string, unknown>; authorization: string }[] = [];
  let deployment: ReturnType<typeof Bun.serve>;
  let reader: Client;

  beforeAll(async () => {
    deployment = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const { params } = (await request.json()) as {
          params: { name: string; arguments: Record<string, unknown> };
        };
        calls.push({ ...params, authorization: request.headers.get("authorization") ?? "" });
        const structuredContent =
          params.name === "get_artifact_source"
            ? { id: "a1", versionId: "v2", versionNumber: 2, sha256: "s", byteSize: 51, html }
            : { id: "a1", markdown: "Acqua alta", empty: false, source: "generated" };
        return Response.json({ jsonrpc: "2.0", id: 1, result: { structuredContent } });
      },
    });
    const origin = `http://127.0.0.1:${deployment.port}`;
    const credentials = join(directory, "signed-in.json");
    await writeFile(
      credentials,
      JSON.stringify({ tokens: { [origin]: { accessToken: "token", expiresAt: 4102444800 } } }),
    );
    reader = new Client({ name: "test", version: "0" });
    await reader.connect(
      new StdioClientTransport({
        command: "bun",
        args: ["run", join(import.meta.dir, "index.ts")],
        env: {
          PATH: process.env.PATH ?? "",
          PORTEGO_ORIGIN: origin,
          PORTEGO_CREDENTIALS: credentials,
        },
      }),
    );
  });

  afterAll(async () => {
    await reader.close();
    deployment.stop(true);
  });

  // An agent changes a page by editing a local file and uploading it again, so
  // the page goes to disk and its bytes stay out of the conversation.
  test("download_artifact_source writes the HTML to the file and returns only the record", async () => {
    const path = join(directory, "plans.html");
    const result = (await reader.callTool({
      name: "download_artifact_source",
      arguments: { id: "a1", path, versionId: "v2" },
    })) as { isError?: boolean; content: { text: string }[]; structuredContent?: unknown };

    expect(result.isError).not.toBe(true);
    expect(await readFile(path, "utf8")).toBe(html);
    expect(result.structuredContent).toEqual({
      path,
      id: "a1",
      versionId: "v2",
      versionNumber: 2,
      sha256: "s",
      byteSize: 51,
    });
    expect(result.content[0]?.text).not.toContain("Acqua alta");
    expect(calls.at(-1)).toEqual({
      name: "get_artifact_source",
      arguments: { id: "a1", versionId: "v2" },
      authorization: "Bearer token",
    });
  });

  // A file the agent already edited must survive a second download.
  test("download_artifact_source keeps an existing file unless told to overwrite it", async () => {
    const path = join(directory, "edited.html");
    await writeFile(path, "edited");
    const refused = (await reader.callTool({
      name: "download_artifact_source",
      arguments: { id: "a1", path },
    })) as { isError?: boolean; content: { text: string }[] };
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toContain("already exists");
    expect(await readFile(path, "utf8")).toBe("edited");

    await reader.callTool({
      name: "download_artifact_source",
      arguments: { id: "a1", path, overwrite: true },
    });
    expect(await readFile(path, "utf8")).toBe(html);
  });

  // null is the top level, so it must reach the deployment rather than be dropped.
  test("update_folder forwards a rename, and a move to the top level as null", async () => {
    await reader.callTool({ name: "update_folder", arguments: { id: "f1", name: "Pricing 2027" } });
    expect(calls.at(-1)).toEqual({
      name: "update_folder",
      arguments: { id: "f1", name: "Pricing 2027" },
      authorization: "Bearer token",
    });

    await reader.callTool({ name: "update_folder", arguments: { id: "f1", parentId: null } });
    expect(calls.at(-1)?.arguments).toEqual({ id: "f1", parentId: null });
  });

  test("get_artifact_markdown returns the deployment's Markdown", async () => {
    const result = (await reader.callTool({
      name: "get_artifact_markdown",
      arguments: { id: "a1" },
    })) as { structuredContent?: { markdown?: string } };
    expect(result.structuredContent?.markdown).toBe("Acqua alta");
    expect(calls.at(-1)?.arguments).toEqual({ id: "a1" });
  });

  // The deployment records who sent it from the token, so the proxy sends only the report.
  test("submit_feedback forwards the report to the deployment's tool", async () => {
    const report = {
      summary: "Output too large",
      details: "The CLI truncated the result.",
      severity: "friction",
      tool: "get_artifact_markdown",
    };
    await reader.callTool({ name: "submit_feedback", arguments: report });
    expect(calls.at(-1)).toEqual({
      name: "submit_feedback",
      arguments: report,
      authorization: "Bearer token",
    });
  });
});

// The server rotates a refresh token on use. A second request with a token it
// already rotated gets invalid_grant, and after a reuse interval it also
// revokes every refresh token of the client and user, which signs the person
// out everywhere. So the tool must send each refresh token once.
describe("refreshing an expired token", () => {
  const EXPIRED = 1;
  const LATER = 4102444800;
  let deployment: ReturnType<typeof Bun.serve>;
  let origin: string;
  let credentials: string;
  let client: Client | undefined;
  let sent: string[];
  let authorizations: string[];
  let valid: string;
  /** Runs before the deployment answers a refresh with a token it does not accept. */
  let beforeRefused: () => Promise<void>;
  let unavailable: boolean;

  beforeAll(() => {
    deployment = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (new URL(request.url).pathname === "/api/auth/oauth2/token") {
          const refreshToken = new URLSearchParams(await request.text()).get("refresh_token") ?? "";
          sent.push(refreshToken);
          if (unavailable) return new Response("<html>Bad gateway</html>", { status: 502 });
          if (refreshToken !== valid) {
            await beforeRefused();
            return Response.json(
              { error_description: "invalid refresh token", error: "invalid_grant" },
              { status: 400 },
            );
          }
          valid = `${refreshToken}+`;
          // Slow enough that a parallel call finds the refresh still running.
          await Bun.sleep(300);
          return Response.json({
            access_token: `access for ${refreshToken}`,
            refresh_token: valid,
            expires_in: 3600,
          });
        }
        authorizations.push(request.headers.get("authorization") ?? "");
        const structuredContent = { id: "a1", markdown: "Acqua alta", empty: false };
        return Response.json({ jsonrpc: "2.0", id: 1, result: { structuredContent } });
      },
    });
    origin = `http://127.0.0.1:${deployment.port}`;
  });

  afterAll(async () => {
    await client?.close();
    deployment.stop(true);
  });

  async function start(refreshToken: string): Promise<Client> {
    sent = [];
    authorizations = [];
    valid = refreshToken;
    beforeRefused = async () => {};
    unavailable = false;
    credentials = join(directory, `refresh-${refreshToken}.json`);
    await storeToken({ accessToken: "expired", refreshToken, expiresAt: EXPIRED });
    await client?.close();
    client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: "bun",
        args: ["run", join(import.meta.dir, "index.ts")],
        env: {
          PATH: process.env.PATH ?? "",
          PORTEGO_ORIGIN: origin,
          PORTEGO_CREDENTIALS: credentials,
        },
      }),
    );
    return client;
  }

  async function storeToken(token: Record<string, unknown>): Promise<void> {
    await writeFile(credentials, JSON.stringify({ tokens: { [origin]: token } }));
  }

  async function storedToken(): Promise<Record<string, unknown>> {
    return JSON.parse(await readFile(credentials, "utf8")).tokens[origin];
  }

  function read(reader: Client) {
    return reader.callTool({ name: "get_artifact_markdown", arguments: { id: "a1" } }) as Promise<{
      isError?: boolean;
      content: { text: string }[];
    }>;
  }

  test("parallel calls share one refresh", async () => {
    const reader = await start("r1");
    const results = await Promise.all([read(reader), read(reader)]);

    expect(results.map((result) => result.isError ?? false)).toEqual([false, false]);
    expect(sent).toEqual(["r1"]);
    expect(authorizations).toEqual(["Bearer access for r1", "Bearer access for r1"]);
    expect(await storedToken()).toMatchObject({ refreshToken: "r1+" });
  });

  // Another process, such as a second Claude Code session, refreshed first.
  test("after invalid_grant, uses the token another process stored", async () => {
    const reader = await start("r2");
    valid = "r2+";
    beforeRefused = () =>
      storeToken({ accessToken: "from the other process", refreshToken: "r2+", expiresAt: LATER });

    const result = await read(reader);

    expect(result.isError ?? false).toBe(false);
    expect(sent).toEqual(["r2"]);
    expect(authorizations).toEqual(["Bearer from the other process"]);
  });

  test("after invalid_grant, refreshes the stored token if it has expired too", async () => {
    const reader = await start("r3");
    valid = "r3+";
    beforeRefused = () =>
      storeToken({ accessToken: "expired too", refreshToken: "r3+", expiresAt: EXPIRED });

    const result = await read(reader);

    expect(result.isError ?? false).toBe(false);
    expect(sent).toEqual(["r3", "r3+"]);
    expect(authorizations).toEqual(["Bearer access for r3+"]);
  });

  test("after invalid_grant with no newer token stored, asks for a sign-in without a retry", async () => {
    const reader = await start("r4");
    valid = "elsewhere";

    const result = await read(reader);

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Call sign_in");
    expect(result.content[0]?.text).toContain("invalid_grant");
    expect(sent).toEqual(["r4"]);
    expect(authorizations).toEqual([]);

    const again = await read(reader);
    expect(again.content[0]?.text).toContain("Call sign_in");
    expect(sent).toEqual(["r4"]);
  });

  // The other process can get its answer at the same moment as this one.
  test("after invalid_grant, waits briefly for another process to store its token", async () => {
    const reader = await start("r5");
    valid = "r5+";
    beforeRefused = async () => {
      setTimeout(
        () => storeToken({ accessToken: "stored late", refreshToken: "r5+", expiresAt: LATER }),
        300,
      );
    };

    const result = await read(reader);

    expect(result.isError ?? false).toBe(false);
    expect(sent).toEqual(["r5"]);
    expect(authorizations).toEqual(["Bearer stored late"]);
  });

  // A process that saved between this one's read and write would lose the
  // token this one saves, or this one would put back a rotated token.
  test("saves the refreshed token only while it holds the credentials lock", async () => {
    const reader = await start("r7");
    const lock = `${credentials}.lock`;
    await writeFile(lock, "");

    const pending = read(reader);
    while (sent.length === 0) await Bun.sleep(20);
    await Bun.sleep(600);
    expect(await storedToken()).toMatchObject({ refreshToken: "r7" });

    const other = { accessToken: "other", refreshToken: "o1", expiresAt: LATER };
    const store = JSON.parse(await readFile(credentials, "utf8"));
    store.tokens["https://other.example"] = other;
    await writeFile(credentials, JSON.stringify(store));
    await rm(lock);

    expect((await pending).isError ?? false).toBe(false);
    const saved = JSON.parse(await readFile(credentials, "utf8")).tokens;
    expect(saved[origin]).toMatchObject({ refreshToken: "r7+" });
    expect(saved["https://other.example"]).toEqual(other);
  });

  test("an error page from the token endpoint gives the refresh error", async () => {
    const reader = await start("r6");
    unavailable = true;

    const result = await read(reader);

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Refreshing the token failed");
    expect(result.content[0]?.text).toContain("Bad gateway");
  });
});
