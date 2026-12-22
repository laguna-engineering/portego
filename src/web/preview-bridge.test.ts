import { describe, expect, test } from "bun:test";
import {
  pathInApplication,
  readBridgeMessage,
  readerIsActing,
  toPageEntry,
} from "./preview-bridge.ts";

function selectionMessage(overrides: Record<string, unknown> = {}) {
  return {
    portego: 1,
    type: "selection",
    anchor: { quote: "a line", prefix: "before", suffix: "after" },
    ...overrides,
  };
}

describe("readBridgeMessage", () => {
  test("accepts a well-formed rect alongside the anchor", () => {
    const rect = { top: 1, left: 2, right: 3, bottom: 4 };

    expect(readBridgeMessage(selectionMessage({ rect }))).toEqual({
      type: "selection",
      anchor: { quote: "a line", prefix: "before", suffix: "after" },
      rect,
    });
  });

  test("drops a rect with a non-numeric side, rather than trusting a partial box", () => {
    const message = selectionMessage({ rect: { top: 1, left: 2, right: "3", bottom: 4 } });

    expect(readBridgeMessage(message)).toEqual({
      type: "selection",
      anchor: { quote: "a line", prefix: "before", suffix: "after" },
      rect: null,
    });
  });

  test("drops a rect with a NaN side", () => {
    const message = selectionMessage({ rect: { top: 1, left: 2, right: 3, bottom: Number.NaN } });

    expect(readBridgeMessage(message)).toEqual({
      type: "selection",
      anchor: { quote: "a line", prefix: "before", suffix: "after" },
      rect: null,
    });
  });

  test("cuts a quote and its context to the limits the preview is allowed to send", () => {
    const message = selectionMessage({
      anchor: { quote: "q".repeat(600), prefix: "p".repeat(200), suffix: "s".repeat(200) },
    });

    const read = readBridgeMessage(message);
    expect(read?.type).toBe("selection");
    expect(read?.type === "selection" && read.anchor?.quote).toHaveLength(500);
    expect(read?.type === "selection" && read.anchor?.prefix).toHaveLength(100);
    expect(read?.type === "selection" && read.anchor?.suffix).toHaveLength(100);
  });

  test("accepts a find count, and refuses one that could not be a count", () => {
    expect(readBridgeMessage({ portego: 1, type: "found", count: 3, index: 2 })).toEqual({
      type: "found",
      count: 3,
      index: 2,
      more: false,
    });
    expect(
      readBridgeMessage({ portego: 1, type: "found", count: 1000, index: 0, more: true }),
    ).toMatchObject({ more: true });
    expect(readBridgeMessage({ portego: 1, type: "found", count: 0, index: 0 })).not.toBeNull();
    for (const [count, index] of [
      [3, 3],
      [-1, 0],
      [1.5, 0],
      ["3", 0],
      [1e9, 0],
    ]) {
      expect(readBridgeMessage({ portego: 1, type: "found", count, index })).toBeNull();
    }
  });

  test("treats a message without the portego marker as coming from an untrusted frame", () => {
    const { portego: _portego, ...rest } = selectionMessage();
    expect(readBridgeMessage(rest)).toBeNull();
  });

  test("accepts a link to another site", () => {
    expect(
      readBridgeMessage({ portego: 1, type: "open", url: "https://example.com/a?b=c#d" }),
    ).toEqual({
      type: "open",
      url: "https://example.com/a?b=c#d",
      newTab: false,
    });
  });

  test("asks for a new tab only when the frame says so plainly", () => {
    const open = (newTab: unknown) =>
      readBridgeMessage({ portego: 1, type: "open", url: "https://example.com/", newTab });
    expect(open(true)).toMatchObject({ newTab: true });
    for (const newTab of [undefined, "true", 1, false]) {
      expect(open(newTab)).toMatchObject({ newTab: false });
    }
  });

  test("refuses a link that would run script or render data in the new tab", () => {
    // Opened from the application's page, these would run with its origin or
    // show content the reader could take for the application's own.
    for (const url of ["javascript:alert(1)", "data:text/html,<p>hi</p>", "blob:https://x/1"]) {
      expect(readBridgeMessage({ portego: 1, type: "open", url })).toBeNull();
    }
  });

  test("refuses a relative link, which would resolve against the application", () => {
    expect(readBridgeMessage({ portego: 1, type: "open", url: "/api/artifacts" })).toBeNull();
  });

  test("refuses an over-long link rather than cutting it to somewhere else", () => {
    const url = `https://example.com/${"a".repeat(2048)}`;
    expect(readBridgeMessage({ portego: 1, type: "open", url })).toBeNull();
  });

  test("accepts the frame's fragment, and an empty one when the frame drops it", () => {
    expect(readBridgeMessage({ portego: 1, type: "hash", hash: "#item-42" })).toEqual({
      type: "hash",
      hash: "#item-42",
    });
    expect(readBridgeMessage({ portego: 1, type: "hash", hash: "" })).toEqual({
      type: "hash",
      hash: "",
    });
  });

  test("refuses a fragment that would change more of the address than the fragment", () => {
    // Put on the page's address, these would change its path or query.
    for (const hash of ["/api/artifacts", "?version=v1", 42]) {
      expect(readBridgeMessage({ portego: 1, type: "hash", hash })).toBeNull();
    }
  });

  test("refuses an over-long fragment rather than cutting it to another part", () => {
    const hash = `#${"a".repeat(256)}`;
    expect(readBridgeMessage({ portego: 1, type: "hash", hash })).toBeNull();
  });

  test("accepts where the comments are, in fractions of the document's height", () => {
    const layout = {
      type: "layout" as const,
      marks: [{ id: "comment-1", top: 0.4, height: 0.01 }],
      top: 0.2,
      height: 0.3,
    };
    expect(readBridgeMessage({ portego: 1, ...layout })).toEqual(layout);
  });

  test("refuses a layout with a mark the guide could not place", () => {
    const layout = (mark: unknown) => ({
      portego: 1,
      type: "layout",
      marks: [mark],
      top: 0,
      height: 0.5,
    });
    // Off the strip, not a number, an over-long id, or no id at all.
    for (const mark of [
      { id: "c", top: 1.5, height: 0 },
      { id: "c", top: Number.NaN, height: 0 },
      { id: "c".repeat(101), top: 0, height: 0 },
      { top: 0, height: 0 },
      null,
    ]) {
      expect(readBridgeMessage(layout(mark))).toBeNull();
    }
    const tooMany = Array.from({ length: 1001 }, (_, index) => ({
      id: `c${index}`,
      top: 0,
      height: 0,
    }));
    expect(readBridgeMessage({ ...layout(null), marks: tooMany })).toBeNull();
  });

  test("ignores a message of a type the bridge does not know", () => {
    expect(readBridgeMessage({ portego: 1, type: "eval" })).toBeNull();
  });

  test("accepts an entry write with a JSON value", () => {
    expect(
      readBridgeMessage({ portego: 1, type: "set", key: "vote:P-01", value: { up: true } }),
    ).toEqual({ type: "set", key: "vote:P-01", value: { up: true } });
    expect(readBridgeMessage({ portego: 1, type: "clear", key: "vote:P-01" })).toEqual({
      type: "clear",
      key: "vote:P-01",
    });
  });

  test("refuses an entry write the server would refuse, instead of cutting it to fit", () => {
    expect(readBridgeMessage({ portego: 1, type: "set", key: "", value: 1 })).toBeNull();
    expect(
      readBridgeMessage({ portego: 1, type: "set", key: "x".repeat(201), value: 1 }),
    ).toBeNull();
    expect(
      readBridgeMessage({ portego: 1, type: "set", key: "note", value: "x".repeat(4000) }),
    ).toBeNull();
    // A value JSON cannot hold would not be stored as sent.
    expect(readBridgeMessage({ portego: 1, type: "set", key: "note" })).toBeNull();
    expect(readBridgeMessage({ portego: 1, type: "set", key: "note", value: 10n })).toBeNull();
  });

  test("refuses a copy too long to hold whole, because a cut copy pastes the wrong text", () => {
    const prompt = "Design a screen.\n".repeat(1000);
    expect(readBridgeMessage({ portego: 1, type: "copy", text: prompt })).toEqual({
      type: "copy",
      text: prompt,
    });
    expect(readBridgeMessage({ portego: 1, type: "copy", text: "x".repeat(200_001) })).toBeNull();
    expect(readBridgeMessage({ portego: 1, type: "copy", text: 42 })).toBeNull();
  });
});

