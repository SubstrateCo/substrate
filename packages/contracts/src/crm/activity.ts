/** What deal activity records besides the shared record actions. */
export const crmActivityActions = ["stage_changed", "owner_changed", "follow_up_created"] as const;
export type CrmActivityAction = (typeof crmActivityActions)[number];

export const crmActivityLabels = {
  stage_changed: "Changed stage or outcome",
  owner_changed: "Changed responsible owner",
  follow_up_created: "Created follow-up task",
} as const satisfies Record<CrmActivityAction, string>;
