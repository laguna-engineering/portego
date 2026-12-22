import { Hono } from "hono";
import { ServiceError } from "../artifacts/errors.ts";
import { isAdmin } from "../auth/admins.ts";
import { type AppEnv, currentUser, requireUser } from "../auth/middleware.ts";
import type { OrganizationService } from "./service.ts";

export function organizationRoutes(
  service: OrganizationService,
  options: { admins?: readonly string[] } = {},
): Hono<AppEnv> {
  const admins = options.admins ?? [];
  const routes = new Hono<AppEnv>();

  // With `status` or `archived`, each folder also counts what an artifact list
  // with those filters shows in it, as `listedArtifactCount`, and the open and
  // solved ones it shows whatever the status, as `listedByStatus`.
  routes.get("/folders", requireUser, (c) => {
    const status = c.req.query("status");
    const archived = c.req.query("archived");
    if (status !== undefined && !isStatus(status)) {
      throw new ServiceError("INVALID_INPUT", "status must be open or solved.");
    }
    if (archived !== undefined && archived !== "true" && archived !== "false") {
      throw new ServiceError("INVALID_INPUT", "archived must be true or false.");
    }
    const listed =
      status === undefined && archived === undefined
        ? undefined
        : { status: status ?? null, includeArchived: archived === "true" };
    const viewerId = currentUser(c).id;
    return c.json({
      folders: service.folders(viewerId, listed),
      rootArtifactCount: service.rootArtifactCount(viewerId),
      ...(listed
        ? { rootListedByStatus: service.rootListedByStatus(viewerId, listed.includeArchived) }
        : {}),
    });
  });

  routes.post("/folders", requireUser, async (c) => {
    const body = await readJson(c.req.raw);
    const folder = service.createFolder({
      name: body.name,
      ...(Object.hasOwn(body, "parentId") ? { parentId: body.parentId } : {}),
      actorId: currentUser(c).id,
    });
    return c.json({ folder }, 201);
  });

  routes.patch("/folders/:id", requireUser, async (c) => {
    const body = await readJson(c.req.raw);
    const folder = service.updateFolder(c.req.param("id"), {
      ...(Object.hasOwn(body, "name") ? { name: body.name } : {}),
      ...(Object.hasOwn(body, "parentId") ? { parentId: body.parentId } : {}),
      actorId: currentUser(c).id,
      admin: isAdmin(admins, currentUser(c)),
    });
    return c.json({ folder });
  });

  routes.get("/tags", requireUser, (c) => c.json({ tags: service.tags(currentUser(c).id) }));

  routes.post("/tags", requireUser, async (c) => {
    const body = await readJson(c.req.raw);
    const tag = service.createTag({ name: body.name, actorId: currentUser(c).id });
    return c.json({ tag }, 201);
  });

  routes.patch("/tags/:id", requireUser, async (c) => {
    const body = await readJson(c.req.raw);
    const tag = service.updateTag(c.req.param("id"), {
      name: body.name,
      actorId: currentUser(c).id,
    });
    return c.json({ tag });
  });

  routes.delete("/tags/:id", requireUser, (c) => {
    service.deleteTag(c.req.param("id"), currentUser(c).id);
    return c.body(null, 204);
  });

  return routes;
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object") throw new Error("not an object");
    return body as Record<string, unknown>;
  } catch {
    throw new ServiceError("INVALID_INPUT", "Send a JSON object.");
  }
}

function isStatus(value: string): value is "open" | "solved" {
  return value === "open" || value === "solved";
}