describe("pathInApplication", () => {
  const app = (path: string) => `${window.location.origin}${path}`;

  test("keeps a link to another artifact, or a version of one, with its query and fragment", () => {
    expect(pathInApplication(app("/a/artifact-2"))).toBe("/a/artifact-2");
    expect(pathInApplication(app("/a/artifact-1?version=v1#item-42"))).toBe(
      "/a/artifact-1?version=v1#item-42",
    );
    expect(pathInApplication(app("/?folder=all"))).toBe("/?folder=all");
  });

  test("leaves a link to another site to a new tab", () => {
    expect(pathInApplication("https://example.com/a/artifact-2")).toBeNull();
  });

  test("leaves a page that acts on its query, or is not a page at all, to a new tab", () => {
    for (const path of [
      "/mcp/consent?client_id=x",
      "/mcp/login",
      "/settings/service-accounts/approve/agent-1",
      "/api/artifacts",
      "/preview/token",
    ]) {
      expect(pathInApplication(app(path))).toBeNull();
    }
  });
});

describe("readerIsActing", () => {
  test("refuses when the browser cannot tell whether the reader clicked", () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "userActivation");
    Object.defineProperty(navigator, "userActivation", { value: undefined, configurable: true });
    try {
      expect(readerIsActing()).toBe(false);
    } finally {
      if (descriptor) Object.defineProperty(navigator, "userActivation", descriptor);
      else delete (navigator as { userActivation?: unknown }).userActivation;
    }
  });
});

describe("toPageEntry", () => {
  const entry = {
    key: "rsvp",
    value: "yes",
    updatedAt: "2026-10-21T10:00:00.000Z",
    author: { id: "user-1", name: "A Person", email: "person@acme.example" },
  };

  test("gives the page a member's name and id, without the email", () => {
    expect(toPageEntry(entry)).toEqual({
      key: "rsvp",
      value: "yes",
      authorId: "user-1",
      author: "A Person",
      updatedAt: entry.updatedAt,
    });
  });

  // A guest can type any name, including a member's.
  test("marks a guest's name, so a guest cannot pass for a member", () => {
    const guest = { ...entry, author: { id: "guest:g1", name: "A Person", guest: true as const } };
    expect(toPageEntry(guest).author).toBe("A Person (guest)");
  });
});
