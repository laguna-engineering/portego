import type { EnvSource } from "../../env.ts";
import type { ResolvedProvider } from "./index.ts";
import type { ProviderDefinition } from "./types.ts";

export const PROXY_PROVIDER_ID = "proxy";

/**
 * The header that proves a request came through the operator's sign-in proxy.
 * Fixed, so the proxy example in the docs is the same for every deployment.
 */
export const PROXY_SECRET_HEADER = "x-portego-proxy-secret";

/** Matches oauth2-proxy, which sends the provider's `sub` in this header. */
const DEFAULT_SUBJECT_HEADER = "x-auth-request-user";
const DEFAULT_EMAIL_HEADER = "x-auth-request-email";
const MIN_SECRET_LENGTH = 32;

/**
 * Provider ids a proxy subject can be stored under. `google` or `oidc` says the
 * proxy signs in with that same identity provider and sends its `sub`, so a
 * person who already signed in there keeps their account.
 */
const ACCOUNT_PROVIDERS = [PROXY_PROVIDER_ID, "google", "oidc"] as const;

export type ProxySettings = {
  secret: string;
  /** The account provider id the subject is stored under. */
  accountProvider: (typeof ACCOUNT_PROVIDERS)[number];
  /** Lowercased header names. */
  subjectHeader: string;
  emailHeader: string;
  nameHeader?: string;
  /** Where sign-out sends the browser, so the proxy session ends too. */
  signOutUrl?: string;
  label?: string;
};

const HEADER_NAME = /^[A-Za-z0-9-]+$/;

/** https, or http on a loopback host for local development. */
function isSignOutUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export function readProxySettings(
  source: EnvSource,
): { ok: true; settings: ProxySettings } | { ok: false; missing: string[] } {
  const missing: string[] = [];

  const secret = source.AUTH_PROXY_SECRET?.trim() ?? "";
  if (secret === "") missing.push("AUTH_PROXY_SECRET");
  else if (secret.length < MIN_SECRET_LENGTH) {
    missing.push(`AUTH_PROXY_SECRET (at least ${MIN_SECRET_LENGTH} characters)`);
  }

  const header = (name: string, fallback?: string): string | undefined => {
    const value = source[name]?.trim() || fallback;
    if (value === undefined) return undefined;
    if (!HEADER_NAME.test(value) || value.toLowerCase() === PROXY_SECRET_HEADER) {
      missing.push(`${name} (must be a header name other than ${PROXY_SECRET_HEADER})`);
      return undefined;
    }
    return value.toLowerCase();
  };
  const subjectHeader = header("AUTH_PROXY_SUBJECT_HEADER", DEFAULT_SUBJECT_HEADER);
  const emailHeader = header("AUTH_PROXY_EMAIL_HEADER", DEFAULT_EMAIL_HEADER);
  const nameHeader = header("AUTH_PROXY_NAME_HEADER");
  if (subjectHeader && subjectHeader === emailHeader) {
    missing.push("AUTH_PROXY_SUBJECT_HEADER (must differ from AUTH_PROXY_EMAIL_HEADER)");
  }

  const accountProvider = source.AUTH_PROXY_ACCOUNT_PROVIDER?.trim().toLowerCase() || "proxy";
  const knownAccountProvider = ACCOUNT_PROVIDERS.find((id) => id === accountProvider);
  if (!knownAccountProvider) {
    missing.push(`AUTH_PROXY_ACCOUNT_PROVIDER (one of ${ACCOUNT_PROVIDERS.join(", ")})`);
  }

  const signOutUrl = source.AUTH_PROXY_SIGN_OUT_URL?.trim() || undefined;
  if (signOutUrl && !isSignOutUrl(signOutUrl)) {
    missing.push("AUTH_PROXY_SIGN_OUT_URL (must be an https URL)");
  }

  if (missing.length > 0 || !subjectHeader || !emailHeader || !knownAccountProvider) {
    return { ok: false, missing };
  }

  const label = source.AUTH_PROXY_LABEL?.trim() || undefined;
  return {
    ok: true,
    settings: {
      secret,
      accountProvider: knownAccountProvider,
      subjectHeader,
      emailHeader,
      ...(nameHeader ? { nameHeader } : {}),
      ...(signOutUrl ? { signOutUrl } : {}),
      ...(label ? { label } : {}),
    },
  };
}

/**
 * Sign-in through the operator's reverse proxy: the proxy signs the person in
 * and sends their identity in request headers, which Portego trusts only with
 * the shared secret. See docs/authentication.md.
 */
export const proxyProvider: ProviderDefinition = {
  id: PROXY_PROVIDER_ID,
  defaultLabel: "Company sign-in",
  resolve: (source) => {
    const result = readProxySettings(source);
    if (!result.ok) return result;
    return {
      ok: true,
      wiring: { kind: "proxy", options: result.settings },
      ...(result.settings.label ? { label: result.settings.label } : {}),
    };
  },
};

/** The provider ids whose accounts can sign in. A proxy may store its accounts under another id. */
export function signInProviderIds(providers: readonly ResolvedProvider[]): string[] {
  const proxy = proxySettingsOf(providers);
  return providers.map(({ id }) =>
    proxy && id === PROXY_PROVIDER_ID ? proxy.accountProvider : id,
  );
}

/** The proxy settings of a deployment that enabled the provider, or null. */
export function proxySettingsOf(providers: readonly ResolvedProvider[]): ProxySettings | null {
  for (const { wiring } of providers) {
    if (wiring.kind === "proxy") return wiring.options as ProxySettings;
  }
  return null;
}
