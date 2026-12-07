import {
  createRoutineInput,
  updateRoutineInput,
  type CreateRoutineInput,
  type UpdateRoutineInput,
} from "@substrate/contracts/agent-work";
import {
  runAttentionAction,
  type AttentionAction,
  type CreateSubscription,
  type ItemCommand,
  type RequestAction,
  type UpdateSubscription,
} from "@substrate/contracts/agent-work/presentation/actions";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { agentWorkRequests } from "./api";
import { agentWorkInvalidations, type AgentWorkEffect } from "./invalidation";
import type { QueryScope } from "@/queries/keys";

function refresh(client: QueryClient, scope: QueryScope, effect: AgentWorkEffect) {
  return Promise.all(
    agentWorkInvalidations(scope, effect).map((queryKey) =>
      client.invalidateQueries({ queryKey }, { cancelRefetch: false }),
    ),
  );
}

/** An answer, approval or decline. A conflict still refreshes: another device answered. */
export function useRequestAction(scope: QueryScope) {
  const client = useQueryClient();
  const { organizationId } = scope;
  return useMutation({
    mutationFn: async (input: RequestAction) => {
      const { requestId } = input;
      if (input.kind === "respond")
        await agentWorkRequests.respond({ organizationId, requestId, response: input.response });
      else if (input.kind === "approve")
        await agentWorkRequests.approve({ organizationId, requestId });
      else await agentWorkRequests.decline({ organizationId, requestId });
    },
    onSettled: (_data, _error, input) =>
      refresh(
        client,
        scope,
        input.kind === "approve"
          ? { kind: "approved", action: input.action }
          : { kind: "agent-work" },
      ),
  });
}

function useWorkAction<TInput, TResult>(
  scope: QueryScope,
  mutationFn: (input: TInput) => Promise<TResult>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => refresh(client, scope, { kind: "agent-work" }),
  });
}

const itemCommand = (scope: QueryScope, command: ItemCommand) => (itemId: string) =>
  agentWorkRequests.itemCommand({ organizationId: scope.organizationId, itemId, command });

export const useSendNow = (scope: QueryScope) =>
  useWorkAction(scope, itemCommand(scope, "send-now"));
export const useResendItem = (scope: QueryScope) =>
  useWorkAction(scope, itemCommand(scope, "resend"));
export const useDiscardItem = (scope: QueryScope) =>
  useWorkAction(scope, itemCommand(scope, "discard"));
export const useCancelWake = (scope: QueryScope) =>
  useWorkAction(scope, itemCommand(scope, "cancel-wake"));
export const useStop = (scope: QueryScope) =>
  useWorkAction(scope, (turnId: string) =>
    agentWorkRequests.turnCommand({
      organizationId: scope.organizationId,
      turnId,
      command: "stop",
    }),
  );

export function useAttentionAction(scope: QueryScope) {
  const { organizationId } = scope;
  return useWorkAction(scope, (input: { kind: AttentionAction; ids: readonly string[] }) =>
    runAttentionAction(input, {
      turn: (turnId, command) => agentWorkRequests.turnCommand({ organizationId, turnId, command }),
      item: (itemId, command) => agentWorkRequests.itemCommand({ organizationId, itemId, command }),
    }),
  );
}

export function useRoutineActions(scope: QueryScope) {
  const { organizationId } = scope;
  return {
    create: useWorkAction(scope, (input: CreateRoutineInput) =>
      agentWorkRequests.createRoutine({ organizationId, ...createRoutineInput.parse(input) }),
    ),
    update: useWorkAction(scope, (input: UpdateRoutineInput) => {
      const { routineId, changes } = updateRoutineInput.parse(input);
      return agentWorkRequests.updateRoutine({ organizationId, routineId, changes });
    }),
    remove: useWorkAction(scope, (routineId: string) =>
      agentWorkRequests.deleteRoutine({ organizationId, routineId }),
    ),
    approve: useWorkAction(
      scope,
      ({ routineId, revision }: { routineId: string; revision: number }) =>
        agentWorkRequests.approveRoutine({ organizationId, routineId, revision }),
    ),
  };
}

export function useSubscriptionActions(scope: QueryScope) {
  const { organizationId } = scope;
  return {
    create: useWorkAction(scope, (input: CreateSubscription) =>
      agentWorkRequests.createSubscription({ organizationId, ...input }),
    ),
    update: useWorkAction(scope, ({ subscriptionId, changes }: UpdateSubscription) =>
      agentWorkRequests.updateSubscription({ organizationId, subscriptionId, changes }),
    ),
    remove: useWorkAction(scope, (subscriptionId: string) =>
      agentWorkRequests.deleteSubscription({ organizationId, subscriptionId }),
    ),
    review: useWorkAction(scope, (userAgentId: string) =>
      agentWorkRequests.reviewSubscriptions({ organizationId, userAgentId }),
    ),
  };
}
