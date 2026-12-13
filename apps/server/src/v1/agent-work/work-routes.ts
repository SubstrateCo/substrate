import {
  agentActivityInput,
  clarifyRecipientsInput,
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

export function createWorkRoutes(work: WorkService, scopes: Scopes) {
  const command = <P extends string>(path: P) =>
    [path, v("param", workParams), v("json", ownerScopeInput), scopes.workspace("json")] as const;
  return new Hono<ScopeEnv>()
    .post(
      "/messages/:id/recipients",
      v("param", workParams),
      v("json", clarifyRecipientsInput),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await work.clarifyRecipients(
            c.var.scope,
            c.req.valid("param").id,
            c.req.valid("json").actorIds,
          ),
        ),
    )
    .post(
      "/collaborations/:id/decide",
      v("param", workParams),
      v("json", collaborationDecisionInput),
      scopes.workspace("json"),
      async (c) =>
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
    .get(
      "/agents/:id/activity",
      v("param", workParams),
      v("query", agentActivityInput),
      scopes.workspace("query"),
      async (c) =>
        respond(c, await work.activity(c.var.scope, c.req.valid("param").id, c.req.valid("query"))),
    )
    .get(
      "/agents/:id/routines",
      v("param", workParams),
      v("query", ownerScopeInput),
      scopes.workspace("query"),
      async (c) => respond(c, await work.listRoutines(c.var.scope, c.req.valid("param").id)),
    )
    .get(
      "/conversations/:id/work",
      v("param", workParams),
      v("query", ownerScopeInput),
      scopes.workspace("query"),
      async (c) => respond(c, await work.conversationWork(c.var.scope, c.req.valid("param").id)),
    )
    .get(
      "/turns/:id",
      v("param", workParams),
      v("query", ownerScopeInput),
      scopes.workspace("query"),
      async (c) => respond(c, await work.turn(c.var.scope, c.req.valid("param").id)),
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
    .patch(
      "/routines/:id",
      v("param", workParams),
      v("json", ownerUpdateRoutineInput),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await work.updateRoutine(c.var.scope, c.req.valid("param").id, c.req.valid("json")),
        ),
    )
    .delete(
      "/routines/:id",
      v("param", workParams),
      v("query", ownerScopeInput),
      scopes.workspace("query"),
      async (c) => respond(c, await work.deleteRoutine(c.var.scope, c.req.valid("param").id)),
    )
    .post(
      "/routines/:id/approve",
      v("param", workParams),
      v("json", approveRoutineInput),
      scopes.workspace("json"),
      async (c) =>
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
    .patch(
      "/subscriptions/:id",
      v("param", workParams),
      v("json", ownerUpdateSubscriptionInput),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await work.updateSubscription(c.var.scope, c.req.valid("param").id, c.req.valid("json")),
        ),
    )
    .delete(
      "/subscriptions/:id",
      v("param", workParams),
      v("query", ownerScopeInput),
      scopes.workspace("query"),
      async (c) => respond(c, await work.deleteSubscription(c.var.scope, c.req.valid("param").id)),
    );
}
