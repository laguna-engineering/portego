import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactFull, type ArtifactFullProps } from "./ArtifactFull.tsx";
import type { ArtifactVersion, Comment } from "./api.ts";
import { artifact, restoreFetch, StubEventSource, stubFetch, stubFetchWith } from "./testing.ts";
import type { Undo } from "./UndoBar.tsx";

afterEach(restoreFetch);
beforeEach(() => StubEventSource.install());

/** Announces a change and waits for whatever the page does about it. */
async function announce(event: Parameters<StubEventSource["send"]>[0]) {
  const stream = StubEventSource.last;
  if (!stream) throw new Error("No stream was opened");
  await act(async () => {
    stream.send(event);
  });
}

function version(overrides: Partial<ArtifactVersion> = {}): ArtifactVersion {
  return {
    id: "artifact-1",
    number: 1,
    originalFilename: "chart.html",
    sha256: "a".repeat(64),
    byteSize: 2048,
    creator: { id: "user-1", name: "A Person", email: "person@acme.example" },
    createdAt: new Date().toISOString(),
    inApp: false,
    fromMarkdown: false,
    ...overrides,
  };
}

function answer(path: string) {
  // Query strings (e.g. `?version=`) leave the path itself unchanged.
  const base = path.split("?")[0] ?? path;
  if (base === "/api/activity") return { body: { items: [], readAt: null } };
  if (base.startsWith("/api/activity/subscriptions/")) {
    return { body: { subscription: { level: null, reason: null, inherited: null } } };
  }
  if (base.endsWith("/preview")) return { body: { url: "http://127.0.0.1:5173/preview/token" } };
  if (base.endsWith("/comments")) return { body: { readIds: [], comments: [] } };
  if (base.endsWith("/entries")) return { body: { entries: [], schema: null } };
  if (base.endsWith("/versions")) return { body: { versions: [version()] } };
  if (base.endsWith("/markdown")) {
    return {
      body: {
        markdown: "# Sales chart\n\nQ3 by region",
        empty: false,
        converterVersion: "1",
        generatedAt: new Date().toISOString(),
      },
    };
  }
  return { body: { artifact: artifact() } };
}

function fullProps(overrides: Partial<ArtifactFullProps> = {}): ArtifactFullProps {
  return {
    id: "artifact-1",
    email: "person@acme.example",
    avatar: null,
    currentUserId: "user-1",
    privateArtifacts: true,
    publicLinks: false,
    onHome: () => {},
    onOpenFolder: () => {},
    onOpenGallery: () => {},
    onProfile: () => {},
    onOpenArtifact: () => {},
    onNavigate: () => {},
    ...overrides,
  };
}

function renderFull(overrides: Partial<ArtifactFullProps> = {}) {
  return render(<ArtifactFull {...fullProps(overrides)} />);
}

/** Opens the More popover and returns it, scoped so its rows can be queried. */
async function openMore() {
  await userEvent.click(await screen.findByRole("button", { name: "More" }));
  return within(await screen.findByRole("dialog", { name: "More actions" }));
}

/**
 * The preview's document is untrusted and normally talks back over
 * `postMessage`. happy-dom gives every iframe a real `contentWindow`, so
 * stubbing that method lets a test see exactly what the page sent it.
 */
function stubPostMessage(frame: HTMLIFrameElement): unknown[] {
  const sent: unknown[] = [];
  const contentWindow = frame.contentWindow;
  if (!contentWindow) throw new Error("The frame has no window in this environment.");
  contentWindow.postMessage = ((message: unknown) => {
    sent.push(message);
  }) as typeof contentWindow.postMessage;
  return sent;
}

/** Plays the preview's side of the bridge: a message from the frame's window. */
async function sendFromFrame(frame: HTMLIFrameElement, message: Record<string, unknown>) {
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { portego: 1, ...message },
        source: frame.contentWindow as unknown as MessageEventSource,
      }),
    );
  });
}

describe("header", () => {
  test("shows the title, its state, and the metadata a reader needs to trust the artifact", async () => {
    stubFetch((path) =>
      path.endsWith("/api/artifacts/artifact-1")
        ? {
            body: {
              artifact: artifact({ status: "solved", archivedAt: new Date().toISOString() }),
            },
          }
        : answer(path),
    );
    renderFull();

    const heading = await screen.findByRole("heading", { name: /Sales chart/ });
    // The header clips a long title to one line, so hovering shows all of it.
    expect(heading.getAttribute("title")).toBe("Sales chart");
    // Both badges tell the reader the artifact's disposition without opening it.
    expect(screen.getByText("solved")).toBeDefined();
    expect(screen.getByText("archived")).toBeDefined();
    // Scoped to the header: the versions panel (always mounted) also names the
    // creator, size, and time of its own row.
    const meta = within(heading.closest(".full-title") as HTMLElement);
    expect(meta.getByText(/A Person/)).toBeDefined();
    expect(meta.getByText(/2 KiB/)).toBeDefined();
    expect(meta.getByText("chart.html")).toBeDefined();
  });

  test("goes back to the artifact's folder in one click", async () => {
    stubFetch((path) =>
      path.endsWith("/api/artifacts/artifact-1")
        ? {
            body: {
              artifact: artifact({ folder: { id: "launch", name: "Launch", parentId: "lampo" } }),
            },
          }
        : answer(path),
    );
    const opened: string[] = [];
    renderFull({ onOpenFolder: (folderId) => opened.push(folderId) });

    await userEvent.click(await screen.findByRole("button", { name: "Open folder Launch" }));
    expect(opened).toEqual(["launch"]);
  });

  test("shows no folder link for an unfiled artifact, which has no folder to go back to", async () => {
    stubFetch(answer);
    renderFull();

    await screen.findByRole("heading", { name: /Sales chart/ });
    expect(screen.queryByRole("button", { name: /^Open folder/ })).toBeNull();
  });
});

