import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { readsFolder } from "./access/reader.ts";
import { type AccessService, OPEN_ACCESS } from "./access/service.ts";
import { activityRoutes } from "./activity/routes.ts";
import {
  artifactRoutes,
  handleServiceError,
  sharedRoutes,
  uploadRoutes,
} from "./artifacts/routes.ts";
import type { ArtifactService } from "./artifacts/service.ts";
import { createUploadTicketIssuer } from "./artifacts/tickets.ts";
import { isAdmin } from "./auth/admins.ts";
import type { Auth } from "./auth/auth.ts";
import { type AuthConfig, publicProviders } from "./auth/config.ts";
import {
  type AppEnv,
  attachSession,
  currentUser,
  requireSameOrigin,
  requireUser,
} from "./auth/middleware.ts";
import { proxySettingsOf, signInProviderIds } from "./auth/providers/proxy.ts";
import { BRAND_STYLESHEET, type BrandingFile, matchesEtag, withBranding } from "./branding.ts";
import type { EventBus } from "./events/bus.ts";
import { eventRoutes } from "./events/routes.ts";
import { createPrincipalResolver } from "./mcp/principal.ts";
import { createMcpHandler } from "./mcp/routes.ts";
import { organizationRoutes } from "./organization/routes.ts";
import type { OrganizationService } from "./organization/service.ts";
import { previewRoutes } from "./preview/routes.ts";
import { createPreviewIssuer } from "./preview/tokens.ts";
import { avatarUrl, githubAccountRoutes, profileRoutes, userRoutes } from "./profile/routes.ts";
import { serviceAccountRoutes } from "./service-accounts/routes.ts";
import type { ServiceAccountService } from "./service-accounts/service.ts";
import { pageMeta, withSocialTags } from "./social.ts";
import type { ActivityStore } from "./storage/activity.ts";
import type { FeedbackStore } from "./storage/feedback.ts";
import type { ProfileStore } from "./storage/profiles.ts";
import { invitationRoutes, teamRoutes } from "./teams/routes.ts";
import type { TeamService } from "./teams/service.ts";
import { trashRoutes } from "./trash/routes.ts";
import type { TrashService } from "./trash/service.ts";
import { type VardaOptions, vardaRoutes } from "./varda/routes.ts";

export type AppOptions = {
  /** Serve the built Vite client from disk. Off in development, where Vite serves it. */
  serveClient: boolean;
  clientDist: string;
  /** The content of each /branding/ name, from `loadBranding`. */
  branding: ReadonlyMap<string, BrandingFile>;
  auth: Auth;
  authConfig: AuthConfig;
  artifacts: ArtifactService;
  organization: OrganizationService;
  trash: TrashService;
  /** Origin that serves artifact previews. Must be a different host from the app. */
  contentOrigin: string;
  /** Signs preview tokens and upload tickets. Each derives its own key from it. */
  signingSecret: string;
  /** Announces committed changes to connected clients. */
  events: EventBus;
  activity: ActivityStore;
  profiles: ProfileStore;
  /** Null when SERVICE_ACCOUNTS is off. Its routes then do not exist. */
  serviceAccounts: ServiceAccountService | null;
  /**
   * Who reads which folders. Pass the same one the artifact and organization
   * services were built with. Every folder is open to everyone when absent.
   */
  access?: AccessService;
  /** Absent or null when TEAMS is off. Its routes then do not exist. */
  teams?: TeamService | null;
  /** Absent or null when AGENT_FEEDBACK is off. The feedback tools then do not exist. */
  feedback?: FeedbackStore | null;
  /** The Varda integration. Without it, its routes do not exist. */
  varda?: VardaOptions;
};

/** The application page's policy: frames may show previews and nothing else. */
export function frameSourcePolicy(contentOrigin: string): string {
  return `frame-src ${new URL(contentOrigin).origin}`;
}

