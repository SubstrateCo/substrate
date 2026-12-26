import { recordSidebarMutation, recordSidebarRequest } from "@substrate/contracts/record-sidebar";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createRecordSidebarRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/",
      ...ep.workspace("query", recordSidebarRequest, (s, input) =>
        s.repositories.recordSidebar.get(input.entityType),
      ),
    )
    .post(
      "/",
      ...ep.workspaceWrite("json", recordSidebarMutation, (s, input) =>
        s.repositories.recordSidebar.mutate(input.entityType, input),
      ),
    );
}
