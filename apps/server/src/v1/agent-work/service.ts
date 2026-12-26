import type { hostQuotaInput } from "@substrate/contracts/agent-work/control";
import { realtimeKeys } from "@substrate/contracts/realtime";

import type { CommittedPublisher } from "../../shared/committed";
import type { DeviceScope, WorkspaceScope } from "../../shared/scope/types";
import type { QuotaScope, QuotaStore } from "./quota-store";
import type { z } from "zod";

export function createAgentWorkService({
  publish,
  quotas,
}: {
  publish: CommittedPublisher;
  quotas: QuotaStore;
}) {
  return {
    async listStatus(this: void, scope: WorkspaceScope) {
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
      const byAgent = new Map(eligible.map((status, index) => [status.userAgentId, values[index]]));
      return statuses.map((status) => ({
        ...status,
        quota: byAgent.get(status.userAgentId) ?? null,
      }));
    },
    async reportQuota(this: void, scope: DeviceScope, input: z.output<typeof hostQuotaInput>) {
      const { organizationId: _, installationId: __, ...body } = input;
      const authorized = await scope.device.host.quotaScope(body);
      const changed = await quotas.report(
        {
          userId: scope.userId,
          organizationId: scope.organizationId,
          userAgentId: input.userAgentId,
          deviceId: authorized.deviceId,
          harness: input.harness,
        },
        {
          connectionId: input.connectionId,
          snapshot: input.snapshot,
          receivedAt: input.receivedAt,
        },
      );
      return changed
        ? publish({
            result: {},
            hints: [
              {
                audience: realtimeKeys.user(scope.userId),
                domain: "agent-work",
                scope: "activity",
                workOrganizationId: scope.organizationId,
              },
            ],
          })
        : {};
    },
  };
}
export type AgentWorkService = ReturnType<typeof createAgentWorkService>;