describe("actions", () => {
  test("copies the artifact's link", async () => {
    stubFetch(answer);
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    });
    renderFull();

    await userEvent.click(await screen.findByRole("button", { name: "Copy link" }));

    expect(copied).toEqual(["http://localhost:5173/a/artifact-1"]);
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeDefined();
  });

  test("marks an artifact solved and flips the button to the action left to take", async () => {
    const sent: { path: string; method?: string; body?: unknown }[] = [];
    stubFetch((path, init) => {
      if (!path.endsWith("/status")) return answer(path);
      sent.push({ path, method: init?.method, body: JSON.parse(String(init?.body)) });
      return { body: { artifact: artifact({ status: "solved" }) } };
    });
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Mark solved" }));

    expect(await screen.findByText("solved")).toBeDefined();
    expect((await openMore()).getByRole("button", { name: "Reopen" })).toBeDefined();
    expect(sent).toEqual([
      { path: "/api/artifacts/artifact-1/status", method: "PATCH", body: { status: "solved" } },
    ]);
  });

  test("archives an artifact and offers to restore it", async () => {
    const sent: { path: string; method?: string; body?: unknown }[] = [];
    stubFetch((path, init) => {
      if (!path.endsWith("/archived")) return answer(path);
      sent.push({ path, method: init?.method, body: JSON.parse(String(init?.body)) });
      return { body: { artifact: artifact({ archivedAt: new Date().toISOString() }) } };
    });
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Archive" }));

    expect(await screen.findByText("archived")).toBeDefined();
    expect((await openMore()).getByRole("button", { name: "Restore" })).toBeDefined();
    expect(sent).toEqual([
      { path: "/api/artifacts/artifact-1/archived", method: "PATCH", body: { archived: true } },
    ]);
  });

  test("deletes the artifact after asking and hands the page an undo and the folder it was in", async () => {
    const sent: { path: string; body: unknown }[] = [];
    const filed = artifact({ folder: { id: "lampo", name: "Lampo", parentId: null } });
    stubFetch((path, init) => {
      if (init?.method === "POST" && path.startsWith("/api/trash/")) {
        sent.push({ path, body: JSON.parse(String(init.body)) });
        return { body: {} };
      }
      if (path === "/api/artifacts/artifact-1") return { body: { artifact: filed } };
      return answer(path);
    });
    const deleted: [Undo, string | null][] = [];
    renderFull({ onDeleted: (undo, folderId) => deleted.push([undo, folderId]) });

    await userEvent.click((await openMore()).getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog", { name: `Delete ${filed.title}` });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete artifact" }));

    await waitFor(() => expect(deleted).toHaveLength(1));
    expect(deleted[0]?.[0].message).toBe(`${filed.title} moved to the trash.`);
    expect(deleted[0]?.[1]).toBe("lampo");
    await deleted[0]?.[0].undo();
    expect(sent).toEqual([
      { path: "/api/trash/artifacts", body: { ids: ["artifact-1"] } },
      { path: "/api/trash/artifacts/restore", body: { ids: ["artifact-1"] } },
    ]);
  });

  test("lets the creator make the artifact private and share it again", async () => {
    const sent: unknown[] = [];
    stubFetch((path, init) => {
      if (!path.endsWith("/visibility")) return answer(path);
      const body = JSON.parse(String(init?.body)) as { visibility: "shared" | "private" };
      sent.push(body);
      return { body: { artifact: artifact({ visibility: body.visibility }) } };
    });
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Make private" }));
    expect(await screen.findByText("private")).toBeDefined();
    await userEvent.click((await openMore()).getByRole("button", { name: "Share with everyone" }));
    expect((await openMore()).getByRole("button", { name: "Make private" })).toBeDefined();
    expect(sent).toEqual([{ visibility: "private" }, { visibility: "shared" }]);
  });

  test("does not offer to change visibility to anyone but the creator", async () => {
    stubFetch(answer);
    renderFull({ currentUserId: "user-2" });

    const more = await openMore();
    await more.findByRole("button", { name: "Mark solved" });
    expect(more.queryByRole("button", { name: "Make private" })).toBeNull();
  });

  // The server refuses all of these for a pull request's author.
  test("offers a pull request's author nothing that changes the artifact", async () => {
    stubFetch((path) =>
      path.endsWith("/api/artifacts/artifact-1")
        ? { body: { artifact: artifact({ reviewOnly: true, folder: null, publicLink: true }) } }
        : answer(path),
    );
    renderFull({ publicLinks: true });

    const rows = (await openMore()).getAllByRole("button").map((row) => row.textContent);
    expect(rows).toEqual(["Copy link", "Watch", "View markdown"]);
    expect(screen.queryByRole("button", { name: "public link" })).toBeNull();
  });

  test("does not offer privacy on a deployment that turned private artifacts off", async () => {
    stubFetch(answer);
    renderFull({ privateArtifacts: false });

    const more = await openMore();
    await more.findByRole("button", { name: "Mark solved" });
    expect(more.queryByRole("button", { name: "Make private" })).toBeNull();
  });

  describe("with public links", () => {
    const LINK = "http://localhost/s/secret";

    test("replaces Make private with Share, which creates, copies, and revokes a link", async () => {
      const sent: { method: string; path: string }[] = [];
      stubFetch((path, init) => {
        if (!path.endsWith("/link")) return answer(path);
        const method = init?.method ?? "GET";
        sent.push({ method, path });
        if (method === "POST") {
          return { body: { artifact: artifact({ publicLink: true }), url: LINK } };
        }
        if (method === "DELETE") return { body: { artifact: artifact({ publicLink: false }) } };
        return { body: { url: LINK } };
      });
      renderFull({ publicLinks: true });

      const more = await openMore();
      expect(more.queryByRole("button", { name: "Make private" })).toBeNull();
      await userEvent.click(more.getByRole("button", { name: "Share" }));
      const dialog = screen.getByRole("dialog", { name: "Share" });
      expect(
        within(dialog).getByRole("button", { name: /Everyone signed in/, pressed: true }),
      ).toBeDefined();

      await userEvent.click(within(dialog).getByRole("button", { name: /Anyone with the link/ }));
      expect(await within(dialog).findByDisplayValue(LINK)).toBeDefined();
      expect(await screen.findByText("public link")).toBeDefined();

      await userEvent.click(within(dialog).getByRole("button", { name: "Revoke link" }));
      expect(
        await within(dialog).findByRole("button", { name: /Everyone signed in/, pressed: true }),
      ).toBeDefined();
      expect(within(dialog).queryByRole("textbox", { name: "Public link" })).toBeNull();
      expect(sent.map(({ method }) => method)).toContain("POST");
      expect(sent.at(-1)).toEqual({ method: "DELETE", path: "/api/artifacts/artifact-1/link" });
    });

    test("makes a link read-only, and then offers no way back", async () => {
      const bodies: unknown[] = [];
      stubFetch((path, init) => {
        if (!path.endsWith("/link")) return answer(path);
        if (init?.method !== "POST") return { body: { url: LINK, canMakeReadOnly: true } };
        const body = JSON.parse(String(init.body)) as { readOnly?: boolean };
        bodies.push(body);
        const publicLinkReadOnly = body.readOnly === true;
        return {
          body: { artifact: artifact({ publicLink: true, publicLinkReadOnly }), url: LINK },
        };
      });
      renderFull({ publicLinks: true });

      await userEvent.click((await openMore()).getByRole("button", { name: "Share" }));
      const dialog = within(screen.getByRole("dialog", { name: "Share" }));
      await userEvent.click(dialog.getByRole("button", { name: /Anyone with the link/ }));
      await userEvent.click(await dialog.findByRole("button", { name: "Make read-only" }));
      expect(await dialog.findByText(/^Read-only:/)).toBeDefined();
      expect(dialog.queryByRole("button", { name: "Make read-only" })).toBeNull();
      expect(bodies).toEqual([{}, { readOnly: true }]);
    });

    test("opens Share from the public link pill, which is only a label for a guest", async () => {
      stubFetch((path) => {
        if (path.endsWith("/link")) return { body: { url: LINK, canMakeReadOnly: false } };
        if (path === "/api/artifacts/artifact-1") {
          return { body: { artifact: artifact({ publicLink: true }) } };
        }
        return answer(path);
      });
      const member = renderFull({ publicLinks: true });
      await userEvent.click(await screen.findByRole("button", { name: "public link" }));
      const dialog = within(screen.getByRole("dialog", { name: "Share" }));
      expect(await dialog.findByDisplayValue(LINK)).toBeDefined();
      member.unmount();

      renderFull({ publicLinks: false });
      expect(await screen.findByText("public link")).toBeDefined();
      expect(screen.queryByRole("button", { name: "public link" })).toBeNull();
    });

    test("lets someone who did not make the link revoke it, but not make it read-only", async () => {
      stubFetch((path) => {
        if (path.endsWith("/link")) return { body: { url: LINK, canMakeReadOnly: false } };
        if (path === "/api/artifacts/artifact-1") {
          return { body: { artifact: artifact({ publicLink: true }) } };
        }
        return answer(path);
      });
      renderFull({ publicLinks: true, currentUserId: "user-2" });

      await userEvent.click((await openMore()).getByRole("button", { name: "Share" }));
      const dialog = within(screen.getByRole("dialog", { name: "Share" }));
      expect(await dialog.findByDisplayValue(LINK)).toBeDefined();
      expect(dialog.getByRole("button", { name: "Revoke link" })).toBeDefined();
      expect(dialog.queryByRole("button", { name: "Make read-only" })).toBeNull();
    });

    test("offers Only me only where private artifacts are allowed", async () => {
      stubFetch(answer);
      renderFull({ publicLinks: true, privateArtifacts: false });

      await userEvent.click((await openMore()).getByRole("button", { name: "Share" }));
      const dialog = screen.getByRole("dialog", { name: "Share" });
      expect(within(dialog).queryByRole("button", { name: /Only me/ })).toBeNull();
      expect(within(dialog).getByRole("button", { name: /Anyone with the link/ })).toBeDefined();
    });

    test("lets another member share by link, but not make it private", async () => {
      stubFetch(answer);
      renderFull({ publicLinks: true, currentUserId: "user-2" });

      await userEvent.click((await openMore()).getByRole("button", { name: "Share" }));
      const dialog = screen.getByRole("dialog", { name: "Share" });
      expect(within(dialog).queryByRole("button", { name: /Only me/ })).toBeNull();
      expect(within(dialog).getByRole("button", { name: /Anyone with the link/ })).toBeDefined();
    });
  });

  test("offers the source as a download that keeps the original name", async () => {
    stubFetch(answer);
    renderFull();

    const link = (await openMore()).getByRole("link", {
      name: "Download source",
    }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/artifacts/artifact-1/source");
    expect(link.getAttribute("download")).toBe("chart.html");
  });

  test("says what the server refused and leaves the artifact shown as it was", async () => {
    stubFetch((path) =>
      path.endsWith("/status")
        ? { status: 403, body: { error: { code: "FORBIDDEN", message: "Not yours to change." } } }
        : answer(path),
    );
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Mark solved" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Not yours to change.");
    // The failed change did not replace the artifact with an error page.
    expect(screen.getByRole("heading", { name: /Sales chart/ })).toBeDefined();
    expect((await openMore()).getByRole("button", { name: "Mark solved" })).toBeDefined();
  });

  test("opens the panel from the version pill even with a single version", async () => {
    stubFetch(answer);
    renderFull();

    await userEvent.click(
      await screen.findByRole("button", { name: "Versions, viewing version 1" }),
    );

    expect(await screen.findByRole("button", { name: "Comments", pressed: true })).toBeDefined();
  });

  test("choosing an action in More closes it; Escape closes More and returns focus to its button", async () => {
    stubFetch((path) => {
      if (!path.endsWith("/archived")) return answer(path);
      return { body: { artifact: artifact({ archivedAt: new Date().toISOString() }) } };
    });
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Archive" }));
    expect(screen.queryByRole("dialog", { name: "More actions" })).toBeNull();

    const opener = await screen.findByRole("button", { name: "More" });
    await userEvent.click(opener);
    await screen.findByRole("dialog", { name: "More actions" });
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "More actions" })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe("someone else's private artifact", () => {
  const PRIVATE = {
    status: 403,
    body: { error: { code: "PRIVATE", message: "This artifact is private." } },
  };

  test("says the artifact is private and nothing else about it", async () => {
    stubFetch((path) => (path === "/api/artifacts/artifact-1" ? PRIVATE : answer(path)));
    renderFull({ currentUserId: "user-2" });

    expect(await screen.findByText("This artifact is private.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Back to the gallery" })).toBeDefined();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(document.body.textContent).not.toContain("A Person");
  });

  test("hides an open artifact once its creator makes it private", async () => {
    let hidden = false;
    stubFetch((path) => (hidden && path === "/api/artifacts/artifact-1" ? PRIVATE : answer(path)));
    renderFull({ currentUserId: "user-2" });
    await screen.findByRole("heading", { name: /Sales chart/ });

    hidden = true;
    await announce({ type: "artifact.changed", id: "artifact-1" });

    expect(await screen.findByText("This artifact is private.")).toBeDefined();
    expect(screen.queryByRole("heading", { name: /Sales chart/ })).toBeNull();
  });
});

