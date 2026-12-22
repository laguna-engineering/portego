import type { Database } from "bun:sqlite";
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { type GenericOAuthConfig, genericOAuth } from "better-auth/plugins/generic-oauth";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth/types";
import { createPrAuthorStore } from "../storage/pr-authors.ts";
import { createServiceAccountStore } from "../storage/service-accounts.ts";
import { createTeamStore } from "../storage/teams.ts";
import { fetchClientMetadataResource } from "./client-metadata.ts";
import { type AuthConfig, MCP_SCOPES, REFRESH_SCOPE } from "./config.ts";
import { admits, type Identity } from "./policy.ts";
import { fetchGithubLogin } from "./providers/github.ts";
import { proxySettingsOf } from "./providers/proxy.ts";
import { proxySignIn } from "./proxy-sign-in.ts";

const SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 7;
// Each refresh rotates the token and restarts this lifetime, so it measures inactivity.
const REFRESH_TOKEN_LIFETIME_SECONDS = 60 * 60 * 24 * 7;

export type CreateAuthOptions = {
  config: AuthConfig;
  database: Database;
  validateSchema?: boolean;
};

export type Auth = ReturnType<typeof createAuth>;

/**
 * Fails startup when a configured provider did not register.
 *
 * Better Auth logs and skips a generic OAuth provider whose discovery document
 * it cannot read, and the server then comes up with that provider missing from
 * the sign-in page. A deployment pointed at an issuer it cannot read has to
 * stop at startup instead, where the operator sees it.
 *
 * Plugin init runs in order and each plugin's context changes are visible to
 * the next, so this has to stay after the generic OAuth plugin in the list.
 */
function requireRegisteredProviders(ids: string[]): BetterAuthPlugin {
  return {
    id: "require-registered-providers",
    init: (ctx) => {
      const registered = new Set(ctx.socialProviders.map((provider) => provider.id));
      const missing = ids.filter((id) => !registered.has(id));
      if (missing.length === 0) return;
      throw new Error(
        `Provider discovery failed, so these providers did not register: ${missing.join(", ")}`,
      );
    },
  };
}

