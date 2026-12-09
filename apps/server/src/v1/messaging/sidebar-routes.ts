import {
  createSidebarSectionInput,
  deleteSidebarSectionInput,
  hideConversationInput,
  moveToSidebarSectionInput,
  placeInSidebarInput,
  renameSidebarSectionInput,
  reorderSidebarSectionsInput,
} from "@substrate/contracts/messaging/sidebar";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { createSidebarService } from "./sidebar-service";
import { Hono } from "hono";

export function createSidebarRoutes(
  service: ReturnType<typeof createSidebarService>,
  scopes: Scopes,
) {
  return new Hono<ScopeEnv>()
    .get("/sections", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.list(c.var.scope)),
    )
    .post("/sections", v("json", createSidebarSectionInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.create(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/sections/rename",
      v("json", renameSidebarSectionInput),
      scopes.workspace("json"),
      async (c) => respond(c, await service.rename(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/sections/delete",
      v("json", deleteSidebarSectionInput),
      scopes.workspace("json"),
      async (c) => respond(c, await service.delete(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/sections/reorder",
      v("json", reorderSidebarSectionsInput),
      scopes.workspace("json"),
      async (c) => respond(c, await service.reorder(c.var.scope, c.req.valid("json"))),
    )
    .post("/move", v("json", moveToSidebarSectionInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.move(c.var.scope, c.req.valid("json"))),
    )
    .post("/place", v("json", placeInSidebarInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.place(c.var.scope, c.req.valid("json"))),
    )
    .post("/hide", v("json", hideConversationInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.hide(c.var.scope, c.req.valid("json"))),
    );
}
