import { describe, expect, test } from "bun:test";
import {
  buildMicrosoftOptions,
  microsoftEmailVerified,
  readMicrosoftSettings,
} from "./microsoft.ts";

const tenant = "11111111-2222-3333-4444-555555555555";

describe("microsoftEmailVerified", () => {
  test("trusts the email of a user in the configured tenant", () => {
    expect(microsoftEmailVerified({ tid: tenant }, tenant)).toBe(true);
  });

  test("refuses a user from another tenant, whose admin could set any address", () => {
    expect(microsoftEmailVerified({ tid: "99999999-2222-3333-4444-555555555555" }, tenant)).toBe(
      false,
    );
  });

  test("multi-tenant ignores the tenant and needs the domain-verified claim", () => {
    expect(microsoftEmailVerified({ tid: tenant }, "organizations")).toBe(false);
    expect(microsoftEmailVerified({ tid: tenant, xms_edov: true }, "organizations")).toBe(true);
    expect(microsoftEmailVerified({ tid: tenant, xms_edov: "true" }, "common")).toBe(false);
  });
});

describe("readMicrosoftSettings", () => {
  const credentials = { MICROSOFT_CLIENT_ID: "id", MICROSOFT_CLIENT_SECRET: "secret" };

  test("names every missing setting at once, the tenant included", () => {
    expect(readMicrosoftSettings({})).toEqual({
      ok: false,
      missing: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "MICROSOFT_TENANT_ID"],
    });
  });

  test("lowercases the tenant GUID, because the tid claim is lowercase", () => {
    const result = readMicrosoftSettings({
      ...credentials,
      MICROSOFT_TENANT_ID: tenant.toUpperCase(),
    });
    expect(result).toEqual({
      ok: true,
      settings: { clientId: "id", clientSecret: "secret", tenantId: tenant },
    });
  });

  test("accepts the multi-tenant settings", () => {
    for (const value of ["organizations", "common"]) {
      expect(readMicrosoftSettings({ ...credentials, MICROSOFT_TENANT_ID: value }).ok).toBe(true);
    }
  });

  test("refuses a domain-form tenant and consumers, which no tid check can match", () => {
    for (const value of ["acme.onmicrosoft.com", "consumers"]) {
      const result = readMicrosoftSettings({ ...credentials, MICROSOFT_TENANT_ID: value });
      expect(result.ok).toBe(false);
    }
  });
});

describe("buildMicrosoftOptions", () => {
  test("maps a token from another tenant as unverified, so admission refuses it", async () => {
    const options = buildMicrosoftOptions({
      clientId: "id",
      clientSecret: "secret",
      tenantId: tenant,
    });
    const mapped = await options.mapProfileToUser?.({
      tid: "99999999-2222-3333-4444-555555555555",
      email: "person@acme.example",
      email_verified: true,
    } as Parameters<NonNullable<typeof options.mapProfileToUser>>[0]);
    expect(mapped?.emailVerified).toBe(false);
  });
});
