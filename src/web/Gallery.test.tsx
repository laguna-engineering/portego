import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ARTIFACT_DRAG_TYPE, LONG_PRESS_MS } from "./ArtifactCard.tsx";
import { clearChangeMarks, Gallery } from "./Gallery.tsx";
import { type GalleryFilters, type GallerySort, ROOT_FOLDER_ID } from "./router.ts";
import { artifact, restoreFetch, StubEventSource, stubFetch, stubFetchWith } from "./testing.ts";
import type { Undo } from "./UndoBar.tsx";

afterEach(() => {
  restoreFetch();
  clearChangeMarks();
});
beforeEach(() => StubEventSource.install());

/** Announces a change and waits for whatever the page does about it. */
async function announce(event: Parameters<StubEventSource["send"]>[0]) {
  const stream = StubEventSource.last;
  if (!stream) throw new Error("No stream was opened");
  await act(async () => {
    stream.send(event);
  });
}

function renderGallery(
  options: {
    query?: string;
    status?: "open" | "solved" | null;
    archived?: boolean;
    sort?: GallerySort;
    folderId?: string | null;
    tagIds?: string[];
    onFilter?: (filters: Partial<GalleryFilters>) => void;
    onOpen?: (id: string) => void;
    onDeleted?: (undo: Undo) => void;
  } = {},
) {
  return render(
    <Gallery
      filters={{
        query: options.query ?? "",
        status: options.status ?? null,
        archived: options.archived ?? false,
        sort: options.sort ?? "updated-desc",
        folderId: options.folderId ?? null,
        tagIds: options.tagIds ?? [],
      }}
      onFilter={options.onFilter ?? (() => {})}
      onOpen={options.onOpen ?? (() => {})}
      onUpload={() => {}}
      {...(options.onDeleted ? { onDeleted: options.onDeleted } : {})}
    />,
  );
}

describe("empty states", () => {
  test("invites the first upload when there is nothing at all", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    renderGallery();

    expect(await screen.findByText("No artifacts yet.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Upload the first one" })).toBeDefined();
  });

  test("says what found nothing when a search matches no artifact", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    renderGallery({ query: "latency" });

    expect(await screen.findByText(/Nothing matches/)).toBeDefined();
    expect(screen.getByText(/latency/)).toBeDefined();
  });

  test("offers the whole gallery when a folder or tag filter matches nothing, since there may be artifacts elsewhere", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    const filtered: Partial<GalleryFilters>[] = [];
    renderGallery({ folderId: "folder-1", onFilter: (filters) => filtered.push(filters) });

    const showAll = await screen.findByRole("button", { name: "Show all artifacts" });
    expect(screen.queryByText("No artifacts yet.")).toBeNull();
    await userEvent.click(showAll);
    expect(filtered).toEqual([{ folderId: null, tagIds: [] }]);
  });

  test("at the root, says the artifacts may be in folders and offers all of them", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    const filtered: Partial<GalleryFilters>[] = [];
    renderGallery({ folderId: "root", onFilter: (filters) => filtered.push(filters) });

    expect(await screen.findByText("No artifacts outside folders.")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Show all artifacts" }));
    expect(filtered).toEqual([{ folderId: null }]);
  });

  test("offers to clear a search that found nothing", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    const filtered: Partial<GalleryFilters>[] = [];
    renderGallery({ query: "latency", onFilter: (filters) => filtered.push(filters) });

    await userEvent.click(await screen.findByRole("button", { name: "Clear the search" }));
    expect(filtered).toEqual([{ query: "" }]);
  });
});

describe("failures", () => {
  test("reports a failure and offers to retry", async () => {
    let attempts = 0;
    stubFetch(() => {
      attempts += 1;
      return attempts === 1
        ? { status: 500, body: { error: { code: "INTERNAL", message: "Something went wrong." } } }
        : { body: { items: [artifact()], nextCursor: null } };
    });
    renderGallery();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Something went wrong.");

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Sales chart")).toBeDefined();
  });
});

describe("filters", () => {
  test("asks the server for the selected status", async () => {
    const requested: string[] = [];
    stubFetch((path) => {
      requested.push(path);
      return { body: { items: [], nextCursor: null } };
    });
    renderGallery({ status: "solved" });

    await screen.findByText("No artifacts yet.");
    expect(requested[0]).toContain("status=solved");
  });

  test("asks the server for the selected folder and every selected tag, on later pages too", async () => {
    const requested: string[] = [];
    stubFetch((path) => {
      // The folder's name and watch level load alongside.
      if (path.startsWith("/api/artifacts")) requested.push(path);
      return {
        body: path.includes("cursor=")
          ? { items: [], nextCursor: null }
          : { items: [artifact()], nextCursor: "next" },
      };
    });
    renderGallery({ folderId: "folder-1", tagIds: ["tag-1", "tag-2"] });

    await userEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() => expect(requested).toHaveLength(2));
    for (const path of requested) {
      const search = new URL(path, "http://app.test").searchParams;
      expect(search.get("folderId")).toBe("folder-1");
      expect(search.getAll("tagId")).toEqual(["tag-1", "tag-2"]);
    }
  });

  test("keeps the folder while searching, so a search scoped to a folder lists only that folder", async () => {
    const requested: string[] = [];
    stubFetch((path) => {
      requested.push(path);
      return { body: { items: [artifact()], nextCursor: null } };
    });
    renderGallery({ folderId: "folder-1", query: "chart" });

    await screen.findByText("Sales chart");
    const listing = requested.find((path) => path.startsWith("/api/artifacts?"));
    const search = new URL(listing ?? "", "http://app.test").searchParams;
    expect(search.get("q")).toBe("chart");
    expect(search.get("folderId")).toBe("folder-1");
  });

  test("leaves archived artifacts out unless they are asked for", async () => {
    const requested: string[] = [];
    stubFetch((path) => {
      requested.push(path);
      return { body: { items: [], nextCursor: null } };
    });
    const { rerender } = renderGallery();

    await screen.findByText("No artifacts yet.");
    expect(requested[0]).not.toContain("archived");

    rerender(
      <Gallery
        filters={{
          query: "",
          status: null,
          archived: true,
          sort: "updated-desc",
          folderId: null,
          tagIds: [],
        }}
        onFilter={() => {}}
        onOpen={() => {}}
        onUpload={() => {}}
      />,
    );
    await waitFor(() => expect(requested.at(-1)).toContain("archived=true"));
  });

  test("asks the server for the chosen order and leaves the default out", async () => {
    const requested: string[] = [];
    stubFetch((path) => {
      requested.push(path);
      return { body: { items: [], nextCursor: null } };
    });
    const { rerender } = renderGallery();

    await screen.findByText("No artifacts yet.");
    expect(requested[0]).not.toContain("sort");

    rerender(
      <Gallery
        filters={{
          query: "",
          status: null,
          archived: false,
          sort: "title-asc",
          folderId: null,
          tagIds: [],
        }}
        onFilter={() => {}}
        onOpen={() => {}}
        onUpload={() => {}}
      />,
    );
    await waitFor(() => expect(requested.at(-1)).toContain("sort=title-asc"));
  });

  test("keeps the cards in place while another folder loads, so nothing on the page moves", async () => {
    let release: () => void = () => {};
    stubFetchWith((path) => {
      const items = path.includes("folderId")
        ? [artifact({ id: "artifact-2", title: "In the folder" })]
        : [artifact({ title: "First" })];
      const response = Response.json({ items, nextCursor: null });
      if (!path.includes("folderId")) return Promise.resolve(response);
      return new Promise((resolve) => {
        release = () => resolve(response);
      });
    });
    const { rerender } = renderGallery();
    expect(await screen.findByText("First")).toBeDefined();

    rerender(
      <Gallery
        filters={{
          query: "",
          status: null,
          archived: false,
          sort: "updated-desc",
          folderId: "folder-1",
          tagIds: [],
        }}
        onFilter={() => {}}
        onOpen={() => {}}
        onUpload={() => {}}
      />,
    );

    const cards = screen.getByRole("list");
    await waitFor(() => expect(cards.getAttribute("aria-busy")).toBe("true"));
    // A line above the cards would push them down, then back up on arrival.
    expect(screen.queryByText("Loading artifacts...")).toBeNull();
    expect(screen.getByText("First")).toBeDefined();

    await act(async () => release());
    expect(await screen.findByText("In the folder")).toBeDefined();
    expect(cards.getAttribute("aria-busy")).toBe("false");
  });

  test("reports the order a person picked, so the URL can carry it", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    const filtered: Partial<GalleryFilters>[] = [];
    renderGallery({ onFilter: (filters) => filtered.push(filters) });

    await userEvent.selectOptions(await screen.findByLabelText("Sort by"), "created-asc");
    expect(filtered).toEqual([{ sort: "created-asc" }]);
  });

  test("reports the filter a person picked, so the URL can carry it", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    const filtered: Partial<GalleryFilters>[] = [];
    renderGallery({ onFilter: (filters) => filtered.push(filters) });

    await userEvent.click(await screen.findByRole("button", { name: "Solved" }));
    await userEvent.click(screen.getByLabelText("Show archived"));
    expect(filtered).toEqual([{ status: "solved" }, { archived: true }]);
  });

  test("marks the selected status for a screen reader", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    renderGallery({ status: "open" });

    const open = await screen.findByRole("button", { name: "Open" });
    expect(open.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("false");
  });
});

