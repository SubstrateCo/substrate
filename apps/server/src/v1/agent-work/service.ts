import type {
  conversationRequestsInput,
  OwnerRequestView,
  ownerScopeInput,
  respondRequestInput,
} from "@substrate/contracts/agent-work";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

export function createAgentWorkService({ publish }: { publish: CommittedPublisher }) {
  return {
    listConversationRequests(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationRequestsInput>,
    ) {
      return serviceResult(async (): Promise<OwnerRequestView[]> => {
        const { agentWork } = scope.repositories;
        // The owner's assistants' requests show in the same threads; no read without one.
        const [requests, assistantRequests] = await Promise.all([
          agentWork.listConversationRequests(input.conversationId),
          agentWork.listConversationAssistantRequests(input.conversationId),
        ]);
        return [...requests, ...assistantRequests];
      });
    },
    listNeedsYou(this: void, scope: WorkspaceScope, _input: z.output<typeof ownerScopeInput>) {
      return serviceResult(() => scope.repositories.agentWork.listNeedsYou());
    },
    listStatus(this: void, scope: WorkspaceScope, _input: z.output<typeof ownerScopeInput>) {
      return serviceResult(() => scope.repositories.agentWork.listStatus());
    },
    respondToRequest(
      this: void,
      scope: WorkspaceScope,
      requestId: string,
      input: z.output<typeof respondRequestInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.repositories.agentWork.respondToRequest(requestId, input.response)),
      );
    },
    approveProposal(
      this: void,
      scope: WorkspaceScope,
      requestId: string,
      _input: z.output<typeof ownerScopeInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.repositories.agentWork.approveProposal(requestId)),
      );
    },
    declineProposal(
      this: void,
      scope: WorkspaceScope,
      requestId: string,
      _input: z.output<typeof ownerScopeInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.repositories.agentWork.declineProposal(requestId)),
      );
    },
    /** The owner answers an external assistant's question; the answer reaches its inbox. */
    respondToAssistantRequest(
      this: void,
      scope: WorkspaceScope,
      requestId: string,
      input: z.output<typeof respondRequestInput>,
    ) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.agentWork.respondToAssistantRequest(requestId, input.response),
        ),
      );
    },
    /** The owner approves an external assistant's call, which runs once at once. */
    approveAssistantProposal(
      this: void,
      scope: WorkspaceScope,
      requestId: string,
      _input: z.output<typeof ownerScopeInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.repositories.agentWork.approveAssistantProposal(requestId)),
      );
    },
    declineAssistantProposal(
      this: void,
      scope: WorkspaceScope,
      requestId: string,
      _input: z.output<typeof ownerScopeInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.repositories.agentWork.declineAssistantProposal(requestId)),
      );
    },
  };
}
export type AgentWorkService = ReturnType<typeof createAgentWorkService>;
