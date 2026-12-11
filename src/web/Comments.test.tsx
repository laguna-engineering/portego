import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Comments } from "./Comments.tsx";
import { restoreFetch, StubEventSource, stubFetch } from "./testing.ts";

afterEach(restoreFetch);
beforeEach(() => StubEventSource.install());

/** Announces a change and waits for whatever the thread does about it. */
async function announce(event: Parameters<StubEventSource["send"]>[0]) {
  const stream = StubEventSource.last;
  if (!stream) throw new Error("No stream was opened");
  await act(async () => {
    stream.send(event);
  });
}

/** Picks an element out of a query result, failing loudly if it is missing. */
function at<T>(items: T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Expected an element at index ${index}`);
  return item;
}

function comment(overrides: Record<string, unknown> = {}) {
  return {
    id: "comment-1",
    body: "A thought",
    createdAt: new Date().toISOString(),
    author: { id: "user-1", name: "A Person", email: "person@acme.example" },
    anchor: null,
    parentId: null,
    versionId: "artifact-1",
    versionNumber: 1,
    reactions: [],
    ...overrides,
  };
}

describe("reading", () => {
  test("shows each comment with its author and time", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [comment()] } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    expect(await screen.findByText("A thought")).toBeDefined();
    expect(screen.getByText(/A Person/)).toBeDefined();
  });

  test("formats links and emphasis in comments and replies", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({ body: "Spec at https://acme.example/spec" }),
          comment({ id: "comment-2", parentId: "comment-1", body: "That is _wrong_" }),
        ],
      },
    }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    const link = await screen.findByRole("link", { name: "https://acme.example/spec" });
    expect(link.getAttribute("href")).toBe("https://acme.example/spec");
    expect(screen.getByText("wrong").tagName).toBe("EM");
  });

  test("says when there is nothing yet", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [] } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    expect(await screen.findByText("No comments yet.")).toBeDefined();
  });
});

describe("writing", () => {
  test("adds a comment and shows it without a reload", async () => {
    const posted: string[] = [];
    stubFetch((_path, init) => {
      if (init?.method === "POST") {
        posted.push(String(JSON.parse(String(init.body)).body));
        return { status: 201, body: { comment: comment({ id: "comment-2", body: "New one" }) } };
      }
      return { body: { readIds: [], comments: [] } };
    });

    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await userEvent.type(await screen.findByLabelText("Add a comment"), "New one");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));

    expect(await screen.findByText("New one")).toBeDefined();
    expect(posted).toEqual(["New one"]);
  });

  test("posts on Cmd+Enter or Ctrl+Enter, while Enter alone adds a line", async () => {
    const posted: string[] = [];
    stubFetch((_path, init) => {
      if (init?.method === "POST") {
        const body = String(JSON.parse(String(init.body)).body);
        posted.push(body);
        return { status: 201, body: { comment: comment({ id: `c${posted.length}`, body }) } };
      }
      return { body: { readIds: [], comments: [] } };
    });
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    const draft = (await screen.findByLabelText("Add a comment")) as HTMLTextAreaElement;

    await userEvent.type(draft, "First{Enter}line");
    expect(posted).toEqual([]);
    expect(draft.value).toBe("First\nline");

    await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(draft.value).toBe(""));

    await userEvent.type(draft, "Second");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(draft.value).toBe(""));

    expect(posted).toEqual(["First\nline", "Second"]);
  });

  test("turns a typed :+1 or :-1 into a thumb, so a vote takes three keys", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [] } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    const draft = (await screen.findByLabelText("Add a comment")) as HTMLTextAreaElement;

    await userEvent.type(draft, ":+1 ship it, :-1 on the copy");
    expect(draft.value).toBe("👍 ship it, 👎 on the copy");

    // The caret stays after the emoji, so typing goes on in place.
    await userEvent.clear(draft);
    await userEvent.type(draft, "a b");
    await userEvent.type(draft, ":+1", { initialSelectionStart: 2, initialSelectionEnd: 2 });
    await userEvent.keyboard("!");
    expect(draft.value).toBe("a 👍!b");
  });

  test("leaves a shortcode joined to a word, pasted, or reached by deleting as written", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [] } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    const draft = (await screen.findByLabelText("Add a comment")) as HTMLTextAreaElement;

    await userEvent.type(draft, "3:+1 a:-1");
    expect(draft.value).toBe("3:+1 a:-1");

    await userEvent.clear(draft);
    await userEvent.click(draft);
    await userEvent.paste(":+12");
    expect(draft.value).toBe(":+12");
    await userEvent.keyboard("{Backspace}");
    expect(draft.value).toBe(":+1");
  });

  test("keeps the whole composer in view while the reader types", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [] } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    const draft = (await screen.findByLabelText("Add a comment")) as HTMLTextAreaElement;
    const form = draft.form;
    if (!form) throw new Error("The composer has no form");
    const revealed: unknown[] = [];
    form.scrollIntoView = (options) => revealed.push(options);

    await userEvent.type(draft, "Hi");

    // The form, so the hint and the button show too, and only as far as needed.
    expect(revealed).toEqual([{ block: "nearest" }, { block: "nearest" }]);
  });

  test("names the shortcut with the modifier of the reader's platform", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [] } }));
    const platform = Object.getOwnPropertyDescriptor(navigator, "platform");
    try {
      Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
      const mac = render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
      const draft = await screen.findByLabelText("Add a comment");
      expect(draft.getAttribute("aria-describedby")).toBe("comment-hint");
      expect(document.getElementById("comment-hint")?.textContent).toBe("⌘ + Enter to post");
      mac.unmount();

      Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });
      render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
      await screen.findByLabelText("Add a comment");
      expect(document.getElementById("comment-hint")?.textContent).toBe("Ctrl + Enter to post");
    } finally {
      if (platform) Object.defineProperty(navigator, "platform", platform);
      else delete (navigator as { platform?: string }).platform;
    }
  });

  test("writes a root comment with the version being viewed", async () => {
    const posted: unknown[] = [];
    stubFetch((_path, init) => {
      if (init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return { status: 201, body: { comment: comment({ id: "comment-2", body: "Yes" }) } };
      }
      return { body: { readIds: [], comments: [] } };
    });

    render(<Comments artifactId="artifact-1" currentUserId="user-1" versionId="ver-1" />);
    await userEvent.type(await screen.findByLabelText("Add a comment"), "Yes");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));

    expect(posted).toEqual([{ body: "Yes", versionId: "ver-1" }]);
  });

  test("refuses an empty comment before asking the server", async () => {
    let posts = 0;
    stubFetch((_path, init) => {
      if (init?.method === "POST") posts += 1;
      return { body: { readIds: [], comments: [] } };
    });

    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Comment" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Write something first.");
    expect(posts).toBe(0);
  });

  test("reports what the server refused", async () => {
    stubFetch((_path, init) =>
      init?.method === "POST"
        ? { status: 400, body: { error: { code: "INVALID_INPUT", message: "Too long." } } }
        : { body: { readIds: [], comments: [] } },
    );

    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await userEvent.type(await screen.findByLabelText("Add a comment"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Too long.");
  });
});

describe("deleting", () => {
  test("offers delete only on your own comment", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({ id: "mine", body: "Mine" }),
          comment({
            id: "theirs",
            body: "Theirs",
            author: { id: "user-2", name: "Someone", email: "s@x.test" },
          }),
        ],
      },
    }));

    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("Theirs");
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(1);
  });

  // Deleting a root takes every reply with it, including other people's, so
  // one stray click must not do it.
  test("asks before deleting, and a cancel keeps the comment", async () => {
    const deleted: string[] = [];
    stubFetch((path, init) => {
      if (init?.method === "DELETE") {
        deleted.push(path);
        return { status: 204, body: {} };
      }
      return { body: { readIds: [], comments: [comment()] } };
    });

    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(screen.getByText("Delete this comment?")).toBeDefined();
    expect(deleted).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("A thought")).toBeDefined();
    expect(deleted).toEqual([]);
  });

  test("deletes a comment once confirmed", async () => {
    stubFetch((_path, init) =>
      init?.method === "DELETE"
        ? { status: 204, body: {} }
        : { body: { readIds: [], comments: [comment()] } },
    );

    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await userEvent.click(at(screen.getAllByRole("button", { name: "Delete" }), 0));

    await waitFor(() => expect(screen.queryByText("A thought")).toBeNull());
  });

  test("says how many replies go with a root, and how many are someone else's", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({ id: "root-1", body: "Root thought" }),
          comment({ id: "reply-1", body: "Mine too", parentId: "root-1" }),
          comment({
            id: "reply-2",
            body: "Theirs",
            parentId: "root-1",
            author: { id: "user-2", name: "Someone", email: "s@x.test" },
          }),
        ],
      },
    }));

    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("Theirs");
    // The root's delete comes after the reply's in the thread.
    const deletes = screen.getAllByRole("button", { name: "Delete" });
    await userEvent.click(at(deletes, deletes.length - 1));

    expect(
      screen.getByText("Delete this comment and 2 replies? One is by someone else."),
    ).toBeDefined();
  });

  test("offers no way to edit an existing comment", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [comment()] } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await screen.findByText("A thought");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("threading", () => {
  test("replies render under their root and not as separate top-level entries", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({ id: "root-1", body: "Root thought" }),
          comment({
            id: "reply-1",
            body: "A reply",
            parentId: "root-1",
            author: { id: "user-2", name: "Someone", email: "s@x.test" },
          }),
        ],
      },
    }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await screen.findByText("Root thought");
    const reply = await screen.findByText("A reply");
    expect(document.getElementById("comment-root-1")?.contains(reply)).toBe(true);
    // A reply gets no id of its own: it is not a top-level entry.
    expect(document.getElementById("comment-reply-1")).toBeNull();
  });

  test("clicking Reply opens one composer and opening another closes the first", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({
            id: "root-1",
            body: "First root",
            author: { id: "user-2", name: "Ana", email: "a@x.test" },
          }),
          comment({
            id: "root-2",
            body: "Second root",
            author: { id: "user-3", name: "Bo", email: "b@x.test" },
          }),
        ],
      },
    }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("First root");

    const opened = screen.getAllByRole("button", { name: "Reply" });
    await userEvent.click(at(opened, 0));
    expect(await screen.findByLabelText("Reply to Ana")).toBeDefined();

    const remaining = screen.getAllByRole("button", { name: "Reply" });
    await userEvent.click(at(remaining, remaining.length - 1));

    expect(screen.queryByLabelText("Reply to Ana")).toBeNull();
    expect(await screen.findByLabelText("Reply to Bo")).toBeDefined();
  });

  test("posting a reply sends parentId and no anchor, and the reply appears in the thread", async () => {
    const posted: unknown[] = [];
    stubFetch((_path, init) => {
      if (init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return {
          status: 201,
          body: { comment: comment({ id: "reply-1", body: "Thanks", parentId: "root-1" }) },
        };
      }
      return { body: { readIds: [], comments: [comment({ id: "root-1", body: "Root thought" })] } };
    });
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("Root thought");

    await userEvent.click(screen.getByRole("button", { name: "Reply" }));
    await userEvent.type(screen.getByLabelText(/Reply to /), "Thanks");
    await userEvent.click(screen.getByRole("button", { name: "Reply" }));

    const reply = await screen.findByText("Thanks");
    expect(document.getElementById("comment-root-1")?.contains(reply)).toBe(true);
    expect(posted).toEqual([{ body: "Thanks", parentId: "root-1" }]);
  });

  test("posts a reply on Ctrl+Enter", async () => {
    const posted: unknown[] = [];
    stubFetch((_path, init) => {
      if (init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return {
          status: 201,
          body: { comment: comment({ id: "reply-1", body: "Thanks", parentId: "root-1" }) },
        };
      }
      return { body: { readIds: [], comments: [comment({ id: "root-1", body: "Root thought" })] } };
    });
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("Root thought");

    await userEvent.click(screen.getByRole("button", { name: "Reply" }));
    await userEvent.type(screen.getByLabelText(/Reply to /), "Thanks");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    expect(await screen.findByText("Thanks")).toBeDefined();
    expect(posted).toEqual([{ body: "Thanks", parentId: "root-1" }]);
  });

  test("removing a root drops its replies from the list", async () => {
    stubFetch((_path, init) => {
      if (init?.method === "DELETE") return { status: 204, body: {} };
      return {
        body: {
          readIds: [],
          comments: [
            comment({ id: "root-1", body: "Root thought" }),
            comment({ id: "reply-1", body: "A reply", parentId: "root-1" }),
          ],
        },
      };
    });
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("Root thought");
    await screen.findByText("A reply");

    await userEvent.click(at(screen.getAllByRole("button", { name: "Delete" }), 1));
    await userEvent.click(
      within(screen.getByText(/^Delete this comment/).parentElement as HTMLElement).getByRole(
        "button",
        { name: "Delete" },
      ),
    );

    await waitFor(() => expect(screen.queryByText("Root thought")).toBeNull());
    expect(screen.queryByText("A reply")).toBeNull();
  });

  test("a reply from someone else arriving through a live event lands under the right root", async () => {
    let listed = [comment({ id: "root-1", body: "Root thought" })];
    stubFetch(() => ({ body: { readIds: [], comments: listed } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("Root thought");

    listed = [
      ...listed,
      comment({
        id: "reply-1",
        body: "Someone's reply",
        parentId: "root-1",
        author: { id: "user-2", name: "Someone", email: "s@x.test" },
      }),
    ];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });

    const reply = await screen.findByText("Someone's reply");
    expect(document.getElementById("comment-root-1")?.contains(reply)).toBe(true);
  });

  test("an empty reply is refused client-side with the existing message", async () => {
    let posts = 0;
    stubFetch((_path, init) => {
      if (init?.method === "POST") posts += 1;
      return { body: { readIds: [], comments: [comment({ id: "root-1", body: "Root thought" })] } };
    });
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("Root thought");

    await userEvent.click(screen.getByRole("button", { name: "Reply" }));
    await userEvent.click(screen.getByRole("button", { name: "Reply" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Write something first.");
    expect(posts).toBe(0);
  });
});

describe("live updates", () => {
  test("shows a comment somebody else wrote, with no reload", async () => {
    let listed = [comment()];
    stubFetch(() => ({ body: { readIds: [], comments: listed } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    expect(await screen.findByText("A thought")).toBeDefined();

    listed = [...listed, comment({ id: "comment-2", body: "A reply" })];
    await announce({ type: "comment.changed", artifactId: "artifact-1" });

    expect(await screen.findByText("A reply")).toBeDefined();
  });

  test("ignores a comment on another artifact", async () => {
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      return { body: { readIds: [], comments: [comment()] } };
    });
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("A thought");
    const before = calls;

    await announce({ type: "comment.changed", artifactId: "artifact-2" });

    expect(calls).toBe(before);
  });

  test("shows a comment once when its own announcement arrives first", async () => {
    const listed = [comment()];
    stubFetch((_path, init) => {
      if (init?.method === "POST") {
        const created = comment({ id: "comment-2", body: "A reply" });
        listed.push(created);
        return { body: { comment: created } };
      }
      return { body: { readIds: [], comments: [...listed] } };
    });
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("A thought");

    await userEvent.type(screen.getByLabelText("Add a comment"), "A reply");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));
    // The server announces the comment as it is written, so the refetch and the
    // POST response both carry it.
    await announce({ type: "comment.changed", artifactId: "artifact-1" });

    expect(screen.getAllByText("A reply")).toHaveLength(1);
  });
});

describe("anchors", () => {
  test("shows a comment's quote and asks to reveal it in the artifact when clicked", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({
            id: "comment-1",
            body: "Check this out",
            anchor: { quote: "the important part", prefix: "", suffix: "" },
          }),
        ],
      },
    }));
    const revealed: string[] = [];
    render(
      <Comments
        artifactId="artifact-1"
        currentUserId="user-1"
        onFocusComment={(id) => revealed.push(id)}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "the important part" }));

    expect(revealed).toEqual(["comment-1"]);
  });

  test("truncates a long quote so the thread stays scannable", async () => {
    const longQuote = "x".repeat(200);
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [comment({ anchor: { quote: longQuote, prefix: "", suffix: "" } })],
      },
    }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    const quote = await screen.findByRole("button", { name: /x+…$/ });
    expect(quote.textContent?.length).toBeLessThan(longQuote.length);
  });

  test("offers a pending selection in the composer and posts it as the anchor", async () => {
    const posted: unknown[] = [];
    stubFetch((_path, init) => {
      if (init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return { status: 201, body: { comment: comment({ id: "comment-2", body: "Yes" }) } };
      }
      return { body: { readIds: [], comments: [] } };
    });
    let cleared = false;
    render(
      <Comments
        artifactId="artifact-1"
        currentUserId="user-1"
        anchor={{ quote: "a passage", prefix: "", suffix: "" }}
        onClearAnchor={() => (cleared = true)}
      />,
    );

    expect(await screen.findByText("a passage")).toBeDefined();
    await userEvent.type(screen.getByLabelText("Add a comment"), "Yes");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));

    // The anchor rides with the comment it is attached to, not a second call.
    expect(posted).toEqual([
      { body: "Yes", anchor: { quote: "a passage", prefix: "", suffix: "" } },
    ]);
    // A posted anchor cannot also be offered on the next comment.
    expect(cleared).toBe(true);
  });

  test("lets a pending selection be removed before it is posted", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [] } }));
    let cleared = false;
    render(
      <Comments
        artifactId="artifact-1"
        currentUserId="user-1"
        anchor={{ quote: "a passage", prefix: "", suffix: "" }}
        onClearAnchor={() => (cleared = true)}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Remove selection" }));

    expect(cleared).toBe(true);
  });
});

describe("focus", () => {
  test("highlights the comment the artifact reports focusing", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({ id: "comment-1", body: "First" }),
          comment({ id: "comment-2", body: "Second" }),
        ],
      },
    }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" focusedId="comment-2" />);

    await screen.findByText("Second");
    expect(document.getElementById("comment-comment-2")?.className).toContain("focused");
    expect(document.getElementById("comment-comment-1")?.className).not.toContain("focused");
  });
});

describe("embedding", () => {
  test("skips its own heading when a container already renders one", async () => {
    stubFetch(() => ({ body: { readIds: [], comments: [] } }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" heading={false} />);

    await screen.findByText("No comments yet.");
    expect(screen.queryByRole("heading", { name: "Comments" })).toBeNull();
  });

  test("reports the comment list to a container that needs it to drive highlights", async () => {
    const listed = [comment()];
    stubFetch(() => ({ body: { readIds: [], comments: listed } }));
    const reported: unknown[] = [];
    render(
      <Comments
        artifactId="artifact-1"
        currentUserId="user-1"
        onComments={(list) => reported.push(list)}
      />,
    );

    // The list is reported from an effect, which can run after the text shows.
    await waitFor(() => expect(reported.at(-1)).toEqual(listed));
  });
});

describe("versions", () => {
  test("badges a comment from another version and leaves the viewed version's comment unbadged", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({ id: "c1", body: "On v2", versionId: "ver-2", versionNumber: 2 }),
          comment({ id: "c2", body: "On v1", versionId: "ver-1", versionNumber: 1 }),
        ],
      },
    }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" viewedVersionNumber={2} />);

    await screen.findByText("On v2");
    expect(document.querySelector("#comment-c1 .version-badge")).toBeNull();
    expect(document.querySelector("#comment-c2 .version-badge")?.textContent).toBe("v1");
  });

  test("badges a reply written on a version other than the one being viewed", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [
          comment({ id: "root-1", body: "Root thought", versionId: "ver-2", versionNumber: 2 }),
          comment({
            id: "reply-1",
            body: "A reply",
            parentId: "root-1",
            versionId: "ver-1",
            versionNumber: 1,
          }),
        ],
      },
    }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" viewedVersionNumber={2} />);

    await screen.findByText("A reply");
    // The root's own meta carries no badge; only its reply's does.
    expect(document.querySelector("#comment-root-1 > p.comment-meta .version-badge")).toBeNull();
    const replyBadge = document.querySelector("#comment-root-1 .comment-replies .version-badge");
    expect(replyBadge?.textContent).toBe("v1");
  });

  test("shows no badge when nothing is being viewed in particular", async () => {
    stubFetch(() => ({
      body: {
        readIds: [],
        comments: [comment({ id: "c1", versionId: "ver-9", versionNumber: 9 })],
      },
    }));
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await screen.findByText("A thought");
    expect(document.querySelector(".version-badge")).toBeNull();
  });
});

describe("solved threads", () => {
  const SOLVED = { at: new Date().toISOString(), by: { id: "user-2", name: "Someone" } };

  /** Serves `list`, and answers a PATCH with the root it names, solved or not. */
  function serve(list: Record<string, unknown>[], patches: unknown[] = []) {
    stubFetch((path, init) => {
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { solved: boolean };
        patches.push({ path, ...body });
        const id = path.split("/").pop();
        const root = list.find((item) => item.id === id) ?? comment();
        return {
          body: {
            comment: {
              ...root,
              solved: body.solved ? { ...SOLVED, by: { id: "user-1", name: "A Person" } } : null,
            },
          },
        };
      }
      return { body: { readIds: [], comments: list } };
    });
  }

  test("marks a thread solved and takes it out of the list", async () => {
    const patches: unknown[] = [];
    serve([comment({ id: "root-1", body: "Done?" })], patches);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Mark as solved" }));

    expect(patches).toEqual([{ path: "/api/artifacts/artifact-1/comments/root-1", solved: true }]);
    await waitFor(() => expect(screen.queryByText("Done?")).toBeNull());
    expect(screen.getByText("0 open · 1 solved")).toBeDefined();
    expect(screen.getByText("All threads are solved.")).toBeDefined();
  });

  test("offers the solve button on a thread's root and not on its replies", async () => {
    serve([
      comment({ id: "root-1", body: "Root" }),
      comment({ id: "reply-1", body: "An answer", parentId: "root-1" }),
    ]);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await screen.findByText("An answer");
    expect(screen.getAllByRole("button", { name: "Mark as solved" })).toHaveLength(1);
  });

  test("hides solved threads until the reader asks for them, then shows who solved them", async () => {
    serve([
      comment({ id: "root-1", body: "Open one" }),
      comment({ id: "root-2", body: "Settled one", solved: SOLVED }),
    ]);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await screen.findByText("Open one");
    expect(screen.queryByText(/Settled one/)).toBeNull();

    await userEvent.click(screen.getByRole("switch", { name: "Show solved" }));

    expect(screen.getByText(/Settled one/)).toBeDefined();
    expect(screen.getByText(/Solved by Someone/)).toBeDefined();
  });

  test("reopens a solved thread", async () => {
    const patches: unknown[] = [];
    serve([comment({ id: "root-1", body: "Settled one", solved: SOLVED })], patches);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await userEvent.click(await screen.findByRole("switch", { name: "Show solved" }));
    await userEvent.click(screen.getByRole("button", { name: "Reopen" }));

    expect(patches).toEqual([{ path: "/api/artifacts/artifact-1/comments/root-1", solved: false }]);
    expect(await screen.findByRole("button", { name: "Mark as solved" })).toBeDefined();
  });

  test("undoes a solve from the notice", async () => {
    const patches: unknown[] = [];
    serve([comment({ id: "root-1", body: "Done?" })], patches);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Mark as solved" }));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));

    expect(patches).toHaveLength(2);
    expect(await screen.findByText("Done?")).toBeDefined();
  });

  test("shows a solved thread a link points to, with its replies", async () => {
    serve([
      comment({ id: "root-1", body: "Settled one", solved: SOLVED }),
      comment({ id: "reply-1", body: "The answer", parentId: "root-1" }),
    ]);
    let shown = false;
    render(
      <Comments
        artifactId="artifact-1"
        currentUserId="user-1"
        focusedId="reply-1"
        onShowSolvedChange={(value) => (shown = value)}
      />,
    );

    expect(await screen.findByText("The answer")).toBeDefined();
    expect(document.getElementById("comment-root-1")?.className).toContain("focused");
    // The page needs to know, to paint the thread's passage.
    expect(shown).toBe(true);
  });

  test("hides the focused thread once it is solved, leaving solved threads hidden", async () => {
    serve([comment({ id: "root-1", body: "Done?" })]);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" focusedId="root-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Mark as solved" }));

    await waitFor(() => expect(screen.queryByText("Done?")).toBeNull());
    expect((screen.getByRole("switch", { name: "Show solved" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  test("says a reply reopens a solved thread, and shows it open once posted", async () => {
    const root = comment({ id: "root-1", body: "Settled one", solved: SOLVED });
    stubFetch((_path, init) => {
      if (init?.method === "POST") {
        return {
          status: 201,
          body: { comment: comment({ id: "reply-1", body: "Not quite", parentId: "root-1" }) },
        };
      }
      return { body: { readIds: [], comments: [root] } };
    });
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await userEvent.click(await screen.findByRole("switch", { name: "Show solved" }));
    await userEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByText("Posting a reply reopens the thread.")).toBeDefined();
    await userEvent.type(screen.getByLabelText("Reply to A Person"), "Not quite");
    await userEvent.click(screen.getByRole("button", { name: "Reply" }));

    expect(await screen.findByRole("button", { name: "Mark as solved" })).toBeDefined();
  });
});

describe("reactions", () => {
  const ME = { id: "user-1", name: "A Person" };
  const MAYA = { id: "user-2", name: "Maya Chen" };
  const SOLVED = { at: new Date().toISOString(), by: MAYA };

  type Listed = { id: string; reactions: { emoji: string; authors: { id: string }[] }[] };

  /** Answers like the server: a PUT adds or removes the reader's emoji on the comment. */
  function serve(list: Listed[], sent: unknown[] = []) {
    stubFetch((path, init) => {
      if (init?.method === "PUT") {
        const { emoji, reacted } = JSON.parse(String(init.body)) as {
          emoji: string;
          reacted: boolean;
        };
        const id = path.split("/").at(-2);
        sent.push({ id, emoji, reacted });
        const target = list.find((item) => item.id === id) as Listed;
        const others = target.reactions
          .map((reaction) => ({
            ...reaction,
            authors: reaction.authors.filter(
              (author) => author.id !== ME.id || reaction.emoji !== emoji,
            ),
          }))
          .filter((reaction) => reaction.authors.length > 0);
        const existing = others.find((reaction) => reaction.emoji === emoji);
        if (reacted && existing) existing.authors.push(ME);
        if (reacted && !existing) others.push({ emoji, authors: [ME] });
        target.reactions = others;
        return { body: { comment: target } };
      }
      return { body: { readIds: [], comments: list } };
    });
  }

  beforeEach(() => window.localStorage.clear());

  test("shows one chip per emoji with its count, marks the reader's own, and names who reacted", async () => {
    serve([
      comment({
        id: "root-1",
        reactions: [
          { emoji: "👍", authors: [MAYA, ME] },
          { emoji: "👀", authors: [MAYA] },
        ],
      }),
    ]);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    const mine = await screen.findByRole("button", {
      name: "👍 2, including you. Remove your reaction",
    });
    const theirs = screen.getByRole("button", { name: "👀 1. Add your reaction" });
    expect(mine.getAttribute("aria-pressed")).toBe("true");
    expect(theirs.getAttribute("aria-pressed")).toBe("false");
    expect(document.getElementById(mine.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Maya Chen and you",
    );
  });

  test("a chip adds the reader's reaction, and takes it back on a second click", async () => {
    const sent: unknown[] = [];
    serve([comment({ id: "root-1", reactions: [{ emoji: "👀", authors: [MAYA] }] })], sent);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "👀 1. Add your reaction" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "👀 2, including you. Remove your reaction" }),
    );

    expect(sent).toEqual([
      { id: "root-1", emoji: "👀", reacted: true },
      { id: "root-1", emoji: "👀", reacted: false },
    ]);
    expect(await screen.findByRole("button", { name: "👀 1. Add your reaction" })).toBeDefined();
  });

  test("offers six emoji and no check mark, so nothing competes with Mark as solved", async () => {
    serve([comment({ id: "root-1" })]);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Add reaction" }));

    const row = within(screen.getByRole("group", { name: "React with" }));
    expect(row.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "👍",
      "🙏",
      "🤔",
      "⚠️",
      "🎉",
      "👀",
      "More",
    ]);
    expect(document.activeElement?.textContent).toBe("👍");
  });

  test("reacts from the quick row, closes it, and gives focus back to the add button", async () => {
    const sent: unknown[] = [];
    serve([comment({ id: "root-1" })], sent);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    const add = await screen.findByRole("button", { name: "Add reaction" });

    await userEvent.click(add);
    await userEvent.keyboard("{ArrowRight}{Enter}");

    expect(sent).toEqual([{ id: "root-1", emoji: "🙏", reacted: true }]);
    expect(screen.queryByRole("dialog", { name: "Reactions" })).toBeNull();
    expect(document.activeElement).toBe(add);
    expect(await screen.findByRole("button", { name: /^🙏 1, including you/ })).toBeDefined();
  });

  test("closes on Escape without reacting", async () => {
    const sent: unknown[] = [];
    serve([comment({ id: "root-1" })], sent);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    const add = await screen.findByRole("button", { name: "Add reaction" });

    await userEvent.click(add);
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Reactions" })).toBeNull();
    expect(document.activeElement).toBe(add);
    expect(sent).toEqual([]);
  });

  test("reacts to replies, and to a solved thread without reopening it", async () => {
    const sent: unknown[] = [];
    serve(
      [
        comment({ id: "root-1", body: "Open one" }),
        comment({ id: "reply-1", body: "An answer", parentId: "root-1" }),
        comment({ id: "root-2", body: "Settled one", solved: SOLVED }),
      ],
      sent,
    );
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);
    await screen.findByText("An answer");
    await userEvent.click(screen.getByRole("switch", { name: "Show solved" }));

    const adds = screen.getAllByRole("button", { name: "Add reaction" });
    expect(adds).toHaveLength(3);
    await userEvent.click(at(adds, 2));
    await userEvent.click(screen.getByRole("button", { name: "🙏" }));

    expect(sent).toEqual([{ id: "root-2", emoji: "🙏", reacted: true }]);
    expect(await screen.findByText(/Solved by Maya Chen/)).toBeDefined();
  });

  test("finds any emoji by name in the full picker, check marks included, and remembers it", async () => {
    const sent: unknown[] = [];
    serve([comment({ id: "root-1" })], sent);
    render(<Comments artifactId="artifact-1" currentUserId="user-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Add reaction" }));
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.type(await screen.findByLabelText("Search emoji"), "check mark button{Enter}");

    expect(sent).toEqual([{ id: "root-1", emoji: "✅", reacted: true }]);

    await userEvent.click(screen.getByRole("button", { name: "Add reaction" }));
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    const frequent = await screen.findByRole("group", { name: "Frequent" });
    expect(within(frequent).getByRole("button", { name: "Check mark button" })).toBeDefined();
  });
});
