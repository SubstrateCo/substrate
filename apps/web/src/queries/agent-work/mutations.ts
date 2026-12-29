import type {
  AgentItemCommandResult,
  AgentRequestResponse,
  AgentTurnCommandResult,
  CollaborationDecision,
  CreateRoutineInput,
  ownerCreateSubscriptionInput,
  ownerScopeInput,
  ownerUpdateSubscriptionInput,
  ProposalAction,
  ProposalDecision,
  respondRequestInput,
  UpdateRoutineInput,
} from "@substrate/contracts/agent-work";
import { createRoutineInput, updateRoutineInput } from "@substrate/contracts/agent-work";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { runBulkMutation, useSettlingMutation } from "../invalidation";
import { invalidateTargets } from "../targets";
import { agentWorkInvalidations } from "./invalidation";
import { readWorkResult } from "./server";
import { api } from "@/api/client";
import type { z } from "zod";

const routes = api["agent-work"];

type RequestActionInput<T> = ApiInput<T & { requestId: string }>;
type TurnCommand = "stop" | "retry" | "dismiss" | "start-fresh";
type ItemCommand = "send-now" | "continue" | "resend" | "discard" | "cancel-wake";

const decideProposal =
  (decision: ProposalDecision) =>
  ({
    data: { requestId, ...json },
    signal,
  }: RequestActionInput<z.input<typeof ownerScopeInput>>): Promise<void> =>
    readResult(
      routes.requests[":id"][decision].$post(
        { param: { id: requestId }, json },
        { init: { signal } },
      ),
    ).then(() => undefined);

const defaultRequests = {
  respondToRequest: ({
    data: { requestId, ...json },
    signal,
  }: RequestActionInput<z.input<typeof respondRequestInput>>): Promise<void> =>
    readResult(
      routes.requests[":id"].respond.$post(
        { param: { id: requestId }, json },
        { init: { signal } },
      ),
    ).then(() => undefined),
  approveProposal: decideProposal("approve"),
  declineProposal: decideProposal("decline"),
};

const runTurnCommand = (organizationId: string, id: string, command: TurnCommand) =>
  readWorkResult<AgentTurnCommandResult>(
    routes.turns[":id"][command].$post({ param: { id }, json: { organizationId } }),
  );

const runItemCommand = (organizationId: string, id: string, command: ItemCommand) =>
  readWorkResult<AgentItemCommandResult>(
    routes.items[":id"][command].$post({ param: { id }, json: { organizationId } }),
  );

export type RequestAction =
  | { kind: "respond"; requestId: string; response: AgentRequestResponse }
  | { kind: "approve"; requestId: string; action: ProposalAction | null }
  | { kind: "decline"; requestId: string };

