/**
 * Renders every component preview of dist/design-system/project in both themes, the way the
 * design system page does, and fails if one is blank or throws. Screenshots go to
 * dist/design-system/check/ for a look by eye.
 *
 * Usage: bun run tools/design-system/check.ts
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const ROOT = join(import.meta.dir, "../..");
const PROJECT = join(ROOT, "dist/design-system/project");
const OUT = join(ROOT, "dist/design-system/check");
// The page loads React 18 from jsDelivr when the system lists react and react-dom 18.
const REACT = [
  "https://cdn.jsdelivr.net/npm/react@18.3.1/umd/react.production.min.js",
  "https://cdn.jsdelivr.net/npm/react-dom@18.3.1/umd/react-dom.production.min.js",
];

type Token = { name: string; value: string | Record<string, string> };
const tokens = JSON.parse(await readFile(join(PROJECT, "tokens.json"), "utf8"));
const themes: string[] = tokens.color.themes.map((theme: { id: string }) => theme.id);
const [firstTheme] = themes;

/** A close copy of the tokens.css the page compiles from tokens.json. */
function tokensCss(): string {
  const value = (token: Token, theme: string) => {
    const raw =
      typeof token.value === "string"
        ? token.value
        : (token.value[theme] ?? token.value[firstTheme as string] ?? "");
    return raw.startsWith("{") ? `var(--${raw.slice(1, -1)})` : raw;
  };
  let css = "";
  for (const theme of themes) {
    css += `${theme === firstTheme ? ":root, " : ""}[data-theme="${theme}"] {\n`;
    for (const token of tokens.color.tokens as Token[])
      css += `  --${token.name}: ${value(token, theme)};\n`;
    css += "}\n";
  }
  css += ":root {\n";
  for (const family of ["spacing", "radius"]) {
    for (const token of tokens[family].tokens as Token[])
      css += `  --${token.name}: ${token.value};\n`;
  }
  for (const [key, stack] of Object.entries(tokens.type.families))
    css += `  --font-${key}: ${stack};\n`;
  css += "}\n";
  for (const font of tokens.type.fonts) {
    css += `@font-face { font-family: "${font.family}"; font-weight: ${font.weight}; src: url("file://${PROJECT}/${font.file}") format("woff2"); }\n`;
  }
  return css;
}

const libraries = await Promise.all(
  REACT.map(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.text();
  }),
);
const head = `<style>${tokensCss()}</style><style>${await readFile(join(PROJECT, "components/bundle.css"), "utf8")}</style>
${libraries.map((code) => `<script>${code}</script>`).join("\n")}
<script>${await readFile(join(PROJECT, "components/bundle.js"), "utf8")}</script>`;

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
const failures: string[] = [];
try {
  for (const name of (await readdir(join(PROJECT, "components"))).sort()) {
    const file = join(PROJECT, "components", name, "preview.html");
    // The cover is a static picture with no React root.
    if (name === "Cover" || !existsSync(file)) continue;
    const preview = await readFile(file, "utf8");
    const height = Number(/height=(\d+)/.exec(preview)?.[1] ?? 300);
    for (const theme of themes) {
      const page = await browser.newPage({ viewport: { width: 1100, height } });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      const path = join(OUT, `${name}-${theme}.html`);
      await writeFile(
        path,
        `<!doctype html><html data-theme="${theme}"><head>${head}</head><body>${preview}</body></html>`,
      );
      await page.goto(`file://${path}`);
      await page.waitForTimeout(300);
      const children = await page.evaluate(
        () => document.getElementById("root")?.childElementCount ?? 0,
      );
      await page.screenshot({ path: join(OUT, `${name}-${theme}.png`), fullPage: true });
      if (children === 0 || errors.length > 0) {
        failures.push(
          `${name} (${theme}): ${children === 0 ? "renders nothing" : errors.join(" | ")}`,
        );
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`Every preview rendered in ${themes.join(" and ")}. Screenshots in ${OUT}`);
