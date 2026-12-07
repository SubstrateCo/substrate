import type {
  AgentActivityFilters,
  AgentActivityView,
  AgentConversationWorkView,
  AgentItemCommandResult,
  AgentRequestResponse,
  AgentRoutineView,
  AgentStatusView,
  AgentTurnCommandResult,
  AgentWorkTurnView,
  ownerCreateRoutineInput,
  ownerCreateSubscriptionInput,
  ownerUpdateRoutineInput,
  ownerUpdateSubscriptionInput,
  SubscriptionView,
} from "@substrate/contracts/agent-work";
import type {
  ItemCommand,
  TurnCommand,
} from "@substrate/contracts/agent-work/presentation/actions";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "@/api/client";
import type { z } from "zod";

const routes = api["agent-work"];
const init = (signal?: AbortSignal) => ({ init: { signal } });
type Workspace = { organizationId: string };

/**
 * Reads a route whose result holds proposals or turn usage. Hono's parsed JSON of those types is
 * too deep for the type checker to compare, so the caller names the result.
 */
const read = <T>(response: Promise<unknown>) =>
  // SAFETY: each caller names the contract type its route returns.
  readResult<T>(response as Promise<never>);

export const agentWorkRequests = {
  status: (query: Workspace, signal?: AbortSignal): Promise<AgentStatusView[]> =>
    readResult(routes.status.$get({ query }, init(signal))),
  activity: (
    {
      agentId,
      organizationId,
      cursor,
      since,
      sessionKind,
    }: Workspace & { agentId: string; cursor?: string } & AgentActivityFilters,
    signal?: AbortSignal,
  ) =>
    read<AgentActivityView>(
      routes.agents[":id"].activity.$get(
        { param: { id: agentId }, query: { organizationId, cursor, since, sessionKind } },
        init(signal),
      ),
    ),
  conversationWork: (
    { conversationId, organizationId }: Workspace & { conversationId: string },
    signal?: AbortSignal,
  ) =>
    read<AgentConversationWorkView>(
      routes.conversations[":id"].work.$get(
        { param: { id: conversationId }, query: { organizationId } },
        init(signal),
      ),
    ),
  turn: ({ turnId, organizationId }: Workspace & { turnId: string }, signal?: AbortSignal) =>
    read<AgentWorkTurnView>(
      routes.turns[":id"].$get({ param: { id: turnId }, query: { organizationId } }, init(signal)),
    ),
  turnCommand: ({
    turnId,
    command,
    organizationId,
  }: Workspace & { turnId: string; command: TurnCommand }) =>
    read<AgentTurnCommandResult>(
      routes.turns[":id"][command].$post({ param: { id: turnId }, json: { organizationId } }),
    ),
  itemCommand: ({
    itemId,
    command,
    organizationId,
  }: Workspace & { itemId: string; command: ItemCommand }) =>
    read<AgentItemCommandResult>(
      routes.items[":id"][command].$post({ param: { id: itemId }, json: { organizationId } }),
    ),
  respond: ({
    requestId,
    ...json
  }: Workspace & { requestId: string; response: AgentRequestResponse }) =>
    readResult(routes.requests[":id"].respond.$post({ param: { id: requestId }, json })),
  approve: ({ requestId, ...json }: Workspace & { requestId: string }) =>
    readResult(routes.requests[":id"].approve.$post({ param: { id: requestId }, json })),
  decline: ({ requestId, ...json }: Workspace & { requestId: string }) =>
    readResult(routes.requests[":id"].decline.$post({ param: { id: requestId }, json })),
  routines: (
    { agentId, organizationId }: Workspace & { agentId: string },
    signal?: AbortSignal,
  ): Promise<AgentRoutineView[]> =>
    readResult(
      routes.agents[":id"].routines.$get(
        { param: { id: agentId }, query: { organizationId } },
        init(signal),
      ),
    ),
  createRoutine: (json: z.input<typeof ownerCreateRoutineInput>): Promise<AgentRoutineView> =>
    readResult(routes.routines.$post({ json })),
  updateRoutine: ({
    routineId,
    ...json
  }: z.input<typeof ownerUpdateRoutineInput> & { routineId: string }): Promise<AgentRoutineView> =>
    readResult(routes.routines[":id"].$patch({ param: { id: routineId }, json })),
  deleteRoutine: ({ routineId, organizationId }: Workspace & { routineId: string }) =>
    readResult(
      routes.routines[":id"].$delete({ param: { id: routineId }, query: { organizationId } }),
    ),
  approveRoutine: ({
    routineId,
    ...json
  }: Workspace & { routineId: string; revision: number }): Promise<AgentRoutineView> =>
    readResult(routes.routines[":id"].approve.$post({ param: { id: routineId }, json })),
  subscriptions: (
    query: Workspace & { userAgentId: string },
    signal?: AbortSignal,
  ): Promise<SubscriptionView[]> => readResult(routes.subscriptions.$get({ query }, init(signal))),
  createSubscription: (
    json: z.input<typeof ownerCreateSubscriptionInput>,
  ): Promise<SubscriptionView> => readResult(routes.subscriptions.$post({ json })),
  updateSubscription: ({
    subscriptionId,
    ...json
  }: z.input<typeof ownerUpdateSubscriptionInput> & {
    subscriptionId: string;
  }): Promise<SubscriptionView> =>
    readResult(routes.subscriptions[":id"].$patch({ param: { id: subscriptionId }, json })),
  deleteSubscription: ({
    subscriptionId,
    organizationId,
  }: Workspace & { subscriptionId: string }) =>
    readResult(
      routes.subscriptions[":id"].$delete({
        param: { id: subscriptionId },
        query: { organizationId },
      }),
    ),
  reviewSubscriptions: (json: Workspace & { userAgentId: string }) =>
    readResult(routes.subscriptions.review.$post({ json })),
};
