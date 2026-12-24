import { fieldAvailabilityRequest } from "@substrate/contracts/objects/availability";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import { fieldAvailability } from "./service";
import { Hono } from "hono";

export function createObjectRoutes(scopes: Scopes) {
  return new Hono<ScopeEnv>().get(
    "/field-availability",
    v("query", fieldAvailabilityRequest),
    scopes.workspace("query"),
    async (c) => respond(c, await fieldAvailability(c.var.scope, c.req.valid("query"))),
  );
}
