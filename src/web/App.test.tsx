import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App.tsx";
import { artifact, restoreFetch, stubFetch, stubFetchWith } from "./testing.ts";

const assign = window.location.assign;

afterEach(() => {
  restoreFetch();
  window.location.assign = assign;
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
  window.localStorage.clear();
});

/** Holds the browser still, so a test that starts sign-in stays on the page. */
function captureNavigation(): string[] {
  const visited: string[] = [];
  window.location.assign = ((url: string) => {
    visited.push(url);
  }) as typeof window.location.assign;
  return visited;
}

const SIGNED_IN = {
  user: {
    id: "user-1",
    name: "A Person",
    email: "person@acme.example",
    image: null,
    avatar: null,
  },
  limits: { maxUploadBytes: 5 * 1024 * 1024 },
  features: { privateArtifacts: true },
  appName: "Acme",
};

function signedIn(path: string) {
  if (path === "/api/me") return { body: SIGNED_IN };
  if (path === "/api/activity") return { body: { items: [], readAt: null } };
  if (path === "/api/me/activity") return { body: { uploads: [], versions: [], comments: [] } };
  if (path.startsWith("/api/users/")) return { body: { entries: [], total: 0, pageSize: 10 } };
  if (path === "/api/artifacts/artifact-1") return { body: { artifact: artifact() } };
  if (path.endsWith("/preview")) return { body: { url: "http://127.0.0.1:5173/preview/token" } };
  if (path.endsWith("/versions")) return { body: { versions: [] } };
  if (path.endsWith("/entries")) return { body: { entries: [], schema: null } };
  if (path.endsWith("/comments")) return { body: { comments: [], readIds: [] } };
  if (path.startsWith("/api/artifacts/search")) {
    return { body: { total: 0, artifacts: [], content: [], comments: [], tags: [], folders: [] } };
  }
  if (path.startsWith("/api/artifacts")) return { body: { items: [artifact()], nextCursor: null } };
  if (path === "/api/folders") return { body: { folders: [] } };
  if (path === "/api/tags") return { body: { tags: [] } };
  return { body: {} };
}

function signedOut(path: string) {
  if (path === "/api/me") {
    return {
      status: 401,
      body: { error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } },
    };
  }
  if (path === "/api/auth-providers")
    return { body: { providers: [{ id: "google", label: "Google" }] } };
  return { body: {} };
}

describe("signed out", () => {
  test("offers the providers the deployment enabled, naming none itself", async () => {
    stubFetch(signedOut);
    render(<App />);

    expect(await screen.findByRole("button", { name: "Continue with Google" })).toBeDefined();
  });

  test("says so when a refused callback sends the browser back", async () => {
    window.history.replaceState(null, "", "/?error=NOT_ADMITTED");
    stubFetch(signedOut);
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("not allowed");
    // The message survives, the query does not, so a reload does not repeat it.
    expect(window.location.search).toBe("");
  });

  /**
   * Clicks a provider on the sign-in page and reports where sign-in would send
   * the browser back to. Navigation is held here: letting it run would move the
   * test document to the provider and take every later test with it.
   */
  async function callbackFor(path: string): Promise<string> {
    window.history.replaceState(null, "", path);
    let callback = "";
    const visited = captureNavigation();
    stubFetch((requested, init) => {
      if (requested !== "/api/auth/sign-in/social") return signedOut(requested);
      callback = (JSON.parse(String(init?.body)) as { callbackURL: string }).callbackURL;
      return { body: { url: "https://provider.example/authorize" } };
    });

    const view = render(<App />);
    (await screen.findByRole("button", { name: "Continue with Google" })).click();
    await screen.findByRole("button", { name: "Continue with Google" });
    view.unmount();
    expect(visited).toEqual(["https://provider.example/authorize"]);
    return callback;
  }

  test("comes back to the page that was asked for, so a shared link survives sign-in", async () => {
    expect(await callbackFor("/a/artifact-1/full")).toBe("/a/artifact-1/full");
    expect(await callbackFor("/a/artifact-1")).toBe("/a/artifact-1");
    // The gallery keeps its filters, so the link reproduces the same view.
    expect(await callbackFor("/?q=latency")).toBe("/?q=latency");
  });

  test("has nowhere to return to from a path the app does not define", async () => {
    expect(await callbackFor("/nope")).toBe("/");
  });

  test("reports a deployment with no provider instead of showing nothing", async () => {
    stubFetch((path) =>
      path === "/api/auth-providers" ? { body: { providers: [] } } : signedOut(path),
    );
    render(<App />);

    expect(await screen.findByText(/No sign-in provider is configured/)).toBeDefined();
  });
});

