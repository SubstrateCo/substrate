import type { UserScope, WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function createAttentionService() {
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
  };
}

export type AttentionService = ReturnType<typeof createAttentionService>;
