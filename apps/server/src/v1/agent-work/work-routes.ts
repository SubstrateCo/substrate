import {
  agentActivityInput,
  collaborationDecisionInput,
  approveRoutineInput,
  listSubscriptionsInput,
  ownerCreateRoutineInput,
  ownerCreateSubscriptionInput,
  ownerScopeInput,
  ownerUpdateRoutineInput,
  ownerUpdateSubscriptionInput,
  requestSubscriptionReviewInput,
  workParams,
} from "@substrate/contracts/agent-work";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { WorkService } from "./work-service";
import { Hono } from "hono";
import type { z } from "zod";

export function createWorkRoutes(work: WorkService, scopes: Scopes) {
  const scoped = <P extends string, T extends "json" | "query", S extends z.ZodType>(
    path: P,
    target: T,
    schema: S,
  ) => [path, v("param", workParams), v(target, schema), scopes.workspace(target)] as const;
  const command = <P extends string>(path: P) => scoped(path, "json", ownerScopeInput);
  return new Hono<ScopeEnv>()
    .post(...scoped("/collaborations/:id/decide", "json", collaborationDecisionInput), async (c) =>
      respond(
        c,
        await work.decideCollaboration(
          c.var.scope,
          c.req.valid("param").id,
          c.req.valid("json").revision,
          c.req.valid("json").action,
        ),
      ),
    )
    .get(...scoped("/agents/:id/activity", "query", agentActivityInput), async (c) =>
      respond(c, await work.activity(c.var.scope, c.req.valid("param").id, c.req.valid("query"))),
    )
    .get(...scoped("/agents/:id/routines", "query", ownerScopeInput), async (c) =>
      respond(c, await work.listRoutines(c.var.scope, c.req.valid("param").id)),
    )
    .get(...scoped("/conversations/:id/work", "query", ownerScopeInput), async (c) =>
      respond(c, await work.conversationWork(c.var.scope, c.req.valid("param").id)),
    )
    .get(...scoped("/turns/:id", "query", ownerScopeInput), async (c) =>
      respond(c, await work.turn(c.var.scope, c.req.valid("param").id)),
    )
    .post(...command("/turns/:id/stop"), async (c) =>
      respond(c, await work.turnCommand(c.var.scope, "stopTurn", c.req.valid("param").id)),
    )
    .post(...command("/turns/:id/retry"), async (c) =>
      respond(c, await work.turnCommand(c.var.scope, "retryTurn", c.req.valid("param").id)),
    )
    .post(...command("/turns/:id/dismiss"), async (c) =>
      respond(c, await work.turnCommand(c.var.scope, "dismissTurn", c.req.valid("param").id)),
    )
    .post(...command("/turns/:id/start-fresh"), async (c) =>
      respond(c, await work.turnCommand(c.var.scope, "startFresh", c.req.valid("param").id)),
    )
    .post(...command("/items/:id/send-now"), async (c) =>
      respond(c, await work.itemCommand(c.var.scope, "sendNow", c.req.valid("param").id)),
    )
    .post(...command("/items/:id/continue"), async (c) =>
      respond(c, await work.itemCommand(c.var.scope, "continueItem", c.req.valid("param").id)),
    )
    .post(...command("/items/:id/resend"), async (c) =>
      respond(c, await work.itemCommand(c.var.scope, "resendItem", c.req.valid("param").id)),
    )
    .post(...command("/items/:id/discard"), async (c) =>
      respond(c, await work.itemCommand(c.var.scope, "discardItem", c.req.valid("param").id)),
    )
    .post(...command("/items/:id/cancel-wake"), async (c) =>
      respond(c, await work.itemCommand(c.var.scope, "cancelWake", c.req.valid("param").id)),
    )
    .post("/routines", v("json", ownerCreateRoutineInput), scopes.workspace("json"), async (c) =>
      respond(c, await work.createRoutine(c.var.scope, c.req.valid("json"))),
    )
    .patch(...scoped("/routines/:id", "json", ownerUpdateRoutineInput), async (c) =>
      respond(
        c,
        await work.updateRoutine(c.var.scope, c.req.valid("param").id, c.req.valid("json")),
      ),
    )
    .delete(...scoped("/routines/:id", "query", ownerScopeInput), async (c) =>
      respond(c, await work.deleteRoutine(c.var.scope, c.req.valid("param").id)),
    )
    .post(...scoped("/routines/:id/approve", "json", approveRoutineInput), async (c) =>
      respond(
        c,
        await work.approveRoutine(
          c.var.scope,
          c.req.valid("param").id,
          c.req.valid("json").revision,
        ),
      ),
    )
    .get(
      "/subscriptions",
      v("query", listSubscriptionsInput),
      scopes.workspace("query"),
      async (c) =>
        respond(c, await work.listSubscriptions(c.var.scope, c.req.valid("query").userAgentId)),
    )
    .post(
      "/subscriptions",
      v("json", ownerCreateSubscriptionInput),
      scopes.workspace("json"),
      async (c) => respond(c, await work.createSubscription(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/subscriptions/review",
      v("json", requestSubscriptionReviewInput),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await work.requestSubscriptionReview(c.var.scope, c.req.valid("json").userAgentId),
        ),
    )
    .patch(...scoped("/subscriptions/:id", "json", ownerUpdateSubscriptionInput), async (c) =>
      respond(
        c,
        await work.updateSubscription(c.var.scope, c.req.valid("param").id, c.req.valid("json")),
      ),
    )
    .delete(...scoped("/subscriptions/:id", "query", ownerScopeInput), async (c) =>
      respond(c, await work.deleteSubscription(c.var.scope, c.req.valid("param").id)),
    );
}
