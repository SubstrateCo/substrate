import { ownerScopeInput, respondRequestInput, workParams } from "@substrate/contracts/agent-work";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { AgentWorkService } from "../agent-work/service";
import { Hono } from "hono";

/**
 * The owner decides an external assistant's requests, with the inputs and results of the agent
 * request routes. Only the assistant's owner decides; the first decision wins.
 */
export function createExternalRequestRoutes(service: AgentWorkService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .post(
      "/:id/respond",
      v("param", workParams),
      v("json", respondRequestInput),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await service.respondToAssistantRequest(
            c.var.scope,
            c.req.valid("param").id,
            c.req.valid("json"),
          ),
        ),
    )
    .post(
      "/:id/approve",
      v("param", workParams),
      v("json", ownerScopeInput),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await service.approveAssistantProposal(
            c.var.scope,
            c.req.valid("param").id,
            c.req.valid("json"),
          ),
        ),
    )
    .post(
      "/:id/decline",
      v("param", workParams),
      v("json", ownerScopeInput),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await service.declineAssistantProposal(
            c.var.scope,
            c.req.valid("param").id,
            c.req.valid("json"),
          ),
        ),
    );
}
