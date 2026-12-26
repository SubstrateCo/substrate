import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import { serviceResult } from "../../shared/service-result";
import type { BillingService } from "./service";
import { Hono } from "hono";

export function createBillingRoutes(service: BillingService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/", v("query", workspaceInput), scopes.billing("query"), async (c) =>
      respond(c, await serviceResult(() => c.var.scope.repositories.billing.view())),
    )
    .post("/session", v("json", workspaceInput), scopes.billing("json"), async (c) =>
      respond(c, await service.openSession(c.var.scope)),
    );
}
