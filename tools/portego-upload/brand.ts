import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/** The names a company's build of this tool replaces. `generate` writes them to brand.json. */
export type Brand = {
  /** The product name people and Claude read, e.g. in tool titles. */
  name: string;
  /** Names the plugin, the MCP server, and the command (`<slug>-upload`), and the finished file's suffix. */
  slug: string;
  /** The npm package that starts the tool, for the messages that tell a person to run it. */
  packageName: string;
  /** The deployment to use when neither PORTEGO_ORIGIN nor this build's `auth <origin>` names one. */
  origin?: string;
};

export const DEFAULT_BRAND: Brand = {
  name: "Portego",
  slug: "portego",
  packageName: "portego-upload",
};

/** A company build keeps it next to the bundle. */
export const BRAND_FILE = "brand.json";

export class BrandError extends Error {}

const brandFileSchema = z.strictObject({
  name: z.string(),
  slug: z.string(),
  packageName: z.string(),
  origin: z.string().optional(),
});

export type BrandProblem = { field: keyof Brand; message: string };

/** Returns the brand with its name trimmed and its origin reduced to scheme, host, and port. */
export function checkBrand(input: Brand): { brand: Brand; problems: BrandProblem[] } {
  const problems: BrandProblem[] = [];
  // The name goes into JSON files unescaped.
  if (!input.name.trim() || /["\\\n\r]/.test(input.name) || input.name.length > 60) {
    problems.push({
      field: "name",
      message: 'must be one line of at most 60 characters, without " or \\',
    });
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug)) {
    problems.push({
      field: "slug",
      message: "must be lowercase letters and digits joined by single hyphens",
    });
  }
  // A build with Portego's slug would read and write Portego's default deployment.
  if (input.slug === DEFAULT_BRAND.slug) {
    problems.push({ field: "slug", message: `must not be ${DEFAULT_BRAND.slug}` });
  }
  if (!/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(input.packageName)) {
    problems.push({ field: "packageName", message: "must be a valid npm package name" });
  }
  let origin: string | undefined;
  if (input.origin !== undefined) {
    try {
      const url = new URL(input.origin);
      if (url.protocol !== "https:") throw new Error();
      origin = url.origin;
    } catch {
      problems.push({ field: "origin", message: "must be an https URL" });
    }
  }
  return {
    brand: {
      name: input.name.trim(),
      slug: input.slug,
      packageName: input.packageName,
      ...(origin ? { origin } : {}),
    },
    problems,
  };
}

/** The brand in `directory`'s brand.json, or Portego's when there is none. */
export function readBrand(directory: string): Brand {
  const path = join(directory, BRAND_FILE);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return DEFAULT_BRAND;
    throw new BrandError(`Cannot read ${path}: ${(error as Error).message}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BrandError(`${path} is not valid JSON.`);
  }
  const shape = brandFileSchema.safeParse(value);
  if (!shape.success) {
    throw new BrandError(
      `${path} must be an object with the strings "name", "slug", and "packageName", and optionally "origin".`,
    );
  }
  const { brand, problems } = checkBrand(shape.data);
  if (problems.length > 0) {
    throw new BrandError(
      `${path} is invalid:\n${problems.map(({ field, message }) => `"${field}" ${message}`).join("\n")}`,
    );
  }
  return brand;
}

/** The directory of the running bundle, or of this file when it runs from source. */
export function moduleDirectory(): string {
  return dirname(fileURLToPath(import.meta.url));
}

function ownBrand(): Brand {
  try {
    return readBrand(moduleDirectory());
  } catch (error) {
    if (!(error instanceof BrandError)) throw error;
    // Thrown at import time, this would print a stack trace before main() can catch it.
    console.error(error.message);
    process.exit(1);
  }
}

export const brand: Brand = ownBrand();
