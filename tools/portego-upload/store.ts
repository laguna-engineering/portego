/**
 * The credentials file: one token per deployment, and each build's default
 * deployment for when PORTEGO_ORIGIN does not name one. Portego and every
 * company's build of it share the file.
 */

import { type Brand, DEFAULT_BRAND } from "./brand.ts";

export type Token = {
  accessToken: string;
  refreshToken?: string;
  /** Unix seconds. */
  expiresAt: number;
  /** The public key (`x`) of the service key that got this token, if one did. */
  keyId?: string;
};

export type Store = {
  /** Portego's default. */
  defaultOrigin?: string;
  /** A company build's default, by slug. */
  defaultOrigins?: Record<string, string>;
  tokens: Record<string, Token>;
};

type Build = Pick<Brand, "slug" | "origin">;

function ownDefault(store: Store, brand: Build): string | undefined {
  return brand.slug === DEFAULT_BRAND.slug
    ? store.defaultOrigin
    : store.defaultOrigins?.[brand.slug];
}

/** The file as written before it held more than one deployment. */
type SingleOriginFile = Token & { origin: string };

export function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

/** Unreadable content is an empty store, which asks for a sign-in. */
export function parseStore(text: string | null): Store {
  if (text === null) return { tokens: {} };
  try {
    const parsed = JSON.parse(text) as Partial<Store> & Partial<SingleOriginFile>;
    if (typeof parsed.origin === "string" && typeof parsed.accessToken === "string") {
      const { origin, ...token } = parsed as SingleOriginFile;
      return { defaultOrigin: origin, tokens: { [origin]: token } };
    }
    return {
      defaultOrigin: parsed.defaultOrigin,
      defaultOrigins: parsed.defaultOrigins,
      tokens: parsed.tokens ?? {},
    };
  } catch {
    return { tokens: {} };
  }
}

/**
 * PORTEGO_ORIGIN wins, so a project can point at another deployment without
 * changing the default that every other project uses. A company's build never
 * reads Portego's default, which can name another company's deployment. Older
 * versions kept the build's own default there, and also drop `defaultOrigins`
 * when they write the file.
 */
export function resolveOrigin(sources: {
  env?: string;
  argument?: string;
  store: Store;
  brand: Build;
}): string | undefined {
  const origin =
    sources.env ||
    sources.argument ||
    ownDefault(sources.store, sources.brand) ||
    sources.brand.origin;
  return origin ? normalizeOrigin(origin) : undefined;
}

/**
 * Portego's first sign-in becomes its default. A company's build stores a
 * default only when asked to: a sign-in under PORTEGO_ORIGIN would make one
 * project's deployment the default for every project, and a stored built-in
 * deployment would keep people on it after a newer build names another.
 */
export function withToken(
  store: Store,
  origin: string,
  token: Token,
  options: { makeDefault: boolean; brand: Build },
): Store {
  const tokens = { ...store.tokens, [origin]: token };
  if (options.brand.slug === DEFAULT_BRAND.slug) {
    const defaultOrigin = options.makeDefault ? origin : (store.defaultOrigin ?? origin);
    return { ...store, defaultOrigin, tokens };
  }
  if (!options.makeDefault) return { ...store, tokens };
  return {
    ...store,
    defaultOrigins: { ...store.defaultOrigins, [options.brand.slug]: origin },
    tokens,
  };
}
