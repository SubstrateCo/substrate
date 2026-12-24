import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";

import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function fieldAvailability(scope: WorkspaceScope, input: FieldAvailabilityInput) {
  return serviceResult(() => scope.repositories.fieldAvailability(input));
}
