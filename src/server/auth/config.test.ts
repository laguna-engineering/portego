import { describe, expect, test } from "bun:test";
import { type Env, parseEnv } from "../env.ts";
import { parseAuthConfig, publicProviders } from "./config.ts";

const google = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };
const allowed = { AUTH_ALLOWED_EMAIL_DOMAINS: "acme.example" };

function env(overrides: Partial<Record<string, string>> = {}): Env {
  return parseEnv({ ...overrides });
}

describe("parseAuthConfig", () => {
  test("enables the providers the deployment listed", () => {
    const config = parseAuthConfig(env(), { AUTH_PROVIDERS: "google", ...google, ...allowed });
    expect(config.providers.map((provider) => provider.id)).toEqual(["google"]);
  });

  test("refuses to start when an enabled provider has no credentials", () => {
    expect(() => parseAuthConfig(env(), { AUTH_PROVIDERS: "google", ...allowed })).toThrow(
      /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/,
    );
  });

  test("enables Microsoft and GitHub next to Google, in the order the deployment listed", () => {
    const config = parseAuthConfig(env(), {
      AUTH_PROVIDERS: "google,microsoft,github",
      ...google,
      MICROSOFT_CLIENT_ID: "id",
      MICROSOFT_CLIENT_SECRET: "secret",
      MICROSOFT_TENANT_ID: "organizations",
      GITHUB_CLIENT_ID: "id",
      GITHUB_CLIENT_SECRET: "secret",
      ...allowed,
    });
    expect(publicProviders(config)).toEqual([
      { id: "google", label: "Google" },
      { id: "microsoft", label: "Microsoft" },
      { id: "github", label: "GitHub" },
    ]);
  });

  test("refuses to start when Microsoft has no tenant, instead of defaulting to any tenant", () => {
    expect(() =>
      parseAuthConfig(env(), {
        AUTH_PROVIDERS: "microsoft",
        MICROSOFT_CLIENT_ID: "id",
        MICROSOFT_CLIENT_SECRET: "secret",
        ...allowed,
      }),
    ).toThrow(/MICROSOFT_TENANT_ID/);
  });

  test("refuses to start on a provider id this build does not have", () => {
    expect(() => parseAuthConfig(env(), { AUTH_PROVIDERS: "okta", ...allowed })).toThrow(/okta/);
  });

  test("refuses to start with no admission policy, which would admit nobody", () => {
    expect(() => parseAuthConfig(env(), { AUTH_PROVIDERS: "google", ...google })).toThrow(
      /AUTH_ALLOWED_EMAIL_DOMAINS/,
    );
  });

  test("requires open admission to be explicit", () => {
    const config = parseAuthConfig(env(), {
      AUTH_PROVIDERS: "google",
      ...google,
      AUTH_ALLOW_ALL_AUTHENTICATED: "true",
    });
    expect(config.admission).toEqual({ kind: "all-authenticated" });
  });

  test("rejects a contradictory policy instead of silently preferring one", () => {
    expect(() =>
      parseAuthConfig(env(), {
        AUTH_PROVIDERS: "google",
        ...google,
        ...allowed,
        AUTH_ALLOW_ALL_AUTHENTICATED: "true",
      }),
    ).toThrow(/both set/);
  });

  test("rejects a value that is neither true nor false, which could read as off", () => {
    expect(() =>
      parseAuthConfig(env(), { ...allowed, AUTH_ALLOW_ALL_AUTHENTICATED: "yes" }),
    ).toThrow(/AUTH_ALLOW_ALL_AUTHENTICATED/);
  });

  test("reports every problem at once, so one restart shows the whole picture", () => {
    let message = "";
    try {
      parseAuthConfig(env(), { AUTH_PROVIDERS: "google" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("GOOGLE_CLIENT_ID");
    expect(message).toContain("AUTH_ALLOWED_EMAIL_DOMAINS");
  });

  test("refuses to start a production deployment with no provider to sign in with", () => {
    const production = env({
      NODE_ENV: "production",
      SESSION_SECRET: "s".repeat(32),
      APP_URL: "https://share.acme.example",
      CONTENT_URL: "https://content.share.acme.example",
    });
    expect(() => parseAuthConfig(production, allowed)).toThrow(/AUTH_PROVIDERS/);
  });

  test("uses secure cookies only in production, so development over http still works", () => {
    expect(parseAuthConfig(env(), allowed).useSecureCookies).toBe(false);
    const production = env({
      NODE_ENV: "production",
      SESSION_SECRET: "s".repeat(32),
      APP_URL: "https://share.acme.example",
      CONTENT_URL: "https://content.share.acme.example",
    });
    const config = parseAuthConfig(production, { AUTH_PROVIDERS: "google", ...google, ...allowed });
    expect(config.useSecureCookies).toBe(true);
    expect(config.secret).toBe("s".repeat(32));
  });
});

describe("service accounts", () => {
  test("are off unless SERVICE_ACCOUNTS=true", () => {
    expect(parseAuthConfig(env(), allowed).serviceAccounts).toBe(false);
    const config = parseAuthConfig(env({ SERVICE_ACCOUNTS: "true" }), {
      ...allowed,
      PORTEGO_ADMINS: "Admin@Acme.Example, admin@acme.example",
    });
    expect(config.serviceAccounts).toBe(true);
    expect(config.admins).toEqual(["admin@acme.example"]);
  });

  // Nobody could approve an agent, so the feature would be on and unusable.
  test("refuse to start without an admin", () => {
    expect(() => parseAuthConfig(env({ SERVICE_ACCOUNTS: "true" }), allowed)).toThrow(
      /PORTEGO_ADMINS/,
    );
  });

  test("refuse an admin entry that is not an address", () => {
    expect(() => parseAuthConfig(env(), { ...allowed, PORTEGO_ADMINS: "admin" })).toThrow(
      /PORTEGO_ADMINS contains "admin"/,
    );
  });
});

describe("publicProviders", () => {
  test("exposes the id and label only, never the client credentials", () => {
    const config = parseAuthConfig(env(), { AUTH_PROVIDERS: "google", ...google, ...allowed });
    expect(publicProviders(config)).toEqual([{ id: "google", label: "Google" }]);
    expect(JSON.stringify(publicProviders(config))).not.toContain("secret");
  });
});
