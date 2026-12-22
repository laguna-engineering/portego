import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "playwright";
import { SELF_CONTAINED_ARTIFACT } from "../src/server/preview/fixtures/hostile.ts";
import { type BrowserApp, startBrowserApp, uploadArtifact } from "./support.ts";

let app: BrowserApp;

beforeAll(async () => {
  app = await startBrowserApp();
});

afterEach(async () => {
  await app.closeContexts();
});

afterAll(async () => {
  await app.stop();
});

describe("sign-in boundary", () => {
  test("shows a browser with no session the sign-in page and no artifacts", async () => {
    await uploadArtifact(app, { title: "Private chart", html: SELF_CONTAINED_ARTIFACT });

    const context = await app.anonymous();
    const page = await context.newPage();
    await page.goto(app.server.origin);

    await page.getByRole("button", { name: "Continue with Google" }).waitFor();
    expect(await page.getByText("Private chart").count()).toBe(0);
  });

  test("refuses a deep link to an artifact without a session", async () => {
    const id = await uploadArtifact(app, { title: "Deep link", html: SELF_CONTAINED_ARTIFACT });

    const context = await app.anonymous();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);

    await page.getByRole("button", { name: "Continue with Google" }).waitFor();
    expect(await page.getByText("Deep link").count()).toBe(0);
  });
});

