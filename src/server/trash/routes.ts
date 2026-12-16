import { Hono } from "hono";
import { ServiceError } from "../artifacts/errors.ts";
import { requireAdmin } from "../auth/admins.ts";
import { type AppEnv, currentUser, requireUser } from "../auth/middleware.ts";
import type { TrashService } from "./service.ts";

/** Mounted under /api. Deleting a folder or an artifact moves it to the trash. */
export function trashRoutes(service: TrashService, admins: readonly string[]): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const inApp = { inApp: true };

  routes.get("/folders/:id/deletion", requireUser, (c) =>
    c.json(service.previewFolder(c.req.param("id"), currentUser(c).id)),
  );

  routes.delete("/folders/:id", requireUser, (c) => {
    service.trashFolder(c.req.param("id"), currentUser(c).id, inApp);
    return c.body(null, 204);
  });

  routes.delete("/artifacts/:id", requireUser, (c) => {
    service.trashArtifacts([c.req.param("id")], currentUser(c).id, inApp);
    return c.body(null, 204);
  });

  routes.get("/trash", requireUser, (c) => c.json(service.list(currentUser(c).id)));

  // Several artifacts, as one delete, so they are restored and announced together.
  routes.post("/trash/artifacts", requireUser, async (c) => {
    service.trashArtifacts(await readIds(c.req.raw), currentUser(c).id, inApp);
    return c.body(null, 204);
  });

  routes.post("/trash/artifacts/restore", requireUser, async (c) => {
    service.restoreArtifacts(await readIds(c.req.raw), currentUser(c).id, inApp);
    return c.body(null, 204);
  });

  routes.post("/trash/folders/:id/restore", requireUser, (c) => {
    service.restoreFolder(c.req.param("id"), currentUser(c).id, inApp);
    return c.body(null, 204);
  });

  routes.post("/trash/artifacts/:id/restore", requireUser, (c) => {
    service.restoreArtifacts([c.req.param("id")], currentUser(c).id, inApp);
    return c.body(null, 204);
  });

  routes.post("/trash/empty", requireAdmin(admins), async (c) => c.json(await service.empty()));

  return routes;
}

const MAX_IDS = 200;

async function readIds(request: Request): Promise<string[]> {
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = body?.ids;
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > MAX_IDS ||
    !ids.every((id) => typeof id === "string")
  ) {
    throw new ServiceError("INVALID_INPUT", `ids must list 1 to ${MAX_IDS} artifact ids.`);
  }
  return ids;
}