export function requestActionMutationOptions(
  client: QueryClient,
  userId: string,
  organizationId: string,
  requests = defaultRequests,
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

const itemCommandErrors: Partial<Record<ItemCommand, string>> = {
  "send-now": "We couldn’t send this now. Try again.",
  resend: "We couldn’t resend the message.",
  "cancel-wake": "We couldn’t cancel the wake. Try again.",
};

export function useItemCommand(
  userId: string,
  organizationId: string,
  command: ItemCommand,
  options?: { errorMessage?: string },
) {
  const errorMessage = options?.errorMessage ?? itemCommandErrors[command];
  return useWorkAction(
    userId,
    organizationId,
    (itemId: string) => runItemCommand(organizationId, itemId, command),
    errorMessage ? { errorMessage } : undefined,
  );
}

export const useStop = (userId: string, organizationId: string) =>
  useWorkAction(
    userId,
    organizationId,
    (turnId: string) => runTurnCommand(organizationId, turnId, "stop"),
    { errorMessage: "We couldn’t stop this work." },
  );

export const useCollaborationDecision = (userId: string, organizationId: string) =>
  useWorkAction(
    userId,
    organizationId,
    ({
      rootId,
      revision,
      action,
    }: {
      rootId: string;
      revision: number;
      action: CollaborationDecision;
    }) =>
      readResult(
        routes.collaborations[":id"].decide.$post({
          param: { id: rootId },
          json: { organizationId, revision, action },
        }),
      ),
    { errorMessage: "Couldn’t update this collaboration." },
  );

export type AttentionAction = "retry" | "dismiss" | "startFresh" | "resend" | "discard";

export function useAttentionAction(userId: string, organizationId: string) {
  return useWorkAction(
    userId,
    organizationId,
    ({ kind, ids }: { kind: AttentionAction; ids: readonly string[] }) => {
      return runBulkMutation(
        ids.map((id) => {
          if (kind === "resend" || kind === "discard")
            return runItemCommand(organizationId, id, kind);
          const command = kind === "startFresh" ? "start-fresh" : kind;
          return runTurnCommand(organizationId, id, command);
        }),
      );
    },
  );
}

export function useUpdateRoutine(userId: string, organizationId: string, errorMessage?: string) {
  return useWorkAction(
    userId,
    organizationId,
    (input: UpdateRoutineInput) => {
      const { routineId, changes } = updateRoutineInput.parse(input);
      return readResult(
        routes.routines[":id"].$patch({
          param: { id: routineId },
          json: { organizationId, changes },
        }),
      );
    },
    { errorMessage },
  );
}

export function useApproveRoutine(userId: string, organizationId: string, errorMessage?: string) {
  return useWorkAction(
    userId,
    organizationId,
    ({ routineId, revision }: { routineId: string; revision: number }) =>
      readResult(
        routes.routines[":id"].approve.$post({
          param: { id: routineId },
          json: { organizationId, revision },
        }),
      ),
    { errorMessage },
  );
}

export function useRoutineActions(userId: string, organizationId: string) {
  const targets = agentWorkInvalidations(userId, organizationId, { kind: "agent-work" });
  return {
    create: useSettlingMutation(
      (input: CreateRoutineInput) =>
        readResult(
          routes.routines.$post({ json: { organizationId, ...createRoutineInput.parse(input) } }),
        ),
      targets,
    ),
    update: useUpdateRoutine(userId, organizationId),
    remove: useSettlingMutation(
      (routineId: string) =>
        readResult(
          routes.routines[":id"].$delete({ param: { id: routineId }, query: { organizationId } }),
        ).then(() => undefined),
      targets,
    ),
  };
}

type CreateSubscription = Omit<z.input<typeof ownerCreateSubscriptionInput>, "organizationId">;
type UpdateSubscription = {
  subscriptionId: string;
  changes: z.input<typeof ownerUpdateSubscriptionInput>["changes"];
};

export function useUpdateSubscription(
  userId: string,
  organizationId: string,
  errorMessage?: string,
) {
  return useWorkAction(
    userId,
    organizationId,
    ({ subscriptionId, changes }: UpdateSubscription) =>
      readResult(
        routes.subscriptions[":id"].$patch({
          param: { id: subscriptionId },
          json: { organizationId, changes },
        }),
      ),
    { errorMessage },
  );
}

export function useSubscriptionActions(userId: string, organizationId: string) {
  const targets = agentWorkInvalidations(userId, organizationId, { kind: "agent-work" });
  return {
    create: useSettlingMutation(
      (input: CreateSubscription) =>
        readResult(routes.subscriptions.$post({ json: { organizationId, ...input } })),
      targets,
    ),
    update: useUpdateSubscription(userId, organizationId),
    remove: useSettlingMutation(
      (subscriptionId: string) =>
        readResult(
          routes.subscriptions[":id"].$delete({
            param: { id: subscriptionId },
            query: { organizationId },
          }),
        ).then(() => undefined),
      targets,
    ),
    review: useSettlingMutation(
      (userAgentId: string) =>
        readResult(
          routes.subscriptions.review.$post({ json: { organizationId, userAgentId } }),
        ).then(() => undefined),
      targets,
    ),
  };
}