describe("the whole flow in a browser", () => {
  test("uploads a file, finds it in the gallery, opens it, and previews it safely", async () => {
    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(app.server.origin);

    // Upload through the dialog, with a real file on disk.
    const file = join(mkdtempSync(join(tmpdir(), "e2e-")), "chart.html");
    writeFileSync(file, SELF_CONTAINED_ARTIFACT);

    await page.getByRole("main").getByRole("button", { name: "Upload" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.locator('input[type="file"]').setInputFiles(file);
    await dialog.getByLabel("Title").fill("Quarterly chart");
    await dialog.getByLabel("Description (optional)").fill("Uploaded by a browser test");
    await dialog.getByRole("button", { name: "Upload" }).click();

    // The upload lands on the artifact's own page.
    await page.getByRole("heading", { name: "Quarterly chart" }).waitFor();
    expect(page.url()).toContain("/a/");

    // The preview runs the artifact's own script, from the content host.
    const frame = page.frameLocator('iframe[title="Preview of Quarterly chart"]');
    await frame.locator("#root").waitFor();
    expect(await frame.locator("#root").textContent()).toBe("rendered");

    const source = await page
      .locator('iframe[title="Preview of Quarterly chart"]')
      .getAttribute("src");
    expect(source?.startsWith(app.server.contentOrigin)).toBe(true);
    expect(source?.startsWith(app.server.origin)).toBe(false);

    // The wordmark leads back to the gallery, which lists it, and the search
    // finds it. Enter with no result picked filters the gallery.
    await page.getByRole("button", { name: "Test App" }).click();
    await page.getByText("Quarterly chart").waitFor();

    const search = page.getByLabel("Search everything");
    await search.fill("Quarter");
    await page.getByRole("option", { name: /Quarterly chart/ }).waitFor();
    await search.press("Enter");
    await page.waitForURL(/q=Quarter/);
    await page.locator("li.card", { hasText: "Quarterly chart" }).waitFor();
  });

  test("follows a link to another artifact in the same tab, unless the reader asks for a new one", async () => {
    const target = await uploadArtifact(app, {
      title: "Linked report",
      html: SELF_CONTAINED_ARTIFACT,
    });
    await uploadArtifact(app, {
      title: "Linking report",
      html: `<!doctype html><html><head></head><body><a href="${app.server.origin}/a/${target}">Next report</a></body></html>`,
    });
    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(app.server.origin);
    await page.locator("li.card", { hasText: "Linking report" }).getByRole("link").click();
    const link = page
      .frameLocator('iframe[title="Preview of Linking report"]')
      .getByRole("link", { name: "Next report" });

    // A modifier key asks for a new tab, as on any other link.
    const [opened] = await Promise.all([
      context.waitForEvent("page"),
      link.click({ modifiers: ["ControlOrMeta"] }),
    ]);
    await opened.waitForURL(`**/a/${target}`);
    await opened.close();

    await link.click();
    await page.getByRole("heading", { name: "Linked report" }).waitFor();
    expect(new URL(page.url()).pathname).toBe(`/a/${target}`);
    expect(context.pages()).toHaveLength(1);
  });

  test("opens a short card from the empty space its taller neighbour gives it", async () => {
    await uploadArtifact(app, {
      title: "Tall neighbour",
      html: SELF_CONTAINED_ARTIFACT,
      description: "A description long enough to wrap onto the second line this card allows, "
        .repeat(3)
        .trim(),
    });
    const short = await uploadArtifact(app, { title: "Short card", html: SELF_CONTAINED_ARTIFACT });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(app.server.origin);

    const card = page.locator("li.card", { hasText: "Short card" });
    const box = await card.boundingBox();
    if (!box) throw new Error("The short card is not on the page.");

    // The bottom edge of the card, which is below where its own text ends.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3);
    await page.waitForURL(`${app.server.origin}/a/${short}`);
  });

  test("keeps the masthead where it is when an artifact opens from the gallery", async () => {
    const id = await uploadArtifact(app, { title: "Steady header", html: SELF_CONTAINED_ARTIFACT });
    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(app.server.origin);

    const masthead = page.getByRole("banner");
    const before = await masthead.boundingBox();

    await page.locator("li.card", { hasText: "Steady header" }).getByRole("link").click();
    await page.waitForURL(`${app.server.origin}/a/${id}`);
    const after = await masthead.boundingBox();

    // A masthead that changed width or place would jump on every trip between
    // the gallery and an artifact.
    expect(after).toEqual(before);
  });

  test("filters by folder, and the folder panel collapses to give the cards its width", async () => {
    const filed = await uploadArtifact(app, {
      title: "Filed in Launch",
      html: SELF_CONTAINED_ARTIFACT,
    });
    await uploadArtifact(app, { title: "Left unfiled", html: SELF_CONTAINED_ARTIFACT });
    const session = await app.server.auth.api.getSession({
      headers: new Headers({ cookie: await app.server.signIn() }),
    });
    const actorId = session?.user.id ?? "";
    const folder = app.server.organization.createFolder({ name: "Launch", actorId });
    app.server.organization.setArtifactOrganization(filed, { folderId: folder.id, actorId });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(app.server.origin);

    await page.getByRole("button", { name: /^Launch/ }).click();
    await page.waitForURL(`${app.server.origin}/?folder=${folder.id}`);
    await page.getByText("Left unfiled").waitFor({ state: "detached" });
    expect(await page.getByText("Filed in Launch").isVisible()).toBe(true);

    const nav = page.getByRole("navigation", { name: "Folders and tags" });
    const cards = page.locator("ul.cards");
    const before = { nav: await nav.boundingBox(), cards: await cards.boundingBox() };

    await page.getByRole("button", { name: "Hide folders" }).click();
    // The column slides over 200ms. Waiting for its end state checks the slide finishes.
    await page.waitForFunction(
      () => (document.querySelector("nav.library")?.getBoundingClientRect().width ?? 999) < 60,
    );
    const after = { nav: await nav.boundingBox(), cards: await cards.boundingBox() };
    if (!before.nav || !before.cards || !after.nav || !after.cards) {
      throw new Error("The panel or the cards have no box");
    }
    expect(before.nav.width).toBeGreaterThan(200);
    expect(after.cards.width - before.cards.width).toBeGreaterThan(150);

    await page.reload();
    await page.getByRole("button", { name: "Show folders" }).waitFor();
    expect(await nav.getAttribute("class")).toContain("collapsed");

    await context.close();
  });

  test("widens the folders panel by dragging its edge, and keeps the width", async () => {
    const context = await app.signedIn();
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(app.server.origin);

    const nav = page.getByRole("navigation", { name: "Folders and tags" });
    const list = page.locator("ul.library-folders").first();
    const handle = page.getByRole("separator", { name: "Resize folders" });
    await list.waitFor();
    const widths = async () => ({
      nav: (await nav.boundingBox())?.width ?? 0,
      list: (await list.boundingBox())?.width ?? 0,
    });
    const before = await widths();
    const edge = await handle.boundingBox();
    if (!edge) throw new Error("The resize handle has no box");

    const x = edge.x + edge.width / 2;
    await page.mouse.move(x, edge.y + 40);
    await page.mouse.down();
    await page.mouse.move(x + 60, edge.y + 40);
    await page.mouse.move(x + 120, edge.y + 40);
    await page.mouse.up();

    const after = await widths();
    expect(after.nav - before.nav).toBeCloseTo(120, 0);
    // The rows get the added room, so longer names fit.
    expect(after.list - before.list).toBeCloseTo(120, 0);

    await page.reload();
    await list.waitFor();
    expect((await widths()).nav).toBeCloseTo(after.nav, 0);

    // A narrower window keeps half of its width for the gallery.
    await page.setViewportSize({ width: 700, height: 900 });
    await page.waitForFunction(
      () => (document.querySelector("nav.library")?.getBoundingClientRect().width ?? 999) <= 350,
    );

    await page.setViewportSize({ width: 400, height: 900 });
    await handle.waitFor({ state: "hidden" });

    await context.close();
  });

  test("deletes a folder, takes it back with Undo, and restores it from the trash", async () => {
    const filed = await uploadArtifact(app, {
      title: "Filed in Drafts",
      html: SELF_CONTAINED_ARTIFACT,
    });
    const session = await app.server.auth.api.getSession({
      headers: new Headers({ cookie: await app.server.signIn() }),
    });
    const actorId = session?.user.id ?? "";
    const folder = app.server.organization.createFolder({ name: "Drafts", actorId });
    app.server.organization.setArtifactOrganization(filed, { folderId: folder.id, actorId });

    const page = await (await app.signedIn()).newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${app.server.origin}/?folder=all`);
    await page.getByText("Filed in Drafts").waitFor();

    const deleteDrafts = async () => {
      await page.getByRole("button", { name: "Actions for Drafts" }).click();
      await page.getByRole("button", { name: "Delete folder" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete Drafts" });
      await dialog.getByText("1 artifact").waitFor();
      await dialog.getByRole("button", { name: "Delete folder" }).click();
      await page.getByText("Filed in Drafts").waitFor({ state: "detached" });
    };

    await deleteDrafts();
    const bar = page.getByRole("status").filter({ hasText: "moved to the trash" });
    expect(await bar.textContent()).toContain("Drafts and 1 artifact moved to the trash.");
    await bar.getByRole("button", { name: "Undo" }).click();
    await page.getByText("Filed in Drafts").waitFor();

    await deleteDrafts();
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    await page.waitForURL(`${app.server.origin}/trash`);
    // A bookmark or a reload opens the trash too.
    await page.reload();
    await page.getByRole("button", { name: "Restore Drafts" }).click();
    await page.getByText("The trash is empty.").waitFor();
    await page.getByRole("button", { name: /^Drafts/ }).click();
    await page.getByText("Filed in Drafts").waitFor();
  });

  test("downloads the source as a file", async () => {
    const id = await uploadArtifact(app, {
      title: "Downloadable",
      html: SELF_CONTAINED_ARTIFACT,
    });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);

    await page.getByRole("button", { name: "More" }).click();
    const menu = page.getByRole("dialog", { name: "More actions" });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      menu.getByRole("link", { name: "Download source" }).click(),
    ]);

    expect(download.suggestedFilename()).toBe("artifact.html");
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString()).toBe(SELF_CONTAINED_ARTIFACT);
  });

  test("marks an artifact solved and comments on it", async () => {
    const id = await uploadArtifact(app, { title: "A question", html: SELF_CONTAINED_ARTIFACT });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);

    await page.getByRole("button", { name: "More" }).click();
    const menu = page.getByRole("dialog", { name: "More actions" });
    await menu.getByRole("button", { name: "Mark solved" }).click();
    await page.getByRole("button", { name: "More" }).click();
    await menu.getByRole("button", { name: "Reopen" }).waitFor();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Comments", exact: true }).click();
    await page.getByLabel("Add a comment").fill("Answered offline.");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.getByText("Answered offline.").waitFor();
  });

  test("replies to a comment, and the reply stays with its thread", async () => {
    const id = await uploadArtifact(app, { title: "Threaded", html: SELF_CONTAINED_ARTIFACT });
    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);

    await page.getByRole("button", { name: "Comments", exact: true }).click();
    await page.getByLabel("Add a comment").fill("Is the axis label right?");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.getByText("Is the axis label right?").waitFor();

    // A reply is written under the comment it answers and appears there, so
    // a thread reads as one conversation rather than a list of loose remarks.
    await page.getByRole("button", { name: "Reply", exact: true }).click();
    await page.getByLabel(/^Reply to /).fill("Yes, it matches the source.");
    await page.getByRole("button", { name: "Reply", exact: true }).click();
    const reply = page.locator(".comment-replies").getByText("Yes, it matches the source.");
    await reply.waitFor();

    const stored = await page.evaluate(async (artifactId) => {
      const res = await fetch(`/api/artifacts/${artifactId}/comments`);
      return (await res.json()) as { comments: { id: string; parentId: string | null }[] };
    }, id);
    expect(stored.comments[1]?.parentId).toBe(stored.comments[0]?.id);

    await context.close();
  });

  test("keeps a solved thread's one-line summary inside the panel, however long the comment", async () => {
    const id = await uploadArtifact(app, { title: "Long summary", html: SELF_CONTAINED_ARTIFACT });
    const session = await app.server.auth.api.getSession({
      headers: new Headers({ cookie: await app.server.signIn() }),
    });
    const authorId = session?.user.id ?? "";
    const comment = app.server.artifacts.addComment(id, {
      authorId,
      body: "This thread was settled after a long discussion about the rollout window and the review",
    });
    app.server.artifacts.setCommentSolved(id, comment.id, true, authorId);

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);
    await page.getByRole("button", { name: "Comments", exact: true }).click();
    await page.getByRole("switch", { name: "Show solved" }).click();
    await page.locator(".comment-summary").waitFor();

    // A summary as wide as its text would widen every card and push them past the panel's edge.
    const overflow = await page
      .locator(".comments-panel")
      .evaluate((panel) => panel.scrollWidth - panel.clientWidth);
    expect(overflow).toBe(0);

    await context.close();
  });

  test("outlines the comments badge once every open comment has scrolled into view in the panel", async () => {
    const id = await uploadArtifact(app, { title: "Many comments", html: SELF_CONTAINED_ARTIFACT });
    const colleague = await app.server.auth.api.getSession({
      headers: new Headers({
        cookie: await app.server.signIn({
          sub: "google-subject-colleague",
          email: "colleague@acme.example",
          email_verified: true,
          name: "A Colleague",
        }),
      }),
    });
    const count = 15;
    for (let index = 1; index <= count; index++) {
      app.server.artifacts.addComment(id, {
        authorId: colleague?.user.id ?? "",
        // The last is as long as a comment may be, and far taller than the panel.
        body:
          index === count
            ? `Point ${index}.\n\n${"A line of a long report.\n".repeat(150)}`
            : `Point ${index}.\n\nIt needs some room on screen, so it takes a few lines.\n\nOne more.`,
      });
    }

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${app.server.origin}/a/${id}`);
    const button = page.getByRole("button", { name: "Comments", exact: true });
    const badge = button.locator(".count-badge");
    await badge.filter({ hasText: String(count) }).waitFor();
    expect(await badge.getAttribute("class")).toBe("count-badge");

    // Opening the panel reads only the comments that reach the screen.
    await button.click();
    await page.getByText("Point 1.").waitFor();
    const readIds = async () =>
      page.evaluate(async (artifactId) => {
        const res = await fetch(`/api/artifacts/${artifactId}/comments`);
        return ((await res.json()) as { readIds: string[] }).readIds.length;
      }, id);
    for (let attempt = 0; attempt < 50 && (await readIds()) === 0; attempt++) {
      await page.waitForTimeout(50);
    }
    const firstScreen = await readIds();
    expect(firstScreen).toBeGreaterThan(0);
    expect(firstScreen).toBeLessThan(count);
    expect(await badge.getAttribute("class")).toBe("count-badge");
    expect(await button.getAttribute("aria-description")).toBe(
      `${count} open comments, ${count - firstScreen} unread`,
    );

    // Jumping to the last comment would skip the ones in between, which stay unread.
    for (let index = 1; index <= count; index++) {
      await page.getByText(`Point ${index}.`).scrollIntoViewIfNeeded();
    }
    await page.locator("#comments-panel").evaluate((panel) => {
      panel.scrollTop = panel.scrollHeight;
    });
    await button.locator(".count-badge.read").waitFor();
    expect(await button.getAttribute("aria-description")).toBe(`${count} open comments, all read`);

    await page.reload();
    await button
      .locator(".count-badge.read")
      .filter({ hasText: String(count) })
      .waitFor();
  });

  test("marks an artifact solved and switches to markdown from the full-screen masthead", async () => {
    const id = await uploadArtifact(app, {
      title: "Full screen question",
      html: "<!doctype html><html><title>t</title><h1>A heading</h1><p>Some text.</p></html>",
    });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);

    await page.getByRole("button", { name: "More" }).click();
    const menu = page.getByRole("dialog", { name: "More actions" });
    await menu.getByRole("button", { name: "Mark solved" }).click();
    await page.getByRole("button", { name: "More" }).click();
    await menu.getByRole("button", { name: "Reopen" }).waitFor();

    await page.locator('iframe[title="Preview of Full screen question"]').waitFor();
    await menu.getByRole("button", { name: "View markdown" }).click();
    await page.getByText("# A heading").waitFor();
    expect(await page.locator('iframe[title="Preview of Full screen question"]').count()).toBe(0);

    // Closed so its live-event stream does not count against the per-user
    // budget the two-browser tests below need.
    await context.close();
  });

  describe("full-screen masthead tooltips", () => {
    // The header's icon-only buttons between 34rem and 64rem.
    const CONTROLS = [
      { role: "button", name: "Copy link" },
      { role: "button", name: "Watching" },
      { role: "button", name: "More" },
      { role: "button", name: "Search" },
    ] as const;

    const opacity = (element: Element) => getComputedStyle(element).opacity;

    async function openFullScreen(title: string) {
      const id = await uploadArtifact(app, { title, html: SELF_CONTAINED_ARTIFACT });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 800, height: 800 });
      await page.goto(`${app.server.origin}/a/${id}`);
      await page.getByRole("button", { name: "Copy link" }).waitFor();
      return { context, page };
    }

    test("names each icon-only control below it while the pointer is on it", async () => {
      const { context, page } = await openFullScreen("Tooltips on hover");

      for (const { role, name } of CONTROLS) {
        const control = page.getByRole(role, { name });
        const label = control.locator("span");
        expect(await label.evaluate(opacity)).toBe("0");

        await control.hover();
        expect(await label.evaluate(opacity)).toBe("1");
        expect(await label.innerText()).toBe(name);

        // Below the control, so it never covers the icon it explains.
        const controlBox = await control.boundingBox();
        const labelBox = await label.boundingBox();
        if (!controlBox || !labelBox) throw new Error(`${name} has no box`);
        expect(labelBox.y).toBeGreaterThanOrEqual(controlBox.y + controlBox.height);
      }

      // One label at a time: the last control keeps the pointer.
      expect(
        await page.getByRole("button", { name: "Copy link" }).locator("span").evaluate(opacity),
      ).toBe("0");

      await context.close();
    });

    test("names a control reached with the keyboard", async () => {
      const { context, page } = await openFullScreen("Tooltips on focus");
      const control = page.getByRole("button", { name: "Copy link" });

      for (let presses = 0; presses < 10; presses++) {
        await page.keyboard.press("Tab");
        if (await control.evaluate((element) => element === document.activeElement)) break;
      }

      expect(await control.locator("span").evaluate(opacity)).toBe("1");

      await context.close();
    });

    test("confirms a copied link in the tooltip, the only place the label shows", async () => {
      const { context, page } = await openFullScreen("Tooltip after copy");
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);

      await page.getByRole("button", { name: "Copy link" }).click();

      const copied = page.getByRole("button", { name: "Link copied" });
      await copied.waitFor();
      expect(await copied.locator("span").evaluate(opacity)).toBe("1");

      await context.close();
    });
  });

  describe("organizing from the artifact header", () => {
    async function actorId() {
      const session = await app.server.auth.api.getSession({
        headers: new Headers({ cookie: await app.server.signIn() }),
      });
      return session?.user.id ?? "";
    }

    test("files the artifact from a panel under the header, and a click on the artifact closes it", async () => {
      const id = await uploadArtifact(app, {
        title: "Filed from header",
        html: SELF_CONTAINED_ARTIFACT,
      });
      const folder = app.server.organization.createFolder({
        name: "Reports",
        actorId: await actorId(),
      });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${app.server.origin}/a/${id}`);

      const more = page.getByRole("button", { name: "More" });
      const menu = page.getByRole("dialog", { name: "More actions" });
      await more.click();
      await menu.getByRole("button", { name: "Move to folder" }).click();
      const dialog = page.getByRole("dialog", { name: "Move to folder" });
      await dialog.getByRole("button", { name: "Reports" }).waitFor();

      // Below the tools and inside the window, so it covers none of the buttons.
      const panel = await dialog.boundingBox();
      const button = await more.boundingBox();
      if (!panel || !button) throw new Error("The panel or its button has no box");
      expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height);
      expect(panel.x + panel.width).toBeLessThanOrEqual(1280);

      // The frame swallows clicks, so the backdrop has to catch this one.
      await page.mouse.click(200, 500);
      expect(await dialog.count()).toBe(0);

      await more.click();
      await menu.getByRole("button", { name: "Move to folder" }).click();
      await dialog.getByRole("button", { name: "Reports" }).click();
      await dialog.waitFor({ state: "detached" });
      expect(app.server.organization.assignments([id]).get(id)?.folder?.id).toBe(folder.id);

      await context.close();
    });

    test("goes back to the artifact's folder from the icon before a long title", async () => {
      const id = await uploadArtifact(app, {
        title: "A long title that fills the header, so the folder icon has to keep its own room",
        html: SELF_CONTAINED_ARTIFACT,
      });
      const actor = await actorId();
      const folder = app.server.organization.createFolder({ name: "Quarterly", actorId: actor });
      app.server.organization.setArtifactOrganization(id, { folderId: folder.id, actorId: actor });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${app.server.origin}/a/${id}`);

      const link = page.getByRole("button", { name: "Open folder Quarterly" });
      const icon = await link.boundingBox();
      const title = await page.locator(".full-title h1").boundingBox();
      if (!icon || !title) throw new Error("The folder link or the title has no box");
      expect(icon.width).toBeGreaterThan(0);
      expect(icon.x + icon.width).toBeLessThan(title.x);
      // One line, so the masthead keeps the height it has on every other page.
      expect(title.height).toBeLessThan(40);

      await link.click();
      await page.waitForURL(`${app.server.origin}/?folder=${folder.id}`);
      await page.getByText(/A long title/).waitFor();

      await context.close();
    });

    test("keeps the version after a long title and toggles the versions from it", async () => {
      const id = await uploadArtifact(app, {
        title: "A long title that fills the header, so the version has to keep its own room",
        html: SELF_CONTAINED_ARTIFACT,
      });
      await uploadArtifact(app, {
        title: "A long title that fills the header, so the version has to keep its own room",
        html: SELF_CONTAINED_ARTIFACT,
        artifactId: id,
      });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${app.server.origin}/a/${id}`);

      const pill = page.getByRole("button", { name: "Versions, viewing version 2" });
      const box = await pill.boundingBox();
      const title = await page.locator(".full-title h1").boundingBox();
      if (!box || !title) throw new Error("The version or the title has no box");
      expect(box.width).toBeGreaterThan(0);
      expect(box.x).toBeGreaterThan(title.x + title.width - 1);

      await pill.click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Version 2, current",
      );

      await pill.click();
      await page.locator(".comments-panel:not(.open)").waitFor({ state: "attached" });

      await context.close();
    });

    test("opens the folder panel from More at the window's width", async () => {
      const id = await uploadArtifact(app, {
        title: "Filed on a phone",
        html: SELF_CONTAINED_ARTIFACT,
      });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${app.server.origin}/a/${id}`);

      await page.getByRole("button", { name: "More" }).click();
      const menu = page.getByRole("dialog", { name: "More actions" });
      await menu.getByRole("button", { name: "Move to folder" }).click();
      const dialog = page.getByRole("dialog", { name: "Move to folder" });
      await dialog.getByRole("button", { name: "No folder" }).waitFor();
      expect(await menu.count()).toBe(0);

      const panel = await dialog.boundingBox();
      if (!panel) throw new Error("The panel has no box");
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(390);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(390);

      await context.close();
    });
  });

  describe("full-screen masthead on a phone", () => {
    // On a phone, More also holds Copy link and Watch.
    const CONTROLS = [
      { role: "button", name: "Copy link" },
      { role: "button", name: "Watching" },
      { role: "button", name: "Mark solved" },
      { role: "button", name: "Archive" },
      { role: "link", name: "Download source" },
      { role: "button", name: "View markdown" },
      { role: "button", name: "Tags" },
      { role: "button", name: "Move to folder" },
    ] as const;

    async function openOnPhone(title: string) {
      const id = await uploadArtifact(app, { title, html: SELF_CONTAINED_ARTIFACT });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${app.server.origin}/a/${id}`);
      await page.getByRole("button", { name: "More" }).waitFor();
      return { context, page };
    }

    test("hides every secondary control behind a closed More, but keeps Profile visible", async () => {
      const { context, page } = await openOnPhone("Phone masthead closed");

      const toggle = page.getByRole("button", { name: "More" });
      expect(await toggle.getAttribute("aria-expanded")).toBe("false");

      for (const { role, name } of CONTROLS) {
        expect(await page.getByRole(role, { name }).count()).toBe(0);
      }
      expect(await page.getByRole("button", { name: /Profile/ }).isVisible()).toBe(true);

      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(390);

      await context.close();
    });

    test("shows every action as a visible, labelled row when More opens", async () => {
      const { context, page } = await openOnPhone("Phone masthead open");
      const toggle = page.getByRole("button", { name: "More" });
      await toggle.click();

      const menu = page.getByRole("dialog", { name: "More actions" });
      await menu.waitFor();

      for (const { role, name } of CONTROLS) {
        const row = menu.getByRole(role, { name });
        expect(await row.isVisible()).toBe(true);
        expect(await row.innerText()).toContain(name);
      }

      const download = menu.getByRole("link", { name: "Download source" });
      expect(await download.getAttribute("href")).toMatch(/\/api\/artifacts\/.+\/source$/);
      expect(await download.getAttribute("download")).not.toBeNull();

      expect(await page.getByRole("button", { name: /Profile/ }).isVisible()).toBe(true);
      expect(await toggle.getAttribute("aria-expanded")).toBe("true");

      await context.close();
    });

    test("closes More with a second click, Escape, or the backdrop", async () => {
      const { context, page } = await openOnPhone("Phone masthead closing");
      const toggle = page.getByRole("button", { name: "More" });
      const menu = page.getByRole("dialog", { name: "More actions" });

      await toggle.click();
      await menu.waitFor();
      // The backdrop covers the masthead, More included, so this click lands on it.
      const box = await toggle.boundingBox();
      if (!box) throw new Error("More has no box");
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      expect(await menu.count()).toBe(0);

      await toggle.click();
      await menu.waitFor();
      await page.keyboard.press("Escape");
      expect(await menu.count()).toBe(0);

      await toggle.click();
      await menu.waitFor();
      // The panel covers the backdrop's upper part, so only a point low in
      // the viewport reaches the backdrop rather than a row inside the panel.
      await page.locator(".popover-backdrop").click({ position: { x: 195, y: 800 } });
      expect(await menu.count()).toBe(0);

      await context.close();
    });

    test("confirms a copied link without closing the menu", async () => {
      const { context, page } = await openOnPhone("Phone masthead copy link");
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);

      await page.getByRole("button", { name: "More" }).click();
      const menu = page.getByRole("dialog", { name: "More actions" });
      await menu.getByRole("button", { name: "Copy link" }).click();

      await menu.getByRole("button", { name: "Link copied" }).waitFor();
      expect(await menu.isVisible()).toBe(true);

      await context.close();
    });

    test("marks an artifact solved from the menu", async () => {
      const { context, page } = await openOnPhone("Phone masthead solved");
      const toggle = page.getByRole("button", { name: "More" });
      const menu = page.getByRole("dialog", { name: "More actions" });

      await toggle.click();
      await menu.getByRole("button", { name: "Mark solved" }).click();
      expect(await menu.count()).toBe(0);

      await toggle.click();
      await menu.getByRole("button", { name: "Reopen" }).waitFor();
      expect(await page.locator(".full-title .badge.solved").count()).toBe(1);

      await context.close();
    });

    test("switches to markdown from the menu and opens Comments from the bar", async () => {
      const id = await uploadArtifact(app, {
        title: "Phone masthead markdown",
        html: "<!doctype html><html><title>t</title><h1>A heading</h1><p>Some text.</p></html>",
      });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${app.server.origin}/a/${id}`);
      const toggle = page.getByRole("button", { name: "More" });
      const menu = page.getByRole("dialog", { name: "More actions" });

      await toggle.waitFor();
      await toggle.click();
      await menu.getByRole("button", { name: "View markdown" }).click();
      await page.getByText("# A heading").waitFor();
      expect(await menu.count()).toBe(0);

      await page.getByRole("button", { name: "Comments", exact: true }).click();
      await page.getByRole("dialog", { name: "Comments" }).waitFor();

      await context.close();
    });

    test("keeps a long title on one line and hides secondary metadata", async () => {
      const { context, page } = await openOnPhone(
        "A very long title that would ordinarily wrap onto more than one line on a narrow phone screen",
      );

      const heading = page.locator(".full-title h1");
      const box = await heading.boundingBox();
      if (!box) throw new Error("The title has no box");
      expect(box.height).toBeLessThan(40);

      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(390);
      expect(await page.locator(".full-title .meta-extra").isVisible()).toBe(false);

      await context.close();
    });

    test("does not show the phone menu toggle at a desktop width", async () => {
      const id = await uploadArtifact(app, {
        title: "Desktop masthead",
        html: SELF_CONTAINED_ARTIFACT,
      });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.goto(`${app.server.origin}/a/${id}`);
      await page.getByRole("button", { name: "Copy link" }).waitFor();

      expect(await page.getByRole("button", { name: "Menu" }).count()).toBe(0);

      await context.close();
    });

    test("keeps the title and every header button on one row at 1280 wide", async () => {
      const id = await uploadArtifact(app, {
        title: "Desktop header rows",
        html: SELF_CONTAINED_ARTIFACT,
      });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${app.server.origin}/a/${id}`);

      const rowOf = async (locator: Locator) => {
        const box = await locator.boundingBox();
        if (!box) throw new Error("A header control has no box");
        return box.y;
      };

      const title = await rowOf(page.locator(".full-title h1"));
      for (const name of ["Comments", "Copy link", "Watching", "More"] as const) {
        const y = await rowOf(page.getByRole("button", { name, exact: true }));
        expect(Math.abs(y - title)).toBeLessThanOrEqual(10);
      }

      const masthead = await page.getByRole("banner").boundingBox();
      if (!masthead) throw new Error("The masthead has no box");
      expect(masthead.height).toBeLessThan(80);

      await context.close();
    });

    test("splits the masthead and header into two rows each at 390 wide", async () => {
      const id = await uploadArtifact(app, {
        title: "Phone header rows",
        html: SELF_CONTAINED_ARTIFACT,
      });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${app.server.origin}/a/${id}`);

      const rowOf = async (locator: Locator) => {
        const box = await locator.boundingBox();
        if (!box) throw new Error("A header control has no box");
        return box.y;
      };

      const wordmark = await rowOf(page.getByRole("button", { name: "Test App" }));
      for (const locator of [
        page.getByRole("button", { name: "Search", exact: true }),
        page.getByRole("button", { name: /Notifications/ }),
        page.getByRole("button", { name: /Profile/ }),
      ]) {
        expect(Math.abs((await rowOf(locator)) - wordmark)).toBeLessThanOrEqual(10);
      }

      const title = await rowOf(page.locator(".full-title h1"));
      expect(title).toBeGreaterThan(wordmark + 10);
      for (const name of ["Comments", "More"] as const) {
        const y = await rowOf(page.getByRole("button", { name, exact: true }));
        expect(Math.abs(y - title)).toBeLessThanOrEqual(10);
      }

      expect(await page.getByRole("button", { name: "Copy link" }).count()).toBe(0);
      // The versions are in the Comments panel, so the title keeps the room.
      expect(await page.getByRole("button", { name: /^Versions, viewing/ }).count()).toBe(0);

      await page.getByRole("button", { name: "More" }).click();
      const menu = page.getByRole("dialog", { name: "More actions" });
      expect(await menu.getByRole("button", { name: "Copy link" }).isVisible()).toBe(true);

      await context.close();
    });
  });

  describe("gallery on a phone", () => {
    async function openOnPhone() {
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(app.server.origin);
      await page.getByRole("button", { name: "Menu" }).waitFor();
      return { context, page };
    }

    test("hides the account block and the main Upload button behind a closed toggle", async () => {
      const { context, page } = await openOnPhone();

      const toggle = page.getByRole("button", { name: "Menu" });
      expect(await toggle.getAttribute("aria-expanded")).toBe("false");

      const mainUpload = page
        .getByRole("main")
        .getByRole("button", { name: "Upload", exact: true });
      expect(await mainUpload.count()).toBe(0);
      expect(await page.getByText("person@acme.example").isVisible()).toBe(false);

      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(390);

      await context.close();
    });

    test("opens a menu with Upload an artifact and the account", async () => {
      const { context, page } = await openOnPhone();

      await page.getByRole("button", { name: "Menu" }).click();
      const menu = page.locator(".masthead-menu");
      await menu.waitFor();

      await menu.getByRole("button", { name: "Upload an artifact" }).waitFor();
      expect(await menu.getByText("person@acme.example").isVisible()).toBe(true);
      expect(await menu.getByRole("button", { name: /Profile/ }).isVisible()).toBe(true);

      const toggle = page.getByRole("button", { name: "Close menu" });
      expect(await toggle.getAttribute("aria-expanded")).toBe("true");

      await context.close();
    });

    test("opens the upload dialog from the menu and closes the menu first", async () => {
      const { context, page } = await openOnPhone();

      await page.getByRole("button", { name: "Menu" }).click();
      const menu = page.locator(".masthead-menu");
      await menu.getByRole("button", { name: "Upload an artifact" }).click();
      expect(await menu.count()).toBe(0);

      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await dialog.getByLabel("Title").waitFor();

      await context.close();
    });

    test("signs out from the profile, opened from the menu", async () => {
      const { context, page } = await openOnPhone();

      await page.getByRole("button", { name: "Menu" }).click();
      const menu = page.locator(".masthead-menu");
      await menu.getByRole("button", { name: /Profile/ }).click();
      expect(await menu.count()).toBe(0);
      await page.getByRole("button", { name: "Sign out" }).click();

      await page.getByRole("button", { name: "Continue with Google" }).waitFor();

      await context.close();
    });

    test("lays out the search field, status chips, sort, and archived toggle", async () => {
      const { context, page } = await openOnPhone();

      const searchBox = await page.getByLabel("Search everything").boundingBox();
      if (!searchBox) throw new Error("The search field has no box");
      expect(searchBox.width).toBeGreaterThanOrEqual(340);

      const chipBoxes: { y: number; height: number }[] = [];
      for (const name of ["All", "Open", "Solved"]) {
        const box = await page
          .getByRole("button", { name: new RegExp(`^${name}( \\d+)?$`) })
          .boundingBox();
        if (!box) throw new Error(`The ${name} chip has no box`);
        chipBoxes.push(box);
      }
      const chipsBottom = Math.max(...chipBoxes.map((box) => box.y + box.height));

      const sortBox = await page.getByLabel("Sort by").boundingBox();
      const archivedBox = await page.getByLabel("Show archived").boundingBox();
      if (!sortBox || !archivedBox) throw new Error("The sort or archived control has no box");

      expect(chipsBottom).toBeLessThanOrEqual(sortBox.y);
      expect(chipsBottom).toBeLessThanOrEqual(archivedBox.y);

      // On the same row: their vertical ranges overlap.
      expect(sortBox.y).toBeLessThan(archivedBox.y + archivedBox.height);
      expect(archivedBox.y).toBeLessThan(sortBox.y + sortBox.height);

      expect(sortBox.x + sortBox.width).toBeLessThanOrEqual(390);
      expect(archivedBox.x + archivedBox.width).toBeLessThanOrEqual(390);

      await context.close();
    });

    test("changes the URL on another sort and marks Solved pressed", async () => {
      const { context, page } = await openOnPhone();

      await page.getByLabel("Sort by").selectOption("created-asc");
      expect(page.url()).toContain("sort=created-asc");

      const solved = page.getByRole("button", { name: "Solved" });
      await solved.click();
      expect(await solved.getAttribute("aria-pressed")).toBe("true");

      await context.close();
    });

    test("lays out cards in one column at full width with no overflow", async () => {
      await uploadArtifact(app, { title: "Phone column left", html: SELF_CONTAINED_ARTIFACT });
      await uploadArtifact(app, { title: "Phone column right", html: SELF_CONTAINED_ARTIFACT });
      const { context, page } = await openOnPhone();

      const first = await page.locator("li.card", { hasText: "Phone column left" }).boundingBox();
      const second = await page.locator("li.card", { hasText: "Phone column right" }).boundingBox();
      if (!first || !second) throw new Error("A card has no box");

      expect(second.x).toBe(first.x);
      expect(second.width).toBe(first.width);
      expect(first.width).toBeGreaterThanOrEqual(340);

      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(390);

      await context.close();
    });

    test("shows no phone menu but a working Profile button on the artifact detail page", async () => {
      const id = await uploadArtifact(app, {
        title: "Phone detail menu",
        html: SELF_CONTAINED_ARTIFACT,
      });
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${app.server.origin}/a/${id}`);
      await page.getByRole("button", { name: "More" }).waitFor();

      expect(await page.getByRole("button", { name: "Menu" }).count()).toBe(0);

      const profile = page.getByRole("button", { name: /Profile/ });
      expect(await profile.isVisible()).toBe(true);
      await profile.click();
      await page.getByRole("button", { name: "Sign out" }).waitFor();

      await context.close();
    });

    test("shows no menu toggle and a visible Upload button at a desktop width", async () => {
      const context = await app.signedIn();
      const page = await context.newPage();
      await page.goto(app.server.origin);
      await page.getByRole("main").getByRole("button", { name: "Upload" }).waitFor();

      expect(await page.getByRole("button", { name: "Menu" }).count()).toBe(0);

      await context.close();
    });
  });

  test("comments on a passage selected inside the artifact", async () => {
    const id = await uploadArtifact(app, {
      title: "Annotated",
      html: "<!doctype html><html><head><title>t</title></head><body><p>First point.</p><p>Second point.</p></body></html>",
    });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);
    const frame = page.frameLocator('iframe[title="Preview of Annotated"]');
    await frame.locator("p").first().waitFor();

    // A selection in the frame reaches the page through the bridge, with a
    // control beside it. That control opens the panel with the quote pending.
    await frame.locator("body").evaluate((body) => {
      const second = body.querySelectorAll("p")[1];
      if (!second) throw new Error("no second paragraph");
      document.getSelection()?.selectAllChildren(second);
    });
    await page.getByRole("button", { name: "Comment on selection" }).click();
    const panel = page.getByRole("dialog", { name: "Comments" });
    await panel.waitFor();
    await panel.getByText("Second point.").waitFor();

    await panel.getByLabel("Add a comment").fill("Not sure about this one.");
    await panel.getByRole("button", { name: "Comment", exact: true }).click();
    await panel.getByText("Not sure about this one.").waitFor();

    // The stored comment carries the passage, and the frame paints it.
    const stored = await page.evaluate(async (artifactId) => {
      const res = await fetch(`/api/artifacts/${artifactId}/comments`);
      return (await res.json()) as { comments: { anchor: { quote: string } | null }[] };
    }, id);
    expect(stored.comments[0]?.anchor?.quote).toBe("Second point.");
    const painted = async () =>
      frame.locator("body").evaluate(() => CSS.highlights.get("portego-comment")?.size ?? 0);
    const deadline = Date.now() + 5000;
    while ((await painted()) !== 1 && Date.now() < deadline) await page.waitForTimeout(100);
    expect(await painted()).toBe(1);

    await context.close();
  });

  test("marks where the comments are beside the scrollbar and scrolls to one", async () => {
    const filler = "<p>Filler.</p>".repeat(150);
    const id = await uploadArtifact(app, {
      title: "Long read",
      html: `<!doctype html><html><head><title>t</title></head><body>${filler}<p>The last word.</p></body></html>`,
    });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.setViewportSize({ width: 1400, height: 800 });
    await page.goto(`${app.server.origin}/a/${id}`);
    const frame = page.frameLocator('iframe[title="Preview of Long read"]');
    await frame.locator("p").first().waitFor();
    await page.evaluate(async (artifactId) => {
      await fetch(`/api/artifacts/${artifactId}/comments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body: "Ends abruptly.",
          anchor: { quote: "The last word.", prefix: "", suffix: "" },
        }),
      });
    }, id);
    await page.reload();
    await frame.locator("p").first().waitFor();

    await page.getByRole("button", { name: "Comments", exact: true }).click();
    const guide = page.getByRole("navigation", { name: "Comments in the artifact" });
    const mark = guide.getByRole("button", { name: "Comment 1 of 1" });
    await mark.waitFor();

    // The passage is at the end of the document, so its mark is at the bottom
    // of the strip, level with where the scrollbar thumb ends.
    const guideBox = await guide.boundingBox();
    const markBox = await mark.boundingBox();
    if (!guideBox || !markBox) throw new Error("the guide is not laid out");
    expect((markBox.y - guideBox.y) / guideBox.height).toBeGreaterThan(0.9);

    await mark.click();
    const scrolled = () => frame.locator("body").evaluate(() => window.scrollY);
    const deadline = Date.now() + 5000;
    while ((await scrolled()) === 0 && Date.now() < deadline) await page.waitForTimeout(100);
    expect(await scrolled()).toBeGreaterThan(0);

    // The band for the part on screen now covers the mark, as the scrollbar
    // thumb does. The strip starts where the artifact, and its scrollbar, end.
    const band = page.locator(".comment-guide-viewport");
    const overlaps = async () => {
      const box = await band.boundingBox();
      const target = await mark.boundingBox();
      return !!box && !!target && box.y <= target.y && box.y + box.height >= target.y;
    };
    const settled = Date.now() + 5000;
    while (!(await overlaps()) && Date.now() < settled) await page.waitForTimeout(100);
    expect(await overlaps()).toBe(true);
    const frameBox = await page.locator('iframe[title="Preview of Long read"]').boundingBox();
    const stripBox = await guide.boundingBox();
    expect(Math.round(stripBox?.x ?? 0)).toBe(
      Math.round((frameBox?.x ?? 0) + (frameBox?.width ?? 0)),
    );

    await context.close();
  });

  test("finds in the artifact like a browser, over visible text only", async () => {
    const id = await uploadArtifact(app, {
      title: "Findable",
      html: `<!doctype html><html><head><title>t</title><style>.rollback { color: red }</style></head>
        <body><p>Start the Rollback.</p><p hidden>rollback hidden</p>
        <script>const rollback = 1;</script><p>Then rollé   back? No: rollback again.</p>
        <p>roll</p><p>back</p></body></html>`,
    });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);
    const frame = page.frameLocator('iframe[title="Preview of Findable"]');
    await frame.locator("p").first().waitFor();

    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByLabel("Search everything").fill("rollback");
    await page.getByRole("button", { name: "This artifact" }).click();
    // Two visible matches: not the style rule, the hidden paragraph, the script,
    // or two paragraphs that only run together in the markup.
    await page.getByText("1 of 2").waitFor();
    const marked = () =>
      frame.locator("body").evaluate(() => ({
        all: CSS.highlights.get("portego-find")?.size ?? 0,
        active: [...(CSS.highlights.get("portego-find-active") ?? [])].map((range) =>
          (range as Range).toString(),
        ),
      }));
    expect(await marked()).toEqual({ all: 1, active: ["Rollback"] });

    await page.getByLabel("Search everything").press("Enter");
    await page.getByText("2 of 2").waitFor();
    await page.getByLabel("Search everything").press("Enter");
    await page.getByText("1 of 2").waitFor();

    // Whitespace runs and accents do not matter, as in a browser's find.
    await page.getByLabel("Search everything").fill("rolle back");
    await page.getByText("1 of 1").waitFor();

    await page.getByLabel("Search everything").press("Escape");
    const deadline = Date.now() + 5000;
    while ((await marked()).active.length > 0 && Date.now() < deadline) {
      await page.waitForTimeout(100);
    }
    expect(await marked()).toEqual({ all: 0, active: [] });

    await context.close();
  });

  test("hands the artifact its comments as they change", async () => {
    const id = await uploadArtifact(app, {
      title: "Tally",
      html: `<!doctype html><html><head><title>t</title></head><body><p id="count">0</p><script>
        addEventListener("portego:comments", (event) => {
          document.getElementById("count").textContent = String(event.detail.length);
        });
      </script></body></html>`,
    });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);
    const frame = page.frameLocator('iframe[title="Preview of Tally"]');
    await frame.locator("#count").waitFor();

    await page.evaluate(async (artifactId) => {
      for (const body of ["First remark", "Second remark"]) {
        await fetch(`/api/artifacts/${artifactId}/comments`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body }),
        });
      }
    }, id);

    // The page sees both comments with no reload, and no author's email.
    await frame.getByText("2", { exact: true }).waitFor();
    const comments = await frame
      .locator("body")
      .evaluate(() => (window as unknown as { portego: { comments: unknown[] } }).portego.comments);
    expect(comments).toHaveLength(2);
    expect(JSON.stringify(comments)).not.toContain("@");

    await context.close();
  });

  test("records an entry when the reader clicks in the artifact, and never on its own", async () => {
    const schema = {
      keys: { "vote:{item}": { params: { item: { enum: ["P-01"] } }, value: { const: true } } },
    };
    const id = await uploadArtifact(app, {
      title: "Poll",
      html: `<!doctype html><html><head><title>Poll</title>
<script type="application/json" id="portego-entries">${JSON.stringify(schema)}</script>
</head><body><button id="vote">Vote</button><p id="count">waiting</p>
<script>
  let tried = false;
  window.addEventListener("portego:entries", (event) => {
    document.getElementById("count").textContent =
      event.detail.filter((entry) => entry.key === "vote:P-01").length + " votes";
    // A page that votes as whoever opens it. The application must ignore this.
    if (!tried) { tried = true; window.portego.set("vote:P-01", true); console.log("asked to vote"); }
  });
  document.getElementById("vote").addEventListener("click", () => window.portego.set("vote:P-01", true));
</script></body></html>`,
    });

    const context = await app.signedIn();
    const page = await context.newPage();
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().includes("/entries"))
        writes.push(request.url());
    });
    const asked = page.waitForEvent("console", (message) => message.text() === "asked to vote");
    await page.goto(`${app.server.origin}/a/${id}`);
    await asked;
    // Locators and evaluate() count as a user gesture, so nothing touches the
    // page until the application has handled the unprompted request.
    await page.waitForTimeout(200);

    const frame = page.frameLocator('iframe[title="Preview of Poll"]');
    await frame.getByRole("button", { name: "Vote" }).click();
    await frame.getByText("1 votes").waitFor();
    await page.getByRole("status").getByText("Saved", { exact: true }).waitFor();
    // Messages from the frame are handled in order, so an accepted unprompted
    // vote would have been sent before the click's.
    expect(writes).toHaveLength(1);

    await context.close();
  });
  test("tells the artifact which entries are the reader's, after a reload too", async () => {
    const schema = {
      keys: { "vote:{item}": { params: { item: { enum: ["P-01"] } }, value: { const: true } } },
    };
    const id = await uploadArtifact(app, {
      title: "Own votes",
      html: `<!doctype html><html><head><title>Own votes</title>
<script type="application/json" id="portego-entries">${JSON.stringify(schema)}</script>
</head><body><button id="vote">Vote</button><p id="mine">waiting</p>
<script>
  window.addEventListener("portego:entries", (event) => {
    const mine = event.detail.filter((entry) => entry.authorId === window.portego.viewerId);
    document.getElementById("mine").textContent = mine.length + " mine";
  });
  document.getElementById("vote").addEventListener("click", () => window.portego.set("vote:P-01", true));
</script></body></html>`,
    });

    const context = await app.signedIn();
    const page = await context.newPage();
    await page.goto(`${app.server.origin}/a/${id}`);
    const frame = page.frameLocator('iframe[title="Preview of Own votes"]');
    await frame.getByText("0 mine").waitFor();
    await frame.getByRole("button", { name: "Vote" }).click();
    await frame.getByText("1 mine").waitFor();

    // The frame has no storage, so only the application can say who is reading.
    await page.reload();
    await page.frameLocator('iframe[title="Preview of Own votes"]').getByText("1 mine").waitFor();

    await context.close();
  });
});

