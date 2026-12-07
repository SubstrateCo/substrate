import type {
  NativePushDeviceInput,
  NativePushUnregisterInput,
  PushSubscriptionInput,
} from "@substrate/contracts/notifications/push";

import type { CommittedPublisher } from "../../shared/committed";
import type { UserScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function createPushService(deps: {
  publish: CommittedPublisher;
  publicKey?: string;
  native?: boolean;
}) {
  return {
    /**
     * The key browsers subscribe with, or null when this server sends no Web Push, and whether it
     * sends pushes to the native app.
     */
    config() {
      return serviceResult(async () => ({
        publicKey: deps.publicKey ?? null,
        native: deps.native ?? false,
      }));
    },
    subscribe(scope: UserScope, input: PushSubscriptionInput) {
      return serviceResult(async () =>
        deps.publish(await scope.owner.push.save(scope.session.session.id, input)),
      );
    },
    unsubscribe(scope: UserScope, endpoint: string) {
      return serviceResult(async () => deps.publish(await scope.owner.push.remove(endpoint)));
    },
    registerDevice(scope: UserScope, input: NativePushDeviceInput) {
      return serviceResult(async () =>
        deps.publish(await scope.owner.push.saveDevice(scope.session.session.id, input)),
      );
    },
    unregisterDevice(scope: UserScope, input: NativePushUnregisterInput) {
      return serviceResult(async () => deps.publish(await scope.owner.push.removeDevice(input)));
    },
  };
}

export type PushService = ReturnType<typeof createPushService>;
