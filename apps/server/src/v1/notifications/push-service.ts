import type { PushSubscriptionInput } from "@substrate/contracts/notifications/push";

import { environment } from "../../environment";
import type { CommittedPublisher } from "../../shared/committed";
import type { UserScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function createPushService(deps: { publish: CommittedPublisher; publicKey?: string }) {
  return {
    visible(scope: UserScope, ids: string[]) {
      return serviceResult(() => scope.owner.push.visible(ids, environment.webURL));
    },
    /** The key browsers subscribe with, or null when this server sends no Web Push. */
    config() {
      return serviceResult(async () => ({ publicKey: deps.publicKey ?? null }));
    },
    subscribe(scope: UserScope, input: PushSubscriptionInput) {
      return serviceResult(async () =>
        deps.publish(await scope.owner.push.save(scope.session.session.id, input)),
      );
    },
    unsubscribe(scope: UserScope, endpoint: string) {
      return serviceResult(async () => deps.publish(await scope.owner.push.remove(endpoint)));
    },
  };
}

export type PushService = ReturnType<typeof createPushService>;
