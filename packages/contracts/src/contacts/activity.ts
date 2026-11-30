/** What a contact's activity records about its interactions. */
export const contactActivityActions = [
  "interaction_created",
  "interaction_updated",
  "interaction_deleted",
] as const;
export type ContactActivityAction = (typeof contactActivityActions)[number];

export const contactActivityLabels = {
  interaction_created: "Recorded customer interaction",
  interaction_updated: "Updated customer interaction",
  interaction_deleted: "Deleted customer interaction",
} as const satisfies Record<ContactActivityAction, string>;