export function createAuth({ config, database, validateSchema = true }: CreateAuthOptions) {
  const socialProviders = Object.fromEntries(
    config.providers.flatMap((provider) =>
      provider.wiring.kind === "social" ? [[provider.id, provider.wiring.options]] : [],
    ),
  );

  // Every OpenID Connect provider the deployment enabled becomes one entry in
  // the generic OAuth plugin, which registers it beside the built-in providers.
  // Sign-in therefore looks the same from the outside whichever kind it is.
  const oidcProviders = config.providers.flatMap((provider) =>
    provider.wiring.kind === "oidc" ? [provider.wiring.config as GenericOAuthConfig] : [],
  );

  const proxy = proxySettingsOf(config.providers);

  const serviceAccounts = createServiceAccountStore(database);
  const teams = config.teams ? createTeamStore(database) : null;

  const prAuthors = config.prAuthorAccess ? createPrAuthorStore(database) : null;
  // The hook that creates a user does not receive the provider's profile, so
  // validateUserInfo leaves the GitHub user id here for the same request.
  const githubIds = new WeakMap<object, string>();

  const refuseUnlessAdmitted = (
    identity: Identity & { id?: string },
    stage: string,
    isPrAuthor: boolean,
  ) => {
    const invited = isPrAuthor || (teams?.invited(identity, Date.now()) ?? false);
    const decision = admits(config.admission, identity, invited);
    if (decision.admitted) return;
    // The reason names the policy, not the person. It goes to the server log;
    // the browser gets a generic refusal.
    console.warn(`Refused ${stage}: ${decision.reason}`);
    throw new APIError("FORBIDDEN", {
      code: "NOT_ADMITTED",
      message: "This account is not allowed to use this service.",
    });
  };

  const withGithubLogin = async (account: Record<string, unknown>) => {
    if (!config.githubAccounts || account.providerId !== "github") return;
    if (typeof account.accessToken !== "string") return;
    const githubLogin = await fetchGithubLogin(account.accessToken);
    if (githubLogin) return { data: { githubLogin } };
  };

  return betterAuth({
    appName: config.appName,
    baseURL: config.baseURL,
    secret: config.secret,
    database,
    // Better Auth's own social-provider typing is a union per provider id. The
    // registry keeps each provider's option type inside its own module.
    socialProviders: socialProviders as BetterAuthOptions["socialProviders"],
    emailAndPassword: { enabled: false },
    account: {
      // GitHub must stay out of trustedProviders: sign-in would then open an
      // existing account from an unverified GitHub address. This option covers
      // every provider, so the hook below keeps linking to GitHub.
      ...(config.githubAccounts ? { accountLinking: { allowDifferentEmails: true } } : {}),
      // Declared with the feature off too, so the schema does not depend on it.
      additionalFields: { githubLogin: { type: "string", required: false, input: false } },
    },
    session: {
      expiresIn: SESSION_LIFETIME_SECONDS,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      cookiePrefix: config.cookiePrefix,
      useSecureCookies: config.useSecureCookies,
      // No cookie domain: the cookie stays host-only, so the isolated content
      // host never receives it. Better Auth adds the __Secure- prefix when
      // secure cookies are on.
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", path: "/" },
      database: { validateSchema },
    },
    // Better Auth rejects cookie-authenticated requests whose Origin is not
    // trusted, which is the CSRF defence for its own endpoints.
    trustedOrigins: [config.baseURL],
    plugins: [
      ...(oidcProviders.length > 0
        ? [
            genericOAuth({ config: oidcProviders }),
            requireRegisteredProviders(oidcProviders.map((provider) => provider.providerId)),
          ]
        : []),
      ...(proxy ? [proxySignIn(proxy)] : []),
      // Signs the access tokens the MCP endpoint verifies, and publishes the
      // JWKS that verification reads.
      jwt(),
      mcp({
        resource: config.mcp.resource,
        loginPage: config.mcp.loginPage,
        consentPage: config.mcp.consentPage,
        scopes: [...MCP_SCOPES, REFRESH_SCOPE],
        clientRegistrationDefaultScopes: [...MCP_SCOPES],
        clientRegistrationAllowedScopes: [...MCP_SCOPES, REFRESH_SCOPE],
        refreshTokenExpiresIn: REFRESH_TOKEN_LIFETIME_SECONDS,
        clientRegistrationRequirePKCE: true,
        allowDynamicClientRegistration: config.mcp.allowDynamicClientRegistration,
      }),
      // Client ID Metadata Documents are how an MCP client registers here.
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!config.githubAccounts) return;
        const provider = (ctx.body as { provider?: unknown } | undefined)?.provider;
        // /unlink-account also counts accounts of providers that are turned
        // off. DELETE /api/me/github-accounts/:id replaces it.
        const refused =
          (ctx.path === "/link-social" && provider !== "github") || ctx.path === "/unlink-account";
        if (!refused) return;
        throw new APIError("FORBIDDEN", {
          code: "NOT_SUPPORTED",
          message: "This service does not support that.",
        });
      }),
    },
    ...(prAuthors && {
      user: {
        validateUserInfo: ({ source }, ctx) => {
          const id = source.oauth?.profile?.id;
          if (source.oauth?.providerId === "github" && id !== undefined) {
            githubIds.set(ctx, String(id));
          }
        },
      },
    }),
    databaseHooks: {
      account: {
        create: { before: withGithubLogin },
        update: { before: withGithubLogin },
      },
      user: {
        create: {
          before: async (user, ctx) => {
            const githubId = ctx ? githubIds.get(ctx) : undefined;
            const isPrAuthor = githubId !== undefined && (prAuthors?.names(githubId) ?? false);
            refuseUnlessAdmitted(user, "account creation", isPrAuthor);
          },
        },
      },
      session: {
        // Every session passes the policy again, so revoking a domain locks out
        // accounts that were admitted under the previous configuration.
        create: {
          before: async (session, ctx) => {
            const user = await ctx?.context.internalAdapter.findUserById(session.userId);
            if (!user) {
              throw new APIError("UNAUTHORIZED", {
                code: "USER_NOT_FOUND",
                message: "This account is not allowed to use this service.",
              });
            }
            const isPrAuthor = prAuthors?.namesUser(user.id) ?? false;
            refuseUnlessAdmitted(user, "session creation", isPrAuthor);
            // A service account signs in with its key only. Admission already
            // refuses its address; this holds even if the user row changes.
            if (serviceAccounts.isServiceAccount(user.id)) {
              console.warn("Refused session creation: the user is a service account");
              throw new APIError("FORBIDDEN", {
                code: "NOT_ADMITTED",
                message: "This account is not allowed to use this service.",
              });
            }
            // A new or existing user's first session after an invitation. The
            // invitation makes them a guest unless the email policy alone
            // admits them, and adds them to its teams.
            const member = admits(config.admission, user).admitted;
            teams?.acceptInvitations(user, member, Date.now());
            // Without this row they would read every folder that has no team.
            if (!member) prAuthors?.addGuest(user.id, Date.now());
          },
        },
      },
    },
  });
}
