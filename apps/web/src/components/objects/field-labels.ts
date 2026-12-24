import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";

export const fieldObjects = {
  task: "Tasks",
  project: "Projects",
  contact: "Contacts",
  company: "Companies",
  contact_interaction: "Interactions",
} satisfies Record<FieldAvailabilityInput["objectKey"], string>;