describe("page size", () => {
  async function requestedLimits(width: number, height: number) {
    const requested: string[] = [];
    stubFetch((path) => {
      if (path.startsWith("/api/artifacts")) requested.push(path);
      return {
        body: path.includes("cursor=")
          ? { items: [], nextCursor: null }
          : { items: [artifact()], nextCursor: "next" },
      };
    });
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const innerHeight = window.innerHeight;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => width,
    });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    try {
      renderGallery();
      await userEvent.click(await screen.findByRole("button", { name: "Load more" }));
      await waitFor(() => expect(requested).toHaveLength(2));
    } finally {
      if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth);
      Object.defineProperty(window, "innerHeight", { configurable: true, value: innerHeight });
    }
    return requested.map((path) =>
      Number(new URL(path, "http://app.test").searchParams.get("limit")),
    );
  }

  test("asks for enough whole rows to fill the screen and the area below it that loads the next page", async () => {
    // 4 columns of 17rem cards, 12 rows of 6.75rem for 900px plus 300px.
    expect(await requestedLimits(1400, 900)).toEqual([48, 48]);
  });

  test("stays within the server's 100 per page, still in whole rows", async () => {
    // 14 columns: 7 full rows.
    expect(await requestedLimits(4000, 3000)).toEqual([98, 98]);
  });

  test("asks for fewer on a phone", async () => {
    expect(await requestedLimits(375, 700)).toEqual([12, 12]);
  });
});

describe("scrolling", () => {
  /** Reports the watched button as in view on every observe call. */
  class InViewObserver {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      setTimeout(() =>
        this.callback(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        ),
      );
    }
    disconnect() {}
  }

  const original = globalThis.IntersectionObserver;
  beforeEach(() => {
    globalThis.IntersectionObserver = InViewObserver as unknown as typeof IntersectionObserver;
  });
  afterEach(() => {
    globalThis.IntersectionObserver = original;
  });

  test("loads the next pages without a click while the end of the list is in view", async () => {
    stubFetch((path) => {
      const cursor = new URL(path, "http://app.test").searchParams.get("cursor");
      if (cursor === null) return { body: { items: [artifact()], nextCursor: "2" } };
      if (cursor === "2") {
        return { body: { items: [artifact({ id: "a2", title: "Second" })], nextCursor: "3" } };
      }
      return { body: { items: [artifact({ id: "a3", title: "Third" })], nextCursor: null } };
    });
    renderGallery();

    expect(await screen.findByText("Third")).toBeDefined();
    expect(screen.getByText("Second")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  test("stops after a failed page and waits for a click, so a failing server is not asked again and again", async () => {
    let later = 0;
    stubFetch((path) => {
      if (!path.includes("cursor=")) return { body: { items: [artifact()], nextCursor: "2" } };
      later += 1;
      return later === 1
        ? { status: 500, body: { error: { code: "INTERNAL", message: "Something went wrong." } } }
        : { body: { items: [artifact({ id: "a2", title: "Second" })], nextCursor: null } };
    });
    renderGallery();

    expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong.");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(later).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Second")).toBeDefined();
  });
});

