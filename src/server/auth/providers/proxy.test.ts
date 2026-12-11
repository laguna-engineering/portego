import { describe, expect, test } from "bun:test";
import { proxyProvider, readProxySettings } from "./proxy.ts";

const SECRET = "proxy-secret-proxy-secret-proxy-secret";

function missing(env: Record<string, string>): string[] {
  const result = readProxySettings(env);
  return result.ok ? [] : result.missing;
}

describe("proxy settings", () => {
  test("defaults to the headers oauth2-proxy sends and stores subjects as proxy accounts", () => {
    const result = readProxySettings({ AUTH_PROXY_SECRET: SECRET });
    expect(result).toEqual({
      ok: true,
      settings: {
        secret: SECRET,
        accountProvider: "proxy",
        subjectHeader: "x-auth-request-user",
        emailHeader: "x-auth-request-email",
      },
    });
  });

  test("cannot be enabled without a secret, so no request can claim an identity", () => {
    expect(missing({})).toEqual(["AUTH_PROXY_SECRET"]);
  });

  test("refuses a short secret", () => {
    expect(missing({ AUTH_PROXY_SECRET: "short" })).toEqual([
      "AUTH_PROXY_SECRET (at least 32 characters)",
    ]);
  });

  test("refuses the secret header as an identity header", () => {
    expect(
      missing({ AUTH_PROXY_SECRET: SECRET, AUTH_PROXY_EMAIL_HEADER: "X-Portego-Proxy-Secret" }),
    ).toHaveLength(1);
  });

  test("refuses a value that is not a header name", () => {
    expect(
      missing({ AUTH_PROXY_SECRET: SECRET, AUTH_PROXY_SUBJECT_HEADER: "x user: 1" }),
    ).toHaveLength(1);
  });

  test("refuses the same header for the subject and the email", () => {
    expect(
      missing({
        AUTH_PROXY_SECRET: SECRET,
        AUTH_PROXY_SUBJECT_HEADER: "X-Auth-Request-Email",
      }),
    ).toEqual(["AUTH_PROXY_SUBJECT_HEADER (must differ from AUTH_PROXY_EMAIL_HEADER)"]);
  });

  test("stores subjects under google or oidc only when the deployment says so", () => {
    const result = readProxySettings({
      AUTH_PROXY_SECRET: SECRET,
      AUTH_PROXY_ACCOUNT_PROVIDER: "Google",
    });
    expect(result.ok && result.settings.accountProvider).toBe("google");
    expect(missing({ AUTH_PROXY_SECRET: SECRET, AUTH_PROXY_ACCOUNT_PROVIDER: "github" })).toEqual([
      "AUTH_PROXY_ACCOUNT_PROVIDER (one of proxy, google, oidc)",
    ]);
  });

  test("accepts an https sign-out URL, or http on a loopback host", () => {
    for (const url of ["https://sso.acme.example/oauth2/sign_out", "http://localhost:4180/x"]) {
      expect(missing({ AUTH_PROXY_SECRET: SECRET, AUTH_PROXY_SIGN_OUT_URL: url })).toEqual([]);
    }
    for (const url of ["http://sso.acme.example/oauth2/sign_out", "javascript:alert(1)", "/x"]) {
      expect(missing({ AUTH_PROXY_SECRET: SECRET, AUTH_PROXY_SIGN_OUT_URL: url })).toEqual([
        "AUTH_PROXY_SIGN_OUT_URL (must be an https URL)",
      ]);
    }
  });

  test("names every problem at once", () => {
    expect(
      missing({ AUTH_PROXY_ACCOUNT_PROVIDER: "github", AUTH_PROXY_SIGN_OUT_URL: "nope" }),
    ).toHaveLength(3);
  });

  test("shows the label the deployment configured", () => {
    const resolved = proxyProvider.resolve({
      AUTH_PROXY_SECRET: SECRET,
      AUTH_PROXY_LABEL: "Acme SSO",
    });
    expect(resolved.ok && resolved.label).toBe("Acme SSO");
  });
});
