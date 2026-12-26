import { accessRequestDecision } from "@substrate/contracts/attention";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createAttentionRoutes(ep: Endpoints) {
  return new Hono()
    .get("/", ...ep.user((s) => s.owner.attention()))
    .get("/agent-alerts", ...ep.user((s) => s.owner.agentAlerts()))
    .post(
      "/access-requests/decide",
      ...ep.workspaceWrite("json", accessRequestDecision, (s, input) =>
        s.repositories.accessRequests.decide(input.accessRequestId, input.decision),
      ),
    )
    .get("/focus", ...ep.workspace("query", workspaceInput, (s) => s.repositories.focus.list()));
}
