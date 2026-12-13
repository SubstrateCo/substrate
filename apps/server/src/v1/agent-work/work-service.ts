import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type {
  agentActivityInput,
  ownerCreateRoutineInput,
  ownerCreateSubscriptionInput,
  ownerUpdateRoutineInput,
  ownerUpdateSubscriptionInput,
  CollaborationDecision,
} from "@substrate/contracts/agent-work";
import { executeOwnerInstruction } from "@substrate/database/mcp";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import { admitTool } from "../../shared/rate-limit/admission";
import type { RateLimiter } from "../../shared/rate-limit/types";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { storageFileReader } from "../files/agent-file-reader";
import type { ImageCodec } from "../files/images/codec";
import { validateWorkspaceToolCall } from "../mcp/validation";
import type { z } from "zod";

type Repository = WorkspaceScope["repositories"]["agentWork"];
type TurnCommand = "stopTurn" | "retryTurn" | "dismissTurn" | "startFresh";
type ItemCommand = "sendNow" | "continueItem" | "resendItem" | "discardItem" | "cancelWake";

export function createWorkService({
  publish,
  db,
  rateLimiter,
  storage,
  images,
}: {
  publish: CommittedPublisher;
  db: Database;
  rateLimiter: RateLimiter;
  storage: ObjectStorage;
  images: ImageCodec;
}) {
  const repository = (scope: WorkspaceScope): Repository => scope.repositories.agentWork;
  return {
    clarifyRecipients(this: void, scope: WorkspaceScope, messageId: string, actorIds: string[]) {
      return serviceResult(async () =>
        publish(await repository(scope).clarifyRecipients(messageId, actorIds)),
      );
    },
    decideCollaboration(
      this: void,
      scope: WorkspaceScope,
      rootId: string,
      revision: number,
      action: CollaborationDecision,
    ) {
      return serviceResult(async () =>
        publish(await repository(scope).decideCollaboration(rootId, revision, action)),
      );
    },
    activity(
      this: void,
      scope: WorkspaceScope,
      agentId: string,
      input: z.output<typeof agentActivityInput>,
    ) {
      return serviceResult(() =>
        repository(scope).agentActivity(agentId, input.cursor, {
          since: input.since,
          sessionKind: input.sessionKind,
        }),
      );
    },
    conversationWork(this: void, scope: WorkspaceScope, conversationId: string) {
      return serviceResult(() => repository(scope).conversationWork(conversationId));
    },
    turn(this: void, scope: WorkspaceScope, turnId: string) {
      return serviceResult(() => repository(scope).turn(turnId));
    },
    instruct(this: void, scope: WorkspaceScope, action: WorkspaceApiRequest) {
      return serviceResult(async () => {
        const { userId, organizationId, installationId } = scope;
        await admitTool(rateLimiter, userId, action.tool, action.input);
        if (action.tool === "upload_file")
          throw new ServiceError("INVALID_INPUT", "Upload the file privately before sharing it.");
        validateWorkspaceToolCall(action.tool, action.input);
        const owner = { userId, organizationId };
        const result = await publish(
          await executeOwnerInstruction(
            db,
            owner,
            { ...owner, installationId, userAgentId: action.agentId },
            action.tool,
            action.input,
            action.turn,
            storageFileReader(storage, images),
          ),
        );
        return "pending" in result ? { pending: result.pending } : { output: result.output };
      });
    },
    turnCommand(this: void, scope: WorkspaceScope, command: TurnCommand, turnId: string) {
      return serviceResult(async () => publish(await repository(scope)[command](turnId)));
    },
    itemCommand(this: void, scope: WorkspaceScope, command: ItemCommand, itemId: string) {
      return serviceResult(async () => publish(await repository(scope)[command](itemId)));
    },
    listRoutines(this: void, scope: WorkspaceScope, agentId: string) {
      return serviceResult(() => repository(scope).listRoutines(agentId));
    },
    createRoutine(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof ownerCreateRoutineInput>,
    ) {
      const { organizationId: _, agentId, ...routine } = input;
      return serviceResult(async () =>
        publish(await repository(scope).createRoutine(agentId, routine)),
      );
    },
    updateRoutine(
      this: void,
      scope: WorkspaceScope,
      routineId: string,
      input: z.output<typeof ownerUpdateRoutineInput>,
    ) {
      return serviceResult(async () =>
        publish(await repository(scope).updateRoutine(routineId, input.changes)),
      );
    },
    deleteRoutine(this: void, scope: WorkspaceScope, routineId: string) {
      return serviceResult(async () => publish(await repository(scope).deleteRoutine(routineId)));
    },
    approveRoutine(this: void, scope: WorkspaceScope, routineId: string, revision: number) {
      return serviceResult(async () =>
        publish(await repository(scope).approveRoutine(routineId, revision)),
      );
    },
    listSubscriptions(this: void, scope: WorkspaceScope, userAgentId: string) {
      return serviceResult(() => repository(scope).listSubscriptions(userAgentId));
    },
    createSubscription(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof ownerCreateSubscriptionInput>,
    ) {
      const { organizationId: _, ...subscription } = input;
      return serviceResult(async () =>
        publish(await repository(scope).createSubscription(subscription)),
      );
    },
    updateSubscription(
      this: void,
      scope: WorkspaceScope,
      subscriptionId: string,
      input: z.output<typeof ownerUpdateSubscriptionInput>,
    ) {
      return serviceResult(async () =>
        publish(await repository(scope).updateSubscription(subscriptionId, input.changes)),
      );
    },
    deleteSubscription(this: void, scope: WorkspaceScope, subscriptionId: string) {
      return serviceResult(async () =>
        publish(await repository(scope).deleteSubscription(subscriptionId)),
      );
    },
    requestSubscriptionReview(this: void, scope: WorkspaceScope, userAgentId: string) {
      return serviceResult(async () =>
        publish(await repository(scope).requestSubscriptionReview(userAgentId)),
      );
    },
  };
}
export type WorkService = ReturnType<typeof createWorkService>;