describe("watching", () => {
  test("shows a level inherited from a folder, and sets the artifact's own", async () => {
    const sent: unknown[] = [];
    const research = { id: "research", name: "Research" };
    stubFetch((path, init) => {
      if (path === "/api/activity/subscriptions/artifacts/artifact-1") {
        if (init?.method === "PUT") {
          const body = JSON.parse(String(init.body));
          sent.push(body);
          return {
            body: {
              subscription: {
                level: body.level,
                reason: "chosen",
                inherited: { folder: research, level: "versions" },
              },
            },
          };
        }
        return {
          body: {
            subscription: {
              level: null,
              reason: null,
              inherited: { folder: research, level: "versions" },
            },
          },
        };
      }
      return answer(path);
    });
    renderFull();

    await userEvent.click(await screen.findByRole("button", { name: "Watching versions" }));
    const dialog = screen.getByRole("dialog", { name: "Watch" });
    expect(within(dialog).getByRole("button", { pressed: true }).textContent).toContain(
      "New versions only",
    );
    expect(within(dialog).getByText("Set by the Research folder.")).toBeDefined();

    await userEvent.click(within(dialog).getByRole("button", { name: /^All activity/ }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Watch" })).toBeNull());
    expect(sent).toEqual([{ level: "all" }]);
    expect(screen.getByRole("button", { name: "Watching" })).toBeDefined();
  });
});

describe("organizing", () => {
  const FOLDERS = [
    { id: "lampo", name: "Lampo", parentId: null, artifactCount: 0 },
    { id: "launch", name: "Launch", parentId: "lampo", artifactCount: 0 },
    { id: "portego", name: "Portego", parentId: null, artifactCount: 0 },
  ];
  const TAGS = [
    { id: "launch", name: "launch", artifactCount: 1 },
    { id: "review", name: "review", artifactCount: 0 },
  ];

  type Sent = { path: string; method?: string; body?: unknown };

  /** Answers the organization API and records every change sent to it. */
  function stubOrganization(start = artifact()) {
    const sent: Sent[] = [];
    let current = start;
    stubFetch((path, init) => {
      // The page records the reader's visit, which organizes nothing.
      if (path.startsWith("/api/activity/read/")) return { body: { versionNumber: 1 } };
      if (init?.method && init.method !== "GET") {
        const body = JSON.parse(String(init.body));
        sent.push({ path, method: init.method, body });
        if (path === "/api/folders") {
          return { status: 201, body: { folder: { id: "new", parentId: null, ...body } } };
        }
        if (path === "/api/tags") {
          return { status: 201, body: { tag: { id: "new", artifactCount: 0, ...body } } };
        }
        if (path.endsWith("/organization")) {
          const folder = FOLDERS.find((one) => one.id === body.folderId);
          current = {
            ...current,
            ...("folderId" in body
              ? {
                  folder:
                    folder ??
                    (body.folderId ? { id: body.folderId, name: "New", parentId: null } : null),
                }
              : {}),
            ...("tagIds" in body
              ? { tags: (body.tagIds as string[]).map((id) => ({ id, name: id })) }
              : {}),
          };
          return { body: { artifact: current } };
        }
      }
      if (path === "/api/folders") return { body: { folders: FOLDERS } };
      if (path === "/api/tags") return { body: { tags: TAGS } };
      return path.endsWith("/api/artifacts/artifact-1")
        ? { body: { artifact: current } }
        : answer(path);
    });
    return sent;
  }

  test("lists the folder tree under No folder and marks where the artifact is filed", async () => {
    stubOrganization(artifact({ folder: { id: "launch", name: "Launch", parentId: "lampo" } }));
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Move to folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Move to folder" });
    await within(dialog).findByText("Portego");

    const options = within(dialog)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(options).toEqual(["No folder", "Lampo", "Launch", "Portego"]);
    expect(within(dialog).getByRole("button", { name: "Launch", pressed: true })).toBeDefined();
  });

  test("files the artifact in the chosen folder, closes, and gives focus back to the button", async () => {
    const sent = stubOrganization();
    renderFull();

    const opener = await screen.findByRole("button", { name: "More" });
    await userEvent.click((await openMore()).getByRole("button", { name: "Move to folder" }));
    await userEvent.click(await screen.findByRole("button", { name: "Portego" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Move to folder" })).toBeNull(),
    );
    expect(document.activeElement).toBe(opener);
    expect(sent).toEqual([
      {
        path: "/api/artifacts/artifact-1/organization",
        method: "PATCH",
        body: { folderId: "portego" },
      },
    ]);
  });

  test("shows each match's parents while searching, so two folders with one name can be told apart", async () => {
    stubOrganization();
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Move to folder" }));
    await userEvent.type(await screen.findByRole("searchbox"), "laun");

    expect(await screen.findByRole("button", { name: "Lampo › Launch" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Portego" })).toBeNull();
  });

  test("creates a folder from a new name and files the artifact in it", async () => {
    const sent = stubOrganization();
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Move to folder" }));
    const search = await screen.findByRole("searchbox");
    await screen.findByRole("button", { name: "Portego" });
    await userEvent.type(search, "Events{Enter}");

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Move to folder" })).toBeNull(),
    );
    expect(sent).toEqual([
      { path: "/api/folders", method: "POST", body: { name: "Events" } },
      {
        path: "/api/artifacts/artifact-1/organization",
        method: "PATCH",
        body: { folderId: "new" },
      },
    ]);
  });

  test("does not offer to create a folder that already exists at the top level", async () => {
    stubOrganization();
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Move to folder" }));
    await screen.findByRole("button", { name: "Portego" });
    await userEvent.type(screen.getByRole("searchbox"), "portego");

    expect(screen.queryByRole("button", { name: /Create/ })).toBeNull();
  });

  test("adds and removes tags as a whole set and stays open for the next one", async () => {
    const sent = stubOrganization(artifact({ tags: [{ id: "launch", name: "launch" }] }));
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Tags" }));
    const dialog = await screen.findByRole("dialog", { name: "Tags" });
    await userEvent.click(await within(dialog).findByRole("button", { name: "review" }));
    await within(dialog).findByRole("button", { name: "review", pressed: true });
    await userEvent.click(within(dialog).getByRole("button", { name: "launch", pressed: true }));
    await within(dialog).findByRole("button", { name: "launch", pressed: false });

    expect(screen.getByRole("dialog", { name: "Tags" })).toBeDefined();
    expect(sent.map((one) => one.body)).toEqual([
      { tagIds: ["launch", "review"] },
      { tagIds: ["review"] },
    ]);
  });

  test("marks the Tags button while the artifact has at least one tag", async () => {
    stubOrganization(artifact({ tags: [{ id: "launch", name: "launch" }] }));
    renderFull();

    let more = await openMore();
    expect(more.getByRole("button", { name: "Tags" }).hasAttribute("data-dot")).toBe(true);

    await userEvent.click(more.getByRole("button", { name: "Tags" }));
    const dialog = await screen.findByRole("dialog", { name: "Tags" });
    await userEvent.click(
      await within(dialog).findByRole("button", { name: "launch", pressed: true }),
    );
    await within(dialog).findByRole("button", { name: "launch", pressed: false });
    await userEvent.keyboard("{Escape}");

    more = await openMore();
    expect(more.getByRole("button", { name: "Tags" }).hasAttribute("data-dot")).toBe(false);
  });

  test("creates a tag from a new name and applies it", async () => {
    const sent = stubOrganization();
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Tags" }));
    await screen.findByRole("button", { name: "review" });
    await userEvent.type(screen.getByRole("searchbox"), "metrics{Enter}");

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toEqual([
      { path: "/api/tags", method: "POST", body: { name: "metrics" } },
      {
        path: "/api/artifacts/artifact-1/organization",
        method: "PATCH",
        body: { tagIds: ["new"] },
      },
    ]);
  });

  test("closes on Escape without changing anything", async () => {
    const sent = stubOrganization();
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Tags" }));
    await screen.findByRole("dialog", { name: "Tags" });
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Tags" })).toBeNull();
    expect(sent).toEqual([]);
  });

  test("says what the server refused inside the panel", async () => {
    stubFetch((path, init) => {
      if (path.endsWith("/organization") && init?.method === "PATCH") {
        return {
          status: 400,
          body: { error: { code: "INVALID_INPUT", message: "An artifact can have 20 tags." } },
        };
      }
      if (path === "/api/tags") return { body: { tags: TAGS } };
      return answer(path);
    });
    renderFull();

    await userEvent.click((await openMore()).getByRole("button", { name: "Tags" }));
    await userEvent.click(await screen.findByRole("button", { name: "review" }));

    const dialog = screen.getByRole("dialog", { name: "Tags" });
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "An artifact can have 20 tags.",
    );
  });
});

describe("views", () => {
  test("swaps the preview for the markdown text and back", async () => {
    stubFetch(answer);
    renderFull();

    await screen.findByTitle("Preview of Sales chart");
    let more = await openMore();
    const toggle = more.getByRole("button", { name: "View markdown" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(toggle);

    expect(await screen.findByText(/# Sales chart/)).toBeDefined();
    expect(screen.queryByTitle("Preview of Sales chart")).toBeNull();
    more = await openMore();
    const back = more.getByRole("button", { name: "View preview" });
    expect(back.getAttribute("aria-pressed")).toBe("true");

    await userEvent.click(back);

    expect(await screen.findByTitle("Preview of Sales chart")).toBeDefined();
    expect(screen.queryByText(/# Sales chart/)).toBeNull();
  });
});

describe("version changes", () => {
  // v2 reworded one line and dropped another.
  const texts: Record<string, string> = {
    v1: "# Sales chart\n\nQ3 by region\n\nOld footnote",
    v2: "# Sales chart\n\nQ4 by region",
  };

  function twoVersions(path: string) {
    const base = path.split("?")[0] ?? path;
    if (base.endsWith("/versions")) {
      return { body: { versions: [version({ id: "v2", number: 2 }), version({ id: "v1" })] } };
    }
    if (base.endsWith("/markdown")) {
      const id = new URLSearchParams(path.split("?")[1]).get("version") ?? "v2";
      return {
        body: {
          markdown: texts[id],
          empty: false,
          converterVersion: "1",
          generatedAt: new Date().toISOString(),
        },
      };
    }
    if (base === "/api/artifacts/artifact-1") {
      return { body: { artifact: artifact({ currentVersionId: "v2", versionCount: 2 }) } };
    }
    return answer(path);
  }

  async function compare(label: string) {
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    await userEvent.click(await screen.findByRole("button", { name: label }));
  }

  async function expectComparing(from: string, to: string) {
    const selected = (name: string) =>
      (screen.getByRole("combobox", { name }) as HTMLSelectElement).selectedOptions[0]?.textContent;
    await screen.findByRole("combobox", { name: "From version" });
    expect([selected("From version"), selected("To version")]).toEqual([from, to]);
  }

  test("offers no comparison for an artifact with a single version", async () => {
    stubFetch(answer);
    renderFull();

    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    await screen.findByRole("button", { name: "Version 1, current" });
    expect(screen.queryByRole("button", { name: /^Compare/ })).toBeNull();
  });

  test("offers to compare the viewed version with every other one, but not with itself", async () => {
    stubFetch(twoVersions);
    renderFull();

    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    await screen.findByRole("button", { name: "Compare version 2 with version 1" });
    expect(screen.getAllByRole("button", { name: /^Compare/ })).toHaveLength(1);
  });

  test("highlights what the newer version added or changed", async () => {
    stubFetch(twoVersions);
    const { container } = renderFull();

    await compare("Compare version 2 with version 1");

    await expectComparing("v1", "v2");
    await screen.findByText("Q4");
    expect([...container.querySelectorAll(".diff ins")].map((node) => node.textContent)).toEqual([
      "Q4",
    ]);
    // Highlighting shows the new text only; what was removed is for side by side.
    expect(container.querySelector(".diff del")).toBeNull();
    expect(screen.queryByText(/Old footnote/)).toBeNull();
  });

  test("compares older to newer whichever of the two is being viewed", async () => {
    stubFetch(twoVersions);
    renderFull();

    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    await userEvent.click(await screen.findByRole("button", { name: "Version 1" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Compare version 1 with version 2" }),
    );

    await expectComparing("v1", "v2");
  });

  test("shows both versions side by side with removals and additions marked", async () => {
    stubFetch(twoVersions);
    const { container } = renderFull();

    await compare("Compare version 2 with version 1");
    await userEvent.click(await screen.findByRole("button", { name: "Side by side" }));

    await screen.findByText("Old footnote");
    expect([...container.querySelectorAll(".diff del")].map((node) => node.textContent)).toEqual([
      "Q3",
      "Old footnote",
    ]);
    expect([...container.querySelectorAll(".diff ins")].map((node) => node.textContent)).toEqual([
      "Q4",
    ]);
  });

  test("marks each run of changes on the minimap and scrolls to it", async () => {
    stubFetch(twoVersions);
    renderFull();
    const scrolled: HTMLElement[] = [];
    const original = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = function (this: HTMLElement) {
      scrolled.push(this);
    };

    try {
      await compare("Compare version 2 with version 1");
      const minimap = await screen.findByRole("navigation", { name: "Changes" });
      // The edited line and the two removed after it are one run in both views,
      // though highlighting does not show the removed lines.
      const marks = () =>
        within(minimap)
          .getAllByRole("button")
          .map((mark) => mark.getAttribute("aria-label"));
      expect(marks()).toEqual(["Change 1 of 1, changed"]);
      await userEvent.click(screen.getByRole("button", { name: "Side by side" }));
      expect(marks()).toEqual(["Change 1 of 1, changed"]);

      await userEvent.click(within(minimap).getByRole("button"));
      expect(scrolled.map((element) => element.className)).toEqual(["diff-scroll"]);
    } finally {
      HTMLElement.prototype.scrollTo = original;
    }
  });

  test("compares other versions picked in its header", async () => {
    stubFetch(twoVersions);
    renderFull();

    await compare("Compare version 2 with version 1");
    await screen.findByText("Q4");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "From version" }), "v2");

    expect(await screen.findByText("The text of these versions is the same.")).toBeDefined();
    await expectComparing("v2", "v2");
    expect(screen.queryByRole("navigation", { name: "Changes" })).toBeNull();
  });

  test("returns to the artifact when the comparison closes or a version is selected", async () => {
    stubFetch(twoVersions);
    renderFull();

    await compare("Compare version 2 with version 1");
    await userEvent.click(await screen.findByRole("button", { name: "Close comparison" }));
    expect(await screen.findByTitle("Preview of Sales chart")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Compare version 2 with version 1" }));
    await expectComparing("v1", "v2");
    await userEvent.click(screen.getByRole("button", { name: "Version 1" }));
    expect(await screen.findByTitle("Preview of Sales chart")).toBeDefined();
    expect(screen.queryByRole("combobox", { name: "From version" })).toBeNull();
  });
});

describe("comments panel", () => {
  test("opens the panel and turns comment mode on in the frame", async () => {
    stubFetch(answer);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);

    const toggle = await screen.findByRole("button", { name: "Comments" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(toggle);

    expect(await screen.findByRole("dialog", { name: "Versions and comments" })).toBeDefined();
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    // The artifact makes room for the panel instead of sitting under it.
    expect(frame.closest(".full-body")?.classList.contains("panel-open")).toBe(true);
    // Selection only matters in the artifact while a reader can act on it.
    expect(sent).toContainEqual({ portego: 1, type: "mode", enabled: true });
  });

  test("shows a passage selected in the artifact and posts it as the comment's anchor", async () => {
    const posted: unknown[] = [];
    stubFetch((path, init) => {
      if (path.endsWith("/comments") && init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return {
          status: 201,
          body: {
            comment: {
              id: "comment-2",
              body: "Nice",
              createdAt: new Date().toISOString(),
              author: { id: "user-1", name: "A Person", email: "person@acme.example" },
              anchor: null,
              parentId: null,
              reactions: [],
            },
          },
        };
      }
      return answer(path);
    });
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));

    await sendFromFrame(frame, {
      type: "selection",
      anchor: { quote: "important line", prefix: "before ", suffix: " after" },
    });

    expect(await screen.findByText("important line")).toBeDefined();

    await userEvent.type(screen.getByLabelText("Add a comment"), "Nice");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));

    // The anchor travels with the comment, not as a separate request, and it
    // carries the version being viewed (here, the current one).
    expect(posted).toEqual([
      {
        body: "Nice",
        anchor: { quote: "important line", prefix: "before ", suffix: " after" },
        versionId: "artifact-1",
      },
    ]);
  });

  test("drops the pending selection once the panel is closed", async () => {
    stubFetch(answer);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const toggle = await screen.findByRole("button", { name: "Comments" });
    await userEvent.click(toggle);
    await sendFromFrame(frame, {
      type: "selection",
      anchor: { quote: "a line", prefix: "", suffix: "" },
    });
    expect(await screen.findByText("a line")).toBeDefined();

    await userEvent.click(toggle);

    expect(screen.queryByText("a line")).toBeNull();
  });

  test("closes the panel on a click elsewhere on the page, and stays open on a click inside it", async () => {
    stubFetch(answer);
    renderFull();
    const toggle = await screen.findByRole("button", { name: "Comments" });
    await userEvent.click(toggle);
    const panel = await screen.findByRole("dialog", { name: "Versions and comments" });

    await userEvent.click(within(panel).getByLabelText("Add a comment"));
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    await userEvent.click(screen.getByRole("heading", { name: /Sales chart/ }));
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  test("closes the panel on Escape, after any popover over it", async () => {
    stubFetch(answer);
    renderFull();
    const toggle = await screen.findByRole("button", { name: "Comments" });
    await userEvent.click(toggle);
    await userEvent.keyboard("/");
    await screen.findByRole("dialog", { name: "Search" });

    // One Escape closes one layer, so a reader leaving the search keeps their comments open.
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    await userEvent.keyboard("{Escape}");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  test("closes the reactions on Escape before the panel", async () => {
    stubFetch((path) =>
      path.endsWith("/comments")
        ? {
            body: {
              readIds: [],
              comments: [
                {
                  id: "comment-1",
                  body: "See this",
                  createdAt: new Date().toISOString(),
                  author: { id: "user-2", name: "Someone", email: "s@x.test" },
                  anchor: null,
                  parentId: null,
                  reactions: [],
                },
              ],
            },
          }
        : answer(path),
    );
    renderFull();
    const toggle = await screen.findByRole("button", { name: "Comments" });
    await userEvent.click(toggle);
    await userEvent.click(await screen.findByRole("button", { name: "Add reaction" }));
    await screen.findByRole("dialog", { name: "Reactions" });

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Reactions" })).toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    await userEvent.keyboard("{Escape}");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  test("reveals a comment's quote in the artifact when it is clicked", async () => {
    stubFetch((path) =>
      path.endsWith("/comments")
        ? {
            body: {
              readIds: [],
              comments: [
                {
                  id: "comment-1",
                  body: "See this",
                  createdAt: new Date().toISOString(),
                  author: { id: "user-2", name: "Someone", email: "s@x.test" },
                  anchor: { quote: "the highlighted bit", prefix: "", suffix: "" },
                  parentId: null,
                  reactions: [],
                },
              ],
            },
          }
        : answer(path),
    );
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));

    await userEvent.click(await screen.findByText("the highlighted bit"));

    expect(sent).toContainEqual({ portego: 1, type: "reveal", id: "comment-1" });
  });

  test("opens the panel and highlights the comment the artifact reports focusing", async () => {
    stubFetch((path) =>
      path.endsWith("/comments")
        ? {
            body: {
              readIds: [],
              comments: [
                {
                  id: "comment-1",
                  body: "See this",
                  createdAt: new Date().toISOString(),
                  author: { id: "user-2", name: "Someone", email: "s@x.test" },
                  anchor: { quote: "the highlighted bit", prefix: "", suffix: "" },
                  parentId: null,
                  reactions: [],
                },
              ],
            },
          }
        : answer(path),
    );
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    await screen.findByText("the highlighted bit");

    await sendFromFrame(frame, { type: "focus", id: "comment-1" });

    expect(await screen.findByRole("dialog", { name: "Versions and comments" })).toBeDefined();
    expect(document.getElementById("comment-comment-1")?.className).toContain("focused");
  });
});

describe("comment guide", () => {
  function twoComments(path: string) {
    if (!path.endsWith("/comments")) return answer(path);
    const comment = (id: string, quote: string) => ({
      id,
      body: "See this",
      createdAt: new Date().toISOString(),
      author: { id: "user-2", name: "Someone", email: "s@x.test" },
      anchor: { quote, prefix: "", suffix: "" },
      parentId: null,
      reactions: [],
    });
    return {
      body: {
        readIds: [],
        comments: [comment("comment-1", "near the end"), comment("comment-2", "near the top")],
      },
    };
  }

  const layout = {
    type: "layout",
    marks: [
      { id: "comment-1", top: 0.8, height: 0.01 },
      { id: "comment-2", top: 0.1, height: 0.02 },
      // Not a comment the reader sees, so the guide leaves it out.
      { id: "comment-9", top: 0.5, height: 0.01 },
    ],
    top: 0,
    height: 0.25,
  };

  test("marks where each comment is and reveals the one clicked", async () => {
    stubFetch(twoComments);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    await screen.findByText("near the top");

    await sendFromFrame(frame, layout);

    const guide = await screen.findByRole("navigation", { name: "Comments in the artifact" });
    const marks = within(guide).getAllByRole("button");
    // In the order they appear in the document, where the frame put them.
    expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual([
      "Comment 1 of 2",
      "Comment 2 of 2",
    ]);
    expect(marks[0]?.style.top).toBe("10%");
    expect(marks[1]?.style.top).toBe("80%");

    await userEvent.click(marks[1] as HTMLElement);

    expect(sent).toContainEqual({ portego: 1, type: "reveal", id: "comment-1" });
    expect(marks[1]?.getAttribute("aria-current")).toBe("true");

    // A mark is a few pixels tall, so a click that misses it lands on the strip.
    await userEvent.click(guide);
    expect(screen.getByRole("dialog", { name: "Versions and comments" })).toBeDefined();
  });

  test("is not shown while the panel is closed or when the artifact does not scroll", async () => {
    stubFetch(twoComments);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    await screen.findByRole("button", { name: "Comments" });

    await sendFromFrame(frame, layout);
    expect(screen.queryByRole("navigation", { name: "Comments in the artifact" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Comments" }));
    await screen.findByText("near the top");
    await sendFromFrame(frame, { ...layout, top: 0, height: 1 });
    expect(screen.queryByRole("navigation", { name: "Comments in the artifact" })).toBeNull();
  });
});

describe("links to a match in the text", () => {
  test("open the search on the artifact and find the match once the artifact is listening", async () => {
    stubFetch(answer);
    let shown = 0;
    renderFull({
      find: "rollback",
      onLinkShown: () => {
        shown += 1;
      },
    });
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    expect(shown).toBe(1);
    // The frame drops a find it gets before it is ready, so none is sent yet.
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();

    await sendFromFrame(frame, { type: "ready" });
    const field = (await screen.findByLabelText("Search everything")) as HTMLInputElement;
    expect(field.value).toBe("rollback");
    await waitFor(() =>
      expect(sent).toContainEqual({ portego: 1, type: "find", query: "rollback", index: 0 }),
    );
  });
});

describe("links to a comment", () => {
  const REVEAL = { portego: 1, type: "reveal", id: "comment-1" };

  function stubAnchoredComment() {
    stubFetch((path) =>
      path.endsWith("/comments")
        ? {
            body: {
              readIds: [],
              comments: [
                {
                  id: "comment-1",
                  body: "See this",
                  createdAt: new Date().toISOString(),
                  author: { id: "user-2", name: "Someone", email: "s@x.test" },
                  anchor: { quote: "the highlighted bit", prefix: "", suffix: "" },
                  parentId: null,
                  reactions: [],
                  inApp: true,
                },
              ],
            },
          }
        : answer(path),
    );
  }

  test("opens the panel on the comment, and reveals it once the artifact is listening", async () => {
    stubAnchoredComment();
    let shown = 0;
    renderFull({
      commentId: "comment-1",
      onLinkShown: () => {
        shown += 1;
      },
    });
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await screen.findByText("the highlighted bit");

    expect(screen.getByRole("button", { name: "Comments" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(document.getElementById("comment-comment-1")?.className).toContain("focused");
    expect(shown).toBe(1);
    expect(sent).not.toContainEqual(REVEAL);

    await sendFromFrame(frame, { type: "ready" });
    expect(sent).toContainEqual(REVEAL);

    // Revealed once: the artifact reloading later does not jump back to it.
    sent.length = 0;
    await sendFromFrame(frame, { type: "ready" });
    expect(sent).not.toContainEqual(REVEAL);

    // Nor does a later change to the comments reopen what the reader closed.
    await userEvent.click(screen.getByRole("button", { name: "Close comments" }));
    await announce({ type: "comment.changed", artifactId: "artifact-1" });
    expect(screen.getByRole("button", { name: "Comments" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(sent).not.toContainEqual(REVEAL);
    expect(shown).toBe(1);
  });

  test("waits for the comments when the artifact is listening before they arrive", async () => {
    let releaseComments = () => {};
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    stubFetchWith((path) => {
      if (!path.endsWith("/comments")) return Promise.resolve(json(answer(path).body));
      return new Promise((resolve) => {
        releaseComments = () =>
          resolve(
            json({
              readIds: [],
              comments: [
                {
                  id: "comment-1",
                  body: "See this",
                  createdAt: new Date().toISOString(),
                  author: { id: "user-2", name: "Someone", email: "s@x.test" },
                  anchor: { quote: "the highlighted bit", prefix: "", suffix: "" },
                  parentId: null,
                  reactions: [],
                  inApp: true,
                },
              ],
            }),
          );
      });
    });
    renderFull({ commentId: "comment-1" });
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);

    await sendFromFrame(frame, { type: "ready" });
    expect(sent).not.toContainEqual(REVEAL);

    await act(async () => releaseComments());
    await screen.findByText("the highlighted bit");

    const reveal = sent.findIndex((message) => JSON.stringify(message) === JSON.stringify(REVEAL));
    const lastHighlights = sent.findLastIndex(
      (message) => (message as { type?: string }).type === "highlights",
    );
    expect(reveal).toBeGreaterThan(lastHighlights);
  });

  test("reveals the comment at once when the artifact is already showing", async () => {
    stubAnchoredComment();
    const { rerender } = renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await screen.findByText("the highlighted bit");
    await sendFromFrame(frame, { type: "ready" });
    expect(sent).not.toContainEqual(REVEAL);

    await act(async () => {
      rerender(<ArtifactFull {...fullProps({ commentId: "comment-1" })} />);
    });

    expect(sent).toContainEqual(REVEAL);
  });
});

describe("links in the artifact", () => {
  test("opens a link the artifact passes up in a new tab that cannot reach this one", async () => {
    stubFetch(answer);
    const opened: unknown[][] = [];
    const original = window.open;
    window.open = ((...args: unknown[]) => {
      opened.push(args);
      return null;
    }) as typeof window.open;
    try {
      renderFull();
      const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;

      await sendFromFrame(frame, { type: "open", url: "https://example.com/" });

      expect(opened).toEqual([["https://example.com/", "_blank", "noopener,noreferrer"]]);
    } finally {
      window.open = original;
    }
  });

  describe("to this application", () => {
    const original = window.open;
    let opened: unknown[][];
    const app = (path: string) => `${window.location.origin}${path}`;

    beforeEach(() => {
      opened = [];
      window.open = ((...args: unknown[]) => {
        opened.push(args);
        return null;
      }) as typeof window.open;
    });

    afterEach(() => {
      window.open = original;
      delete (navigator as { userActivation?: unknown }).userActivation;
    });

    async function follow(message: Record<string, unknown>) {
      stubFetch(answer);
      const shown: string[] = [];
      renderFull({ onNavigate: (path) => shown.push(path) });
      const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
      await sendFromFrame(frame, { type: "open", ...message });
      return shown;
    }

    test("shows another artifact in this tab", async () => {
      expect(await follow({ url: app("/a/artifact-2") })).toEqual(["/a/artifact-2"]);
      expect(opened).toEqual([]);
    });

    test("shows another version of this artifact in this tab", async () => {
      expect(await follow({ url: app("/a/artifact-1?version=v1") })).toEqual([
        "/a/artifact-1?version=v1",
      ]);
      expect(opened).toEqual([]);
    });

    test("opens a new tab when the reader asked for one", async () => {
      expect(await follow({ url: app("/a/artifact-2"), newTab: true })).toEqual([]);
      expect(opened).toEqual([[app("/a/artifact-2"), "_blank", "noopener,noreferrer"]]);
    });

    test("moves nowhere without the reader's click", async () => {
      Object.defineProperty(navigator, "userActivation", {
        value: { isActive: false },
        configurable: true,
      });
      expect(await follow({ url: app("/a/artifact-2") })).toEqual([]);
      expect(opened).toEqual([]);
    });
  });
});

describe("links to a part of the artifact", () => {
  const start = window.location.href;
  afterEach(() => window.history.replaceState(null, "", start));

  test("opens the preview on the part the address names", async () => {
    window.history.replaceState(null, "", "/a/artifact-1#item-42");
    stubFetch(answer);
    renderFull();

    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;

    expect(frame.getAttribute("src")).toBe("http://127.0.0.1:5173/preview/token#item-42");
  });

  test("puts the part the reader followed in the address and the copied link", async () => {
    stubFetch(answer);
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    });
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const historyLength = window.history.length;

    await sendFromFrame(frame, { type: "hash", hash: "#item-42" });
    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));

    expect(window.location.hash).toBe("#item-42");
    // The frame's navigation already added a history entry; another would
    // make Back take two presses.
    expect(window.history.length).toBe(historyLength);
    expect(copied).toEqual(["http://localhost:5173/a/artifact-1#item-42"]);
    // The frame already shows that part, so it is not reloaded with it.
    expect(frame.getAttribute("src")).toBe("http://127.0.0.1:5173/preview/token");
  });
});

describe("entries", () => {
  const ENTRY = {
    key: "vote:P-01",
    value: true,
    updatedAt: new Date().toISOString(),
    author: { id: "user-2", name: "Someone", email: "someone@acme.example" },
  };

  function withActivation(isActive: boolean) {
    Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });
  }

  afterEach(() => {
    delete (navigator as { userActivation?: unknown }).userActivation;
  });

  test("gives the artifact its entries and the reader's id, without anyone's email", async () => {
    stubFetch((path) =>
      path.endsWith("/entries") ? { body: { entries: [ENTRY], schema: null } } : answer(path),
    );
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await screen.findByText("1 response");

    await sendFromFrame(frame, { type: "ready" });

    expect(sent).toContainEqual({
      portego: 1,
      type: "entries",
      entries: [
        {
          key: "vote:P-01",
          value: true,
          authorId: "user-2",
          author: "Someone",
          updatedAt: ENTRY.updatedAt,
        },
      ],
      // The frame has no storage, so this is how the page finds the reader's own entries after a reload.
      viewerId: "user-1",
    });
    expect(JSON.stringify(sent)).not.toContain("someone@acme.example");
  });

  test("records an entry the artifact asks for during the reader's click, and says so", async () => {
    const writes: { path: string; method?: string; body?: unknown }[] = [];
    stubFetch((path, init) => {
      if (path.includes("/entries") && init?.method) {
        writes.push({ path, method: init.method, body: init.body });
        return init.method === "PUT" ? { body: { entry: ENTRY } } : { status: 204, body: null };
      }
      return answer(path);
    });
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    withActivation(true);

    await sendFromFrame(frame, { type: "set", key: "vote:P-01", value: true });

    expect(await screen.findByText("Saved")).toBeDefined();
    expect(writes).toEqual([
      {
        path: "/api/artifacts/artifact-1/entries",
        method: "PUT",
        body: JSON.stringify({ key: "vote:P-01", value: true }),
      },
    ]);
  });

  test("keeps the server's check of a refused write out of the reader's way, who did not write the page", async () => {
    stubFetch((path, init) =>
      path.includes("/entries") && init?.method === "PUT"
        ? {
            status: 400,
            body: { error: { code: "INVALID_INPUT", message: "vote: value must be true." } },
          }
        : answer(path),
    );
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    withActivation(true);

    await sendFromFrame(frame, { type: "set", key: "vote:P-01", value: false });

    expect(await screen.findByText("This page could not save your change.")).toBeDefined();
    expect(screen.queryByText(/must be true/)).toBeNull();
    // The page's author still finds the reason in the console.
    expect(String(warn.mock.calls[0]?.[0])).toContain("vote: value must be true.");
    warn.mockRestore();
  });

  test("shows a refusal the reader can act on, such as a rate limit, as the server words it", async () => {
    stubFetch((path, init) =>
      path.includes("/entries") && init?.method === "PUT"
        ? {
            status: 429,
            body: {
              error: {
                code: "RATE_LIMITED",
                message: "At most 60 entry changes a minute. Try again shortly.",
              },
            },
          }
        : answer(path),
    );
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    withActivation(true);

    await sendFromFrame(frame, { type: "set", key: "vote:P-01", value: true });

    expect(
      await screen.findByText("At most 60 entry changes a minute. Try again shortly."),
    ).toBeDefined();
  });

  test("ignores a write the artifact asks for without a click, so a page cannot act as its reader", async () => {
    const writes: string[] = [];
    stubFetch((path, init) => {
      if (path.includes("/entries") && init?.method) writes.push(init.method);
      return answer(path);
    });
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    withActivation(false);

    await sendFromFrame(frame, { type: "set", key: "vote:P-01", value: true });
    await sendFromFrame(frame, { type: "clear", key: "vote:P-01" });

    expect(writes).toEqual([]);
    expect(screen.queryByText("Saved")).toBeNull();
  });
});

describe("selection overlay", () => {
  test("offers to comment on a selection made while the panel is closed", async () => {
    stubFetch(answer);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;

    await sendFromFrame(frame, {
      type: "selection",
      anchor: { quote: "important line", prefix: "before ", suffix: " after" },
      rect: { top: 10, left: 10, right: 20, bottom: 20 },
    });

    await userEvent.click(await screen.findByRole("button", { name: "Comment on selection" }));

    expect(await screen.findByRole("dialog", { name: "Versions and comments" })).toBeDefined();
    expect(await screen.findByText("important line")).toBeDefined();
    // The overlay's job is done once its selection has moved into the composer.
    expect(screen.queryByRole("button", { name: "Comment on selection" })).toBeNull();
  });

  test("removes the overlay once the artifact reports the selection cleared", async () => {
    stubFetch(answer);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    await sendFromFrame(frame, {
      type: "selection",
      anchor: { quote: "a line", prefix: "", suffix: "" },
      rect: { top: 10, left: 10, right: 20, bottom: 20 },
    });
    await screen.findByRole("button", { name: "Comment on selection" });

    await sendFromFrame(frame, { type: "selection", anchor: null });

    expect(screen.queryByRole("button", { name: "Comment on selection" })).toBeNull();
  });

  test("still fills the composer from a selection without a rect while the panel is open", async () => {
    stubFetch(answer);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));

    await sendFromFrame(frame, {
      type: "selection",
      anchor: { quote: "no rect line", prefix: "", suffix: "" },
    });

    expect(await screen.findByText("no rect line")).toBeDefined();
    // Without a rect there is nowhere on screen to anchor the overlay button.
    expect(screen.queryByRole("button", { name: "Comment on selection" })).toBeNull();
  });
});

describe("live updates", () => {
  test("reloads the artifact when the stream announces a change to it", async () => {
    let current = artifact();
    stubFetch((path) => {
      const base = path.split("?")[0] ?? path;
      return base.endsWith("/artifact-1") ? { body: { artifact: current } } : answer(path);
    });
    renderFull();
    expect((await openMore()).getByRole("button", { name: "Mark solved" })).toBeDefined();
    await userEvent.keyboard("{Escape}");

    current = artifact({ status: "solved" });
    await announce({ type: "artifact.changed", id: "artifact-1" });

    expect((await openMore()).getByRole("button", { name: "Reopen" })).toBeDefined();
    expect(screen.getByText("solved")).toBeDefined();
  });

  test("ignores a change to some other artifact", async () => {
    // Only the artifact itself is counted: the heading waits for it, while
    // the other first-load requests may still be on their way.
    let loads = 0;
    stubFetch((path) => {
      if ((path.split("?")[0] ?? path) === "/api/artifacts/artifact-1") loads += 1;
      return answer(path);
    });
    renderFull();
    await screen.findByRole("heading", { name: /Sales chart/ });
    expect(loads).toBe(1);

    await announce({ type: "artifact.changed", id: "artifact-2" });
    await announce({ type: "artifact.changed", id: "artifact-1" });

    // The second announcement shows events are handled; only it reloads.
    await waitFor(() => expect(loads).toBe(2));
  });
});

describe("change notices", () => {
  const someoneElse = { id: "user-2", name: "B Person", email: "b@acme.example" };
  const me = { id: "user-1", name: "A Person", email: "person@acme.example" };

  function comment(overrides: Partial<Comment> = {}): Comment {
    return {
      id: "comment-1",
      body: "Looks right",
      createdAt: new Date().toISOString(),
      author: someoneElse,
      anchor: null,
      parentId: null,
      versionId: "artifact-1",
      versionNumber: 1,
      inApp: false,
      solved: null,
      reactions: [],
      ...overrides,
    };
  }

  /**
   * Answers from `lists` at request time, so a test can change them before
   * announcing. A posted comment joins the list at once; with `holdPosts` its
   * response waits for `release`. Every requested path goes into `requested`.
   */
  function stubLists(
    lists: { versions: ArtifactVersion[]; comments: Comment[] },
    options: { holdPosts?: boolean; requested?: string[] } = {},
  ) {
    const held: (() => void)[] = [];
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    stubFetchWith((path, init) => {
      options.requested?.push(path);
      const base = path.split("?")[0] ?? path;
      if (base.endsWith("/comments") && init?.method === "POST") {
        const { body } = JSON.parse(String(init.body)) as { body: string };
        const created = comment({
          id: `posted-${lists.comments.length}`,
          body,
          author: me,
          inApp: true,
        });
        lists.comments = [...lists.comments, created];
        if (!options.holdPosts) return Promise.resolve(json({ comment: created }, 201));
        return new Promise((resolve) => held.push(() => resolve(json({ comment: created }, 201))));
      }
      if (base.endsWith("/versions")) return Promise.resolve(json({ versions: lists.versions }));
      if (base.endsWith("/comments"))
        return Promise.resolve(json({ readIds: [], comments: lists.comments }));
      if (base.endsWith("/artifact-1")) {
        return Promise.resolve(
          json({ artifact: artifact({ currentVersionId: lists.versions[0]?.id }) }),
        );
      }
      return Promise.resolve(json(answer(path).body));
    });
    return {
      release: () => {
        for (const respond of held.splice(0)) respond();
      },
    };
  }

  async function postComment(body: string) {
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    await userEvent.type(screen.getByLabelText("Add a comment"), body);
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));
  }

  async function renderWithVersions() {
    renderFull();
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    await screen.findByRole("button", { name: "Version 1, current" });
  }

  const newVersionPill = "A new version is available.";

  test("offers a refresh for a new version, but not for the versions already there", async () => {
    const lists = { versions: [version({ creator: someoneElse })], comments: [] };
    stubLists(lists);
    await renderWithVersions();
    expect(screen.queryByText(newVersionPill)).toBeNull();

    lists.versions = [
      version({ id: "v2", number: 2, creator: someoneElse, inApp: true }),
      ...lists.versions,
    ];
    await announce({ type: "artifact.changed", id: "artifact-1" });

    expect(await screen.findByText(newVersionPill)).toBeDefined();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDefined();
  });

  test("offers a refresh for a version uploaded under the reader's own account, e.g. by their agent", async () => {
    const lists = { versions: [version({ creator: me })], comments: [] };
    stubLists(lists);
    await renderWithVersions();

    lists.versions = [version({ id: "v2", number: 2, creator: me }), ...lists.versions];
    await announce({ type: "artifact.changed", id: "artifact-1" });

    expect(await screen.findByText(newVersionPill)).toBeDefined();
  });

  test("does not offer a refresh for a version the reader uploaded in the web app", async () => {
    const lists = { versions: [version({ creator: me })], comments: [] };
    stubLists(lists);
    await renderWithVersions();

    lists.versions = [
      version({ id: "v2", number: 2, creator: me, inApp: true }),
      ...lists.versions,
    ];
    await announce({ type: "artifact.changed", id: "artifact-1" });

    await screen.findByRole("button", { name: "Version 2, current" });
    await act(async () => {});
    expect(screen.queryByText(newVersionPill)).toBeNull();
  });

  test("the refresh pill stays until the reader refreshes", async () => {
    const lists = { versions: [version({ creator: someoneElse })], comments: [] };
    stubLists(lists);
    await renderWithVersions();

    lists.versions = [version({ id: "v2", number: 2, creator: someoneElse }), ...lists.versions];
    await announce({ type: "artifact.changed", id: "artifact-1" });
    await screen.findByText(newVersionPill);
    // Comment notices go away on their own after six seconds.
    await act(() => new Promise((resolve) => setTimeout(resolve, 6500)));

    expect(screen.getByText(newVersionPill)).toBeDefined();
  }, 10_000);

  test("refreshing reloads the frame, which otherwise keeps showing the version it loaded", async () => {
    const requested: string[] = [];
    const lists = { versions: [version({ creator: someoneElse })], comments: [] };
    stubLists(lists, { requested });
    await renderWithVersions();
    await screen.findByTitle("Preview of Sales chart");

    lists.versions = [version({ id: "v2", number: 2, creator: someoneElse }), ...lists.versions];
    requested.length = 0;
    await announce({ type: "artifact.changed", id: "artifact-1" });
    await screen.findByText(newVersionPill);
    expect(requested.some((path) => path.includes("/preview"))).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(requested.some((path) => path.includes("/preview"))).toBe(true));
    expect(screen.queryByText(newVersionPill)).toBeNull();
    expect(await screen.findByTitle("Preview of Sales chart")).toBeDefined();
  });

  test("refreshing takes a reader on an older version to the new one", async () => {
    const lists = {
      versions: [version({ id: "v1", number: 1, creator: someoneElse })],
      comments: [],
    };
    stubLists(lists);
    await renderWithVersions();
    await userEvent.click(screen.getByRole("button", { name: "Version 1, current" }));

    lists.versions = [version({ id: "v2", number: 2, creator: someoneElse }), ...lists.versions];
    await announce({ type: "artifact.changed", id: "artifact-1" });
    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }));

    const newest = screen.getByRole("button", { name: "Version 2, current" });
    expect(newest.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(newVersionPill)).toBeNull();
  });

  test("the tab's icon carries a dot while the refresh pill shows", async () => {
    // A reader in another tab sees the new version only through the icon.
    const plain = "/branding/favicon-32.png";
    const dotted = "data:image/png;base64,dotted";
    const icon = document.createElement("link");
    icon.rel = "icon";
    icon.setAttribute("href", plain);
    document.head.append(icon);
    const noop = () => {};
    const getContext = spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: noop,
      beginPath: noop,
      arc: noop,
      fill: noop,
    } as never);
    const toDataURL = spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(dotted);
    try {
      const lists = { versions: [version({ creator: someoneElse })], comments: [] };
      stubLists(lists);
      await renderWithVersions();
      await act(async () => {});
      expect(icon.getAttribute("href")).toBe(plain);

      lists.versions = [version({ id: "v2", number: 2, creator: someoneElse }), ...lists.versions];
      await announce({ type: "artifact.changed", id: "artifact-1" });
      await screen.findByText(newVersionPill);
      await waitFor(() => expect(icon.getAttribute("href")).toBe(dotted));

      await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
      expect(icon.getAttribute("href")).toBe(plain);
    } finally {
      getContext.mockRestore();
      toDataURL.mockRestore();
      icon.remove();
    }
  });

  test("refreshing marks the new version seen, so the bell stops counting it", async () => {
    const lists = { versions: [version({ creator: someoneElse })], comments: [] };
    const marked: { versionNumber: number }[] = [];
    const json = (body: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }),
      );
    stubFetchWith((path, init) => {
      const base = path.split("?")[0] ?? path;
      if (base === "/api/activity/read/artifacts/artifact-1" && init?.method === "POST") {
        marked.push(JSON.parse(String(init.body)));
        return json({ versionNumber: 2 });
      }
      if (base === "/api/activity") {
        const upload = {
          id: "v2",
          kind: "version.created",
          versionNumber: 2,
          createdAt: new Date().toISOString(),
          actor: { id: someoneElse.id, name: someoneElse.name },
          artifact: { id: "artifact-1", title: "Sales chart" },
          reason: { kind: "commented" },
          seen: marked.some((mark) => mark.versionNumber === 2),
        };
        return json({ items: lists.versions.length > 1 ? [upload] : [], readAt: null });
      }
      if (base.endsWith("/versions")) return json({ versions: lists.versions });
      return json(answer(path).body);
    });
    await renderWithVersions();

    lists.versions = [version({ id: "v2", number: 2, creator: someoneElse }), ...lists.versions];
    await announce({ type: "artifact.changed", id: "artifact-1" });
    await screen.findByRole("button", { name: "Notifications, unread" });
    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    // The visit on load and the one when the upload arrived keep to version 1.
    await waitFor(() =>
      expect(marked).toEqual([{ versionNumber: 1 }, { versionNumber: 1 }, { versionNumber: 2 }]),
    );
    // The server announces the mark on the reader's streams, this page's included.
    await announce({ type: "activity.read" });

    expect(await screen.findByRole("button", { name: "Notifications" })).toBeDefined();
  });

  test("records a visit on load and when a comment arrives, so the bell clears", async () => {
    const lists = { versions: [version()], comments: [comment()] };
    const marked: unknown[] = [];
    const json = (body: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }),
      );
    stubFetchWith((path, init) => {
      const base = path.split("?")[0] ?? path;
      if (base === "/api/activity/read/artifacts/artifact-1" && init?.method === "POST") {
        marked.push(JSON.parse(String(init.body)));
        return json({ versionNumber: 1 });
      }
      if (base.endsWith("/versions")) return json({ versions: lists.versions });
      if (base.endsWith("/comments")) return json({ readIds: [], comments: lists.comments });
      return json(answer(path).body);
    });
    renderFull();
    await waitFor(() => expect(marked).toEqual([{ versionNumber: 1 }]));

    lists.comments = [...lists.comments, comment({ id: "comment-2", body: "One more thing" })];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });
    await announce({ type: "comment.changed", artifactId: "artifact-2" });

    await waitFor(() => expect(marked).toEqual([{ versionNumber: 1 }, { versionNumber: 1 }]));

    // After a break the page reloads and shows what arrived meanwhile.
    await announce({ type: "reconnected" });

    await waitFor(() => expect(marked).toHaveLength(3));
  });

  test("tells the reader who commented, but not about the comments already there", async () => {
    const lists = { versions: [version()], comments: [comment()] };
    stubLists(lists);
    renderFull();
    await screen.findByText("Looks right");
    // The page hears about the list in an effect after it renders.
    await act(async () => {});
    expect(screen.queryByText(/commented/)).toBeNull();

    // Someone else's comment is news wherever they wrote it.
    lists.comments = [
      ...lists.comments,
      comment({ id: "comment-2", body: "One more thing", inApp: true }),
    ];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });

    expect(await screen.findByText("B Person commented")).toBeDefined();
  });

  test("tells the reader about a comment their agent made under their account", async () => {
    const lists = { versions: [version()], comments: [comment()] };
    stubLists(lists);
    renderFull();
    await screen.findByText("Looks right");

    lists.comments = [...lists.comments, comment({ id: "comment-2", body: "Mine", author: me })];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });

    expect(await screen.findByText("A Person commented")).toBeDefined();
  });

  test("does not tell the reader about a comment they wrote in the web app in another tab", async () => {
    const lists = { versions: [version()], comments: [comment()] };
    stubLists(lists);
    renderFull();
    await screen.findByText("Looks right");

    lists.comments = [
      ...lists.comments,
      comment({ id: "comment-2", body: "From my other tab", author: me, inApp: true }),
    ];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });

    await screen.findByText("From my other tab");
    await act(async () => {});
    expect(screen.queryByText(/commented/)).toBeNull();
  });

  test("does not tell the reader about a comment they posted on this page", async () => {
    const lists = { versions: [version()], comments: [comment()] };
    stubLists(lists);
    renderFull();
    await screen.findByText("Looks right");

    await postComment("Posted here");
    await screen.findByText("Posted here");
    await announce({ type: "comment.changed", artifactId: "artifact-1" });
    await act(async () => {});

    expect(screen.queryByText(/commented/)).toBeNull();
  });

  test("does not tell the reader about their comment when the stream brings it back before the post answers", async () => {
    const lists = { versions: [version()], comments: [comment()] };
    const posts = stubLists(lists, { holdPosts: true });
    renderFull();
    await screen.findByText("Looks right");

    await postComment("Posted here");
    await announce({ type: "comment.changed", artifactId: "artifact-1" });
    // The composer still holds the draft until the post answers.
    await screen.findByText("Posted here", { selector: ".comment-body" });
    await act(async () => posts.release());
    await act(async () => {});

    expect(screen.queryByText(/commented/)).toBeNull();
  });

  test("clicking a comment's notice opens the panel on that comment and reveals it in the artifact", async () => {
    const lists = { versions: [version()], comments: [comment()] };
    stubLists(lists);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await screen.findByText("Looks right");

    lists.comments = [...lists.comments, comment({ id: "comment-2", body: "One more thing" })];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });
    await userEvent.click(await screen.findByRole("button", { name: "B Person commented" }));

    expect(screen.getByRole("button", { name: "Comments" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(document.getElementById("comment-comment-2")?.className).toContain("focused");
    expect(sent).toContainEqual({ portego: 1, type: "reveal", id: "comment-2" });
  });

  test("clicking a notice for several comments goes to the first of them", async () => {
    const lists = { versions: [version()], comments: [comment()] };
    stubLists(lists);
    renderFull();
    await screen.findByText("Looks right");

    lists.comments = [
      ...lists.comments,
      comment({ id: "comment-2", body: "One more thing" }),
      comment({ id: "comment-3", body: "And another" }),
    ];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });
    await userEvent.click(await screen.findByRole("button", { name: "2 new comments" }));

    expect(document.getElementById("comment-comment-2")?.className).toContain("focused");
  });
});

