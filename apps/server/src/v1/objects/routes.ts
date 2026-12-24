import {
  fieldAvailabilityRequest,
  fieldManagementMutation,
} from "@substrate/contracts/objects/availability";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ObjectsService } from "./service";
import { Hono } from "hono";

export function createObjectRoutes(service: ObjectsService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get(
      "/field-availability",
      v("query", fieldAvailabilityRequest),
      scopes.workspace("query"),
      async (c) => respond(c, await service.fieldAvailability(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/field-management",
      v("query", fieldAvailabilityRequest),
      scopes.workspace("query"),
      async (c) => respond(c, await service.fieldManagement(c.var.scope, c.req.valid("query"))),
    )
    .post(
      "/field-management",
      v("json", fieldManagementMutation),
      scopes.workspace("json"),
      async (c) => {
        const { organizationId: _organizationId, ...input } = c.req.valid("json");
        return respond(c, await service.changeField(c.var.scope, input));
      },
    );
}
