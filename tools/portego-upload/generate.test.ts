import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildPackage } from "./build.ts";
import { GenerateError, generate, renameProse, validateOptions } from "./generate.ts";

const ACME = { name: "Acme Share", slug: "acme-share", packageName: "@acme/share-upload" };

const NODE = Bun.which("node");
if (!NODE) throw new Error("These tests run the bundle with node, and node is not on PATH.");

let directory: string;
/** Laid out as the published portego-upload package. */
let source: string;
/** A PATH with nothing on it, so a command that needs Bun fails. */
let emptyPath: string;
/** Generated with --origin and --style. */
let full: string;
/** Generated with names only, as a company that has not chosen a deployment yet. */
let bare: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "portego-generate-"));
  const style = join(directory, "acme-style");
  await mkdir(style);
  await writeFile(
    join(style, "manifest.json"),
    JSON.stringify({
      schemaVersion: 1,
      name: "Acme",
      extends: "portego",
      instructions: "DESIGN.md",
      styles: ["tokens.css"],
    }),
  );
  await writeFile(join(style, "DESIGN.md"), "Use Acme red for accents.\n");
  await writeFile(join(style, "tokens.css"), ":root { --accent: #b5361f; }\n");

  source = join(directory, "package");
  await buildPackage(source);
  emptyPath = join(directory, "empty-path");
  await mkdir(emptyPath);

  full = join(directory, "full");
  bare = join(directory, "bare");
  // As a company runs it: npx starts the package's bundle with node.
  const generated = await node(
    join(source, "dist", "portego-upload.js"),
    [
      "generate",
      "--name",
      ACME.name,
      "--slug",
      ACME.slug,
      "--package",
      ACME.packageName,
      "--origin",
      "https://share.acme.example/",
      "--style",
      style,
      "--out",
      full,
    ],
    { PATH: emptyPath, HOME: directory },
  );
  if (generated.code !== 0) throw new Error(generated.stderr);
  await generate({ ...ACME, out: bare }, source);
}, 60_000);

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

const plugin = (root: string) => join(root, "plugins", "acme-share-upload");
const bundle = (root: string) => join(plugin(root), "server", "acme-share-upload.js");

/** A machine with no deployment, credentials, or style of its own. */
async function cleanEnvironment() {
  const home = await mkdtemp(join(directory, "home-"));
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    XDG_CONFIG_HOME: home,
    PORTEGO_CREDENTIALS: join(home, "credentials.json"),
  };
}

