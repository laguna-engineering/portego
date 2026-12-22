import { createApp } from "./app.ts";
import { maxUploadRequestBytes } from "./artifacts/routes.ts";
import { createArtifactService } from "./artifacts/service.ts";
import { createAuth } from "./auth/auth.ts";
import { parseAuthConfig } from "./auth/config.ts";
import { loadBranding } from "./branding.ts";
import { databasePath, openDatabase } from "./db.ts";
import { parseEnv } from "./env.ts";
import { createEventBus } from "./events/bus.ts";
import { createMarkdownStore } from "./markdown/store.ts";
import { createOrganizationService } from "./organization/service.ts";
import { createServiceAccountService } from "./service-accounts/service.ts";
import { createActivityStore } from "./storage/activity.ts";
import { createArtifactStore } from "./storage/artifacts.ts";
import { createCommentStore } from "./storage/comments.ts";
import { createEntryStore } from "./storage/entries.ts";
import { createFeedbackStore } from "./storage/feedback.ts";
import { createOrganizationStore } from "./storage/organization.ts";
import { createPrAuthorStore } from "./storage/pr-authors.ts";
import { createProfileStore } from "./storage/profiles.ts";
import { createSearchStore } from "./storage/search.ts";
import { createServiceAccountStore } from "./storage/service-accounts.ts";
import { createTrashStore } from "./storage/trash.ts";
import { createVardaOutbox } from "./storage/varda-outbox.ts";
import { createTeams } from "./teams/service.ts";
import { createTrashService } from "./trash/service.ts";
import { createVardaPresence } from "./varda/presence.ts";

const env = parseEnv(Bun.env);
const authConfig = parseAuthConfig(env, Bun.env);
const database = openDatabase(databasePath(env.DATA_DIR));
const auth = createAuth({ config: authConfig, database });
const events = createEventBus();
const prAuthors = authConfig.prAuthorAccess ? createPrAuthorStore(database) : null;
const {
  access,
  teams,
  store: teamStore,
} = createTeams(database, {
  enabled: authConfig.teams,
  prAuthors,
  events,
});
const artifactStore = createArtifactStore({ database, dataDir: env.DATA_DIR });
const organizationStore = createOrganizationStore(database);
const organization = createOrganizationService({
  store: organizationStore,
  artifactExists: (id) => artifactStore.get(id) !== null,
  events,
  access,
});
const trash = createTrashService({
  store: createTrashStore(database),
  folders: organizationStore,
  artifacts: artifactStore,
  dataDir: env.DATA_DIR,
  events,
  access,
});
const vardaOutbox = createVardaOutbox({ database });
const varda = env.VARDA_ACCOUNT
  ? {
      account: env.VARDA_ACCOUNT,
      outbox: vardaOutbox,
      presence: createVardaPresence({
        onChange: () => events.publish({ type: "varda.changed" }),
      }),
    }
  : undefined;
const artifacts = createArtifactService({
  store: artifactStore,
  markdownStore: createMarkdownStore({ database }),
  commentStore: createCommentStore({ database }),
  entryStore: createEntryStore({ database, outbox: vardaOutbox }),
  searchStore: createSearchStore({ database }),
  organization,
  maxUploadBytes: env.ARTIFACT_MAX_BYTES,
  maxImages: env.ARTIFACT_MAX_IMAGES,
  maxImageBytesTotal: env.ARTIFACT_IMAGES_MAX_BYTES,
  privateArtifacts: env.PRIVATE_ARTIFACTS,
  defaultVisibility: env.DEFAULT_VISIBILITY,
  publicLinks: env.PUBLIC_LINKS,
  events,
  ...(varda ? { varda } : {}),
  access,
  prAuthors,
});

const serviceAccounts = authConfig.serviceAccounts
  ? createServiceAccountService({
      store: createServiceAccountStore(database),
      baseURL: authConfig.baseURL,
      mcpResource: authConfig.mcp.resource,
      teams: teamStore,
    })
  : null;

const app = createApp({
  serveClient: env.NODE_ENV === "production",
  clientDist: env.CLIENT_DIST,
  branding: loadBranding(env.BRANDING_DIR, env.CLIENT_DIST),
  auth,
  authConfig,
  artifacts,
  organization,
  trash,
  contentOrigin: env.CONTENT_URL,
  signingSecret: authConfig.secret,
  events,
  activity: createActivityStore({ database }),
  profiles: createProfileStore({ database }),
  serviceAccounts,
  access,
  teams,
  feedback: authConfig.agentFeedback ? createFeedbackStore(database) : null,
  ...(varda
    ? {
        varda: {
          ...varda,
          ...(env.VARDA_GITHUB_WEBHOOK_SECRET
            ? { webhookSecret: env.VARDA_GITHUB_WEBHOOK_SECRET }
            : {}),
        },
      }
    : {}),
});

const server = Bun.serve({
  hostname: env.HOST,
  port: env.PORT,
  // Refuse an oversize body before it is read, rather than buffering it and
  // rejecting it afterwards.
  maxRequestBodySize: maxUploadRequestBytes(artifacts),
  fetch: app.fetch,
});

console.log(`Server listening on http://${server.hostname}:${server.port}`);

// Versions uploaded before search existed, or indexed by older code, are
// indexed while the server runs. Until then, search does not find their text.
artifacts
  .reindexVersions()
  .then(({ indexed, failed }) => {
    if (indexed > 0) console.log(`Indexed the text of ${indexed} version(s) for search.`);
    for (const { versionId, cause } of failed) {
      console.error(`Indexing version ${versionId} for search failed:`, cause);
    }
  })
  .catch((cause) => console.error("Indexing versions for search failed:", cause));

const PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const purgeTrash = () =>
  trash
    .purgeExpired()
    .then(({ folderCount, artifactCount }) => {
      if (folderCount + artifactCount > 0) {
        console.log(
          `Purged ${artifactCount} artifact(s) and ${folderCount} folder(s) from the trash.`,
        );
      }
    })
    .catch((cause) => console.error("Purging the trash failed:", cause));
void purgeTrash();
setInterval(purgeTrash, PURGE_INTERVAL_MS);
