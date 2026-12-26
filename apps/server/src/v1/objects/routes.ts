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

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createObjectRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/relation-people",
      ...ep.workspace(
        "query",
        searchRelationPeopleInput.safeExtend(workspaceInput.shape),
        (s, { organizationId: _organizationId, ...input }) =>
          s.repositories.relations.people(input),
      ),
    )
    .post(
      "/relation-fields",
      ...ep.workspaceWrite(
        "json",
        createRelationFieldInput.safeExtend(workspaceInput.shape),
        (s, { organizationId: _organizationId, ...input }) =>
          s.repositories.relations.create(input),
      ),
    )
    .get(
      "/relations",
      ...ep.workspace(
        "query",
        readRelationsInput.safeExtend(workspaceInput.shape),
        (s, { organizationId: _organizationId, ...input }) => s.repositories.relations.get(input),
      ),
    )
    .patch(
      "/relations",
      ...ep.workspaceWrite(
        "json",
        patchRelationsInput.safeExtend(workspaceInput.shape),
        (s, { organizationId: _organizationId, ...input }) => s.repositories.relations.patch(input),
      ),
    )
    .get(
      "/field-availability",
      ...ep.workspace("query", fieldAvailabilityRequest, (s, input) =>
        s.repositories.fieldAvailability(input),
      ),
    )
    .get(
      "/field-management",
      ...ep.workspace("query", fieldAvailabilityRequest, (s, input) =>
        s.repositories.fieldManagement.get(input),
      ),
    )
    .post(
      "/field-management",
      ...ep.workspaceWrite(
        "json",
        fieldManagementMutation,
        (s, { organizationId: _organizationId, ...input }) =>
          s.repositories.fieldManagement.change(input),
      ),
    );
}