/** Runs a bundle the way the plugin and npx start it: with node. */
async function node(script: string, args: string[], env: Record<string, string>) {
  const child = Bun.spawn([NODE as string, script, ...args], {
    cwd: directory,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = [
    await new Response(child.stdout).text(),
    await new Response(child.stderr).text(),
  ];
  return { code: await child.exited, stdout, stderr };
}

async function run(root: string, args: string[], credentials?: unknown) {
  const env = await cleanEnvironment();
  if (credentials) await writeFile(env.PORTEGO_CREDENTIALS, JSON.stringify(credentials));
  return node(bundle(root), args, env);
}

describe("validateOptions", () => {
  test("refuses names that would break a plugin, command, or package name", () => {
    const valid = { ...ACME, out: "x" };
    expect(() => validateOptions({ ...valid, slug: "Acme Share" })).toThrow(GenerateError);
    expect(() => validateOptions({ ...valid, slug: "acme--share" })).toThrow(GenerateError);
    // The tool keeps Portego's default deployment apart from a company's by slug.
    expect(() => validateOptions({ ...valid, slug: "portego" })).toThrow(GenerateError);
    expect(() => validateOptions({ ...valid, packageName: "Acme" })).toThrow(GenerateError);
    expect(() => validateOptions({ ...valid, name: "Acme\nShare" })).toThrow(GenerateError);
    // The name goes into plugin.json and the style's manifest.json.
    expect(() => validateOptions({ ...valid, name: 'Acme "Share"' })).toThrow(GenerateError);
    expect(() => validateOptions({ ...valid, name: "Acme\\Share" })).toThrow(GenerateError);
  });

  test("accepts only an https origin, and drops any path from it", () => {
    const valid = { ...ACME, out: "x" };
    expect(() => validateOptions({ ...valid, origin: "http://share.acme.example" })).toThrow(
      GenerateError,
    );
    expect(validateOptions({ ...valid, origin: "https://share.acme.example/x" }).origin).toBe(
      "https://share.acme.example",
    );
  });
});

describe("renameProse", () => {
  test("renames the product and its command, and keeps the page API a deployed page calls", () => {
    const text =
      "Portego gives the page `window.portego.set` and `portego:entries`. " +
      "Mark it <style data-portego-style>. Run npx -y portego-upload auth.";
    expect(renameProse(text, { ...ACME })).toBe(
      "Acme Share gives the page `window.portego.set` and `portego:entries`. " +
        "Mark it <style data-portego-style>. Run npx -y @acme/share-upload auth.",
    );
  });

  test("writes a name with dollar signs as it is", () => {
    expect(renameProse("Portego", { ...ACME, name: "Ca$$h Docs" })).toBe("Ca$$h Docs");
  });
});

describe("generate", () => {
  test("refuses to write into a directory that holds anything, so it never mixes two builds", async () => {
    await expect(generate({ ...ACME, out: full }, source)).rejects.toThrow(GenerateError);
  });

  test("refuses a style the tool could not load, before writing anything", async () => {
    const style = join(directory, "broken-style");
    await mkdir(style);
    await writeFile(
      join(style, "manifest.json"),
      JSON.stringify({ schemaVersion: 1, name: "Broken", extends: "acme" }),
    );
    const out = join(directory, "bad-style");
    await expect(generate({ ...ACME, style, out }, source)).rejects.toThrow();
    expect(await readdir(out).catch(() => [])).toEqual([]);
  });

  test("writes a marketplace whose plugin runs the renamed server with the same settings", async () => {
    const marketplace = JSON.parse(
      await readFile(join(full, ".claude-plugin", "marketplace.json"), "utf8"),
    );
    expect(marketplace.plugins).toEqual([
      expect.objectContaining({ name: "acme-share-upload", source: "./plugins/acme-share-upload" }),
    ]);

    const manifest = JSON.parse(
      await readFile(join(plugin(full), ".claude-plugin", "plugin.json"), "utf8"),
    );
    const packageJson = JSON.parse(await readFile(join(import.meta.dir, "package.json"), "utf8"));
    expect(manifest.name).toBe("acme-share-upload");
    expect(manifest.version).toBe(packageJson.version);
    expect(Object.keys(manifest.mcpServers)).toEqual(["acme-share-upload"]);
    const server = manifest.mcpServers["acme-share-upload"];
    expect(server.args).toEqual([`\${CLAUDE_PLUGIN_ROOT}/server/acme-share-upload.js`]);
    expect(await Bun.file(bundle(full)).exists()).toBe(true);
    // The tool reads these names, so a renamed plugin keeps them.
    expect(Object.keys(server.env)).toEqual(["PORTEGO_ORIGIN", "PORTEGO_ARTIFACT_STYLE"]);
    expect(manifest.userConfig.origin.title).toBe("Acme Share deployment");
    expect(manifest.userConfig.origin.description).toContain("https://share.acme.example");
  });

  test("leaves no product name in what Claude reads, and keeps the page API", async () => {
    const skills = join(plugin(full), "skills");
    for (const name of await readdir(skills)) {
      const text = await readFile(join(skills, name, "SKILL.md"), "utf8");
      expect(text).not.toContain("Portego");
    }
    const create = await readFile(join(skills, "create-artifact", "SKILL.md"), "utf8");
    expect(create).toContain("window.portego");
    const design = await readFile(
      join(plugin(full), "server", "style", "portego", "DESIGN.md"),
      "utf8",
    );
    expect(design).not.toContain("Portego");
  });

  test("writes an npm package whose command is the package's own bundle, branded by brand.json", async () => {
    const packageJson = JSON.parse(await readFile(join(full, "npm", "package.json"), "utf8"));
    expect(packageJson.name).toBe("@acme/share-upload");
    expect(packageJson.bin).toEqual({ "acme-share-upload": "dist/acme-share-upload.js" });
    const generic = await readFile(join(source, "dist", "portego-upload.js"));
    expect(await readFile(join(full, "npm", "dist", "acme-share-upload.js"))).toEqual(generic);
    expect(JSON.parse(await readFile(join(full, "npm", "dist", "brand.json"), "utf8"))).toEqual({
      ...ACME,
      origin: "https://share.acme.example",
    });
  });

  // A company's copy has no plugin sources, and would write a plugin with its
  // own names as the ones to replace.
  test("refuses to run from a company's build", async () => {
    const { code, stderr } = await run(full, [
      "generate",
      "--name",
      "Other",
      "--slug",
      "other",
      "--out",
      join(directory, "from-company-build"),
    ]);
    expect(code).toBe(1);
    expect(stderr).toContain("generate runs from the portego-upload package");
    expect(await readdir(join(directory, "from-company-build")).catch(() => [])).toEqual([]);
  });

  test("writes the client metadata document at the URL the bundle registers with", async () => {
    const document = JSON.parse(
      await readFile(join(full, "mcp-clients", "claude-code.json"), "utf8"),
    );
    expect(document.client_id).toBe("https://share.acme.example/mcp-clients/claude-code.json");
    expect(await Bun.file(join(bare, "mcp-clients", "claude-code.json")).exists()).toBe(false);
  });
});

describe("a generated server", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: "node",
        args: [bundle(bare)],
        env: await cleanEnvironment(),
      }),
    );
  });

  afterAll(async () => {
    await client.close();
  });

  test("names itself and its tools after the company", async () => {
    expect(client.getServerVersion()?.name).toBe("acme-share-upload");
    const { tools } = await client.listTools();
    const text = JSON.stringify(tools);
    expect(text).toContain("Acme Share");
    expect(text).not.toContain("Portego");
  });

  test("tells a person with no deployment to run the company's package", async () => {
    await writeFile(join(directory, "page.html"), "<!doctype html><title>t</title>");
    const result = (await client.callTool({
      name: "upload_artifact_from_path",
      arguments: { path: join(directory, "page.html") },
    })) as { isError?: boolean; content: { text: string }[] };
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("No Acme Share deployment");
    expect(result.content[0]?.text).toContain("npx -y @acme/share-upload auth <origin>");
  });
});