describe("signed out, with a sign-in proxy", () => {
  function proxySignedOut(providers = [{ id: "proxy", label: "Company sign-in" }]) {
    return (path: string) =>
      path === "/api/auth-providers" ? { body: { providers, signOutUrl: null } } : signedOut(path);
  }

  const PROXY_ROUTE = "/api/auth/proxy/sign-in?callbackURL=";

  test("goes straight to the proxy, coming back to the page asked for", async () => {
    window.history.replaceState(null, "", "/a/artifact-1");
    const visited = captureNavigation();
    stubFetch(proxySignedOut());
    render(<App />);

    await screen.findByRole("button", { name: "Continue with Company sign-in" });
    expect(visited).toEqual([`${PROXY_ROUTE}%2Fa%2Fartifact-1`]);
  });

  test("tries only once, so a proxy that cannot sign the person in does not loop", async () => {
    window.sessionStorage.setItem("portego.proxy-sign-in", String(Date.now()));
    const visited = captureNavigation();
    stubFetch(proxySignedOut());
    render(<App />);

    expect(
      await screen.findByRole("button", { name: "Continue with Company sign-in" }),
    ).toBeDefined();
    expect(visited).toEqual([]);
  });

  test("stays on the page after a refusal, and explains it", async () => {
    window.history.replaceState(null, "", "/?error=ACCOUNT_NOT_LINKED");
    const visited = captureNavigation();
    stubFetch(proxySignedOut());
    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "already signs in another way",
    );
    expect(visited).toEqual([]);
  });

  test("leaves the choice to the person when another provider is offered too", async () => {
    const visited = captureNavigation();
    stubFetch(
      proxySignedOut([
        { id: "google", label: "Google" },
        { id: "proxy", label: "Company sign-in" },
      ]),
    );
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Continue with Company sign-in" }));
    expect(visited).toEqual([`${PROXY_ROUTE}%2F`]);
  });

  test("ends the proxy's session on sign-out, so it does not sign the person back in", async () => {
    const visited = captureNavigation();
    let signedOutYet = false;
    stubFetch((path) => {
      if (path === "/api/auth/sign-out") signedOutYet = true;
      if (path === "/api/auth-providers") {
        return {
          body: {
            providers: [{ id: "proxy", label: "Company sign-in" }],
            signOutUrl: "https://sso.acme.example/oauth2/sign_out",
          },
        };
      }
      return signedOutYet ? signedOut(path) : signedIn(path);
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Profile" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(visited).toEqual(["https://sso.acme.example/oauth2/sign_out"]));
  });

  test("does not sign the person back in when the proxy's sign-out returns to the app", async () => {
    const visited = captureNavigation();
    let signedOutYet = false;
    stubFetch((path) => {
      if (path === "/api/auth/sign-out") signedOutYet = true;
      if (path === "/api/auth-providers") {
        return {
          body: {
            providers: [{ id: "proxy", label: "Company sign-in" }],
            signOutUrl: "https://sso.acme.example/oauth2/sign_out",
          },
        };
      }
      return signedOutYet ? signedOut(path) : signedIn(path);
    });
    const first = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Profile" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(visited).toEqual(["https://sso.acme.example/oauth2/sign_out"]));

    // The proxy sends the browser back to the app. A new tab has empty session storage.
    first.unmount();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    render(<App />);

    expect(
      await screen.findByRole("button", { name: "Continue with Company sign-in" }),
    ).toBeDefined();
    expect(visited).toEqual(["https://sso.acme.example/oauth2/sign_out"]);
  });

  test("signs in automatically again once the person has signed in after a sign-out", async () => {
    window.localStorage.setItem("portego.signed-out", "1");
    stubFetch(signedIn);
    const first = render(<App />);
    await screen.findByText("Sales chart");
    first.unmount();

    const visited = captureNavigation();
    stubFetch(proxySignedOut());
    render(<App />);

    await screen.findByRole("button", { name: "Continue with Company sign-in" });
    expect(visited).toEqual([`${PROXY_ROUTE}%2F`]);
  });

  test("shows the signed-out page when the sign-out URL cannot be read", async () => {
    const visited = captureNavigation();
    let signedOutYet = false;
    let failed = false;
    stubFetch((path) => {
      if (path === "/api/auth/sign-out") signedOutYet = true;
      if (signedOutYet && path === "/api/auth-providers" && !failed) {
        failed = true;
        return {
          status: 503,
          body: { error: { code: "UNAVAILABLE", message: "Try again later." } },
        };
      }
      if (signedOutYet) return proxySignedOut()(path);
      return signedIn(path);
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Profile" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(
      await screen.findByRole("button", { name: "Continue with Company sign-in" }),
    ).toBeDefined();
    expect(visited).toEqual([]);
  });

  test("without a proxy sign-out URL, stays signed out until the person signs in again", async () => {
    const visited = captureNavigation();
    let signedOutYet = false;
    stubFetch((path) => {
      if (path === "/api/auth/sign-out") signedOutYet = true;
      if (signedOutYet) return proxySignedOut()(path);
      return signedIn(path);
    });
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Profile" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(
      await screen.findByRole("button", { name: "Continue with Company sign-in" }),
    ).toBeDefined();
    expect(visited).toEqual([]);
  });
});

describe("signed in", () => {
  test("shows the gallery and who is signed in", async () => {
    stubFetch(signedIn);
    render(<App />);

    expect(await screen.findByText("Sales chart")).toBeDefined();
    // With no avatar uploaded, the account button shows the email's initial.
    expect(screen.getByRole("button", { name: "Profile" }).textContent).toContain("P");
  });

  test("opens the profile from the account button, and signs out from there", async () => {
    let signedOutYet = false;
    stubFetch((path) => {
      if (path === "/api/auth/sign-out") signedOutYet = true;
      if (signedOutYet) return signedOut(path);
      return signedIn(path);
    });
    render(<App />);

    const account = await screen.findByRole("button", { name: "Profile" });
    expect(account.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(account);

    expect(await screen.findByRole("heading", { name: "Profile" })).toBeDefined();
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByText("person@acme.example")).toBeDefined();
    expect(screen.getByRole("button", { name: "Profile" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("button", { name: "Continue with Google" })).toBeDefined();
  });

  test("a GitHub connection that failed is reported on the profile, not as a sign-in refusal", async () => {
    window.history.replaceState(null, "", "/profile?github=error&error=access_denied");
    stubFetch((path) => {
      if (path === "/api/me") {
        return {
          body: { ...SIGNED_IN, features: { privateArtifacts: true, githubAccounts: true } },
        };
      }
      if (path === "/api/me/github-accounts") {
        return { body: { accounts: [], canDisconnect: false } };
      }
      return signedIn(path);
    });
    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Access was not granted on GitHub. No account was connected.",
    );
    expect(window.location.search).toBe("");
  });

  test("opens the upload dialog from the gallery", async () => {
    stubFetch(signedIn);
    render(<App />);

    (await screen.findByRole("button", { name: "Upload" })).click();
    expect(await screen.findByRole("dialog")).toBeDefined();
  });

  test("reads the search term from the URL, so a link reproduces the view", async () => {
    window.history.replaceState(null, "", "/?q=latency");
    const requested: string[] = [];
    stubFetch((path) => {
      requested.push(path);
      return signedIn(path);
    });
    render(<App />);

    await screen.findByText("Sales chart");
    expect(requested.some((path) => path.includes("q=latency"))).toBe(true);
    expect((screen.getByLabelText("Search everything") as HTMLInputElement).value).toBe("latency");
  });
});

describe("trash", () => {
  test("opens at /trash beside the folders, with the Trash row marked", async () => {
    window.history.replaceState(null, "", "/trash");
    stubFetch((path) =>
      path === "/api/trash" ? { body: { folders: [], artifacts: [] } } : signedIn(path),
    );
    render(<App />);

    expect(await screen.findByText("The trash is empty.")).toBeDefined();
    const row = await screen.findByRole("button", { name: "Trash" });
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "All artifacts" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });
  test("goes to the artifact's folder after a delete on its page, with the undo bar", async () => {
    window.history.replaceState(null, "", "/a/artifact-1");
    const filed = artifact({ folder: { id: "lampo", name: "Lampo", parentId: null } });
    stubFetch((path, init) => {
      if (init?.method === "POST") return { body: {} };
      if (path === "/api/artifacts/artifact-1") return { body: { artifact: filed } };
      return signedIn(path);
    });
    render(<App />);

    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    await userEvent.click(
      within(screen.getByRole("dialog", { name: "More actions" })).getByRole("button", {
        name: "Delete",
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete artifact" }));

    expect(await screen.findByText(`${filed.title} moved to the trash.`)).toBeDefined();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
    expect(window.location.pathname + window.location.search).toBe("/?folder=lampo");
  });
});

describe("artifact", () => {
  test("frames the artifact under the masthead", async () => {
    window.history.replaceState(null, "", "/a/artifact-1");
    stubFetch(signedIn);
    render(<App />);

    const frame = await screen.findByTitle("Preview of Sales chart");
    // Still the same sandboxed frame on the content host. Framing it is what
    // keeps the document from navigating the tab away.
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toBe("http://127.0.0.1:5173/preview/token");
    // The masthead stays, so the account the artifact was opened under is real
    // application chrome, outside the frame.
    expect(screen.getByRole("button", { name: "Profile" })).toBeDefined();
  });

  test("names the tab after the artifact, which is the only label it has", async () => {
    window.history.replaceState(null, "", "/a/artifact-1");
    stubFetch(signedIn);
    render(<App />);

    await screen.findByTitle("Preview of Sales chart");
    expect(document.title).toBe("Sales chart");
  });

  test("opens the panel on the version a link points at, and drops it from the address", async () => {
    window.history.replaceState(null, "", "/a/artifact-1?version=v1");
    stubFetch((path) =>
      path === "/api/artifacts/artifact-1/versions"
        ? {
            body: {
              versions: [
                {
                  id: "v1",
                  number: 1,
                  originalFilename: "chart.html",
                  sha256: "a".repeat(64),
                  byteSize: 2048,
                  creator: { id: "user-1", name: "A Person", email: "person@acme.example" },
                  createdAt: new Date().toISOString(),
                  inApp: false,
                  fromMarkdown: false,
                },
              ],
            },
          }
        : signedIn(path),
    );
    render(<App />);

    const row = await screen.findByRole("button", { name: /^Version 1/ });
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(window.location.pathname + window.location.search).toBe("/a/artifact-1");
  });

  test("opens the panel on the comment a link points at, and drops it from the address", async () => {
    window.history.replaceState(null, "", "/a/artifact-1?comment=comment-1");
    stubFetch((path) =>
      path === "/api/artifacts/artifact-1/comments"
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
                  versionId: "artifact-1",
                  versionNumber: 1,
                  inApp: true,
                  fromMarkdown: false,
                  reactions: [],
                },
              ],
            },
          }
        : signedIn(path),
    );
    render(<App />);

    await screen.findByText("See this");
    expect(document.getElementById("comment-comment-1")?.className).toContain("focused");
    expect(window.location.pathname + window.location.search).toBe("/a/artifact-1");
  });

  test("says so when the artifact cannot be loaded", async () => {
    window.history.replaceState(null, "", "/a/artifact-1");
    stubFetch((path) =>
      path === "/api/artifacts/artifact-1"
        ? { status: 404, body: { error: { code: "NOT_FOUND", message: "No such artifact." } } }
        : signedIn(path),
    );
    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toContain("No such artifact.");
  });
});

describe("failures", () => {
  test("offers a retry when the server cannot be reached", async () => {
    stubFetchWith(() => Promise.reject(new Error("offline")));
    render(<App />);

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });
});

describe("service accounts", () => {
  /** Signed in, with the feature and the admin flag as given. */
  function session(options: { serviceAccounts: boolean; admin: boolean }) {
    return (path: string) => {
      if (path === "/api/me") {
        return {
          body: {
            ...SIGNED_IN,
            user: { ...SIGNED_IN.user, admin: options.admin },
            features: { ...SIGNED_IN.features, serviceAccounts: options.serviceAccounts },
          },
        };
      }
      if (path === "/api/service-accounts") return { body: { accounts: [] } };
      return signedIn(path);
    };
  }

  test("an admin reaches the accounts from the profile", async () => {
    window.history.replaceState(null, "", "/profile");
    stubFetch(session({ serviceAccounts: true, admin: true }));
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Service accounts" }));
    expect(await screen.findByRole("heading", { name: "Service accounts" })).toBeDefined();
    expect(window.location.pathname).toBe("/settings/service-accounts");
  });

  test("someone who is not an admin is told so on an approval link", async () => {
    window.history.replaceState(null, "", "/settings/service-accounts/approve/enrollment-1");
    stubFetch(session({ serviceAccounts: true, admin: false }));
    render(<App />);

    expect(await screen.findByText(/Only an administrator/)).toBeDefined();
  });

  test("the pages do not exist when the deployment has service accounts off", async () => {
    window.history.replaceState(null, "", "/settings/service-accounts");
    stubFetch(session({ serviceAccounts: false, admin: true }));
    render(<App />);

    expect(await screen.findByText("That page does not exist.")).toBeDefined();
  });

  test("the profile offers no link when the deployment has service accounts off", async () => {
    window.history.replaceState(null, "", "/profile");
    stubFetch(session({ serviceAccounts: false, admin: true }));
    render(<App />);

    await screen.findByRole("heading", { name: "Profile" });
    expect(screen.queryByRole("button", { name: "Service accounts" })).toBeNull();
  });
});