describe("listing", () => {
  test("shows a card with the title, creator, and size", async () => {
    stubFetch(() => ({ body: { items: [artifact()], nextCursor: null } }));
    renderGallery();

    expect(await screen.findByText("Sales chart")).toBeDefined();
    expect(screen.getByText(/A Person/)).toBeDefined();
    expect(screen.getByText(/2 KiB/)).toBeDefined();
  });

  test("links the card to the artifact, so a modified click opens it in a new tab", async () => {
    stubFetch(() => ({ body: { items: [artifact()], nextCursor: null } }));
    const { container } = renderGallery();

    await screen.findByText("Sales chart");
    const link = container.querySelector(".card-link");
    expect(link?.getAttribute("href")).toBe("/a/artifact-1");
    // The tab a reader opens themselves gets no handle on this one.
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  test("marks a solved or archived artifact on its card", async () => {
    stubFetch(() => ({
      body: {
        items: [artifact({ status: "solved", archivedAt: new Date().toISOString() })],
        nextCursor: null,
      },
    }));
    renderGallery({ archived: true });

    expect(await screen.findByText("solved")).toBeDefined();
    expect(screen.getByText("archived")).toBeDefined();
  });

  test("shows a version badge only when the artifact has more than one version", async () => {
    stubFetch(() => ({
      body: { items: [artifact({ versionCount: 3 })], nextCursor: null },
    }));
    renderGallery();

    expect(await screen.findByText("v3")).toBeDefined();
  });

  test("shows no version badge for an artifact with a single version", async () => {
    stubFetch(() => ({ body: { items: [artifact()], nextCursor: null } }));
    renderGallery();

    await screen.findByText("Sales chart");
    expect(screen.queryByText(/^v\d+$/)).toBeNull();
  });

  test("renders no uploaded markup, only metadata", async () => {
    stubFetch(() => ({
      body: {
        items: [artifact({ description: "<img src=x onerror=alert(1)>" })],
        nextCursor: null,
      },
    }));
    const { container } = renderGallery();

    await screen.findByText("Sales chart");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  test("loads the next page only when asked", async () => {
    const pages = [
      { items: [artifact({ id: "a1", title: "First" })], nextCursor: "cursor-1" },
      { items: [artifact({ id: "a2", title: "Second" })], nextCursor: null },
    ];
    stubFetch((path) => ({ body: path.includes("cursor=") ? pages[1] : pages[0] }));
    renderGallery();

    expect(await screen.findByText("First")).toBeDefined();
    expect(screen.queryByText("Second")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Second")).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load more" })).toBeNull());
  });

  test("asks the server for the search term instead of filtering in the browser", async () => {
    const requested: string[] = [];
    stubFetch((path) => {
      requested.push(path);
      return { body: { items: [], nextCursor: null } };
    });
    renderGallery({ query: "latency" });

    await screen.findByText(/Nothing matches/);
    expect(requested[0]).toContain("q=latency");
  });
});

describe("live updates", () => {
  test("brings in an artifact somebody else uploaded, with no reload", async () => {
    let listed = [artifact({ id: "artifact-1", title: "First" })];
    stubFetch(() => ({ body: { items: listed, nextCursor: null } }));
    renderGallery();
    expect(await screen.findByText("First")).toBeDefined();

    listed = [artifact({ id: "artifact-2", title: "Second" }), ...listed];
    await announce({ type: "artifact.created", id: "artifact-2" });

    expect(await screen.findByText("Second")).toBeDefined();
    expect(screen.getByText("First")).toBeDefined();
  });

  test("keeps the cards on screen while it refreshes them", async () => {
    stubFetch(() => ({ body: { items: [artifact({ title: "First" })], nextCursor: null } }));
    renderGallery();
    expect(await screen.findByText("First")).toBeDefined();

    await announce({ type: "artifact.changed", id: "artifact-1" });

    // A reader watching the gallery should see no flicker back to a loading
    // message for a refresh they did not ask for.
    expect(screen.queryByText("Loading artifacts...")).toBeNull();
    expect(screen.getByText("First")).toBeDefined();
  });

  test("asks before rebuilding a gallery the reader has paged through", async () => {
    stubFetch((path) => ({
      body: path.includes("cursor")
        ? { items: [artifact({ id: "artifact-2", title: "Second" })], nextCursor: null }
        : { items: [artifact({ id: "artifact-1", title: "First" })], nextCursor: "c1" },
    }));
    renderGallery();
    await screen.findByText("First");
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("Second");

    await announce({ type: "artifact.created", id: "artifact-3" });

    expect(await screen.findByText("Someone has made a change.")).toBeDefined();
    // Both pages are still there. Nothing moved under the reader.
    expect(screen.getByText("First")).toBeDefined();
    expect(screen.getByText("Second")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.queryByText("Second")).toBeNull());
  });

  test("updates the comment count when a comment arrives", async () => {
    let listed = [
      artifact({ title: "First", seenVersion: 1, commentCount: 0, newCommentCount: 0 }),
    ];
    stubFetch(() => ({ body: { items: listed, nextCursor: null } }));
    renderGallery();
    await screen.findByText("First");
    expect(screen.queryByTitle(/comment/)).toBeNull();

    listed = [artifact({ title: "First", seenVersion: 1, commentCount: 1, newCommentCount: 1 })];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });

    expect(await screen.findByTitle("1 comment, 1 new")).toBeTruthy();
  });

  test("leaves the gallery alone for a comment on an artifact it does not list", async () => {
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      return { body: { items: [artifact({ title: "First" })], nextCursor: null } };
    });
    renderGallery();
    await screen.findByText("First");
    const before = calls;

    await announce({ type: "comment.changed", artifactId: "elsewhere" });

    expect(calls).toBe(before);
  });

  test("leaves the gallery alone for an entry, which no card shows", async () => {
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      return { body: { items: [artifact({ title: "First" })], nextCursor: null } };
    });
    renderGallery();
    await screen.findByText("First");
    const before = calls;

    await announce({ type: "entry.changed", artifactId: "artifact-1" });

    expect(calls).toBe(before);
  });

  test("marks what the reader never opened, or that has a version since their visit", async () => {
    stubFetch(() => ({
      body: {
        items: [
          artifact({ id: "artifact-1", title: "Never", seenVersion: null }),
          artifact({ id: "artifact-2", title: "Behind", seenVersion: 1, versionCount: 3 }),
          artifact({ id: "artifact-3", title: "Current", seenVersion: 2, versionCount: 2 }),
        ],
        nextCursor: null,
      },
    }));
    renderGallery();

    const card = async (title: string) => {
      const found = (await screen.findByText(title)).closest("li");
      if (!found) throw new Error("No card");
      return found;
    };
    const never = await card("Never");
    expect(within(never).getByText("not opened")).toBeDefined();
    expect(never.className).toContain("unread");
    const behind = await card("Behind");
    expect(within(behind).getByText("v3 since your visit")).toBeDefined();
    // The unread mark already names the version, so a second v3 mark would repeat it.
    expect(within(behind).queryByText("v3")).toBeNull();
    const current = await card("Current");
    expect(current.className).not.toContain("unread");
    expect(within(current).queryByText(/since your visit|not opened/)).toBeNull();
    expect(within(current).getByText("v2")).toBeDefined();
  });

  test("shows the live mark in place of the unread mark", async () => {
    let listed = [artifact({ id: "artifact-1", title: "First", seenVersion: 1 })];
    stubFetch(() => ({ body: { items: listed, nextCursor: null } }));
    renderGallery();
    await screen.findByText("First");

    listed = [artifact({ id: "artifact-2", title: "Second", seenVersion: null }), ...listed];
    await announce({ type: "artifact.created", id: "artifact-2" });

    const card = (await screen.findByText("Second")).closest("li");
    if (!card) throw new Error("No card");
    expect(within(card).getByText("new")).toBeDefined();
    expect(within(card).queryByText("not opened")).toBeNull();
    expect(card.className).not.toContain("unread");
  });

  test("counts every comment, and marks the count when some are new", async () => {
    stubFetch(() => ({
      body: {
        items: [
          artifact({ id: "artifact-1", title: "Quiet", commentCount: 7, newCommentCount: 0 }),
          artifact({ id: "artifact-2", title: "Busy", commentCount: 12, newCommentCount: 3 }),
          artifact({ id: "artifact-3", title: "Empty", commentCount: 0, newCommentCount: 0 }),
        ],
        nextCursor: null,
      },
    }));
    renderGallery();
    await screen.findByText("Empty");

    expect(screen.getByTitle("7 comments").className).toBe("card-comments");
    expect(screen.getByTitle("12 comments, 3 new").className).toBe("card-comments new");
    expect(screen.queryAllByTitle(/comment/)).toHaveLength(2);
  });

  test("marks an artifact that arrives while the reader watches, until they open it", async () => {
    let listed = [artifact({ id: "artifact-1", title: "First" })];
    stubFetch(() => ({ body: { items: listed, nextCursor: null } }));
    const opened: string[] = [];
    renderGallery({ onOpen: (id) => opened.push(id) });
    await screen.findByText("First");
    // What was there when the reader arrived is not news.
    expect(screen.queryByText("new")).toBeNull();

    listed = [artifact({ id: "artifact-2", title: "Second" }), ...listed];
    await announce({ type: "artifact.created", id: "artifact-2" });

    const card = (await screen.findByText("Second")).closest("li");
    if (!card) throw new Error("No card");
    expect(within(card).getByText("new")).toBeDefined();
    expect(card.className).toContain("changed");

    await userEvent.click(within(card).getByRole("link"));
    expect(opened).toEqual(["artifact-2"]);
    expect(within(card).queryByText("new")).toBeNull();
  });

  test("marks an artifact that gets a new version, and not one that only changed status", async () => {
    let listed = [
      artifact({ id: "artifact-1", title: "First" }),
      artifact({ id: "artifact-2", title: "Second" }),
    ];
    stubFetch(() => ({ body: { items: listed, nextCursor: null } }));
    renderGallery();
    await screen.findByText("First");

    listed = [
      artifact({ id: "artifact-1", title: "First", currentVersionId: "v2", versionCount: 2 }),
      artifact({ id: "artifact-2", title: "Second", status: "solved" }),
    ];
    await announce({ type: "artifact.changed", id: "artifact-1" });

    expect(await screen.findByText("new version")).toBeDefined();
    const second = screen.getByText("Second").closest("li");
    if (!second) throw new Error("No card");
    expect(within(second).queryByText(/^new/)).toBeNull();
  });

  test("keeps the marks when the reader leaves the gallery and comes back", async () => {
    let listed = [artifact({ id: "artifact-1", title: "First" })];
    stubFetch(() => ({ body: { items: listed, nextCursor: null } }));
    const first = renderGallery();
    await screen.findByText("First");
    listed = [artifact({ id: "artifact-1", title: "First", currentVersionId: "v2" })];
    await announce({ type: "artifact.changed", id: "artifact-1" });
    await screen.findByText("new version");

    first.unmount();
    renderGallery();

    expect(await screen.findByText("new version")).toBeDefined();
  });

  test("catches up after the stream comes back", async () => {
    let listed = [artifact({ id: "artifact-1", title: "First" })];
    stubFetch(() => ({ body: { items: listed, nextCursor: null } }));
    renderGallery();
    await screen.findByText("First");

    // Whatever happened while the connection was down was never announced.
    listed = [artifact({ id: "artifact-2", title: "Second" })];
    await announce({ type: "reconnected" });

    expect(await screen.findByText("Second")).toBeDefined();
  });
});

