import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import { fieldAvailabilityObject } from "@substrate/contracts/objects/fields";

export const fieldObjects = {
  task: "Tasks",
  project: "Projects",
  contact: "Contacts",
  company: "Companies",
} satisfies Record<FieldAvailabilityInput["objectKey"], string>;

export function fieldObjectOptions(enabled: (key: keyof typeof fieldObjects) => boolean) {
  return fieldAvailabilityObject.options
    .filter(enabled)
    .map((value) => ({ value, label: fieldObjects[value] }));
}