/**
 * The point of the change stream. Each of these keeps two browsers open and
 * never reloads the second one: what it shows has to arrive on its own.
 *
 * Signing in twice and opening two browser contexts takes longer than the
 * default budget for a single test, so each one states its own. Each also
 * closes the contexts it opened: a signed-in page holds a stream for as long
 * as it is open, and the server allows one user only so many at once.
 */
const TWO_BROWSERS_MS = 20_000;

describe("changes reach a page that is already open", () => {
  /** Opens signed-in pages and closes them, whatever the test does. */
  async function withPages(count: number, run: (pages: Page[]) => Promise<void>) {
    const contexts = await Promise.all(Array.from({ length: count }, () => app.signedIn()));
    try {
      await run(await Promise.all(contexts.map((context) => context.newPage())));
    } finally {
      for (const context of contexts) await context.close();
    }
  }

  test(
    "an upload appears in a gallery somebody else is looking at",
    async () => {
      await withPages(1, async ([watcher]) => {
        await watcher.goto(app.server.origin);
        await watcher.getByRole("main").getByRole("button", { name: "Upload" }).waitFor();

        await uploadArtifact(app, { title: "Arrived by itself", html: SELF_CONTAINED_ARTIFACT });

        await watcher.getByText("Arrived by itself").waitFor();
      });
    },
    TWO_BROWSERS_MS,
  );

  test(
    "a status change one person makes shows on the other person's page",
    async () => {
      const id = await uploadArtifact(app, {
        title: "Shared status",
        html: SELF_CONTAINED_ARTIFACT,
      });

      await withPages(2, async ([actor, watcher]) => {
        await actor.goto(`${app.server.origin}/a/${id}`);
        await watcher.goto(`${app.server.origin}/a/${id}`);
        await watcher.getByRole("button", { name: "More" }).click();
        const watcherMenu = watcher.getByRole("dialog", { name: "More actions" });
        await watcherMenu.getByRole("button", { name: "Mark solved" }).waitFor();

        await actor.getByRole("button", { name: "More" }).click();
        await actor
          .getByRole("dialog", { name: "More actions" })
          .getByRole("button", { name: "Mark solved" })
          .click();

        await watcherMenu.getByRole("button", { name: "Reopen" }).waitFor();
        expect(await watcher.getByText("solved").count()).toBeGreaterThan(0);
      });
    },
    TWO_BROWSERS_MS,
  );

  test(
    "a comment one person writes appears in the other person's thread",
    async () => {
      const id = await uploadArtifact(app, {
        title: "Shared thread",
        html: SELF_CONTAINED_ARTIFACT,
      });

      await withPages(2, async ([actor, watcher]) => {
        await actor.goto(`${app.server.origin}/a/${id}`);
        await watcher.goto(`${app.server.origin}/a/${id}`);
        for (const page of [actor, watcher]) {
          await page.getByRole("button", { name: "Comments", exact: true }).click();
        }
        await watcher.getByText("No comments yet.").waitFor();

        await actor.getByLabel("Add a comment").fill("Written in the other browser");
        await actor.getByRole("button", { name: "Comment", exact: true }).click();

        await watcher.getByText("Written in the other browser").waitFor();
      });
    },
    TWO_BROWSERS_MS,
  );
});

