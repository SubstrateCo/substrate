import type { ownerScopeInput, respondRequestInput } from "@substrate/contracts/agent-work";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { QuotaStore } from "./quota-store";
import type { z } from "zod";

export function createAgentWorkService({
  publish,
  quotas,
}: {
  publish: CommittedPublisher;
  quotas: QuotaStore;
}) {
  return {
    listNeedsYou(this: void, scope: WorkspaceScope, _input: z.output<typeof ownerScopeInput>) {
      return serviceResult(() => scope.repositories.agentWork.listNeedsYou());
    },
    listStatus(this: void, scope: WorkspaceScope, _input: z.output<typeof ownerScopeInput>) {
      return serviceResult(async () => {
        const statuses = await scope.repositories.agentWork.listStatus();
        const eligible = statuses.filter((status) => status.device?.online && status.harness);
        const values = await quotas.read(
          eligible.map((status) => ({
            userId: scope.userId,
            organizationId: scope.organizationId,
            userAgentId: status.userAgentId,
            deviceId: status.device!.id,
            harness: status.harness!,
          })),
        );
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
  };
}
export type AgentWorkService = ReturnType<typeof createAgentWorkService>;
