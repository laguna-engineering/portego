# Portego Design System

**Portego** is a place for self-contained HTML artifacts. People and coding agents upload them, and then browse, version, share and discuss them. It is a tool for coders. The style is quiet, slightly retro, calm and refined.

This system is built from the app's code in `{{repo}}` at `{{ref}}` ({{date}}):

- `components/bundle.css` is the app's own stylesheet, `src/web/app.css`, with its theme variables moved into the tokens. Markup with the app's class names looks exactly like the app.
- The icons, the avatar, the artifact card and comment text in `components/bundle.js` are the app's own React components (`Icons.tsx`, `Avatar.tsx`, `ArtifactCard.tsx`, `CommentText.tsx`). The other components are static recreations written from the named source file. Each README says which.
- The fonts are the IBM Plex files the app ships (`@fontsource`, latin subset).
- The screenshots in **Reference** come from the app running on test data.

The direction is "Verdigris": cream paper or a green-tinted near-black, one quiet verdigris accent, and the IBM Plex family. IBM Plex Serif is for page headings, IBM Plex Sans for everything else, and IBM Plex Mono only for code and filenames. There is no red, pink or purple anywhere. Danger is a muted rust.

## Content fundamentals

- Write plain, declarative, complete sentences, also in UI states: "No artifacts yet.", "Someone has made a change.", "Sign in to browse and share artifacts.", "Nothing you watch changed in the last 7 days."
- Use sentence case everywhere: buttons ("Mark as solved", "Download source", "Show archived"), labels and headings. Never use title case or all caps.
- Address the reader directly, in the imperative where they act: "Drop a self-contained HTML file here, or choose one", "Select text in the artifact to comment on it."
- Errors state the fact and the rule: "That file is 6.1 MiB. The limit is 5 MiB." No apology and no exclamation marks.
- Hints explain consequences in one sentence: "Revoking stops this link working. A new link is a different one."
- No emoji and no marketing words. Numbers are exact: sizes in KiB and MiB, relative times ("created 9 hours ago", "less than a minute ago"), versions as `v3`, counts as "4 comments, 2 new".
- Notifications read as a sentence with the actor as a link: "Ben Okafor uploaded version 3 of Q4 retention report", followed by the reason ("You watch this") and one action ("Stop watching").

## Visual foundations

- **Color.** A warm cream page (`page`), white surfaces (`surface`) and 1px warm-gray lines (`line`). The dark theme is a green-tinted near-black. The one accent is verdigris `accent`, used sparingly: the primary button, links, selected chips and rows, the card hover border, focus rings, unread dots and the activity graph. `danger` is a muted rust for errors and the Delete button. Artifact card marks are flat sage solids (`mark-1` to `mark-4`). The version comparison has its own `diff-*` colors. There are no gradients.
- **Type.** `serif-display` (IBM Plex Serif 500) for page h1 to h3. Dialog titles, the artifact title, panel headings and settings headings use `sans` 600 instead. `sans` (IBM Plex Sans) for all other text, including metadata. `mono` (IBM Plex Mono) only for code, filenames, keyboard keys and diff text. The weights are 400, 500 and 600 only.
- **Spacing.** Steps of 0.25rem (`space-1` to `space-12`). The content column is at most 68rem (`shell-max`); the gallery uses the wider shell with the folder sidebar.
- **Corners.** Cards, dialogs, popovers and comment threads use `radius` (0.75rem). Buttons, inputs and rows use `radius-sm` (0.5rem). Mark tiles use `radius-mark`. Chips and badges are pills (`radius-pill`).
- **Borders and shadows.** 1px solid `line` everywhere. Dashed lines for the drop zone and empty states. Cards, popovers and dialogs have no shadow. `shadow-overlay` is only on the floating selection-comment button and the masthead alert, and `shadow-bar` only on the selection bar at the bottom of the gallery. Live-changed cards and unread notification rows carry a 3px accent inset on the left edge.
- **States.** Hover darkens a button's border to `ink-muted`. Cards take the `accent` border on hover, without lift or scale. Selected chips, rows and toggled icon buttons take the accent border and `aria-pressed`. Unread items carry an accent dot or an "unread" badge. Solved threads sit on `surface-sunken` with muted text.
- **Icon buttons.** An icon-only button keeps its text label inside it. The label shows as a tooltip below on hover and focus, with no delay and no animation.
- **Motion.** Short and functional: 120ms ease on card borders, 200ms ease for the comments panel sliding in, the folder sidebar opening and closing, and the artifact frame making room for the panel on wide screens. Nothing moves when the reader asks for reduced motion.
- **Transparency.** None, except the 45% black dialog overlay and the minimap viewport.
- **Layout.** A sticky masthead on every page: the logo, the page's own content (the search field, or the artifact header), the notification bell and the profile button. The gallery is a two-column layout of the folder sidebar and the card grid (`repeat(auto-fill, minmax(17rem, 1fr))`, one column under 40rem). The artifact view fills the window under the masthead, with the versions and comments panel (24rem) sliding in from the right.
- **Imagery.** None in the product. Artifacts render in a white frame, also in the dark theme.

