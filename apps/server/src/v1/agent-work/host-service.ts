import type {
  hostReconcileInput,
  hostFinishInput,
  hostProgressInput,
  hostRecoverInput,
  hostRetryLaterInput,
  hostStartInput,
  hostReceiptInput,
  hostSubmitItemInput,
  hostSubmitReflectInput,
  hostQuotaInput,
} from "@substrate/contracts/agent-work/control";
import { realtimeKeys } from "@substrate/contracts/realtime";

import type { CommittedPublisher } from "../../shared/committed";
import type { DeviceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { QuotaStore } from "./quota-store";
import type { z } from "zod";

function body<T extends { organizationId: string; installationId: string }>(input: T) {
  const { organizationId: _, installationId: __, ...rest } = input;
  return rest;
}

export function createHostService({
  publish,
  quotas,
}: {
  publish: CommittedPublisher;
  quotas: QuotaStore;
}) {
  return {
    quota(this: void, scope: DeviceScope, input: z.output<typeof hostQuotaInput>) {
      return serviceResult(async () => {
        const authorized = await scope.device.host.quotaScope(body(input));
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
      });
    },
    reconcile(this: void, scope: DeviceScope, input: z.output<typeof hostReconcileInput>) {
      return serviceResult(async () => publish(await scope.device.host.reconcile(body(input))));
    },
    start(this: void, scope: DeviceScope, turnId: string, input: z.output<typeof hostStartInput>) {
      return serviceResult(async () => publish(await scope.device.host.start(turnId, body(input))));
    },
    progress(
      this: void,
      scope: DeviceScope,
      turnId: string,
      input: z.output<typeof hostProgressInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.device.host.progress(turnId, body(input))),
      );
    },
    finish(
      this: void,
      scope: DeviceScope,
      turnId: string,
      input: z.output<typeof hostFinishInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.device.host.finish(turnId, body(input))),
      );
    },
    retryLater(
      this: void,
      scope: DeviceScope,
      turnId: string,
      input: z.output<typeof hostRetryLaterInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.device.host.retryLater(turnId, body(input))),
      );
    },
    recover(
      this: void,
      scope: DeviceScope,
      turnId: string,
      input: z.output<typeof hostRecoverInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.device.host.recover(turnId, body(input))),
      );
    },
    receipt(this: void, scope: DeviceScope, input: z.output<typeof hostReceiptInput>) {
      return serviceResult(async () => publish(await scope.device.host.receipt(body(input))));
    },
    submitReflect(this: void, scope: DeviceScope, input: z.output<typeof hostSubmitReflectInput>) {
      return serviceResult(async () => publish(await scope.device.host.submitReflect(body(input))));
    },
    submitItem(this: void, scope: DeviceScope, input: z.output<typeof hostSubmitItemInput>) {
      return serviceResult(async () =>
        publish(
          await scope.device.host.submitEpoch({
            sessionId: input.sessionId,
            fromEpoch: input.fromEpoch,
            body: input.body,
          }),
        ),
      );
    },
  };
}
export type HostService = ReturnType<typeof createHostService>;
