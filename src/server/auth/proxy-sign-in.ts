import { createHash, timingSafeEqual } from "node:crypto";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { handleOAuthUserInfo } from "better-auth/oauth2";
import type { BetterAuthPlugin } from "better-auth/types";
import * as z from "zod";
import { PROXY_SECRET_HEADER, type ProxySettings } from "./providers/proxy.ts";

/** Under Better Auth's base path, so the full path is /api/auth/proxy/sign-in. */
export const PROXY_SIGN_IN_PATH = "/proxy/sign-in";

const MAX_HEADER_LENGTH = 320;
const MAX_NAME_LENGTH = 200;

function sameSecret(given: string, expected: string): boolean {
  // Hashing first gives both sides the same length, so the comparison time
  // reveals nothing about the secret's length either.
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/**
 * One header value as the proxy sent it. `Headers.get` joins repeated headers
 * with ", ", so a comma or whitespace means the value is not a single
 * identifier and is refused rather than guessed at.
 */
function identifier(headers: Headers, name: string): string | null {
  const value = headers.get(name)?.trim() ?? "";
  if (value === "" || value.length > MAX_HEADER_LENGTH || /[\s,]/.test(value)) return null;
  return value;
}

function displayName(headers: Headers, name: string | undefined, email: string): string {
  const value = name ? headers.get(name)?.trim() : undefined;
  if (value && value.length <= MAX_NAME_LENGTH && !value.includes(",")) return value;
  return email.slice(0, email.indexOf("@"));
}

/**
 * The path and query to return to, on the app's own origin. Parsing against the
 * origin and comparing it catches `//host`, `/\host`, and the tabs and newlines
 * that URL parsing removes, which a check on the raw string would let through.
 */
function returnPath(value: string | undefined, origin: string): string {
  if (!value) return "/";
  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    return "/";
  }
  if (url.origin !== origin) return "/";
  return `${url.pathname}${url.search}`;
}

/**
 * Signs a person in from the identity that the operator's sign-in proxy sends.
 *
 * The proxy covers only this route. It signs the person in, then forwards the
 * request with their stable subject and verified email in headers, plus the
 * shared secret that proves the request came through it. This endpoint turns
 * that into an ordinary Better Auth session, so the admission and session hooks
 * run exactly as for any other provider, and every other route keeps using the
 * session cookie.
 */
export function proxySignIn(settings: ProxySettings): BetterAuthPlugin {
  return {
    id: "proxy-sign-in",
    endpoints: {
      proxySignIn: createAuthEndpoint(
        PROXY_SIGN_IN_PATH,
        { method: "GET", query: z.object({ callbackURL: z.string().optional() }) },
        async (ctx) => {
          const origin = new URL(ctx.context.baseURL).origin;
          const refuse = (code: string, reason: string): never => {
            // The reason goes to the server log, never a header value.
            ctx.context.logger.warn(`Refused proxy sign-in: ${reason}`);
            throw ctx.redirect(`${origin}/?error=${code}`);
          };

          const headers = ctx.headers ?? new Headers();
          const secret = headers.get(PROXY_SECRET_HEADER);
          if (!secret || !sameSecret(secret, settings.secret)) {
            refuse("PROXY_NOT_TRUSTED", "the request did not carry the proxy secret");
          }

          const subject = identifier(headers, settings.subjectHeader);
          const rawEmail = identifier(headers, settings.emailHeader);
          if (!subject || !rawEmail) {
            return refuse(
              "PROXY_IDENTITY_MISSING",
              "the proxy sent no single subject and email address",
            );
          }
          const email = rawEmail.toLowerCase();

          // The identity is the provider id plus the subject, never the email.
          // An existing user with this address and no account for this subject
          // signed in some other way: linking them by address would hand their
          // account to whoever holds the address now.
          const owner = await ctx.context.internalAdapter.findAccountOwnerByKey({
            providerId: settings.accountProvider,
            accountId: subject,
          });
          if (!owner) {
            const existing = await ctx.context.internalAdapter.findUserByEmail(email);
            if (existing) {
              refuse(
                "ACCOUNT_NOT_LINKED",
                `an account with this address exists but has no ${settings.accountProvider} identity for this subject; see AUTH_PROXY_ACCOUNT_PROVIDER`,
              );
            }
          }

          let result: Awaited<ReturnType<typeof handleOAuthUserInfo>>;
          try {
            result = await handleOAuthUserInfo(ctx, {
              userInfo: {
                id: subject,
                email,
                // The proxy's identity provider verified the address; the
                // secret is what lets Portego rely on that.
                emailVerified: true,
                name: displayName(headers, settings.nameHeader, email),
              },
              account: { providerId: settings.accountProvider, accountId: subject },
              requireExactAccountBinding: true,
              source: { method: "oauth", oauth: { providerId: settings.accountProvider } },
            });
          } catch (error) {
            // Admission refusals from the database hooks carry a code the
            // sign-in page knows how to explain.
            if (error instanceof APIError && typeof error.body?.code === "string") {
              return refuse(error.body.code, "a database hook refused the identity");
            }
            throw error;
          }
          if (result.error || !result.data) {
            return refuse("PROXY_SIGN_IN_FAILED", result.error ?? "no session was created");
          }

          await setSessionCookie(ctx, result.data);
          throw ctx.redirect(`${origin}${returnPath(ctx.query?.callbackURL, origin)}`);
        },
      ),
    },
  };
}
