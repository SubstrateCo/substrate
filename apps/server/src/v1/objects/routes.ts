import {
  fieldAvailabilityRequest,
  fieldManagementMutation,
} from "@substrate/contracts/objects/availability";
import {
  createRelationFieldInput,
  patchRelationsInput,
  readRelationsInput,
  searchRelationPeopleInput,
} from "@substrate/contracts/objects/relations";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ObjectsService } from "./service";
import { Hono } from "hono";

export function createObjectRoutes(service: ObjectsService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get(
      "/relation-people",
      v("query", searchRelationPeopleInput.safeExtend(workspaceInput.shape)),
      scopes.workspace("query"),
      async (c) => {
        const { organizationId: _organizationId, ...input } = c.req.valid("query");
        return respond(c, await service.searchRelationPeople(c.var.scope, input));
      },
    )
    .post(
      "/relation-fields",
      v("json", createRelationFieldInput.safeExtend(workspaceInput.shape)),
      scopes.workspace("json"),
      async (c) => {
        const { organizationId: _organizationId, ...input } = c.req.valid("json");
        return respond(c, await service.createRelationField(c.var.scope, input));
      },
    )
    .get(
      "/relations",
      v("query", readRelationsInput.safeExtend(workspaceInput.shape)),
      scopes.workspace("query"),
      async (c) => {
        const { organizationId: _organizationId, ...input } = c.req.valid("query");
        return respond(c, await service.readRelations(c.var.scope, input));
      },
    )
    .patch(
      "/relations",
      v("json", patchRelationsInput.safeExtend(workspaceInput.shape)),
      scopes.workspace("json"),
      async (c) => {
        const { organizationId: _organizationId, ...input } = c.req.valid("json");
        return respond(c, await service.patchRelations(c.var.scope, input));
      },
    )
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
