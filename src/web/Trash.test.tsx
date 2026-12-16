import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Trash } from "./Trash.tsx";
import { restoreFetch, StubEventSource, stubFetch } from "./testing.ts";
import { type Undo, UndoBar } from "./UndoBar.tsx";

beforeEach(() => StubEventSource.install());
afterEach(restoreFetch);

const DELETED_AT = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

const reports = {
  id: "reports",
  name: "Reports",
  parentName: "Research",
  folderCount: 2,
  artifactCount: 14,
  trashedAt: DELETED_AT,
  trashedByName: "Ada Lovelace",
};
const memo = {
  id: "memo",
  title: "Contract memo",
  folderName: "Contracts",
  trashedAt: DELETED_AT,
  trashedByName: "Ben Okafor",
};

/** Serves the trash, empties it of what is restored, and refuses where told to. */
function stubTrash(refusals: Record<string, string> = {}) {
  let folders = [reports];
  let artifacts = [memo];
  const restored: string[] = [];
  stubFetch((path, init) => {
    if (init?.method === "POST") {
      restored.push(path);
      if (path === "/api/trash/empty") {
        folders = [];
        artifacts = [];
        return { body: { folderCount: 1, artifactCount: 1 } };
      }
      const refusal = refusals[path];
      if (refusal)
        return { status: 400, body: { error: { code: "INVALID_INPUT", message: refusal } } };
      folders = folders.filter((folder) => !path.includes(`/folders/${folder.id}/`));
      if (path.endsWith("/artifacts/restore")) artifacts = [];
      return { body: {} };
    }
    return { body: { folders, artifacts } };
  });
  return restored;
}

describe("the trash", () => {
  test("offers an admin to empty it, after a confirmation that it cannot be undone", async () => {
    const posted = stubTrash();
    render(<Trash admin />);

    await userEvent.click(await screen.findByRole("button", { name: "Empty trash" }));
    const dialog = screen.getByRole("dialog", { name: "Empty the trash" });
    expect(within(dialog).getByText(/This cannot be undone/)).toBeDefined();
    expect(posted).toEqual([]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));

    expect(posted).toEqual(["/api/trash/empty"]);
    expect(await screen.findByText("The trash is empty.")).toBeDefined();
  });

  test("offers no way to empty it to someone who is not an admin", async () => {
    stubTrash();
    render(<Trash />);

    await screen.findByText("Reports");
    expect(screen.queryByRole("button", { name: "Empty trash" })).toBeNull();
  });

  test("lists what was deleted, where it was, and who deleted it", async () => {
    stubTrash();
    render(<Trash />);

    expect(
      await screen.findByText(
        "Folder in Research · 2 subfolders, 14 artifacts · deleted by Ada Lovelace 2 hours ago",
      ),
    ).toBeDefined();
    expect(
      screen.getByText("Artifact in Contracts · deleted by Ben Okafor 2 hours ago"),
    ).toBeDefined();
  });

  test("restores a folder, which then leaves the list", async () => {
    const restored = stubTrash();
    render(<Trash />);

    await userEvent.click(await screen.findByRole("button", { name: "Restore Reports" }));

    await waitFor(() => expect(screen.queryByText("Reports")).toBeNull());
    expect(restored).toEqual(["/api/trash/folders/reports/restore"]);
  });

  test("shows a refusal on the item's row and keeps it", async () => {
    stubTrash({
      "/api/trash/artifacts/restore":
        "Contract memo was in Contracts, which is in the trash. Restore Contracts first.",
    });
    render(<Trash />);

    await userEvent.click(await screen.findByRole("button", { name: "Restore Contract memo" }));

    const row = (await screen.findByRole("alert")).closest("li") as HTMLElement;
    expect(within(row).getByText("Contract memo")).toBeDefined();
    expect(within(row).getByRole("alert").textContent).toBe(
      "Contract memo was in Contracts, which is in the trash. Restore Contracts first.",
    );
  });

  test("says when it is empty", async () => {
    stubFetch(() => ({ body: { folders: [], artifacts: [] } }));
    render(<Trash />);
    expect(await screen.findByText("The trash is empty.")).toBeDefined();
  });
});

describe("the undo bar", () => {
  function renderBar(undo: Undo) {
    const done: string[] = [];
    render(
      <UndoBar
        undo={undo}
        onOpenTrash={() => done.push("trash")}
        onDone={() => done.push("done")}
      />,
    );
    return done;
  }

  test("takes the delete back and goes away", async () => {
    let undone = false;
    const done = renderBar({
      message: "Reports moved to the trash.",
      undo: async () => {
        undone = true;
      },
    });

    expect(screen.getByRole("status").textContent).toContain("Reports moved to the trash.");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(undone).toBe(true);
    expect(done).toEqual(["done"]);
  });

  test("stays with the reason when the undo is refused", async () => {
    const { ApiError } = await import("./api.ts");
    const done = renderBar({
      message: "Reports moved to the trash.",
      undo: async () => {
        throw new ApiError(
          "INVALID_INPUT",
          "A folder named Reports already exists there. Rename it, then restore this one.",
          400,
        );
      },
    });

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(
      await screen.findByText(
        "A folder named Reports already exists there. Rename it, then restore this one.",
      ),
    ).toBeDefined();
    expect(done).toEqual([]);
  });
});