### Accessibility notes

- Text pairs pass 4.5:1 in both themes. The lowest is `ink-muted` on `surface-sunken` at 5.4:1.
- `line` is a decorative hairline (about 1.35:1). Every control also has a visible label, so the border is never the only cue.
- `mark-4` with white initials is 4.25:1. This is acceptable only because the tile is `aria-hidden` and the title repeats the text.
- The `diff-*` marks differ in lightness as well as hue, and each minimap mark has an aria-label with its kind.
- Known issue in the app: in the comments panel with "Show solved" on, a solved thread whose one-line summary is longer than the panel makes the list wider than the panel, and the text and the switch are cut off on the right. The previews here use a short summary.

## Iconography

Inline SVG line icons from the app's `Icons.tsx` (component **Icons**): 16×16, 24 viewBox, stroke 2, round caps and joins, `currentColor`, no fills. There are 26 glyphs: Link, Share, Lock, Unlock, Check, Reopen, Archive, Restore, Download, Text, Highlight, SideBySide, Preview, Comment, Bell, Eye, Close, Menu, Upload, Folder, Home, ChevronLeft, ChevronRight, Tag, Tick and Search. Each is on `window.Portego` as `<Name>Icon`. Some take a `size`. Do not use an icon font or emoji. The only Unicode glyphs in use are × (close) and the ↑ ↓ arrows in search. New glyphs follow the same rules.

## Logo

The arch mark, the lockup and the wordmark label are in the asset group **Logos**, copied from `src/web/public/branding/`. The masthead shows `logo-mark.png` at 22×22 beside the word "portego". That word is `logo-label.png` used as a CSS mask filled with the text color (`.wordmark-label`), so it follows the theme. The letters of the mark are dark: on the dark theme the mark stands on a `#fcfaf7` tile. Never recolor or redraw the mark.

`bundle.css` and `bundle.js` carry the mark, the lockup and the wordmark mask inline, so the masthead and sign-in components show the logos wherever the two files are copied. For a logo as an image in your own markup, upload a copy of the file from **Logos**.

## Components

Everything is on `window.Portego`. The groups follow the app:

- **Core**: Button, Badge, Chip (and Chips), Icons, Avatar
- **Forms**: TextField, Select, TextArea, Toggle
- **Chrome**: Masthead, SearchField, NotificationBell
- **Gallery**: Library, GalleryFilters, ArtifactCard, EmptyState
- **Overlays**: Dialog, UploadDialog, Popover, SharePopover
- **Artifact view**: ArtifactHeader, VersionRow, CommentThread, CommentComposer, CommentsPanel, Entries, DiffView
- **People**: ActivityGraph, ActivityList, ProfileAccount, TeamCard, DataTable
- **Pages**: GalleryPage, ArtifactPage, SignInPage

`Portego.data` holds the fixture data the previews use (cards, folders, comments, versions). Components use the app's class names (`.card`, `.masthead`, `.chip`, `.comments-panel` and so on), so hand-written markup with those classes matches too. For a screen these components do not cover, read the source file named in the nearest component's README.

## Keeping this system current

The stylesheet and four components come straight from the code, so this system is correct for `{{ref}}`. When the app's UI changes, rebuild it with `bun run build:design-system` (see `tools/design-system/README.md` in the repository) instead of editing it here by hand. The static components can drift from the code, so check them against their source file when you rebuild.

### Not synced

- Screens with no component yet: the avatar crop dialog (`AvatarCrop.tsx`), the MCP sign-in and consent pages (`McpLogin.tsx`, `McpConsent.tsx`), service-account approval and the invitations list (`ServiceAccounts.tsx`, `Teams.tsx`), the folder watch header (`Watch.tsx`), the gallery's selection bar (`Gallery.tsx`), the text and Markdown view (`ArtifactText.tsx`), the page for a public link (`SharedArtifact.tsx`) and the phone menu (`Masthead.tsx`).
- `SearchField` leaves out the scope chips and the find-in-artifact controls.
- Only the latin subset of IBM Plex is included, without italics.
- Route: the stylesheet and four components are taken from the code; the rest are static recreations, as each README says.
