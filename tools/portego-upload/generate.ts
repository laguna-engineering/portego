/**
 * Builds a renamed copy of the upload tool for one company: a Claude Code
 * marketplace holding the plugin, an npm package, and, with --origin, the
 * client metadata document the deployment serves. It copies this package's
 * own bundle and writes brand.json next to it, so it runs on Node from the
 * published package. docs/custom-plugin.md describes the options and the
 * output.
 *
 *   npx -y portego-upload generate --name "Acme Share" --slug acme-share \
 *     --package @acme/share-upload --origin https://share.acme.example \
 *     --style ./acme-style --out ../acme-share-upload
 */
import { existsSync } from "node:fs";
import { chmod, copyFile, cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  BRAND_FILE,
  type Brand,
  type BrandProblem,
  checkBrand,
  DEFAULT_BRAND,
  brand as runningBrand,
} from "./brand.ts";
import clientDocument from "./claude-code.json" with { type: "json" };
import { description, engines, license, repository, version } from "./package.json" with {
  type: "json",
};
import { resolveArtifactStyle } from "./style.ts";

/** The bundle's name in the package's dist/. */
export const GENERIC_BUNDLE = `${DEFAULT_BRAND.packageName}.js`;
/** Where the package keeps the plugin's skills and plugin.json. */
export const PLUGIN_SOURCES = "plugin";

export type GenerateOptions = Brand & {
  /** A style directory to bundle as the default in place of the Portego one. */
  style?: string;
  /** Must not exist yet, or be empty. */
  out: string;
};

export class GenerateError extends Error {}

/**
 * Product names in prose change. The lowercase identifiers next to them,
 * window.portego, the portego: events, and the data-portego- markers, are
 * the page API and stay.
 */
export function renameProse(text: string, brand: Brand): string {
  return text
    .replaceAll("npx -y portego-upload", `npx -y ${brand.packageName}`)
    .replace(/\bPortego\b/g, () => brand.name);
}

const OPTION_NAMES: Record<BrandProblem["field"], string> = {
  name: "--name",
  slug: "--slug",
  packageName: "--package",
  origin: "--origin",
};

export function validateOptions(options: GenerateOptions): GenerateOptions {
  const { brand, problems } = checkBrand(options);
  if (problems.length > 0) {
    throw new GenerateError(
      problems.map(({ field, message }) => `${OPTION_NAMES[field]} ${message}`).join("\n"),
    );
  }
  return { ...options, ...brand };
}

async function assertEmpty(directory: string): Promise<void> {
  const entries = await readdir(directory).catch(() => []);
  if (entries.length > 0) {
    throw new GenerateError(`${directory} is not empty. Choose a new --out directory.`);
  }
}

const ONLY_FROM_PACKAGE = `generate runs from the ${DEFAULT_BRAND.packageName} package: npx -y ${DEFAULT_BRAND.packageName}@${version} generate …`;

/** A company's copy has no plugin sources, so it cannot generate another. */
function assertSource(source: string): void {
  const required = [
    join(source, "dist", GENERIC_BUNDLE),
    join(source, PLUGIN_SOURCES, "plugin.json"),
    join(source, PLUGIN_SOURCES, "skills"),
  ];
  if (!required.every((path) => existsSync(path))) throw new GenerateError(ONLY_FROM_PACKAGE);
}

