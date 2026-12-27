import type { RecordDetail } from "@substrate/contracts/realtime";

import { queryKeys } from "../keys";
import {
  type QueryTarget,
  recordReferenceTargets,
  searchTargets,
  tableDataTargets,
  tableLookupTargets,
} from "../targets";
import { recordAspectKey, recordListKey } from "./keys";

/** Only the named record's aspects; detail changes also stale its visible labels. */
export function recordTargets(organizationId: string, record: RecordDetail): QueryTarget[] {
  const { entityType, entityId, aspects, location } = record;
  const targets: QueryTarget[] = aspects
    .filter(
      (aspect): aspect is Exclude<typeof aspect, "rows"> =>
        aspect !== "rows" && !(entityType === "table" && aspect === "count"),
    )
    .map((aspect) => {
      const queryKey = recordAspectKey(organizationId, entityType, entityId, aspect, location);
      return entityType === "calendar" && aspect === "detail"
        ? { queryKey, exact: true }
        : { queryKey };
    });
  if (entityType === "company" && aspects.includes("related"))
    targets.push({ queryKey: queryKeys.contactFollowUps(organizationId, entityId) });
  if (entityType === "table" && aspects.includes("detail"))
    targets.push(
      ...tableDataTargets(organizationId, entityId),
      ...tableLookupTargets(organizationId, { tableId: entityId }),
    );
  if (entityType === "table" && aspects.includes("rows"))
    targets.push(
      ...tableDataTargets(organizationId, entityId, record.rowIds),
      ...tableLookupTargets(organizationId, { tableId: entityId, recordIds: record.rowIds }),
    );
  const detail = aspects.includes("detail");
  if ((entityType === "task" || entityType === "project") && (detail || aspects.includes("count")))
    targets.push({ queryKey: queryKeys.inboxZero(organizationId) });
  if (!detail && !aspects.includes("count")) return targets;

  if (detail) {
    // A company rename can change both a person's subtitle and which search pages include them.
    if (entityType === "company")
      targets.push({ queryKey: recordListKey(organizationId, "contact") });
    if (entityType === "task") targets.push({ queryKey: queryKeys.task(organizationId, entityId) });
    if (entityType === "file")
      targets.push({ queryKey: queryKeys.fileLibraryPreview(organizationId, entityId) });
  }
  const list: QueryTarget = {
    queryKey: recordListKey(organizationId, entityType, location),
  };
  if (entityType === "table_row" && detail) list.withRows = [entityId];
  targets.push(list);
  if (detail) {
    targets.push(
      // The source owns the version and field visibility. Other records may show its values.
      { queryKey: queryKeys.relationValues(organizationId, entityId) },
      {
        queryKey: queryKeys.related(organizationId),
        withId: "relation-values",
        linksTo: [entityId],
      },
      ...recordReferenceTargets(organizationId, [entityId]),
      { queryKey: [...queryKeys.calendar(organizationId), "event"], linksTo: [entityId] },
      { queryKey: queryKeys.contacts(organizationId), linksTo: [entityId] },
      { queryKey: queryKeys.notificationGroupLists(organizationId) },
      { queryKey: queryKeys.notificationEvents(organizationId) },
      { queryKey: queryKeys.responsible(organizationId) },
    );
  }
  targets.push(...searchTargets(organizationId));
  return targets;
}
