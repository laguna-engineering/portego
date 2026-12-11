/**
 * Builds the files of the Portego design system artifact from this repository,
 * into dist/design-system/project/. Publishing them is a separate step: see README.md.
 *
 * Usage: bun run build:design-system
 */
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CARDS } from "./cards.ts";

const ROOT = join(import.meta.dir, "../..");
const HERE = import.meta.dir;
const OUT = join(ROOT, "dist/design-system/project");
const BRANDING = join(ROOT, "src/web/public/branding");
const FONTS: [family: string, key: string, weights: number[]][] = [
  ["IBM Plex Serif", "serif", [400, 500, 600]],
  ["IBM Plex Sans", "sans", [400, 500, 600]],
  ["IBM Plex Mono", "mono", [400, 600]],
];

type ColorToken = { name: string; value: string | Record<string, string>; usage: string };
type Tokens = {
  color: { tokens: ColorToken[] };
  type: { fonts: unknown[] };
  meta: Record<string, unknown>;
};

async function git(...args: string[]): Promise<string> {
  const process = Bun.spawn(["git", ...args], { cwd: ROOT, stdout: "pipe" });
  return (await new Response(process.stdout).text()).trim();
}

async function dataUri(file: string): Promise<string> {
  const bytes = await readFile(join(BRANDING, file));
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

/** The `--name: #hex` colors of a CSS block. */
function colors(block: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    found.set(match[1] as string, (match[2] as string).toLowerCase());
  }
  return found;
}

/**
 * The app's theme colors replace the values in docs/tokens.json, which keeps the usage
 * notes. A color only one side has stops the build: it needs a note, or it was removed.
 */
function syncColors(tokens: Tokens, css: string) {
  const light = colors(css.slice(0, css.indexOf("\n}\n")));
  const darkStart = css.indexOf("@media (prefers-color-scheme: dark) {\n  :root {");
  const dark = colors(css.slice(darkStart, css.indexOf("\n  }\n}\n", darkStart)));
  const byName = new Map(tokens.color.tokens.map((token) => [token.name, token]));
  const problems: string[] = [];
  for (const [name, value] of light) {
    const token = byName.get(name);
    if (!token) {
      problems.push(
        `--${name} is in app.css but not in docs/tokens.json: add it with a usage note`,
      );
      continue;
    }
    const darkValue = dark.get(name);
    token.value = darkValue ? { light: value, dark: darkValue } : value;
  }
  for (const token of tokens.color.tokens) {
    const aliased = typeof token.value === "string" && token.value.startsWith("{");
    if (!aliased && !light.has(token.name)) {
      problems.push(`${token.name} is in docs/tokens.json but no longer in app.css`);
    }
  }
  if (problems.length > 0) throw new Error(`Colors out of step:\n${problems.join("\n")}`);
}

/** app.css with its theme variables left to tokens.css and its dark theme keyed on data-theme. */
async function stylesheet(css: string): Promise<string> {
  let out = css.slice(css.indexOf("\n}\n") + 3);
  const darkStart = out.indexOf("@media (prefers-color-scheme: dark) {\n  :root {");
  out = out.slice(0, darkStart) + out.slice(out.indexOf("\n  }\n}\n", darkStart) + 7);
  const logoTile =
    /@media \(prefers-color-scheme: dark\) \{\n {2}\.signin-logo,\n {2}\.wordmark img \{\n([\s\S]*?)\n {2}\}\n\}/;
  const tile = logoTile.exec(out);
  if (!tile) throw new Error("app.css no longer has the dark logo tile this build rewrites");
  out = out.replace(
    tile[0],
    `[data-theme="dark"] {\n  color-scheme: dark;\n}\n\n[data-theme="dark"] .signin-logo,\n[data-theme="dark"] .wordmark img {\n${(tile[1] as string).replace(/^ {4}/gm, "  ")}\n}`,
  );
  if (out.includes("prefers-color-scheme")) {
    throw new Error("app.css has a dark-theme rule this build does not translate");
  }
  out = out
    .replaceAll("var(--serif)", "var(--font-serif-display)")
    .replaceAll("var(--sans)", "var(--font-sans)")
    .replaceAll("var(--mono)", "var(--font-mono)")
    .replaceAll('url("/branding/logo-label.png")', `url("${await dataUri("logo-label.png")}")`);
  if (out.includes("/branding/"))
    throw new Error("app.css loads a branding file this build does not inline");
  const root =
    ":root {\n  color-scheme: light;\n  font-family: var(--font-sans);\n  line-height: 1.5;\n  color: var(--ink);\n  background: var(--page);\n}\n";
  const previewOnly = await readFile(join(HERE, "docs/preview-only.css"), "utf8");
  return `/* Portego app stylesheet, from src/web/app.css. Theme tokens come from tokens.css. */\n${root}${out}\n${previewOnly}`;
}

const GLOBALS: Record<string, string> = {
  react: "module.exports = window.React;",
  "react-dom": "module.exports = window.ReactDOM;",
  "react-dom/client": "module.exports = window.ReactDOM;",
  "react/jsx-runtime":
    "const R = window.React; const jsx = (t, p, k) => R.createElement(t, k === undefined ? p : { ...p, key: k }); module.exports = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: R.Fragment };",
};
GLOBALS["react/jsx-dev-runtime"] = GLOBALS["react/jsx-runtime"] as string;

