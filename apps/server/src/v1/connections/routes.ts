import {
  connectionActionInput,
  connectionDisconnectInput,
  connectionInviteInput,
} from "@substrate/contracts/connections";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ConnectionService } from "./service";
import { Hono } from "hono";

export function createConnectionRoutes(service: ConnectionService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.list(c.var.scope)),
    )
    .post("/invite", v("json", connectionInviteInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.invite(c.var.scope, c.req.valid("json"))),
    )
    .post("/revoke", v("json", connectionActionInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.revoke(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/disconnect",
      v("json", connectionDisconnectInput),
      scopes.workspace("json"),
      async (c) => respond(c, await service.disconnect(c.var.scope, c.req.valid("json"))),
    );
}
