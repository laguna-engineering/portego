/**
 * Builds the npm package's dist/ and plugin/, and copies dist/ into the
 * Claude Code plugin, which starts the server from its own directory instead
 * of fetching the package. `generate` reads plugin/ to write a company's
 * plugin.
 */
import { copyFile, cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { bundleTool } from "./bundle.ts";
import { GENERIC_BUNDLE, PLUGIN_SOURCES } from "./generate.ts";

const plugin = join(import.meta.dir, "..", "..", "plugins", "portego-upload");

/** Writes the npm package's dist/ and plugin/ into `root`, and returns the bundle's path. */
export async function buildPackage(root: string): Promise<string> {
  const path = await bundleTool({ outdir: join(root, "dist"), filename: GENERIC_BUNDLE });
  const sources = join(root, PLUGIN_SOURCES);
  await rm(sources, { recursive: true, force: true });
  await cp(join(plugin, "skills"), join(sources, "skills"), { recursive: true });
  await copyFile(join(plugin, ".claude-plugin", "plugin.json"), join(sources, "plugin.json"));
  return path;
}

if (import.meta.main) {
  const path = await buildPackage(import.meta.dir);
  const pluginServer = join(plugin, "server");
  await rm(pluginServer, { recursive: true, force: true });
  await mkdir(pluginServer, { recursive: true });
  await copyFile(path, join(pluginServer, GENERIC_BUNDLE));
  await cp(join(import.meta.dir, "dist", "style"), join(pluginServer, "style"), {
    recursive: true,
  });
}
