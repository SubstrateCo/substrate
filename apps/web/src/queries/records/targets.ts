import type { RecordDetail } from "@substrate/contracts/realtime";

import { queryKeys } from "../keys";
import {
  type QueryTarget,
  referencingRowTargets,
  searchTargets,
  tableDataTargets,
} from "../targets";
import { recordAspectKey, recordListKey } from "./keys";

/** Only the named record's aspects; detail changes also stale its visible labels. */
export function recordTargets(organizationId: string, record: RecordDetail): QueryTarget[] {
  const viewed = record.aspects.filter((aspect) => aspect !== "rows");
  const targets: QueryTarget[] = viewed.map((aspect) => {
    const target: QueryTarget = {
      queryKey: recordAspectKey(
        organizationId,
        record.entityType,
        record.entityId,
        aspect,
        record.location,
      ),
    };
    if (record.entityType === "calendar" && aspect === "detail") target.exact = true;
    return target;
  });
  const calendar = record.entityType === "calendar" || record.entityType === "calendar_event";
  if (calendar && record.aspects.includes("detail"))
    targets.push({ queryKey: [...queryKeys.calendar(organizationId), "interaction-sources"] });
  const crmRecord = record.entityType === "deal";
  if (crmRecord && record.aspects.includes("related"))
    targets.push({ queryKey: [...queryKeys.crm(organizationId), "follow-ups", record.entityId] });
  if (crmRecord && (record.aspects.includes("activity") || record.aspects.includes("related")))
    targets.push({ queryKey: [...queryKeys.crm(organizationId), "timeline", record.entityId] });
  if (
    (record.entityType === "company" ||
      record.entityType === "contact" ||
      record.entityType === "contact_interaction") &&
    record.aspects.includes("related")
  )
    targets.push({
      queryKey: queryKeys.contactRecord(organizationId, "follow-ups", record.entityId),
    });
  if (
    record.entityType === "company" &&
    (record.aspects.includes("activity") || record.aspects.includes("related"))
  )
    targets.push({
      queryKey: queryKeys.contactRecord(organizationId, "timeline", record.entityId),
    });
  if (record.entityType === "task" && record.aspects.includes("detail"))
    targets.push({ queryKey: queryKeys.task(organizationId, record.entityId) });
  if (record.entityType === "file" && record.aspects.includes("detail"))
    targets.push({
      queryKey: [...queryKeys.fileLibrary(organizationId), "preview", record.entityId],
    });
  if (record.entityType === "table" && record.aspects.includes("detail"))
    targets.push(...tableDataTargets(organizationId, record.entityId));
  if (record.entityType === "table" && record.aspects.includes("rows"))
    targets.push(...tableDataTargets(organizationId, record.entityId, record.rowIds));
  if (record.aspects.includes("count"))
    targets.push({ queryKey: recordListKey(organizationId, record.entityType, record.location) });
  if (record.aspects.includes("detail")) {
    const list: QueryTarget = {
      queryKey: recordListKey(organizationId, record.entityType, record.location),
    };
    if (record.entityType === "table_row") list.withRows = [record.entityId];
    targets.push(
      list,
      { queryKey: queryKeys.messagePages(organizationId), linksTo: [record.entityId] },
      ...referencingRowTargets(organizationId, [record.entityId]),
      { queryKey: [...queryKeys.calendar(organizationId), "event"], linksTo: [record.entityId] },
      { queryKey: [...queryKeys.crm(organizationId), "deals"], linksTo: [record.entityId] },
      { queryKey: queryKeys.contacts(organizationId), linksTo: [record.entityId] },
      { queryKey: queryKeys.notificationGroupLists(organizationId) },
      { queryKey: queryKeys.notificationEvents(organizationId) },
      { queryKey: queryKeys.responsible(organizationId) },
    );
  }
  if (record.aspects.includes("detail") || record.aspects.includes("count"))
    targets.push(...searchTargets(organizationId));
  return targets;
}
