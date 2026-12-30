import { audienceRequest, changeAudience } from "@substrate/contracts/access/audience";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createResourceAccessRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/",
      ...ep.workspace("query", audienceRequest, (s, input) =>
        s.repositories.permissions.audience(input.entityId),
      ),
    )
    .post(
      "/",
      ...ep.workspaceWrite("json", changeAudience, (s, input) =>
        s.repositories.permissions.changeAudience(input.entityId, input),
      ),
    );
}
