import type { ActivityEventGroup } from "../activity/groups.ts";

/** Activity for follow-up tasks. */
export const contactActivityActions = ["follow_up_created"] as const;
type ContactActivityAction = (typeof contactActivityActions)[number];

export const contactActivityLabels = {
  follow_up_created: "Created follow-up task",
} as const satisfies Record<ContactActivityAction, string>;

/** The event group each contact action belongs to, for agent subscriptions. */
export const contactActivityGroups = {
  follow_up_created: "related",
} as const satisfies Record<ContactActivityAction, ActivityEventGroup>;
