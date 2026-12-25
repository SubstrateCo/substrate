import type {
  AgentRequestResponse,
  CreateRoutineInput,
  ownerCreateSubscriptionInput,
  ownerUpdateSubscriptionInput,
  ProposalAction,
  UpdateRoutineInput,
  CollaborationDecision,
} from "@substrate/contracts/agent-work";
import { createRoutineInput, updateRoutineInput } from "@substrate/contracts/agent-work";

import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { useSettlingMutation } from "../invalidation";
import { invalidateTargets } from "../targets";
import { agentWorkInvalidations } from "./invalidation";
import { approveProposal, declineProposal, respondToRequest } from "@/api/agent-work/requests";
import {
  approveRoutine,
  createRoutine,
  deleteRoutine,
  updateRoutine,
} from "@/api/agent-work/routines";
import {
  createSubscription,
  deleteSubscription,
  requestSubscriptionReview,
  updateSubscription,
} from "@/api/agent-work/subscriptions";
import {
  decideCollaboration,
  runItemCommand,
  runTurnCommand,
  type ItemCommand,
} from "@/api/agent-work/work";
import type { z } from "zod";

export type RequestAction =
  | { kind: "respond"; requestId: string; response: AgentRequestResponse }
  | { kind: "approve"; requestId: string; action: ProposalAction | null }
  | { kind: "decline"; requestId: string };

export function requestActionMutationOptions(
  client: QueryClient,
  userId: string,
  organizationId: string,
  requests = { respondToRequest, approveProposal, declineProposal },
) {
  return mutationOptions({
    mutationFn: (input: RequestAction) => {
      const data = { organizationId, requestId: input.requestId };
      if (input.kind === "respond")
        return requests.respondToRequest({ data: { ...data, response: input.response } });
      return input.kind === "approve"
        ? requests.approveProposal({ data })
        : requests.declineProposal({ data });
    },
    onSettled: (_data, _error, input) =>
      invalidateTargets(
        client,
        agentWorkInvalidations(
          userId,
          organizationId,
          input.kind === "approve"
            ? { kind: "approved", action: input.action }
            : { kind: "agent-work" },
        ),
      ),
  });
}

export function useRequestAction(userId: string, organizationId: string) {
  return useMutation(requestActionMutationOptions(useQueryClient(), userId, organizationId));
}

export function workMutationOptions<TInput, TResult>(
  client: QueryClient,
  userId: string,
  organizationId: string,
  mutationFn: (input: TInput) => Promise<TResult>,
  options?: { errorMessage?: string },
) {
  const targets = agentWorkInvalidations(userId, organizationId, { kind: "agent-work" });
  return mutationOptions({
    meta: options?.errorMessage ? { errorMessage: options.errorMessage } : undefined,
    mutationFn,
    onSettled: () => invalidateTargets(client, targets),
  });
}

function useWorkAction<TInput, TResult>(
  userId: string,
  organizationId: string,
  mutationFn: (input: TInput) => Promise<TResult>,
  options?: { errorMessage?: string },
) {
  return useMutation(
    workMutationOptions(useQueryClient(), userId, organizationId, mutationFn, options),
  );
}

const itemCommand = (organizationId: string, command: ItemCommand) => (itemId: string) =>
  runItemCommand({ data: { organizationId, itemId, command } });

export const useSendNow = (userId: string, organizationId: string) =>
  useWorkAction(userId, organizationId, itemCommand(organizationId, "send-now"), {
    errorMessage: "We couldn’t send this now. Try again.",
  });

export const useContinueItem = (userId: string, organizationId: string) =>
  useWorkAction(userId, organizationId, itemCommand(organizationId, "continue"));

export const useResendItem = (userId: string, organizationId: string) =>
  useWorkAction(userId, organizationId, itemCommand(organizationId, "resend"), {
    errorMessage: "We couldn’t resend the message.",
  });