describe("a generated build with --origin and --style", () => {
  test("uses the company's deployment without asking for one", async () => {
    await writeFile(join(directory, "page.html"), "<!doctype html><title>t</title>");
    const { code, stderr } = await run(full, ["upload", join(directory, "page.html")]);
    expect(code).not.toBe(0);
    expect(stderr).toContain("Not signed in to https://share.acme.example");
    expect(stderr).toContain("npx -y @acme/share-upload auth");
  });

  // Portego and other companies' builds share the credentials file, and the
  // default one of them stored must not send this company's files elsewhere.
  test("uses the company's deployment over a default another build stored", async () => {
    await writeFile(join(directory, "page.html"), "<!doctype html><title>t</title>");
    const { stderr } = await run(full, ["upload", join(directory, "page.html")], {
      defaultOrigin: "https://share.other.example",
      tokens: {},
    });
    expect(stderr).toContain("Not signed in to https://share.acme.example");
  });

  test("uses the company's style when the person selects none", async () => {
    const { code, stdout } = await run(full, ["style"]);
    expect(code).toBe(0);
    const summary = JSON.parse(stdout);
    expect(summary.name).toBe("Acme");
    expect(summary.source).toBe("bundled");
    // Extending the Portego style keeps its templates.
    expect(summary.templates.map((template: { name: string }) => template.name)).toContain(
      "report",
    );
  });

  test("names a finished file after the company", async () => {
    const draft = join(directory, "report.html");
    expect((await run(full, ["prepare", draft, "--title", "Q3"])).code).toBe(0);
    const finished = await run(full, ["finalize", draft]);
    expect(finished.stdout.trim()).toBe(join(directory, "report.acme-share.html"));
    const html = await readFile(join(directory, "report.acme-share.html"), "utf8");
    expect(html).not.toContain("Portego");
  });
});

describe("brand.json", () => {
  /** A copy of the package's bundle with this brand.json next to it. */
  async function branded(name: string, brandJson: string) {
    const dist = join(directory, name);
    await mkdir(dist);
    await copyFile(join(source, "dist", "portego-upload.js"), join(dist, "portego-upload.js"));
    await writeFile(join(dist, "brand.json"), brandJson);
    return join(dist, "portego-upload.js");
  }

  test("without it, the package's bundle is Portego", async () => {
    await writeFile(join(directory, "page.html"), "<!doctype html><title>t</title>");
    const { code, stderr } = await node(
      join(source, "dist", "portego-upload.js"),
      ["upload", join(directory, "page.html")],
      await cleanEnvironment(),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("No Portego deployment");
    expect(stderr).toContain("npx -y portego-upload auth <origin>");
  });

  // The MCP client reads stdout, so the message goes to stderr alone.
  test("stops the tool when it is invalid, and names the file", async () => {
    const script = await branded("broken-brand", "{ not json");
    const { code, stdout, stderr } = await node(script, [], await cleanEnvironment());
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain(join(directory, "broken-brand", "brand.json"));
  });

  // Portego's slug would read and write Portego's default deployment.
  test("refuses the rules generate refuses", async () => {
    const script = await branded(
      "portego-brand",
      JSON.stringify({ name: "Acme", slug: "portego", packageName: "acme-upload" }),
    );
    const { code, stderr } = await node(script, ["style"], await cleanEnvironment());
    expect(code).toBe(1);
    expect(stderr).toContain('"slug" must not be portego');
  });
});
