import { accessRequestDecision } from "@substrate/contracts/attention";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { UserScope } from "../../shared/scope/types";
import type { AttentionService } from "./service";
import { Hono } from "hono";

export function createAttentionRoutes(service: AttentionService, scopes: Scopes) {
  const account = new Hono<ScopeEnv<UserScope>>()
    .get("/", scopes.user(), async (c) => respond(c, await service.summary(c.var.scope)))
    .get("/agent-alerts", scopes.user(), async (c) =>
      respond(c, await service.agentAlerts(c.var.scope)),
    );
  const workspace = new Hono<ScopeEnv>()
    .post(
      "/access-requests/decide",
      v("json", accessRequestDecision),
      scopes.workspace("json"),
      async (c) => respond(c, await service.decideAccess(c.var.scope, c.req.valid("json"))),
    )
    .get("/focus", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.focus(c.var.scope)),
    );
  return new Hono().route("/", account).route("/", workspace);
}
