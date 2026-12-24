import { recordSidebarMutation, recordSidebarRequest } from "@substrate/contracts/record-sidebar";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { RecordSidebarService } from "./service";
import { Hono } from "hono";

export function createRecordSidebarRoutes(service: RecordSidebarService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/", v("query", recordSidebarRequest), scopes.workspace("query"), async (c) =>
      respond(c, await service.get(c.var.scope, c.req.valid("query"))),
    )
    .post("/", v("json", recordSidebarMutation), scopes.workspace("json"), async (c) =>
      respond(c, await service.mutate(c.var.scope, c.req.valid("json"))),
    );
}