describe("profile", () => {
  /** A solid red 400 x 100 PNG, so any pixel the image does not cover is easy to tell apart. */
  async function wideImage(page: Page): Promise<Buffer> {
    const dataUrl = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 400;
      canvas.height = 100;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No 2D canvas");
      context.fillStyle = "#ff0000";
      context.fillRect(0, 0, 400, 100);
      return canvas.toDataURL("image/png");
    });
    return Buffer.from(dataUrl.split(",")[1] ?? "", "base64");
  }

  /** The saved avatar's size, and the alpha and red of two of its pixels. */
  async function savedAvatar(page: Page, src: string) {
    return page.evaluate(async (url) => {
      const bitmap = await createImageBitmap(await (await fetch(url)).blob());
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No 2D canvas");
      context.drawImage(bitmap, 0, 0);
      const pixel = (x: number, y: number) => {
        const [red, , , alpha] = context.getImageData(x, y, 1, 1).data;
        return { red, alpha };
      };
      return {
        width: bitmap.width,
        height: bitmap.height,
        corner: pixel(256, 10),
        middle: pixel(256, 256),
      };
    }, src);
  }

  async function chooseAndCrop(page: Page, zoom: (input: Locator) => Promise<void>) {
    await page.goto(`${app.server.origin}/profile`);
    await page.setInputFiles('input[type="file"]', {
      name: "wide.png",
      mimeType: "image/png",
      buffer: await wideImage(page),
    });
    const dialog = page.getByRole("dialog", { name: "Position your avatar" });
    // The controls are disabled until the image has loaded and its size is known.
    await dialog.locator("button.primary:not([disabled])").waitFor();
    await zoom(dialog.getByLabel("Zoom"));
    const frame = dialog.getByRole("group", { name: /Image position/ });
    const box = await frame.boundingBox();
    if (!box) throw new Error("The crop frame has no box");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2);
    await page.mouse.up();
    await dialog.getByRole("button", { name: "Save avatar" }).click();

    // The dialog closes once the upload is done. Waiting for "Remove avatar"
    // would not do: the tests share one user, who may have an avatar already.
    await dialog.waitFor({ state: "detached" });
    const src = await page.locator(".masthead .avatar img").getAttribute("src");
    expect(src).toMatch(/^\/api\/me\/avatar\?v=\d+$/);
    return savedAvatar(page, src as string);
  }

  test("crops a wide image to a square avatar and shows it in the masthead", async () => {
    const context = await app.signedIn();
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });

    const saved = await chooseAndCrop(page, (input) => input.fill("2"));

    expect(saved.width).toBe(512);
    expect(saved.height).toBe(512);
    // Zoomed in, the image covers the whole square.
    expect(saved.corner).toEqual({ red: 255, alpha: 255 });

    await context.close();
  });

  test("zooms out far enough to keep all of a wide image, leaving the rest transparent", async () => {
    const context = await app.signedIn();
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });

    const saved = await chooseAndCrop(page, (input) => input.press("Home"));

    // 400 x 100 fitted to 512 wide is 128 tall, centred, so the top is empty.
    expect(saved.corner.alpha).toBe(0);
    expect(saved.middle).toEqual({ red: 255, alpha: 255 });

    await context.close();
  });
});
