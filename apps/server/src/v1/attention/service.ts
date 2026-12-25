import type { accessRequestDecision } from "@substrate/contracts/attention";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { UserScope, WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

export function createAttentionService(deps: { publish: CommittedPublisher }) {
  const mutate = committedMutation(deps.publish);
  return {
    summary(scope: UserScope) {
      return serviceResult(() => scope.owner.attention());
    },
    /** The account's agent Needs you items and routines awaiting approval, as alerts. */
    agentAlerts(scope: UserScope) {
      return serviceResult(() => scope.owner.agentAlerts());
    },
    /** The workspace's Focus rows other than agent work, which Needs you lists. */
    focus(scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.focus.list());
    },
    decideAccess(scope: WorkspaceScope, input: z.output<typeof accessRequestDecision>) {
      return mutate(() =>
        scope.repositories.accessRequests.decide(input.accessRequestId, input.decision),
      );
    },
  };
}

export type AttentionService = ReturnType<typeof createAttentionService>;
