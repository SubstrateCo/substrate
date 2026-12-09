import {
  presenceCallInput,
  presenceWorkspace,
  updatePresencePreferences,
} from "@substrate/contracts/presence";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { PresenceService } from "./service";
import { Hono } from "hono";

export function createPresenceRoutes(service: PresenceService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/preferences", v("query", presenceWorkspace), scopes.workspace("query"), async (c) =>
      respond(c, await service.get(c.var.scope)),
    )
    .patch(
      "/preferences",
      v("json", updatePresencePreferences),
      scopes.workspace("json"),
      async (c) => respond(c, await service.update(c.var.scope, c.req.valid("json"))),
    )
    .get("/call", v("query", presenceCallInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.call(c.var.scope, c.req.valid("query"))),
    );
}
