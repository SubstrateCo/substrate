import type { respondRequestInput } from "@substrate/contracts/agent-work";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { QuotaScope, QuotaStore } from "./quota-store";
import type { z } from "zod";

export function createAgentWorkService({
  publish,
  quotas,
}: {
  publish: CommittedPublisher;
  quotas: QuotaStore;
}) {
  const mutate = committedMutation(publish);
  return {
    listNeedsYou(this: void, scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.agentWork.listNeedsYou());
    },
    listStatus(this: void, scope: WorkspaceScope) {
      return serviceResult(async () => {
        const statuses = await scope.repositories.agentWork.listStatus();
        const eligible: QuotaScope[] = [];
        for (const { device, harness, userAgentId } of statuses) {
          if (!device?.online || !harness) continue;
          eligible.push({
            userId: scope.userId,
            organizationId: scope.organizationId,
            userAgentId,
            deviceId: device.id,
            harness,
          });
        }
        const values = await quotas.read(eligible);
        const byAgent = new Map(
          eligible.map((status, index) => [status.userAgentId, values[index]]),
        );
        return statuses.map((status) => ({
          ...status,
          quota: byAgent.get(status.userAgentId) ?? null,
        }));
      });
    },
    respondToRequest(
      this: void,
      scope: WorkspaceScope,
      requestId: string,
      input: z.output<typeof respondRequestInput>,
    ) {
      return mutate(() => scope.repositories.agentWork.respondToRequest(requestId, input.response));
    },
    approveProposal(this: void, scope: WorkspaceScope, requestId: string) {
      return mutate(() => scope.repositories.agentWork.approveProposal(requestId));
    },
    declineProposal(this: void, scope: WorkspaceScope, requestId: string) {
      return mutate(() => scope.repositories.agentWork.declineProposal(requestId));
    },
  };
}
export type AgentWorkService = ReturnType<typeof createAgentWorkService>;
