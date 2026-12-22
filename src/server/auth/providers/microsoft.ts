import type { MicrosoftEntraIDProfile, MicrosoftOptions } from "better-auth/social-providers";
import type { EnvSource } from "../../env.ts";
import type { ProviderDefinition } from "./types.ts";

const MULTI_TENANT = ["organizations", "common"] as const;
const TENANT_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type MicrosoftSettings = {
  clientId: string;
  clientSecret: string;
  /** A lowercase tenant GUID, or `organizations` or `common` for multi-tenant sign-in. */
  tenantId: string;
};

/**
 * Decides whether the email on a verified Entra ID token is trusted. Entra ID
 * lets a tenant admin set any address on a user, and sends no `email_verified`
 * claim by default.
 *
 * With one configured tenant, that tenant's admin is trusted for its own
 * users. With a multi-tenant setting, any tenant could claim any address, so
 * only the `xms_edov` optional claim (the tenant owns the email's domain)
 * counts.
 */
export function microsoftEmailVerified(
  profile: Pick<MicrosoftEntraIDProfile, "tid"> & { xms_edov?: unknown },
  tenantId: string,
): boolean {
  if ((MULTI_TENANT as readonly string[]).includes(tenantId)) return profile.xms_edov === true;
  return profile.tid === tenantId;
}

export function readMicrosoftSettings(
  source: EnvSource,
): { ok: true; settings: MicrosoftSettings } | { ok: false; missing: string[] } {
  const clientId = source.MICROSOFT_CLIENT_ID?.trim();
  const clientSecret = source.MICROSOFT_CLIENT_SECRET?.trim();
  const tenantId = source.MICROSOFT_TENANT_ID?.trim().toLowerCase();

  const missing: string[] = [];
  if (!clientId) missing.push("MICROSOFT_CLIENT_ID");
  if (!clientSecret) missing.push("MICROSOFT_CLIENT_SECRET");
  if (!tenantId) missing.push("MICROSOFT_TENANT_ID");
  if (!clientId || !clientSecret || !tenantId) return { ok: false, missing };

  // A domain-form tenant would never equal the token's `tid` claim, and
  // `consumers` has no tenant whose admin could vouch for an address.
  if (!TENANT_GUID.test(tenantId) && !(MULTI_TENANT as readonly string[]).includes(tenantId)) {
    return {
      ok: false,
      missing: ["MICROSOFT_TENANT_ID (must be a tenant GUID, organizations, or common)"],
    };
  }

  return { ok: true, settings: { clientId, clientSecret, tenantId } };
}

export function buildMicrosoftOptions(settings: MicrosoftSettings): MicrosoftOptions {
  return {
    clientId: settings.clientId,
    clientSecret: settings.clientSecret,
    tenantId: settings.tenantId,
    prompt: "select_account",
    // Sign-in needs the id token only. The default scopes add Graph access
    // (User.Read) and a refresh token, which would then be stored.
    disableDefaultScope: true,
    scope: ["openid", "profile", "email"],
    // Avoids a Graph call per sign-in and a data URI on the user row. The
    // client does not show the provider's picture.
    disableProfilePhoto: true,
    // Replaces Better Auth's own verified-email rule, which trusts claims any
    // tenant can set. An unverified identity is refused by the admission policy.
    mapProfileToUser: (profile) => ({
      emailVerified: microsoftEmailVerified(profile, settings.tenantId),
    }),
  };
}

export const microsoftProvider: ProviderDefinition = {
  id: "microsoft",
  defaultLabel: "Microsoft",
  resolve(source) {
    const result = readMicrosoftSettings(source);
    if (!result.ok) return result;
    return {
      ok: true,
      wiring: { kind: "social", options: buildMicrosoftOptions(result.settings) },
    };
  },
};
