import { expect } from "bun:test";
import type { Hono } from "hono";
import type { AppEnv } from "./middleware.ts";
import { buildGithubOptions } from "./providers/github.ts";
import type { ResolvedProvider } from "./providers/index.ts";

export const GITHUB: ResolvedProvider = {
  id: "github",
  label: "GitHub",
  wiring: {
    kind: "social",
    options: buildGithubOptions({ clientId: "test-id", clientSecret: "test-secret" }),
  },
};

export type GithubUser = { id: number; login: string; email: string; verified: boolean };

/**
 * Stands in for github.com and api.github.com, so Better Auth's real GitHub
 * code runs. An authorization code names the user it signs in as.
 */
export function fakeGithub(users: Record<string, GithubUser>) {
  const realFetch = globalThis.fetch;
  const failing = new Set<string>();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.href === "https://github.com/login/oauth/access_token") {
      const code = new URLSearchParams(await request.text()).get("code") ?? "";
      if (!users[code]) return Response.json({ error: "bad_verification_code" });
      return Response.json({ access_token: `token-${code}`, token_type: "bearer", scope: "" });
    }
    if (url.origin === "https://api.github.com") {
      const code = (request.headers.get("authorization") ?? "").replace(/^Bearer token-/i, "");
      const user = users[code];
      if (!user) return new Response("Bad credentials", { status: 401 });
      if (url.pathname === "/user") {
        if (failing.has(code) && request.headers.get("user-agent") === "Portego") {
          return new Response("Server error", { status: 502 });
        }
        return Response.json({
          id: user.id,
          login: user.login,
          name: null,
          email: null,
          avatar_url: "",
        });
      }
      if (url.pathname === "/user/emails") {
        return Response.json([{ email: user.email, primary: true, verified: user.verified }]);
      }
    }
    return realFetch(input, init);
  }) as typeof fetch;
  return {
    users,
    /** Fails Portego's own login lookup for this code. Better Auth's read still works. */
    failLoginLookup: (code: string) => failing.add(code),
    restore: () => {
      globalThis.fetch = realFetch;
    },
  };
}

export function cookiesFrom(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0] ?? "")
    .join("; ");
}

/** Comes back from GitHub with `code`, after `started` sent the browser there. */
export async function returnFromGithub(
  app: Hono<AppEnv>,
  starting: Response | Promise<Response>,
  code: string,
  session = "",
): Promise<Response> {
  const started = await starting;
  expect(started.status).toBe(200);
  const { url } = (await started.json()) as { url: string };
  const target = new URL(url);
  const callback = new URL(target.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", target.searchParams.get("state") ?? "");
  return app.request(callback.href, {
    redirect: "manual",
    headers: { cookie: `${session}; ${cookiesFrom(started)}` },
  });
}