describe("versions", () => {
  const twoVersions = [version({ id: "v2", number: 2 }), version({ id: "v1", number: 1 })];

  function stubTwoVersions(
    extra?: (path: string, init?: RequestInit) => { status?: number; body?: unknown } | null,
  ) {
    stubFetch((path, init) => {
      const overridden = extra?.(path, init);
      if (overridden) return overridden;
      const base = path.split("?")[0] ?? path;
      if (base.endsWith("/versions")) return { body: { versions: twoVersions } };
      if (base.endsWith("/artifact-1")) {
        return { body: { artifact: artifact({ currentVersionId: "v2" }) } };
      }
      return answer(path);
    });
  }

  test("links each version's creator to their profile without selecting the version", async () => {
    stubTwoVersions();
    renderFull({ versionId: "v2" });

    await screen.findByRole("button", { name: "Version 1" });
    const creators = screen.getAllByRole("link", { name: "A Person" });
    expect(creators.map((link) => link.getAttribute("href"))).toContain("/u/user-1");
    const rowLink = creators.find((link) => link.closest(".version-row"));
    // A link inside the button would be invalid markup and hard to reach by keyboard.
    expect(rowLink?.closest("button")).toBeNull();

    await userEvent.click(rowLink as HTMLElement);
    expect(window.location.pathname).toBe("/u/user-1");
    expect(screen.getByRole("button", { name: "Version 1" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    window.history.replaceState(null, "", "/");
  });

  test("opens the panel on the version a link points at, then lets the link go", async () => {
    stubTwoVersions();
    let shown = 0;
    const onLinkShown = () => {
      shown += 1;
    };
    const { rerender } = renderFull({ versionId: "v1", onLinkShown });

    const older = await screen.findByRole("button", { name: "Version 1" });
    expect(older.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Comments" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(shown).toBe(1);

    // The app drops the link; following it again later opens the panel again.
    rerender(<ArtifactFull {...fullProps({ versionId: null, onLinkShown })} />);
    await userEvent.click(screen.getByRole("button", { name: "Close comments" }));
    rerender(<ArtifactFull {...fullProps({ versionId: "v1", onLinkShown })} />);

    expect(screen.getByRole("button", { name: "Comments" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(shown).toBe(2);
  });

  test("shows a row per version, highest first, and marks the current one", async () => {
    stubTwoVersions();
    renderFull();

    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));

    const rows = await screen.findAllByRole("button", { name: /^Version \d/ });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Version 2, current",
      "Version 1",
    ]);
    // Nothing has been picked yet, so the current version is the one selected.
    expect(rows[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(rows[1]?.getAttribute("aria-pressed")).toBe("false");
  });

  test("shows the viewed version in the header, so a reader knows which one they are reading", async () => {
    stubTwoVersions();
    renderFull();

    const pill = await screen.findByRole("button", { name: "Versions, viewing version 2" });
    expect(pill.textContent).toBe("v2");

    await userEvent.click(pill);
    await userEvent.click(await screen.findByRole("button", { name: "Version 1" }));

    expect(screen.getByRole("button", { name: "Versions, viewing version 1" }).textContent).toBe(
      "v1",
    );
  });

  test("the version in the header opens the panel on the versions, and closes it again", async () => {
    stubTwoVersions();
    renderFull();
    const toggle = await screen.findByRole("button", { name: "Comments" });
    const pill = await screen.findByRole("button", { name: /^Versions, viewing/ });

    await userEvent.click(pill);

    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const current = screen.getByRole("button", { name: "Version 2, current" });
    await waitFor(() => expect(document.activeElement).toBe(current));

    expect(pill.getAttribute("aria-pressed")).toBe("true");

    await userEvent.click(pill);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(pill.getAttribute("aria-pressed")).toBe("false");
  });

  test("the version in the header closes the panel that Comments opened", async () => {
    stubTwoVersions();
    renderFull();
    const toggle = await screen.findByRole("button", { name: "Comments" });

    await userEvent.click(toggle);
    await userEvent.click(await screen.findByRole("button", { name: /^Versions, viewing/ }));

    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  test("clicking a version switches the preview, markdown, and source requests to that version", async () => {
    const requested: string[] = [];
    stubTwoVersions((path) => {
      const base = path.split("?")[0] ?? path;
      if (base.endsWith("/preview") || base.endsWith("/markdown")) requested.push(path);
      return null;
    });
    renderFull();
    await screen.findByTitle("Preview of Sales chart");
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    requested.length = 0;

    await userEvent.click(await screen.findByRole("button", { name: "Version 1" }));

    await waitFor(() => expect(requested.some((path) => path.includes("version=v1"))).toBe(true));
    const link = (await openMore()).getByRole("link", {
      name: "Download source",
    }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/artifacts/artifact-1/source?version=v1");
    await userEvent.keyboard("{Escape}");

    requested.length = 0;
    await userEvent.click((await openMore()).getByRole("button", { name: "View markdown" }));

    await waitFor(() =>
      expect(requested.some((path) => path.includes("/markdown?version=v1"))).toBe(true),
    );
  });

  test("highlights a comment written on an older version while viewing the current one", async () => {
    stubTwoVersions((path) =>
      path.endsWith("/comments")
        ? {
            body: {
              readIds: [],
              comments: [
                {
                  id: "comment-1",
                  body: "Still true",
                  createdAt: new Date().toISOString(),
                  author: { id: "user-2", name: "Someone", email: "s@x.test" },
                  anchor: { quote: "the highlighted bit", prefix: "", suffix: "" },
                  parentId: null,
                  reactions: [],
                  versionId: "v1",
                  versionNumber: 1,
                },
              ],
            },
          }
        : null,
    );
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await screen.findByText("the highlighted bit");

    await sendFromFrame(frame, { type: "ready" });

    expect(sent).toContainEqual({
      portego: 1,
      type: "highlights",
      anchors: [{ id: "comment-1", quote: "the highlighted bit", prefix: "", suffix: "" }],
    });
  });

  test("sends the artifact its comments, without the authors' emails", async () => {
    const createdAt = new Date().toISOString();
    stubTwoVersions((path) =>
      path.endsWith("/comments")
        ? {
            body: {
              readIds: [],
              comments: [
                {
                  id: "comment-1",
                  body: "Section two needs a source.",
                  createdAt,
                  author: { id: "user-2", name: "Someone", email: "s@x.test" },
                  anchor: null,
                  parentId: null,
                  reactions: [],
                  versionId: "v1",
                  versionNumber: 1,
                },
              ],
            },
          }
        : null,
    );
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await screen.findByText("Section two needs a source.");

    await sendFromFrame(frame, { type: "ready" });
    await waitFor(() =>
      expect(sent).toContainEqual({
        portego: 1,
        type: "comments",
        comments: [
          {
            id: "comment-1",
            body: "Section two needs a source.",
            author: "Someone",
            createdAt,
            anchor: null,
            parentId: null,
            versionNumber: 1,
          },
        ],
      }),
    );
  });

  test("keeps a single version's row, showing it as the current one", async () => {
    stubFetch(answer);
    renderFull();

    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));

    const rows = await screen.findAllByRole("button", { name: /^Version \d/ });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.getAttribute("aria-label")).toBe("Version 1, current");
  });

  test("reloads the version list when the stream announces a change", async () => {
    let listed = [version({ id: "v1", number: 1 })];
    let currentVersionId = "v1";
    stubFetch((path) => {
      const base = path.split("?")[0] ?? path;
      if (base.endsWith("/versions")) return { body: { versions: listed } };
      if (base.endsWith("/artifact-1"))
        return { body: { artifact: artifact({ currentVersionId }) } };
      return answer(path);
    });
    renderFull();
    await userEvent.click(await screen.findByRole("button", { name: "Comments" }));
    await screen.findByRole("button", { name: "Version 1, current" });
    // The pill is the way to the versions, so it shows with one version too.
    expect(screen.getByRole("button", { name: "Versions, viewing version 1" }).textContent).toBe(
      "v1",
    );

    listed = [version({ id: "v2", number: 2 }), version({ id: "v1", number: 1 })];
    currentVersionId = "v2";
    await announce({ type: "artifact.changed", id: "artifact-1" });

    expect(await screen.findByRole("button", { name: "Version 2, current" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Versions, viewing version 2" }).textContent).toBe(
      "v2",
    );
  });
});

describe("comment count", () => {
  const SOLVED = { at: new Date().toISOString(), by: { id: "user-2", name: "Someone" } };

  function note(overrides: Partial<Comment>): Comment {
    return {
      id: "comment-1",
      body: "A thought",
      createdAt: new Date().toISOString(),
      author: { id: "user-2", name: "Someone", email: "s@x.test" },
      anchor: null,
      parentId: null,
      versionId: "artifact-1",
      versionNumber: 1,
      inApp: false,
      solved: null,
      reactions: [],
      ...overrides,
    };
  }

  function serveComments(comments: Comment[]) {
    stubFetch((path) =>
      (path.split("?")[0] ?? path).endsWith("/comments")
        ? { body: { comments, readIds: [] } }
        : answer(path),
    );
  }

  function badge(): string | null {
    const button = screen.getByRole("button", { name: "Comments" });
    return button.querySelector(".count-badge")?.textContent ?? null;
  }

  // The number says whether there is still something to read, so a solved
  // thread and its replies stop counting.
  test("counts the comments and replies in open threads only", async () => {
    serveComments([
      note({ id: "open-1" }),
      note({ id: "reply-1", parentId: "open-1" }),
      note({ id: "reply-2", parentId: "open-1" }),
      note({ id: "solved-1", solved: SOLVED }),
      note({ id: "reply-3", parentId: "solved-1" }),
    ]);
    renderFull();

    await waitFor(() => expect(badge()).toBe("3"));
    expect(screen.getByRole("button", { name: "Comments" }).getAttribute("aria-description")).toBe(
      "3 open comments, 3 unread",
    );
  });

  test("caps the number at 99+", async () => {
    serveComments(Array.from({ length: 120 }, (_, index) => note({ id: `comment-${index}` })));
    renderFull();

    await waitFor(() => expect(badge()).toBe("99+"));
  });

  test("shows no number when every thread is solved", async () => {
    serveComments([note({ id: "solved-1", solved: SOLVED })]);
    renderFull();

    await screen.findByText("All threads are solved.");
    expect(badge()).toBeNull();
  });

  test("reveals a linked solved thread's passage after painting it", async () => {
    serveComments([
      note({
        id: "solved-1",
        anchor: { quote: "settled", prefix: "", suffix: "" },
        solved: SOLVED,
      }),
    ]);
    renderFull({ commentId: "solved-1" });
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await screen.findByText("settled");

    await sendFromFrame(frame, { type: "ready" });

    const painted = sent.findIndex(
      (message) =>
        (message as { type?: string }).type === "highlights" &&
        JSON.stringify(message).includes('"solved-1"'),
    );
    const revealed = sent.findIndex(
      (message) =>
        JSON.stringify(message) === JSON.stringify({ portego: 1, type: "reveal", id: "solved-1" }),
    );
    expect(painted).toBeGreaterThanOrEqual(0);
    expect(revealed).toBeGreaterThan(painted);
  });

  test("leaves a solved thread's passage unpainted until the reader shows solved threads", async () => {
    serveComments([
      note({ id: "open-1", anchor: { quote: "still open", prefix: "", suffix: "" } }),
      note({
        id: "solved-1",
        anchor: { quote: "settled", prefix: "", suffix: "" },
        solved: SOLVED,
      }),
    ]);
    renderFull();
    const frame = (await screen.findByTitle("Preview of Sales chart")) as HTMLIFrameElement;
    const sent = stubPostMessage(frame);
    await screen.findByText("still open");

    await sendFromFrame(frame, { type: "ready" });
    expect(sent).toContainEqual({
      portego: 1,
      type: "highlights",
      anchors: [{ id: "open-1", quote: "still open", prefix: "", suffix: "" }],
    });

    await userEvent.click(screen.getByRole("switch", { name: "Show solved" }));
    expect(sent).toContainEqual({
      portego: 1,
      type: "highlights",
      anchors: [
        { id: "open-1", quote: "still open", prefix: "", suffix: "" },
        { id: "solved-1", quote: "settled", prefix: "", suffix: "", solved: true },
      ],
    });
  });

  describe("read state", () => {
    /** Stands in for the browser's layout: a test says which comment scrolled into view. */
    class ScrollObserver {
      static all: ScrollObserver[] = [];
      readonly targets = new Set<Element>();
      constructor(readonly callback: IntersectionObserverCallback) {
        ScrollObserver.all.push(this);
      }
      observe(target: Element) {
        this.targets.add(target);
      }
      unobserve(target: Element) {
        this.targets.delete(target);
      }
      disconnect() {
        this.targets.clear();
      }
    }

    async function scrollIntoView(commentId: string) {
      await act(async () => {
        for (const observer of ScrollObserver.all) {
          const entries = [...observer.targets]
            .filter((target) => (target as HTMLElement).dataset.unreadComment === commentId)
            .map(
              (target) =>
                ({
                  target,
                  isIntersecting: true,
                  intersectionRatio: 1,
                }) as unknown as IntersectionObserverEntry,
            );
          if (entries.length > 0) {
            observer.callback(entries, observer as unknown as IntersectionObserver);
          }
        }
      });
    }

    const original = globalThis.IntersectionObserver;
    beforeEach(() => {
      ScrollObserver.all = [];
      globalThis.IntersectionObserver = ScrollObserver as unknown as typeof IntersectionObserver;
    });
    afterEach(() => {
      globalThis.IntersectionObserver = original;
    });

    /** Serves the thread, and records the ids each mark-read request sends. */
    function serveThread(thread: { comments: Comment[]; readIds: string[] }) {
      const marked: string[][] = [];
      stubFetch((path, init) => {
        const base = path.split("?")[0] ?? path;
        if (base.endsWith("/comments/read")) {
          marked.push((JSON.parse(String(init?.body)) as { ids: string[] }).ids);
          return { body: {} };
        }
        if (base.endsWith("/comments")) return { body: thread };
        return answer(path);
      });
      return marked;
    }

    function commentsButton() {
      return screen.getByRole("button", { name: "Comments" });
    }

    function outlined() {
      return commentsButton().querySelector(".count-badge")?.classList.contains("read") ?? null;
    }

    test("outlines the badge once an unread comment appears on screen in the open panel", async () => {
      const marked = serveThread({ comments: [note({ id: "open-1" })], readIds: [] });
      renderFull();
      await waitFor(() => expect(badge()).toBe("1"));
      expect(outlined()).toBe(false);
      expect(commentsButton().getAttribute("aria-description")).toBe("1 open comment, 1 unread");

      await userEvent.click(commentsButton());
      await scrollIntoView("open-1");

      expect(outlined()).toBe(true);
      expect(badge()).toBe("1");
      expect(commentsButton().getAttribute("aria-description")).toBe("1 open comment, all read");
      expect(marked).toEqual([["open-1"]]);
    });

    // Opening the panel is not reading: the comment has to reach the screen.
    test("keeps the badge filled when the panel opens on comments the reader has not scrolled to", async () => {
      const marked = serveThread({
        comments: [note({ id: "open-1" }), note({ id: "open-2" })],
        readIds: [],
      });
      renderFull();
      await waitFor(() => expect(badge()).toBe("2"));

      await userEvent.click(commentsButton());
      await scrollIntoView("open-1");

      expect(outlined()).toBe(false);
      expect(commentsButton().getAttribute("aria-description")).toBe("2 open comments, 1 unread");
      expect(marked).toEqual([["open-1"]]);
    });

    test("marks nothing read while the panel is closed", async () => {
      const marked = serveThread({ comments: [note({ id: "open-1" })], readIds: [] });
      renderFull();
      await waitFor(() => expect(badge()).toBe("1"));

      await scrollIntoView("open-1");

      expect(outlined()).toBe(false);
      expect(marked).toEqual([]);
    });

    test("counts the reader's own comments and the ones they read before as read", async () => {
      serveThread({
        comments: [
          note({ id: "mine", author: { id: "user-1", name: "Me", email: null } }),
          note({ id: "seen" }),
        ],
        readIds: ["seen"],
      });
      renderFull();

      await waitFor(() => expect(badge()).toBe("2"));
      expect(outlined()).toBe(true);
    });

    // Solved threads are hidden, so the reader could never read them there.
    test("leaves an unread comment in a solved thread out of the read state", async () => {
      serveThread({
        comments: [note({ id: "seen" }), note({ id: "solved-1", solved: SOLVED })],
        readIds: ["seen"],
      });
      renderFull();

      await waitFor(() => expect(badge()).toBe("1"));
      expect(outlined()).toBe(true);
    });

    test("fills the badge again when a reply arrives in a thread the reader read", async () => {
      const thread = { comments: [note({ id: "open-1" })], readIds: ["open-1"] };
      serveThread(thread);
      renderFull();
      await waitFor(() => expect(outlined()).toBe(true));

      thread.comments = [...thread.comments, note({ id: "reply-1", parentId: "open-1" })];
      await announce({ type: "comment.changed", artifactId: "artifact-1" });

      await waitFor(() => expect(badge()).toBe("2"));
      expect(outlined()).toBe(false);
      expect(commentsButton().getAttribute("aria-description")).toBe("2 open comments, 1 unread");
    });
  });
});
