import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  cookiesFrom,
  fakeGithub,
  GITHUB,
  returnFromGithub,
} from "../src/server/auth/github-testing.ts";
import { googleTestProvider } from "../src/server/auth/testing.ts";
import { WORKSPACE_USER } from "../src/server/testing.ts";
import { type BrowserApp, startBrowserApp } from "./support.ts";

let app: BrowserApp;
let github: ReturnType<typeof fakeGithub>;

beforeAll(async () => {
  github = fakeGithub({
    author: { id: 101, login: "octocat", email: "octo@home.example", verified: true },
  });
  app = await startBrowserApp({
    teams: true,
    varda: {},
    prAuthorAccess: true,
    providers: [googleTestProvider(), GITHUB],
    admins: [WORKSPACE_USER.email ?? ""],
  });
});

afterAll(async () => {
  await app.stop();
  github.restore();
});

// The page tells the author apart by prAuthorId, so an answer has to reach it
// under the same id the server gives Varda.
const PAGE = `<!doctype html><title>Review</title>
<p id="who"></p><button id="agree">Agree</button><p id="marks"></p>
<script>
  document.getElementById("agree").onclick = () => window.portego.set("I-01", "agreed");
  window.addEventListener("portego:entries", () => {
    const { viewerId, prAuthorId, entries } = window.portego;
    document.getElementById("who").textContent =
      viewerId !== null && viewerId === prAuthorId ? "You opened this PR" : "Someone else";
    document.getElementById("marks").textContent =
      entries.filter((e) => e.authorId === prAuthorId).length + " by the author";
  });
</script>`;

test("a pull request's author signs in with GitHub and answers their review", async () => {
  const { server } = app;
  const varda = server.vardaAccount ?? "";
  const folder = server.organization.createFolder({ name: "Reviews", actorId: varda });
  const { artifact } = await server.artifacts.upload({
    bytes: new TextEncoder().encode(PAGE),
    filename: "review.html",
    createdBy: varda,
    folderId: folder.id,
  });
  server.artifacts.setPrAuthor(artifact.id, "101", varda);

  const callback = await returnFromGithub(
    server.app,
    server.app.request(`${server.origin}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: server.origin },
      body: JSON.stringify({ provider: "github", callbackURL: `/a/${artifact.id}` }),
    }),
    "author",
  );
  expect(callback.headers.get("location")).toBe(`/a/${artifact.id}`);
  const session = cookiesFrom(callback)
    .split("; ")
    .find((cookie) => cookie.startsWith("portego.session_token="));
  const page = await (await app.signedIn(session)).newPage();

  await page.goto(`${server.origin}/a/${artifact.id}`);
  const frame = page.frameLocator("iframe");
  await frame.getByText("You opened this PR").waitFor();
  await frame.getByRole("button", { name: "Agree" }).click();
  await frame.getByText("1 by the author").waitFor();

  await page.getByRole("button", { name: "More" }).click();
  const menu = page.getByRole("dialog", { name: "More actions" });
  await menu.getByRole("button", { name: "View markdown" }).waitFor();
  expect(await menu.getByRole("button", { name: "Delete" }).count()).toBe(0);
});
