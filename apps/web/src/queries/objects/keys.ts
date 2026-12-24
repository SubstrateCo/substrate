import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { queryKeys } from "../keys";

const families = {
  task: queryKeys.tasks,
  project: queryKeys.tasks,
  contact: queryKeys.contacts,
  company: queryKeys.contacts,
  contact_interaction: queryKeys.contactInteractions,
};

export function fieldAvailabilityPrefix({
  organizationId,
  userId,
  objectKey,
}: WorkspaceIdentity & FieldAvailabilityInput) {
  return [...families[objectKey](organizationId), "field-availability", userId, objectKey] as const;
}
