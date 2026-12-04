import type {
  connectionActionInput,
  connectionDisconnectInput,
  connectionInviteInput,
} from "@substrate/contracts/connections";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

export function createConnectionService({ publish }: { publish: CommittedPublisher }) {
  return {
    list(this: void, scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.connections.list());
    },
    invite(this: void, scope: WorkspaceScope, input: z.output<typeof connectionInviteInput>) {
      return serviceResult(async () =>
        publish(await scope.repositories.connections.invite(input.email)),
      );
    },
    revoke(this: void, scope: WorkspaceScope, input: z.output<typeof connectionActionInput>) {
      return serviceResult(async () =>
        publish(await scope.repositories.connections.revoke(input.invitationId)),
      );
    },
    disconnect(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof connectionDisconnectInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.repositories.connections.disconnect(input.connectionId)),
      );
    },
  };
}
export type ConnectionService = ReturnType<typeof createConnectionService>;