/** One classic script that reads window.React and assigns window.Portego. */
async function bundle(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(HERE, "src/entry.tsx")],
    format: "iife",
    minify: true,
    target: "browser",
    define: {
      "process.env.NODE_ENV": '"production"',
      __LOGO_MARK__: JSON.stringify(await dataUri("logo-mark.png")),
      __LOGO_FULL__: JSON.stringify(await dataUri("logo-full.png")),
    },
    plugins: [
      {
        name: "react-globals",
        setup(build) {
          build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (args) => ({
            path: args.path,
            namespace: "global",
          }));
          build.onLoad({ filter: /.*/, namespace: "global" }, (args) => {
            const contents = GLOBALS[args.path];
            if (!contents) throw new Error(`No global for ${args.path}`);
            return { contents, loader: "js" };
          });
        },
      },
    ],
  });
  if (!result.success)
    throw new AggregateError(result.logs, "The component bundle failed to build");
  const code = await (result.outputs[0] as Blob).text();
  // The page inlines the bundle in a script element.
  if (/<\/script|<!--/i.test(code)) throw new Error("The bundle contains </script or <!--");
  const header = {
    format: 4,
    namespace: "Portego",
    components: CARDS.map(({ name }) => ({ name })),
  };
  return `/* @ds-bundle: ${JSON.stringify(header)} */\n${code}`;
}

function preview(card: (typeof CARDS)[number]): string {
  const page = card.group === "Pages" ? " page" : "";
  const padding = card.padded ? "padding:18px 24px" : "padding:0";
  return `<!-- @dsCard group="${card.group}" height=${card.height}${page} subtitle="${card.subtitle.replaceAll('"', "'")}" -->
<style>body{margin:0;${padding}}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.stack{display:grid;gap:12px;max-width:26rem}</style>
<div id="root"></div>
<script>
const P = window.Portego, h = React.createElement;
ReactDOM.createRoot(document.getElementById('root')).render(
${card.render.trim().replace(/^ {6}/gm, "")}
);
</script>
`;
}

function guidelines(card: (typeof CARDS)[number]): string {
  const usage = card.usage.map((line) => `- ${line}`).join("\n");
  return `# ${card.name}\n\n${card.summary}\n\n${card.source}\n\n## Usage\n\n${usage}\n\n## The consumer provides\n\n${card.props}.\n`;
}

async function write(path: string, content: string) {
  await mkdir(join(OUT, path, ".."), { recursive: true });
  await writeFile(join(OUT, path), content);
}

const sha = await git("rev-parse", "--short", "HEAD");
const branch = await git("rev-parse", "--abbrev-ref", "HEAD");
const ref = `${branch}@${sha}`;
// owner/name from the origin remote, e.g. git@github.com:owner/name.git
const repo = (await git("remote", "get-url", "origin")).replace(
  /^.*[:/]([^/]+\/[^/]+?)(\.git)?$/,
  "$1",
);
const date = new Date().toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});
const today = new Date().toISOString().slice(0, 10);
const css = await readFile(join(ROOT, "src/web/app.css"), "utf8");

await rm(OUT, { recursive: true, force: true });

const tokens = JSON.parse(await readFile(join(HERE, "docs/tokens.json"), "utf8")) as Tokens;
syncColors(tokens, css);
tokens.type.fonts = FONTS.flatMap(([family, key, weights]) =>
  weights.map((weight) => ({
    family,
    file: `fonts/ibm-plex-${key}-latin-${weight}-normal.woff2`,
    weight: String(weight),
    style: "normal",
  })),
);
tokens.meta = { ...tokens.meta, repo, ref, synced: today };
await write("tokens.json", `${JSON.stringify(tokens, null, 2)}\n`);

for (const [, key, weights] of FONTS) {
  for (const weight of weights) {
    const file = `ibm-plex-${key}-latin-${weight}-normal.woff2`;
    await mkdir(join(OUT, "fonts"), { recursive: true });
    await cp(
      join(ROOT, `node_modules/@fontsource/ibm-plex-${key}/files`, file),
      join(OUT, "fonts", file),
    );
  }
}

await write("components/bundle.css", await stylesheet(css));
await write("components/bundle.js", await bundle());
await write("components/index.d.ts", await readFile(join(HERE, "docs/index.d.ts"), "utf8"));
await write(
  "components/Cover/preview.html",
  await readFile(join(HERE, "docs/Cover/preview.html"), "utf8"),
);
for (const card of CARDS) {
  await write(`components/${card.name}/preview.html`, preview(card));
  await write(`components/${card.name}/README.md`, guidelines(card));
}

const readme = await readFile(join(HERE, "docs/README.md"), "utf8");
await write(
  "README.md",
  readme.replaceAll("{{repo}}", repo).replaceAll("{{ref}}", ref).replaceAll("{{date}}", date),
);
await write(
  "assets/Logos/README.md",
  await readFile(join(HERE, "docs/assets/Logos/README.md"), "utf8"),
);

// Screenshots come from shots.ts. Without a new set, the published Reference notes stay as they are.
const taken = Bun.file(join(ROOT, "dist/design-system/shots/taken.json"));
if (await taken.exists()) {
  const shots = (await taken.json()) as { ref: string; date: string };
  const notes = await readFile(join(HERE, "docs/assets/Reference/README.md"), "utf8");
  await write(
    "assets/Reference/README.md",
    notes.replaceAll("{{shotsRef}}", shots.ref).replaceAll("{{shotsDate}}", shots.date),
  );
} else {
  console.warn(
    "No screenshots in dist/design-system/shots: assets/Reference/README.md not written.",
  );
}

console.log(`Built the design system for ${ref} in ${OUT}`);
