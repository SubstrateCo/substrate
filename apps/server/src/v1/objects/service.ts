import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function createObjectsService(deps: { publish: CommittedPublisher }) {
  return {
    fieldAvailability: (scope: WorkspaceScope, input: FieldAvailabilityInput) =>
      serviceResult(() => scope.repositories.fieldAvailability(input)),
    fieldManagement: (scope: WorkspaceScope, input: FieldAvailabilityInput) =>
      serviceResult(() => scope.repositories.fieldManagement.get(input)),
    changeField: (scope: WorkspaceScope, input: ChangeObjectFieldAvailability) =>
      serviceResult(async () =>
        deps.publish(await scope.repositories.fieldManagement.change(input)),
      ),
  };
}
export type ObjectsService = ReturnType<typeof createObjectsService>;
