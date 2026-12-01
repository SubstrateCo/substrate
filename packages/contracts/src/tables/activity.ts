import type { ActivityEventGroup } from "../activity/groups.ts";

/** What a table's activity records about its rows. The row is the related record. */
export const tableActivityActions = ["row_created", "row_updated", "row_deleted"] as const;
export type TableActivityAction = (typeof tableActivityActions)[number];

export const tableActivityLabels = {
  row_created: "Created row",
  row_updated: "Updated row",
  row_deleted: "Deleted row",
} as const satisfies Record<TableActivityAction, string>;

/** A table's rows are its content. */
export const tableActivityGroups = {
  row_created: "content",
  row_updated: "content",
  row_deleted: "content",
} as const satisfies Record<TableActivityAction, ActivityEventGroup>;