async function renameFiles(directory: string, brand: Brand, pattern: RegExp): Promise<void> {
  for (const entry of await readdir(directory, { recursive: true })) {
    if (!pattern.test(entry)) continue;
    const path = join(directory, entry);
    await writeFile(path, renameProse(await readFile(path, "utf8"), brand));
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * `source` is laid out as the npm package: dist/ with the bundle and its
 * style, and plugin/ with the skills and plugin.json. Returns the paths it
 * wrote, relative to `out`.
 */
export async function generate(input: GenerateOptions, source: string): Promise<string[]> {
  const options = validateOptions(input);
  const brand: Brand = {
    name: options.name,
    slug: options.slug,
    packageName: options.packageName,
    ...(options.origin ? { origin: options.origin } : {}),
  };
  assertSource(source);
  const out = resolve(options.out);
  await assertEmpty(out);
  if (options.style) {
    // Refuses a style that would fail on a person's machine.
    await resolveArtifactStyle({ stylePath: resolve(options.style) });
  }

  const command = `${brand.slug}-upload`;
  const bundleFile = `${command}.js`;

  const npm = join(out, "npm");
  const dist = join(npm, "dist");
  await mkdir(dist, { recursive: true });
  await copyFile(join(source, "dist", GENERIC_BUNDLE), join(dist, bundleFile));
  await chmod(join(dist, bundleFile), 0o755);
  await writeJson(join(dist, BRAND_FILE), brand);
  await cp(join(source, "dist", "style"), join(dist, "style"), { recursive: true });
  await renameFiles(join(dist, "style", "portego"), brand, /\.(md|html|json)$/);
  if (options.style) {
    await cp(resolve(options.style), join(dist, "style", "default"), { recursive: true });
  }
  await writeJson(join(npm, "package.json"), {
    name: brand.packageName,
    version,
    description: renameProse(description, brand),
    license,
    type: "module",
    bin: { [command]: `dist/${bundleFile}` },
    files: ["dist"],
    engines,
  });

  const sourcePlugin = join(source, PLUGIN_SOURCES);
  const plugin = join(out, "plugins", command);
  await cp(join(sourcePlugin, "skills"), join(plugin, "skills"), { recursive: true });
  await renameFiles(join(plugin, "skills"), brand, /\.md$/);
  await cp(dist, join(plugin, "server"), { recursive: true });

  const manifest = JSON.parse(
    renameProse(await readFile(join(sourcePlugin, "plugin.json"), "utf8"), brand),
  );
  if (brand.origin) {
    manifest.userConfig.origin.description = `The address of your deployment. Leave it empty to use ${brand.origin}.`;
  }
  const server = manifest.mcpServers[DEFAULT_BRAND.packageName];
  server.args = [`\${CLAUDE_PLUGIN_ROOT}/server/${bundleFile}`];
  await mkdir(join(plugin, ".claude-plugin"), { recursive: true });
  await writeJson(join(plugin, ".claude-plugin", "plugin.json"), {
    ...manifest,
    name: command,
    version,
    mcpServers: { [command]: server },
  });

  await mkdir(join(out, ".claude-plugin"), { recursive: true });
  await writeJson(join(out, ".claude-plugin", "marketplace.json"), {
    name: brand.slug,
    owner: { name: brand.name },
    plugins: [{ name: command, source: `./plugins/${command}`, description: manifest.description }],
  });

  if (brand.origin) {
    await mkdir(join(out, "mcp-clients"), { recursive: true });
    await writeJson(join(out, "mcp-clients", "claude-code.json"), {
      ...clientDocument,
      client_id: `${brand.origin}/mcp-clients/claude-code.json`,
    });
  }

  return (await readdir(out, { recursive: true })).sort();
}

const USAGE =
  `Usage: npx -y ${DEFAULT_BRAND.packageName}@${version} generate --name <name> --slug <slug> --out <directory>\n` +
  "         [--package <npm name>] [--origin <https URL>] [--style <directory>]";

/** The `generate` command. Returns what to print. */
export async function runGenerate(args: string[], source: string): Promise<string> {
  if (runningBrand.slug !== DEFAULT_BRAND.slug) throw new GenerateError(ONLY_FROM_PACKAGE);
  let values: ReturnType<typeof parse>["values"];
  try {
    values = parse(args).values;
  } catch (error) {
    throw new GenerateError(`${(error as Error).message}\n${USAGE}`);
  }
  if (!values.name || !values.slug || !values.out) throw new GenerateError(USAGE);
  await generate(
    {
      name: values.name,
      slug: values.slug,
      packageName: values.package ?? `${values.slug}-upload`,
      ...(values.origin ? { origin: values.origin } : {}),
      ...(values.style ? { style: values.style } : {}),
      out: values.out,
    },
    source,
  );
  const docs = `${repository.url.replace(/^git\+/, "").replace(/\.git$/, "")}/blob/main/docs/custom-plugin.md`;
  return `Wrote ${resolve(values.out)}. ${docs} lists the next steps.`;
}

function parse(args: string[]) {
  return parseArgs({
    args,
    options: {
      name: { type: "string" },
      slug: { type: "string" },
      package: { type: "string" },
      origin: { type: "string" },
      style: { type: "string" },
      out: { type: "string" },
    },
  });
}
