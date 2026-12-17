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

export const githubProvider: ProviderDefinition = {
  id: "github",
  defaultLabel: "GitHub",
  resolve(source) {
    const result = readGithubSettings(source);
    if (!result.ok) return result;
    return { ok: true, wiring: { kind: "social", options: buildGithubOptions(result.settings) } };
  },
};
