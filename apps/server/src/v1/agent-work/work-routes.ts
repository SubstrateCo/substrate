import {
  agentActivityInput,
  approveRoutineInput,
  collaborationDecisionInput,
  listSubscriptionsInput,
  ownerCreateRoutineInput,
  ownerCreateSubscriptionInput,
  ownerScopeInput,
  ownerUpdateRoutineInput,
  ownerUpdateSubscriptionInput,
  requestSubscriptionReviewInput,
  workParams,
} from "@substrate/contracts/agent-work";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

type TurnCommand = "stopTurn" | "retryTurn" | "dismissTurn" | "startFresh";
type ItemCommand = "sendNow" | "continueItem" | "resendItem" | "discardItem" | "cancelWake";

export function createWorkRoutes(ep: Endpoints) {
  const turnCommand = (action: TurnCommand) =>
    ep.workspaceParamWrite(workParams, "json", ownerScopeInput, (s, { id }) =>
      s.repositories.agentWork[action](id),
    );
  const itemCommand = (action: ItemCommand) =>
    ep.workspaceParamWrite(workParams, "json", ownerScopeInput, (s, { id }) =>
      s.repositories.agentWork[action](id),
    );
  return new Hono()
    .post(
      "/collaborations/:id/decide",
      ...ep.workspaceParamWrite(
        workParams,
        "json",
        collaborationDecisionInput,
        (s, { id }, input) =>
          s.repositories.agentWork.decideCollaboration(id, input.revision, input.action),
      ),
    )
    .get(
      "/agents/:id/activity",
      ...ep.workspaceParam(workParams, "query", agentActivityInput, (s, { id }, input) =>
        s.repositories.agentWork.agentActivity(id, input.cursor, {
          since: input.since,
          sessionKind: input.sessionKind,
        }),
      ),
    )
    .get(
      "/agents/:id/routines",
      ...ep.workspaceParam(workParams, "query", ownerScopeInput, (s, { id }) =>
        s.repositories.agentWork.listRoutines(id),
      ),
    )
    .get(
      "/conversations/:id/work",
      ...ep.workspaceParam(workParams, "query", ownerScopeInput, (s, { id }) =>
        s.repositories.agentWork.conversationWork(id),
      ),
    )
    .get(
      "/turns/:id",
      ...ep.workspaceParam(workParams, "query", ownerScopeInput, (s, { id }) =>
        s.repositories.agentWork.turn(id),
      ),
    )
    .post("/turns/:id/stop", ...turnCommand("stopTurn"))
    .post("/turns/:id/retry", ...turnCommand("retryTurn"))
    .post("/turns/:id/dismiss", ...turnCommand("dismissTurn"))
    .post("/turns/:id/start-fresh", ...turnCommand("startFresh"))
    .post("/items/:id/send-now", ...itemCommand("sendNow"))
    .post("/items/:id/continue", ...itemCommand("continueItem"))
    .post("/items/:id/resend", ...itemCommand("resendItem"))
    .post("/items/:id/discard", ...itemCommand("discardItem"))
    .post("/items/:id/cancel-wake", ...itemCommand("cancelWake"))
    .post(
      "/routines",
      ...ep.workspaceWrite(
        "json",
        ownerCreateRoutineInput,
        (s, { organizationId: _organizationId, agentId, ...routine }) =>
          s.repositories.agentWork.createRoutine(agentId, routine),
      ),
    )
    .patch(
      "/routines/:id",
      ...ep.workspaceParamWrite(workParams, "json", ownerUpdateRoutineInput, (s, { id }, input) =>
        s.repositories.agentWork.updateRoutine(id, input.changes),
      ),
    )
    .delete(
      "/routines/:id",
      ...ep.workspaceParamWrite(workParams, "query", ownerScopeInput, (s, { id }) =>
        s.repositories.agentWork.deleteRoutine(id),
      ),
    )
    .post(
      "/routines/:id/approve",
      ...ep.workspaceParamWrite(workParams, "json", approveRoutineInput, (s, { id }, input) =>
        s.repositories.agentWork.approveRoutine(id, input.revision),
      ),
    )
    .get(
      "/subscriptions",
      ...ep.workspace("query", listSubscriptionsInput, (s, input) =>
        s.repositories.agentWork.listSubscriptions(input.userAgentId),
      ),
    )
    .post(
      "/subscriptions",
      ...ep.workspaceWrite(
        "json",
        ownerCreateSubscriptionInput,
        (s, { organizationId: _organizationId, ...subscription }) =>
          s.repositories.agentWork.createSubscription(subscription),
      ),
    )
    .post(
      "/subscriptions/review",
      ...ep.workspaceWrite("json", requestSubscriptionReviewInput, (s, input) =>
        s.repositories.agentWork.requestSubscriptionReview(input.userAgentId),
      ),
    )
    .patch(
      "/subscriptions/:id",
      ...ep.workspaceParamWrite(
        workParams,
        "json",
        ownerUpdateSubscriptionInput,
        (s, { id }, input) => s.repositories.agentWork.updateSubscription(id, input.changes),
      ),
    )
    .delete(
      "/subscriptions/:id",
      ...ep.workspaceParamWrite(workParams, "query", ownerScopeInput, (s, { id }) =>
        s.repositories.agentWork.deleteSubscription(id),
      ),
    );
}