export function createApp(options: AppOptions): Hono<AppEnv> {
  const access = options.access ?? OPEN_ACCESS;
  const teams = options.teams ?? null;
  const app = new Hono<AppEnv>();
  const appOrigin = new URL(options.authConfig.baseURL).origin;
  const contentHost = new URL(options.contentOrigin).host;

  // One process answers both hostnames. The content host serves previews and
  // nothing else: no auth, no API, no application, no directory listing. The
  // application host serves no preview, so uploaded HTML never renders on the
  // origin that holds the session cookie.
  app.use("*", async (c, next) => {
    const isPreview = c.req.path.startsWith("/preview/");
    // The Fetch API keeps the Host header out of Headers, so the request URL
    // is where the hostname the client asked for can be read.
    const onContentHost = new URL(c.req.url).host.toLowerCase() === contentHost.toLowerCase();
    if (onContentHost !== isPreview) return c.text("Not found", 404);
    await next();
  });

  app.route(
    "/preview",
    previewRoutes({
      service: options.artifacts,
      secret: options.signingSecret,
      appOrigin,
      contentOrigin: new URL(options.contentOrigin).origin,
    }),
  );

  app.get("/healthz", (c) => c.json({ status: "ok", uptime: Math.round(process.uptime()) }));

  app.use("/api/*", requireSameOrigin(options.authConfig.baseURL));

  // OAuth discovery lives at the root of the host, which is where a client
  // looks for it. Better Auth serves these documents itself.
  app.get("/.well-known/*", (c) => options.auth.handler(c.req.raw));

  const resolvePrincipal = createPrincipalResolver({
    auth: options.auth,
    admission: options.authConfig.admission,
    admins: options.authConfig.admins,
    serviceAccounts: options.serviceAccounts,
    teams: options.teams ?? null,
  });
  const shareUrl = (token: string) => `${appOrigin}/s/${token}`;
  const mcp = createMcpHandler({
    auth: options.auth,
    service: options.artifacts,
    organization: options.organization,
    trash: options.trash,
    resource: options.authConfig.mcp.resource,
    webUrl: (id) => `${appOrigin}/a/${encodeURIComponent(id)}`,
    shareUrl,
    issueUploadTicket: createUploadTicketIssuer({ secret: options.signingSecret, appOrigin }),
    resolvePrincipal,
    feedback: options.feedback ?? null,
    allowedHosts: [new URL(options.authConfig.baseURL).host],
    allowedOrigins: [appOrigin],
  });
  app.all("/mcp", (c) => mcp(c.req.raw));

  // Sign-in, sign-out, the OAuth callback, and the session endpoint. Better
  // Auth reads the session itself, so this route answers before the session
  // middleware below and never looks it up twice.
  app.on(["GET", "POST"], "/api/auth/*", (c) => options.auth.handler(c.req.raw));

  app.use("/api/*", attachSession(options.auth));

  // The sign-in page renders whatever the deployment enabled. No provider is
  // named in client code.
  app.get("/api/auth-providers", (c) =>
    c.json({
      providers: publicProviders(options.authConfig),
      // Sign-out ends the proxy's session there too; without it, the next page
      // load would sign the person straight back in.
      signOutUrl: proxySettingsOf(options.authConfig.providers)?.signOutUrl ?? null,
    }),
  );

  // The client's first call: who is signed in, the limits it needs to check an
  // upload before sending it, and which optional features the deployment has.
  app.get("/api/me", requireUser, (c) => {
    const user = currentUser(c);
    const { id, name, email, image } = user;
    const displayName = options.profiles.displayName(id);
    return c.json({
      user: {
        id,
        name: displayName ?? name,
        displayName,
        // What sign-in recorded, shown when the user has not chosen a name.
        defaultName: name,
        email,
        image: image ?? null,
        avatar: avatarUrl(options.profiles, id),
        admin: isAdmin(options.authConfig.admins, user),
        ...(teams && { guest: teams.isGuest(id) }),
      },
      limits: { maxUploadBytes: options.artifacts.maxUploadBytes },
      features: {
        privateArtifacts: options.artifacts.privateArtifacts,
        defaultVisibility: options.artifacts.defaultVisibility,
        publicLinks: options.artifacts.publicLinks,
        serviceAccounts: options.serviceAccounts !== null,
        ...(teams && { teams: true }),
        ...(options.authConfig.githubAccounts && { githubAccounts: true }),
      },
      appName: options.authConfig.appName,
    });
  });
  app.route("/api/me", profileRoutes(options.profiles));
  if (options.authConfig.githubAccounts) {
    app.route(
      "/api/me/github-accounts",
      githubAccountRoutes(options.profiles, signInProviderIds(options.authConfig.providers)),
    );
  }
  app.route("/api/users", userRoutes(options.profiles, { access }));
  if (options.serviceAccounts) {
    app.route(
      "/api/service-accounts",
      serviceAccountRoutes(options.serviceAccounts, options.authConfig.admins, {
        teams: teams !== null,
      }),
    );
  }
  if (teams) {
    app.route("/api/teams", teamRoutes(teams, options.authConfig.admins));
    app.route("/api/invitations", invitationRoutes(teams, options.authConfig.admins));
  }

  // Upload by ticket rather than by session. It is registered outside the
  // artifact routes because every route in there requires a session, and the
  // client that sends these bytes is a shell command with no cookie.
  app.route("/api/uploads", uploadRoutes(options.artifacts, options.signingSecret));

  // The change stream. It is registered before the artifact routes only for
  // readability; Hono matches on the path.
  app.route(
    "/api/events",
    eventRoutes({
      bus: options.events,
      audience: (subject) => {
        if ("folderId" in subject) {
          const readerOf = access.readers([subject.folderId]);
          return (userId) => readsFolder(readerOf({ userId }), subject.folderId);
        }
        return options.artifacts.audience(subject.artifactId, {
          asShared: subject.asShared === true,
        });
      },
    }),
  );
  if (options.varda) {
    app.route(
      "/api/integrations/varda",
      vardaRoutes({
        ...options.varda,
        auth: options.auth,
        resource: options.authConfig.mcp.resource,
        resolvePrincipal,
      }),
    );
  }
  app.route("/api/activity", activityRoutes(options.activity, { events: options.events, access }));
  app.route(
    "/api",
    organizationRoutes(options.organization, { admins: options.authConfig.admins }),
  );
  app.route("/api", trashRoutes(options.trash, options.authConfig.admins));

  const issuePreview = createPreviewIssuer({
    secret: options.signingSecret,
    contentOrigin: options.contentOrigin,
  });
  // Public link reads need no session, like the upload route above.
  app.route("/api/shared", sharedRoutes(options.artifacts, issuePreview, options.signingSecret));
  app.route(
    "/api/artifacts",
    artifactRoutes(options.artifacts, issuePreview, options.organization, shareUrl),
  );

  // Every failure leaves through the same shape, including one nobody planned
  // for. A stack trace never reaches the client.
  app.onError(handleServiceError);

  if (options.serveClient) {
    const root = options.clientDist;
    const { appName } = options.authConfig;
    // A deploy restarts the server, so the page cannot change while it runs.
    const indexHtml = withBranding(readFileSync(join(root, "index.html"), "utf8"), {
      appName,
      stylesheet: options.branding.has(BRAND_STYLESHEET),
    });
    app.use("/assets/*", serveStatic({ root }));
    app.get("/branding/:name", (c) => {
      const file = options.branding.get(c.req.param("name"));
      if (file === undefined) return c.notFound();
      // The names are not hashed, so the browser asks every time and a
      // current copy costs an empty 304.
      const headers = { "Cache-Control": "no-cache", ETag: file.etag };
      if (matchesEtag(c.req.header("If-None-Match"), file.etag)) {
        return new Response(null, { status: 304, headers });
      }
      return new Response(file.body, { headers: { ...headers, "Content-Type": file.type } });
    });
    // Keep unknown API and asset paths a 404. The catch-all below answers every
    // other path with index.html so the client router can handle deep links.
    // A stale index.html naming a removed hashed asset would otherwise receive
    // HTML with status 200, and the browser would fail parsing it as JavaScript.
    app.all("/api/*", (c) => c.notFound());
    app.all("/assets/*", (c) => c.notFound());
    app.all("/branding/*", (c) => c.notFound());
    app.get("*", async (c) => {
      const meta = await pageMeta(c.req.path, c.req.raw.headers, {
        auth: options.auth,
        artifacts: options.artifacts,
      });
      // A signed-in request gets a description an anonymous one does not.
      c.header("Cache-Control", "private, no-cache");
      c.header("Vary", "Cookie");
      // The sandbox leaves an artifact free to navigate its own frame, which
      // would carry whatever the page knows to another site in the URL.
      c.header("Content-Security-Policy", frameSourcePolicy(options.contentOrigin));
      // A public link's path is its secret. Other sites must not see it.
      if (c.req.path.startsWith("/s/")) c.header("Referrer-Policy", "no-referrer");
      return c.html(withSocialTags(indexHtml, meta, { appOrigin, path: c.req.path, appName }));
    });
  }

  return app;
}
