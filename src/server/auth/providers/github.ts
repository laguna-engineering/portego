import type { GithubOptions } from "better-auth/social-providers";
import type { EnvSource } from "../../env.ts";
import type { ProviderDefinition } from "./types.ts";

export type GithubSettings = {
  clientId: string;
  clientSecret: string;
};

export function readGithubSettings(
  source: EnvSource,
): { ok: true; settings: GithubSettings } | { ok: false; missing: string[] } {
  const clientId = source.GITHUB_CLIENT_ID?.trim();
  const clientSecret = source.GITHUB_CLIENT_SECRET?.trim();

  const missing: string[] = [];
  if (!clientId) missing.push("GITHUB_CLIENT_ID");
  if (!clientSecret) missing.push("GITHUB_CLIENT_SECRET");
  if (!clientId || !clientSecret) return { ok: false, missing };

  return { ok: true, settings: { clientId, clientSecret } };
}

/**
 * No `mapProfileToUser`: Better Auth already marks the email verified from
 * GitHub's `/user/emails` list, and an override would replace that.
 */
export function buildGithubOptions(settings: GithubSettings): GithubOptions {
  return { clientId: settings.clientId, clientSecret: settings.clientSecret };
}

/** Null when GitHub does not answer: the login is only for display, so nothing waits on it. */
export async function fetchGithubLogin(accessToken: string): Promise<string | null> {
  try {
    const response = await fetch("https://api.github.com/user", {
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/vnd.github+json",
        // GitHub refuses API requests without a User-Agent.
        "user-agent": "Portego",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const { login } = (await response.json()) as { login?: unknown };
    if (typeof login !== "string" || login === "") throw new Error("GitHub returned no login");
    return login;
  } catch (error) {
    console.warn(`Could not read a GitHub login: ${(error as Error).message}`);
    return null;
  }
}

export const githubProvider: ProviderDefinition = {
  id: "github",
  defaultLabel: "GitHub",
  resolve(source) {
    const result = readGithubSettings(source);
    if (!result.ok) return result;
    return { ok: true, wiring: { kind: "social", options: buildGithubOptions(result.settings) } };
  },
};
