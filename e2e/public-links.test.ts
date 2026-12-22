import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { type BrowserApp, startBrowserApp, uploadArtifact } from "./support.ts";

let app: BrowserApp;

beforeAll(async () => {
  app = await startBrowserApp({ publicLinks: true });
});

afterEach(async () => {
  await app.closeContexts();
});

afterAll(async () => {
  await app.stop();
});

const SCHEMA = {
  keys: { "vote:{item}": { params: { item: { enum: ["P-01"] } }, value: { const: true } } },
};

const POLL = `<!doctype html><html><head><title>Poll</title>
<script type="application/json" id="portego-entries">${JSON.stringify(SCHEMA)}</script>
</head><body><button id="vote">Vote</button><p id="voters">waiting</p><p id="mode"></p>
<script>
  window.addEventListener("portego:entries", (event) => {
    document.getElementById("voters").textContent =
      "Voters: " + event.detail.map((entry) => entry.author).join(", ");
    document.getElementById("mode").textContent =
      window.portego.readOnly ? "Read-only" : "Takes votes";
  });
  document.getElementById("vote").addEventListener("click", () => window.portego.set("vote:P-01", true));
</script></body></html>`;

describe("a public link", () => {
  test("opens the artifact without a session, takes a named vote, and stops when revoked", async () => {
    const id = await uploadArtifact(app, { title: "Poll", html: POLL });

    const creator = await (await app.signedIn()).newPage();
    await creator.goto(`${app.server.origin}/a/${id}`);
    await creator.getByRole("button", { name: "More" }).click();
    await creator
      .getByRole("dialog", { name: "More actions" })
      .getByRole("button", { name: "Share" })
      .click();
    await creator.getByRole("button", { name: /Anyone with the link/ }).click();
    await creator.waitForFunction(() =>
      document
        .querySelector<HTMLInputElement>('input[aria-label="Public link"]')
        ?.value.includes("/s/"),
    );
    const link = await creator.getByRole("textbox", { name: "Public link" }).inputValue();
    expect(link.startsWith(`${app.server.origin}/s/`)).toBe(true);

    const outsider = await (await app.anonymous()).newPage();
    await outsider.goto(link);
    await outsider.getByRole("heading", { name: "Poll" }).waitFor();
    const frame = outsider.frameLocator('iframe[title="Preview of Poll"]');
    await frame.getByText("Voters:").waitFor();

    await frame.getByRole("button", { name: "Vote" }).click();
    await outsider.getByRole("textbox", { name: "Your name" }).fill("Dana");
    await outsider.getByRole("button", { name: "Continue" }).click();
    await frame.getByText("Voters: Dana (guest)").waitFor();

    await frame.getByText("Takes votes").waitFor();

    await creator.getByRole("button", { name: "Make read-only" }).click();
    await creator.getByText(/^Read-only:/).waitFor();
    const reader = await (await app.anonymous()).newPage();
    const writes: string[] = [];
    reader.on("request", (request) => {
      if (request.method() !== "GET") writes.push(request.url());
    });
    await reader.goto(link);
    const readerFrame = reader.frameLocator('iframe[title="Preview of Poll"]');
    await readerFrame.getByText("Read-only").waitFor();
    await readerFrame.getByText("Voters: Dana (guest)").waitFor();
    await readerFrame.getByRole("button", { name: "Vote" }).click();
    // The vote reaches the app as a message, so give a dialog time to open.
    await reader.waitForTimeout(500);
    expect(await reader.getByRole("textbox", { name: "Your name" }).count()).toBe(0);
    expect(writes).toEqual([]);

    await creator.getByRole("button", { name: "Revoke link" }).click();
    await creator.getByRole("button", { name: /Everyone signed in/, pressed: true }).waitFor();
    await outsider.reload();
    await outsider.getByRole("heading", { name: "This link does not work" }).waitFor();
  });

  test("shows its pill beside a long title on a phone, where a tap opens Share", async () => {
    const title = "A review with a title that is much too long for a phone";
    const id = await uploadArtifact(app, { title, html: POLL });
    const page = await (await app.signedIn()).newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${app.server.origin}/a/${id}`);
    await page.evaluate((path) => fetch(path, { method: "POST" }), `/api/artifacts/${id}/link`);

    await page.getByRole("button", { name: "public link" }).click();
    const share = page.getByRole("dialog", { name: "Share" });
    await share.getByRole("button", { name: "Copy link" }).waitFor();
    const box = await share.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  });
});
