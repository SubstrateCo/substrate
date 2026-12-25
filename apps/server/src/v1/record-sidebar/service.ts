import type { RecordSidebarAction, RecordSidebarType } from "@substrate/contracts/record-sidebar";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function createRecordSidebarService(deps: { publish: CommittedPublisher }) {
  const mutate = committedMutation(deps.publish);
  return {
    get: (scope: WorkspaceScope, input: { entityType: RecordSidebarType }) =>
      serviceResult(() => scope.repositories.recordSidebar.get(input.entityType)),
    mutate: (
      scope: WorkspaceScope,
      input: RecordSidebarAction & { entityType: RecordSidebarType },
    ) =>
      mutate(() =>
        scope.repositories.transaction((repos) =>
          repos.recordSidebar.mutate(input.entityType, input),
        ),
      ),
  };
}
export type RecordSidebarService = ReturnType<typeof createRecordSidebarService>;