export const useDiscardItem = (
  userId: string,
  organizationId: string,
  options?: { errorMessage?: string },
) => useWorkAction(userId, organizationId, itemCommand(organizationId, "discard"), options);

export const useCancelWake = (userId: string, organizationId: string) =>
  useWorkAction(userId, organizationId, itemCommand(organizationId, "cancel-wake"), {
    errorMessage: "We couldn’t cancel the wake. Try again.",
  });

export const useStop = (userId: string, organizationId: string) =>
  useWorkAction(
    userId,
    organizationId,
    (turnId: string) => runTurnCommand({ data: { organizationId, turnId, command: "stop" } }),
    { errorMessage: "We couldn’t stop this work." },
  );

export const useCollaborationDecision = (userId: string, organizationId: string) =>
  useWorkAction(
    userId,
    organizationId,
    (input: { rootId: string; revision: number; action: CollaborationDecision }) =>
      decideCollaboration({ data: { organizationId, ...input } }),
    { errorMessage: "Couldn’t update this collaboration." },
  );

export type AttentionAction = "retry" | "dismiss" | "startFresh" | "resend" | "discard";

export function useAttentionAction(userId: string, organizationId: string) {
  return useWorkAction(
    userId,
    organizationId,
    ({ kind, ids }: { kind: AttentionAction; ids: readonly string[] }) => {
      return Promise.all(
        ids.map((id) => {
          if (kind === "resend" || kind === "discard")
            return runItemCommand({ data: { organizationId, itemId: id, command: kind } });
          const command = kind === "startFresh" ? "start-fresh" : kind;
          return runTurnCommand({ data: { organizationId, turnId: id, command } });
        }),
      );
    },
  );
}

export function useRoutineActions(
  userId: string,
  organizationId: string,
  errors?: { update?: string; approve?: string },
) {
  const targets = agentWorkInvalidations(userId, organizationId, { kind: "agent-work" });
  return {
    create: useSettlingMutation(
      (input: CreateRoutineInput) =>
        createRoutine({ data: { organizationId, ...createRoutineInput.parse(input) } }),
      targets,
    ),
    update: useSettlingMutation(
      (input: UpdateRoutineInput) => {
        const { routineId, changes } = updateRoutineInput.parse(input);
        return updateRoutine({ data: { organizationId, routineId, changes } });
      },
      targets,
      { errorMessage: errors?.update },
    ),
    remove: useSettlingMutation(
      (routineId: string) => deleteRoutine({ data: { organizationId, routineId } }),
      targets,
    ),
    approve: useSettlingMutation(
      ({ routineId, revision }: { routineId: string; revision: number }) =>
        approveRoutine({ data: { organizationId, routineId, revision } }),
      targets,
      { errorMessage: errors?.approve },
    ),
  };
}

type CreateSubscription = Omit<z.input<typeof ownerCreateSubscriptionInput>, "organizationId">;
type UpdateSubscription = {
  subscriptionId: string;
  changes: z.input<typeof ownerUpdateSubscriptionInput>["changes"];
};

export function useSubscriptionActions(
  userId: string,
  organizationId: string,
  errors?: { update?: string },
) {
  const targets = agentWorkInvalidations(userId, organizationId, { kind: "agent-work" });
  return {
    create: useSettlingMutation(
      (input: CreateSubscription) => createSubscription({ data: { organizationId, ...input } }),
      targets,
    ),
    update: useSettlingMutation(
      ({ subscriptionId, changes }: UpdateSubscription) =>
        updateSubscription({ data: { organizationId, subscriptionId, changes } }),
      targets,
      { errorMessage: errors?.update },
    ),
    remove: useSettlingMutation(
      (subscriptionId: string) => deleteSubscription({ data: { organizationId, subscriptionId } }),
      targets,
    ),
    review: useSettlingMutation(
      (userAgentId: string) => requestSubscriptionReview({ data: { organizationId, userAgentId } }),
      targets,
    ),
  };
}
