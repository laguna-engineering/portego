# Design system

These scripts build the Portego design system that Claude uses for new designs on claude.ai. It is a "Design System" artifact, and every file in it comes from this repository:

- `components/bundle.css` is `src/web/app.css`. Its theme variables move to the tokens, and its dark theme is keyed on `[data-theme="dark"]` instead of `prefers-color-scheme`.
- `components/bundle.js` holds the app's own `Icons`, `Avatar`, `ArtifactCard`, `CommentText` and `RelativeTime`, plus the static recreations in `src/parts/`, one file per area of the app.
- `tokens.json` is `docs/tokens.json`, with the colors read from `app.css`.
- The fonts are the IBM Plex files from `@fontsource`.
- The logos come from `src/web/public/branding/`, inlined so the bundle works on any origin.

## Rebuild

```sh
bun run build:design-system              # writes dist/design-system/project/
bun run tools/design-system/check.ts     # renders every preview in both themes
```

The build stops when `app.css` and `docs/tokens.json` disagree about which colors exist. Add a new color to `docs/tokens.json` with a usage note, or remove one the app dropped.

For new screenshots, run this before the build:

```sh
bun run build:web && bun run tools/design-system/shots.ts
```

It starts the e2e test server, uploads fixture artifacts and writes the screenshots to `dist/design-system/shots/`. Without new screenshots, the build leaves out `assets/Reference/README.md`, so the published notes stay as they are.

## Publish

Ask Claude Code to publish `dist/design-system/project/` to the design system artifact. It uses the artifact tools to:

1. Read the artifact's `project/design-system.json`.
2. Upload new screenshots, if there are any, and record them in that index.
3. Send the changed files with `publish_files`, and the index last with only `lastChange` and asset records changed.

The index stays out of this folder because it holds the artifact's asset ids.

## What to check by hand

The static components in `src/parts/` copy the app's markup, so they can fall behind it. After a UI change, compare each one with the source file its entry in `cards.ts` names, and look at the screenshots in `dist/design-system/check/`.

Designs made earlier keep their own copy of the system. They pick up a new build only when someone asks Claude, in that design, to reinstall the design system.