describe("dragging", () => {
  test("a card carries its artifact id, so the library can file it in a folder", async () => {
    stubFetch(() => ({ body: { items: [artifact({ id: "a1" })], nextCursor: null } }));
    renderGallery();

    const data = new Map<string, string>();
    fireEvent.dragStart(await screen.findByRole("link", { name: /Sales chart/ }), {
      dataTransfer: {
        setData: (type: string, value: string) => data.set(type, value),
        setDragImage: () => {},
      },
    });

    expect(data.get(ARTIFACT_DRAG_TYPE)).toBe("a1");
  });

  test("a review the reader can only answer is not dragged", async () => {
    stubFetch(() => ({
      body: { items: [artifact({ id: "a1", reviewOnly: true })], nextCursor: null },
    }));
    renderGallery();
    const card = await screen.findByRole("link", { name: /Sales chart/ });
    expect(card.getAttribute("draggable")).toBe("false");
  });
});

describe("selecting", () => {
  /** Serves the artifacts and records each organization change. */
  function stubSelection(
    items = ["Alpha", "Beta", "Gamma"].map((title) => artifact({ id: title.toLowerCase(), title })),
  ) {
    const changes: { id: string; body: Record<string, unknown> }[] = [];
    stubFetch((path, init) => {
      const status = path.match(/^\/api\/artifacts\/([^/]+)\/status$/);
      if (status?.[1] && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        changes.push({ id: status[1], body });
        const current = items.find((item) => item.id === status[1]);
        return { body: { artifact: { ...current, status: body.status } } };
      }
      const change = path.match(/^\/api\/artifacts\/([^/]+)\/organization$/);
      if (change?.[1] && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        changes.push({ id: change[1], body });
        const current = items.find((item) => item.id === change[1]);
        return {
          body: {
            artifact: {
              ...current,
              ...("tagIds" in body
                ? { tags: (body.tagIds as string[]).map((id) => ({ id, name: id })) }
                : {}),
              ...("folderId" in body ? { folder: { id: body.folderId, name: "Lampo" } } : {}),
            },
          },
        };
      }
      if (path.startsWith("/api/folders")) {
        return {
          body: { folders: [{ id: "lampo", name: "Lampo", parentId: null, artifactCount: 0 }] },
        };
      }
      if (path === "/api/tags") return { body: { tags: [{ id: "review", name: "review" }] } };
      return { body: { items, nextCursor: null } };
    });
    return changes;
  }

  function card(title: string): HTMLElement {
    return screen.getByRole("link", { name: new RegExp(`^${title}`) });
  }

  /** Holds a card down long enough to select it, then lets go. */
  async function longPress(title: string) {
    const link = card(title);
    fireEvent.pointerDown(link, { button: 0, clientX: 10, clientY: 10 });
    await act(() => new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 50)));
    fireEvent.pointerUp(link);
    fireEvent.click(link);
  }

  /** Waits for the copy of the card used as the drag image to be removed. */
  async function dropDragImage() {
    await act(() => new Promise((resolve) => setTimeout(resolve)));
  }

  function dragData() {
    const data = new Map<string, string>();
    const images: HTMLElement[] = [];
    return {
      data,
      images,
      dataTransfer: {
        dropEffect: "none",
        setData: (type: string, value: string) => data.set(type, value),
        setDragImage: (image: HTMLElement) => images.push(image),
      },
    };
  }

  test("a long press selects a card without opening it, and later clicks add or remove cards", async () => {
    stubSelection();
    const opened: string[] = [];
    renderGallery({ onOpen: (id) => opened.push(id) });
    await screen.findByText("Alpha");

    await longPress("Alpha");
    expect(opened).toEqual([]);
    expect(screen.getByText("1 selected")).toBeDefined();
    expect(card("Alpha").textContent).toContain("selected");

    await userEvent.click(card("Gamma"));
    expect(screen.getByText("2 selected")).toBeDefined();

    await userEvent.click(card("Alpha"));
    expect(screen.getByText("1 selected")).toBeDefined();

    // With the last card removed, a click opens an artifact again.
    await userEvent.click(card("Gamma"));
    expect(screen.queryByRole("toolbar", { name: "Selected artifacts" })).toBeNull();
    await userEvent.click(card("Beta"));
    expect(opened).toEqual(["beta"]);
  });

  test("a press that moves, as a scroll does, selects nothing", async () => {
    stubSelection();
    renderGallery();
    await screen.findByText("Alpha");

    const link = card("Alpha");
    fireEvent.pointerDown(link, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(link, { clientX: 10, clientY: 40 });
    await act(() => new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 50)));

    expect(screen.queryByRole("toolbar", { name: "Selected artifacts" })).toBeNull();
  });

  test("deletes the selected artifacts as one delete, after asking, and offers to undo it", async () => {
    const items = ["Alpha", "Beta", "Gamma"].map((title) =>
      artifact({ id: title.toLowerCase(), title }),
    );
    const sent: { path: string; body: unknown }[] = [];
    stubFetch((path, init) => {
      if (init?.method === "POST") {
        sent.push({ path, body: JSON.parse(String(init.body)) });
        return { body: {} };
      }
      return { body: { items, nextCursor: null } };
    });
    const undos: Undo[] = [];
    renderGallery({ onDeleted: (undo) => undos.push(undo) });
    await screen.findByText("Alpha");
    await longPress("Alpha");
    await userEvent.click(card("Gamma"));

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog", { name: "Delete 2 artifacts" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete 2 artifacts" }));

    await waitFor(() => expect(screen.queryByText("Alpha")).toBeNull());
    expect(screen.queryByText("Gamma")).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Selected artifacts" })).toBeNull();
    expect(undos.map((undo) => undo.message)).toEqual(["2 artifacts moved to the trash."]);
    await undos[0]?.undo();
    expect(sent).toEqual([
      { path: "/api/trash/artifacts", body: { ids: ["alpha", "gamma"] } },
      { path: "/api/trash/artifacts/restore", body: { ids: ["alpha", "gamma"] } },
    ]);
  });

  test("Escape and the clear button end the selection", async () => {
    stubSelection();
    renderGallery();
    await screen.findByText("Alpha");

    await longPress("Alpha");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("1 selected")).toBeNull();

    await longPress("Beta");
    await userEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByText("1 selected")).toBeNull();
  });

  test("dragging a selected card carries every selected artifact and says how many others come along", async () => {
    stubSelection();
    renderGallery();
    await screen.findByText("Alpha");
    await longPress("Alpha");
    await userEvent.click(card("Gamma"));

    const drag = dragData();
    fireEvent.dragStart(card("Gamma"), { dataTransfer: drag.dataTransfer });

    // The card under the pointer comes first.
    expect(drag.data.get(ARTIFACT_DRAG_TYPE)).toBe("gamma,alpha");
    expect(drag.images[0]?.textContent).toContain("+ 1 other");
    await dropDragImage();
    expect(drag.images[0]?.isConnected).toBe(false);
  });

  test("dragging a card outside the selection carries only that card", async () => {
    stubSelection();
    renderGallery();
    await screen.findByText("Alpha");
    await longPress("Alpha");

    const drag = dragData();
    fireEvent.dragStart(card("Beta"), { dataTransfer: drag.dataTransfer });

    expect(drag.data.get(ARTIFACT_DRAG_TYPE)).toBe("beta");
    expect(drag.images).toEqual([]);
  });

  test("a dropped selection ends the selection, and a cancelled drag keeps it", async () => {
    stubSelection();
    renderGallery();
    await screen.findByText("Alpha");
    await longPress("Alpha");
    await userEvent.click(card("Beta"));

    fireEvent.dragStart(card("Alpha"), { dataTransfer: dragData().dataTransfer });
    await dropDragImage();
    fireEvent.dragEnd(card("Alpha"), { dataTransfer: { dropEffect: "none" } });
    expect(screen.getByText("2 selected")).toBeDefined();

    fireEvent.dragStart(card("Alpha"), { dataTransfer: dragData().dataTransfer });
    await dropDragImage();
    fireEvent.dragEnd(card("Alpha"), { dataTransfer: { dropEffect: "move" } });
    expect(screen.queryByText("2 selected")).toBeNull();
  });

  test("moves every selected artifact to the chosen folder, then ends the selection", async () => {
    const changes = stubSelection();
    renderGallery();
    await screen.findByText("Alpha");
    await longPress("Alpha");
    await userEvent.click(card("Gamma"));

    await userEvent.click(screen.getByRole("button", { name: "Move to folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Move to folder" });
    await userEvent.click(await within(dialog).findByRole("button", { name: "Lampo" }));

    await waitFor(() => expect(screen.queryByText("2 selected")).toBeNull());
    expect(changes.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "alpha", body: { folderId: "lampo" } },
      { id: "gamma", body: { folderId: "lampo" } },
    ]);
  });

  test("a tag on some of the selection is marked mixed, and choosing it adds it to the rest", async () => {
    const changes = stubSelection([
      artifact({ id: "alpha", title: "Alpha", tags: [{ id: "review", name: "review" }] }),
      artifact({ id: "beta", title: "Beta" }),
    ]);
    renderGallery();
    await screen.findByText("Alpha");
    await longPress("Alpha");
    await userEvent.click(card("Beta"));

    await userEvent.click(screen.getByRole("button", { name: "Tags" }));
    const dialog = await screen.findByRole("dialog", { name: "Tags" });
    const review = await within(dialog).findByRole("button", { name: "review" });
    expect(review.getAttribute("aria-pressed")).toBe("mixed");

    await userEvent.click(review);
    await waitFor(() => expect(review.getAttribute("aria-pressed")).toBe("true"));
    expect(changes).toEqual([{ id: "beta", body: { tagIds: ["review"] } }]);

    // Once every selected artifact has the tag, choosing it takes it off all of them.
    await userEvent.click(review);
    await waitFor(() => expect(review.getAttribute("aria-pressed")).toBe("false"));
    expect(changes.slice(1).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "alpha", body: { tagIds: [] } },
      { id: "beta", body: { tagIds: [] } },
    ]);
  });

  test("select all takes in every loaded card, and select none ends the selection", async () => {
    stubSelection();
    renderGallery();
    await screen.findByText("Alpha");
    await longPress("Alpha");

    await userEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByText("3 selected")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Select none" }));
    expect(screen.queryByRole("toolbar", { name: "Selected artifacts" })).toBeNull();
  });

  test("marks the open artifacts in the selection solved, and keeps the selection so it can be undone", async () => {
    const changes = stubSelection([
      artifact({ id: "alpha", title: "Alpha", status: "solved" }),
      artifact({ id: "beta", title: "Beta" }),
    ]);
    renderGallery();
    await screen.findByText("Alpha");
    await longPress("Alpha");
    await userEvent.click(card("Beta"));

    await userEvent.click(screen.getByRole("button", { name: "Mark solved" }));
    // Alpha is already solved, so only Beta changes.
    await screen.findByRole("button", { name: "Reopen" });
    expect(changes).toEqual([{ id: "beta", body: { status: "solved" } }]);
    expect(screen.getByText("2 selected")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await screen.findByRole("button", { name: "Mark solved" });
    expect(changes.slice(1).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "alpha", body: { status: "open" } },
      { id: "beta", body: { status: "open" } },
    ]);
  });

  test("says so when a status change fails, and leaves the cards as they were", async () => {
    stubFetch((_path, init) => {
      if (init?.method === "PATCH") {
        return {
          status: 404,
          body: { error: { code: "NOT_FOUND", message: "Artifact not found." } },
        };
      }
      return { body: { items: [artifact({ id: "alpha", title: "Alpha" })], nextCursor: null } };
    });
    renderGallery();
    await screen.findByText("Alpha");
    await longPress("Alpha");

    await userEvent.click(screen.getByRole("button", { name: "Mark solved" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Artifact not found.");
    expect(screen.getByRole("button", { name: "Mark solved" })).toBeDefined();
  });
});

describe("watching a folder", () => {
  const FOLDERS = [
    { id: "research", name: "Research", parentId: null, artifactCount: 2 },
    { id: "pricing", name: "Pricing", parentId: "research", artifactCount: 3 },
    { id: "q3", name: "Q3", parentId: "pricing", artifactCount: 2 },
    { id: "design", name: "Design", parentId: null, artifactCount: 4 },
  ];

  test("names the open folder with its parents and watches it with everything below it", async () => {
    const sent: [string, unknown][] = [];
    stubFetch((path, init) => {
      if (path.startsWith("/api/folders"))
        return { body: { folders: FOLDERS, rootArtifactCount: 0 } };
      if (path.startsWith("/api/activity/subscriptions/")) {
        const level = init?.method === "PUT" ? JSON.parse(String(init.body)).level : null;
        if (level) sent.push([path, { level }]);
        return { body: { subscription: { level, reason: null, inherited: null } } };
      }
      return { body: { items: [], nextCursor: null } };
    });
    renderGallery({ folderId: "pricing" });

    const heading = await screen.findByRole("heading", { name: /Pricing/ });
    expect(heading.textContent).toBe("Research › Pricing");
    await userEvent.click(screen.getByRole("button", { name: "Watch folder" }));
    const dialog = screen.getByRole("dialog", { name: "Watch folder" });
    // Pricing and Q3, and not its parent or Design.
    expect(
      within(dialog).getByText(
        "Covers 5 artifacts in Pricing and its 1 subfolder, and anything added later.",
      ),
    ).toBeDefined();

    await userEvent.click(within(dialog).getByRole("button", { name: /^All activity/ }));

    expect(sent).toEqual([["/api/activity/subscriptions/folders/pricing", { level: "all" }]]);
    expect(await screen.findByRole("button", { name: "Watching" })).toBeDefined();
  });

  test("renames the open folder from the pencil in its header, in the same dialog as the sidebar", async () => {
    let folders = FOLDERS;
    const renames: [string, unknown][] = [];
    stubFetch((path, init) => {
      if (path === "/api/folders/pricing" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        renames.push([path, body]);
        folders = folders.map((folder) =>
          folder.id === "pricing" ? { ...folder, ...body } : folder,
        );
        return { body: { folder: folders.find((folder) => folder.id === "pricing") } };
      }
      if (path.startsWith("/api/folders")) return { body: { folders, rootArtifactCount: 0 } };
      if (path.startsWith("/api/activity/subscriptions/")) {
        return { body: { subscription: { level: null, reason: null, inherited: null } } };
      }
      return { body: { items: [], nextCursor: null } };
    });
    renderGallery({ folderId: "pricing" });

    await userEvent.click(await screen.findByRole("button", { name: "Rename folder" }));
    const dialog = screen.getByRole("dialog", { name: "Rename folder" });
    expect(
      within(dialog).getByText(
        "No other folder in Research can have the same name, in any letter case.",
      ),
    ).toBeDefined();
    const input = within(dialog).getByLabelText("Folder name");
    await userEvent.clear(input);
    await userEvent.type(input, "Pricing 2027{Enter}");

    expect(renames).toEqual([["/api/folders/pricing", { name: "Pricing 2027" }]]);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /Pricing/ }).textContent).toBe(
        "Research › Pricing 2027",
      ),
    );
  });

  test("creates a folder inside the open folder from its header", async () => {
    let folders = FOLDERS;
    const created: unknown[] = [];
    stubFetch((path, init) => {
      if (path === "/api/folders" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        created.push(body);
        const folder = { id: "q4", ...body, artifactCount: 0 };
        folders = [...folders, folder];
        return { body: { folder } };
      }
      if (path.startsWith("/api/folders")) return { body: { folders, rootArtifactCount: 0 } };
      if (path.startsWith("/api/activity/subscriptions/")) {
        return { body: { subscription: { level: null, reason: null, inherited: null } } };
      }
      return { body: { items: [], nextCursor: null } };
    });
    renderGallery({ folderId: "pricing" });

    await userEvent.click(await screen.findByRole("button", { name: "New folder" }));
    const dialog = screen.getByRole("dialog", { name: "New folder in Pricing" });
    await userEvent.type(within(dialog).getByLabelText("Folder name"), "Q4{Enter}");

    expect(created).toEqual([{ name: "Q4", parentId: "pricing" }]);
    expect(await screen.findByRole("link", { name: /Q4/ })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "New folder in Pricing" })).toBeNull();
  });

  test("deletes the open folder from its header after asking, then opens its parent and offers undo", async () => {
    const requests: string[] = [];
    const counted: string[] = [];
    const filters: Partial<GalleryFilters>[] = [];
    const undos: Undo[] = [];
    stubFetch((path, init) => {
      if (init?.method === "DELETE" || init?.method === "POST") {
        requests.push(`${init.method} ${path}`);
        return { body: {} };
      }
      if (path.endsWith("/deletion")) counted.push(path);
      if (path === "/api/folders/pricing/deletion") {
        return { body: { folderCount: 1, artifactCount: 5, othersArtifactCount: 0 } };
      }
      if (path.startsWith("/api/folders")) {
        return { body: { folders: FOLDERS, rootArtifactCount: 0 } };
      }
      if (path.startsWith("/api/activity/subscriptions/")) {
        return { body: { subscription: { level: null, reason: null, inherited: null } } };
      }
      return { body: { items: [], nextCursor: null } };
    });
    const { rerender } = renderGallery({
      folderId: "pricing",
      onFilter: (next) => filters.push(next),
      onDeleted: (undo) => undos.push(undo),
    });

    await userEvent.click(await screen.findByRole("button", { name: "Delete folder" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Pricing" });
    await within(dialog).findByText("1 subfolder");
    expect(requests).toEqual([]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Delete folder" }));

    expect(requests).toEqual(["DELETE /api/folders/pricing"]);
    expect(filters).toEqual([{ folderId: "research" }]);
    // The header stays mounted for the parent, so the delete dialog must not reopen for it.
    rerender(
      <Gallery
        filters={{
          query: "",
          status: null,
          archived: false,
          sort: "updated-desc",
          folderId: "research",
          tagIds: [],
        }}
        onFilter={() => {}}
        onOpen={() => {}}
        onUpload={() => {}}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Research" })).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(counted).toEqual(["/api/folders/pricing/deletion"]);
    expect(undos.map((undo) => undo.message)).toEqual([
      "Pricing and 5 artifacts moved to the trash.",
    ]);
    await undos[0]?.undo();
    expect(requests).toEqual([
      "DELETE /api/folders/pricing",
      "POST /api/trash/folders/pricing/restore",
    ]);
  });

  describe("folder actions menu, which replaces the parent path and the buttons on a phone", () => {
    function stubFolders() {
      stubFetch((path) => {
        if (path.startsWith("/api/folders")) {
          return { body: { folders: FOLDERS, rootArtifactCount: 0 } };
        }
        if (path.startsWith("/api/activity/subscriptions/")) {
          return { body: { subscription: { level: "all", reason: null, inherited: null } } };
        }
        return { body: { items: [], nextCursor: null } };
      });
    }

    async function openMenu() {
      await userEvent.click(await screen.findByRole("button", { name: "Folder actions" }));
      return screen.getByRole("dialog", { name: "Folder actions" });
    }

    test("opens the parent folder, since the parent path is hidden on a phone", async () => {
      stubFolders();
      const filters: Partial<GalleryFilters>[] = [];
      renderGallery({ folderId: "pricing", onFilter: (next) => filters.push(next) });

      const menu = await openMenu();
      expect(
        within(menu)
          .getAllByRole("button")
          .map((row) => row.textContent),
      ).toEqual(["Open parent folder", "Rename folder", "New folder", "Watching", "Delete folder"]);
      await userEvent.click(within(menu).getByRole("button", { name: "Open parent folder" }));

      expect(filters).toEqual([{ folderId: "research" }]);
      expect(screen.queryByRole("dialog", { name: "Folder actions" })).toBeNull();
    });

    test("has no parent row for a top-level folder", async () => {
      stubFolders();
      renderGallery({ folderId: "research" });

      const menu = await openMenu();
      expect(within(menu).queryByRole("button", { name: "Open parent folder" })).toBeNull();
      expect(within(menu).getByRole("button", { name: "Rename folder" })).toBeDefined();
    });

    test("opens the same dialogs and watch levels as the buttons, and gives focus back to the menu button", async () => {
      stubFolders();
      renderGallery({ folderId: "pricing" });

      await userEvent.click(
        within(await openMenu()).getByRole("button", { name: "Delete folder" }),
      );
      const dialog = screen.getByRole("dialog", { name: "Delete Pricing" });
      expect(screen.queryByRole("dialog", { name: "Folder actions" })).toBeNull();
      await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Folder actions" }));

      await userEvent.click(within(await openMenu()).getByRole("button", { name: "Watching" }));
      expect(screen.getByRole("dialog", { name: "Watch folder" })).toBeDefined();
    });
  });

  test("shows no folder control for all artifacts or the root", async () => {
    stubFetch(() => ({ body: { items: [], nextCursor: null } }));
    const { rerender } = renderGallery();
    await screen.findByText("No artifacts yet.");
    expect(screen.queryByRole("button", { name: "Watch folder" })).toBeNull();

    rerender(
      <Gallery
        filters={{
          query: "",
          status: null,
          archived: false,
          sort: "updated-desc",
          folderId: "root",
          tagIds: [],
        }}
        onFilter={() => {}}
        onOpen={() => {}}
        onUpload={() => {}}
      />,
    );
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Watch folder" })).toBeNull();
  });
});

describe("subfolders", () => {
  const FOLDERS = [
    { id: "research", name: "Research", parentId: null, artifactCount: 0 },
    { id: "pricing", name: "Pricing", parentId: "research", artifactCount: 3 },
    { id: "q3", name: "Q3", parentId: "pricing", artifactCount: 2 },
    { id: "archive", name: "archive", parentId: "research", artifactCount: 0 },
    { id: "benchmarks", name: "Benchmarks", parentId: "research", artifactCount: 1 },
    { id: "design", name: "Design", parentId: null, artifactCount: 4 },
  ];

  function stubFolders(items: unknown[] = [], refusals: Record<string, string> = {}) {
    const moves: { path: string; body: unknown }[] = [];
    stubFetch((path, init) => {
      if (init?.method === "PATCH") {
        moves.push({ path, body: JSON.parse(String(init.body)) });
        const refusal = refusals[path];
        if (refusal)
          return { status: 403, body: { error: { code: "FORBIDDEN", message: refusal } } };
        return { body: { artifact: artifact() } };
      }
      if (path.startsWith("/api/folders"))
        return { body: { folders: FOLDERS, rootArtifactCount: 0 } };
      if (path.startsWith("/api/activity/subscriptions/")) {
        return { body: { subscription: { level: null, reason: null, inherited: null } } };
      }
      return { body: { items, nextCursor: null } };
    });
    return moves;
  }

  function carrying(ids: string) {
    return {
      types: [ARTIFACT_DRAG_TYPE],
      dropEffect: "none",
      getData: (type: string) => (type === ARTIFACT_DRAG_TYPE ? ids : ""),
    };
  }

  const galleryAt = (filters: Partial<GalleryFilters>) => (
    <Gallery
      filters={{
        query: "",
        status: null,
        archived: false,
        sort: "updated-desc",
        folderId: "research",
        tagIds: [],
        ...filters,
      }}
      onFilter={() => {}}
      onOpen={() => {}}
      onUpload={() => {}}
    />
  );

  /** Research holds Pricing, with `pricing` listed (1 open and 2 solved) and 3 more archived. */
  function stubCountedFolders(asked: string[] = [], pricing = { open: 1, solved: 2 }) {
    stubFetch((path) => {
      if (path.startsWith("/api/folders")) {
        asked.push(path);
        return {
          body: {
            folders: [
              {
                id: "research",
                name: "Research",
                parentId: null,
                artifactCount: 4,
                listedByStatus: { open: 3, solved: 1 },
              },
              ...[
                ["pricing", "Pricing", 6, { ...pricing }],
                ["q3", "Q3", 0, { open: 0, solved: 0 }],
                ["benchmarks", "Benchmarks", 0, { open: 0, solved: 0 }],
              ].map(([id, name, artifactCount, listedByStatus]) => ({
                id,
                name,
                parentId: "research",
                artifactCount,
                listedByStatus,
              })),
              { id: "inner", name: "Inner", parentId: "q3", artifactCount: 0 },
            ],
            rootArtifactCount: 2,
            rootListedByStatus: { open: 2, solved: 0 },
          },
        };
      }
      if (path.startsWith("/api/activity/subscriptions/")) {
        return { body: { subscription: { level: null, reason: null, inherited: null } } };
      }
      return { body: { items: [artifact()], nextCursor: null } };
    });
  }

  test("counts on each tile what the folder lists, naming the selected status", async () => {
    const asked: string[] = [];
    stubCountedFolders(asked);
    const { rerender } = render(galleryAt({}));

    const section = await screen.findByRole("region", { name: "Folders" });
    const tiles = () =>
      within(section)
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(tiles()).toEqual(["BenchmarksEmpty", "Pricing3 artifacts", "Q31 subfolder"]);

    rerender(galleryAt({ status: "open" }));
    expect(tiles()).toEqual(["BenchmarksEmpty", "Pricing1 open artifact", "Q31 subfolder"]);
    rerender(galleryAt({ status: "solved" }));
    expect(tiles()).toEqual(["BenchmarksEmpty", "Pricing2 solved artifacts", "Q31 subfolder"]);

    // The counts cover every status, so a status click asks the server nothing new.
    expect(asked).toEqual(["/api/folders?archived=false"]);
    rerender(galleryAt({ status: "solved", archived: true }));
    await waitFor(() => expect(asked.at(-1)).toBe("/api/folders?archived=true"));
  });

  test("counts on each status chip what it would list in the folder or at Home", async () => {
    stubCountedFolders();
    const chips = () =>
      within(screen.getByRole("group", { name: "Filter by status" }))
        .getAllByRole("button")
        .map((chip) => chip.textContent);

    const { rerender } = render(galleryAt({ folderId: "pricing" }));
    await waitFor(() => expect(chips()).toEqual(["All 3", "Open 1", "Solved 2"]));

    rerender(galleryAt({ folderId: ROOT_FOLDER_ID }));
    await waitFor(() => expect(chips()).toEqual(["All 2", "Open 2", "Solved 0"]));

    // The counts know nothing of a search or a tag, so they would not match the list.
    rerender(galleryAt({ folderId: "pricing", query: "chart" }));
    expect(chips()).toEqual(["All", "Open", "Solved"]);
    rerender(galleryAt({ folderId: "pricing", tagIds: ["launch"] }));
    expect(chips()).toEqual(["All", "Open", "Solved"]);
    rerender(galleryAt({ folderId: null }));
    expect(chips()).toEqual(["All", "Open", "Solved"]);
  });

  test("updates the status chip counts when an artifact in the folder is solved", async () => {
    const pricing = { open: 1, solved: 2 };
    stubCountedFolders([], pricing);
    render(galleryAt({ folderId: "pricing" }));
    const solvedChip = () => screen.getByRole("button", { name: /^Solved/ }).textContent;
    await waitFor(() => expect(solvedChip()).toBe("Solved 2"));

    pricing.open = 0;
    pricing.solved = 3;
    await announce({ type: "artifact.changed", id: "artifact-1" });

    await waitFor(() => expect(solvedChip()).toBe("Solved 3"));
  });

  test("keeps the counts of the newest filters when an older answer arrives last", async () => {
    let answerArchived: (() => void) | null = null;
    stubFetchWith(async (path) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (path.startsWith("/api/folders")) {
        const withArchived = path.includes("archived=true");
        const body = {
          folders: [
            { id: "research", name: "Research", parentId: null, artifactCount: 0 },
            {
              id: "pricing",
              name: "Pricing",
              parentId: "research",
              artifactCount: 7,
              listedByStatus: withArchived ? { open: 5, solved: 2 } : { open: 2, solved: 0 },
            },
          ],
          rootArtifactCount: 0,
        };
        if (withArchived) await new Promise<void>((resolve) => (answerArchived = resolve));
        return json(body);
      }
      if (path.startsWith("/api/activity/subscriptions/")) {
        return json({ subscription: { level: null, reason: null, inherited: null } });
      }
      return json({ items: [artifact()], nextCursor: null });
    });
    const { rerender } = render(galleryAt({ archived: true }));
    rerender(galleryAt({ archived: false }));
    const pricing = await screen.findByRole("link", { name: /^Pricing/ });
    expect(pricing.textContent).toBe("Pricing2 artifacts");

    await waitFor(() => expect(answerArchived).not.toBeNull());
    await act(async () => answerArchived?.());
    expect(screen.getByRole("link", { name: /^Pricing/ }).textContent).toBe("Pricing2 artifacts");
  });

  test("lists the top-level folders on Home, and no folders under All artifacts", async () => {
    stubFolders([artifact()]);
    const { unmount } = renderGallery({ folderId: ROOT_FOLDER_ID });

    const section = await screen.findByRole("region", { name: "Folders" });
    expect(
      within(section)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Design4 artifacts", "Research3 subfolders"]);
    unmount();

    renderGallery({ folderId: null });
    await screen.findByText("Sales chart");
    expect(screen.queryByRole("region", { name: "Folders" })).toBeNull();
  });

  test("files the cards dropped on a tile in that folder, highlighted while they are held there", async () => {
    const moves = stubFolders([
      artifact({ id: "a1", title: "Sales chart" }),
      artifact({ id: "a2", title: "Churn" }),
    ]);
    renderGallery({ folderId: "research" });
    const pricing = await screen.findByRole("link", { name: /^Pricing/ });
    await screen.findByText("Churn");

    const over = createEvent.dragOver(pricing, { dataTransfer: carrying("a1,a2") });
    fireEvent(pricing, over);
    expect(pricing.className).toContain("drop-target");
    // Without "move" the dragged card keeps the selection after the drop.
    expect((over as DragEvent).dataTransfer?.dropEffect).toBe("move");
    fireEvent.drop(pricing, { dataTransfer: carrying("a1,a2") });

    expect(pricing.className).not.toContain("drop-target");
    await waitFor(() =>
      expect(moves).toEqual([
        { path: "/api/artifacts/a1/organization", body: { folderId: "pricing" } },
        { path: "/api/artifacts/a2/organization", body: { folderId: "pricing" } },
      ]),
    );
    await waitFor(() => expect(screen.queryByText("Churn")).toBeNull());
  });

  test("says why a drop on a tile was refused, and keeps that card", async () => {
    stubFolders([artifact({ id: "a1", title: "Sales chart" })], {
      "/api/artifacts/a1/organization": "A guest can only file artifacts in a team's folder.",
    });
    renderGallery({ folderId: "research" });
    const pricing = await screen.findByRole("link", { name: /^Pricing/ });
    await screen.findByText("Sales chart");

    fireEvent.dragOver(pricing, { dataTransfer: carrying("a1") });
    fireEvent.drop(pricing, { dataTransfer: carrying("a1") });

    expect((await screen.findByRole("alert")).textContent).toBe(
      "A guest can only file artifacts in a team's folder.",
    );
    expect(screen.getByText("Sales chart")).toBeDefined();
  });

  test("lists the open folder's own subfolders in alphabetical order, whatever their letter case, with what each holds", async () => {
    stubFolders([artifact()]);
    renderGallery({ folderId: "research", sort: "updated-desc" });

    const section = await screen.findByRole("region", { name: "Folders" });
    const links = within(section).getAllByRole("link");
    // Q3 is inside Pricing, and Design is a sibling of Research: neither belongs here.
    expect(links.map((link) => link.textContent)).toEqual([
      "archiveEmpty",
      "Benchmarks1 artifact",
      "Pricing3 artifacts, 1 subfolder",
    ]);
  });

  test("opens a subfolder in place, and keeps a link for a new tab", async () => {
    stubFolders([artifact()]);
    const filtered: Partial<GalleryFilters>[] = [];
    renderGallery({
      folderId: "research",
      status: "solved",
      onFilter: (filters) => filtered.push(filters),
    });

    const pricing = await screen.findByRole("link", { name: /^Pricing/ });
    expect(pricing.getAttribute("href")).toBe("/?status=solved&folder=pricing");
    await userEvent.click(pricing);
    expect(filtered).toEqual([{ folderId: "pricing" }]);
  });

  test("links each parent in the header, so the reader can go back up", async () => {
    stubFolders([artifact()]);
    const filtered: Partial<GalleryFilters>[] = [];
    renderGallery({ folderId: "q3", onFilter: (filters) => filtered.push(filters) });

    const heading = await screen.findByRole("heading", { name: /Q3/ });
    expect(heading.textContent).toBe("Research › Pricing › Q3");
    await userEvent.click(within(heading).getByRole("link", { name: "Research" }));
    expect(filtered).toEqual([{ folderId: "research" }]);
  });

  test("says a folder holds only subfolders, instead of saying nothing matches", async () => {
    stubFolders();
    renderGallery({ folderId: "research" });

    expect(await screen.findByText("This folder holds only subfolders.")).toBeDefined();
    expect(screen.queryByText("No artifacts match the selected folder and tags.")).toBeNull();
  });

  test("keeps the usual message when the folder's own artifacts are only filtered out", async () => {
    stubFolders();
    renderGallery({ folderId: "pricing", status: "solved" });

    expect(
      await screen.findByText("No artifacts match the selected folder and tags."),
    ).toBeDefined();
  });

  test("hides the subfolders during a search or with a tag, since their counts ignore both", async () => {
    stubFolders([artifact()]);
    const { unmount } = renderGallery({ folderId: "research", query: "latency" });
    await screen.findByRole("heading", { name: /Research/ });
    await screen.findByText("Sales chart");
    expect(screen.queryByRole("region", { name: "Folders" })).toBeNull();
    unmount();

    renderGallery({ folderId: "research", tagIds: ["tag-1"] });
    await screen.findByRole("heading", { name: /Research/ });
    expect(screen.queryByRole("region", { name: "Folders" })).toBeNull();
  });
});
