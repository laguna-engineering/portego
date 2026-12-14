import { Hono } from "hono";
import { type AppEnv, currentUser, requireUser } from "../auth/middleware.ts";
import type { TrashService } from "./service.ts";

/** Mounted under /api. Deleting a folder or an artifact moves it to the trash. */
export function trashRoutes(service: TrashService): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.delete("/folders/:id", requireUser, (c) => {
    service.trashFolder(c.req.param("id"), currentUser(c).id, { inApp: true });
    return c.body(null, 204);
  });

  routes.delete("/artifacts/:id", requireUser, (c) => {
    service.trashArtifact(c.req.param("id"), currentUser(c).id, { inApp: true });
    return c.body(null, 204);
  });

  routes.get("/trash", requireUser, (c) => c.json(service.list(currentUser(c).id)));

  routes.post("/trash/folders/:id/restore", requireUser, (c) => {
    service.restoreFolder(c.req.param("id"), currentUser(c).id, { inApp: true });
    return c.body(null, 204);
  });

  routes.post("/trash/artifacts/:id/restore", requireUser, (c) => {
    service.restoreArtifact(c.req.param("id"), currentUser(c).id, { inApp: true });
    return c.body(null, 204);
  });

  return routes;
}
