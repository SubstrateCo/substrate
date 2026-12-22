import type { ActivityEventGroup } from "../activity/groups.ts";

/** Activity for interactions and follow-up tasks. */
export const contactActivityActions = [
  "follow_up_created",
  "interaction_created",
  "interaction_updated",
  "interaction_deleted",
] as const;
type ContactActivityAction = (typeof contactActivityActions)[number];

export const contactActivityLabels = {
  follow_up_created: "Created follow-up task",
  interaction_created: "Recorded customer interaction",
  interaction_updated: "Updated customer interaction",
  interaction_deleted: "Deleted customer interaction",
} as const satisfies Record<ContactActivityAction, string>;

/** The event group each contact action belongs to, for agent subscriptions. */
export const contactActivityGroups = {
  follow_up_created: "related",
  interaction_created: "related",
  interaction_updated: "related",
  interaction_deleted: "related",
} as const satisfies Record<ContactActivityAction, ActivityEventGroup>;
