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
  // A table's rows are added below with the rows that changed.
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
    // A calendar's settings, not the provider's calendar list below them: reading that list
    // calls the provider, and no change here alters it.
    if (record.entityType === "calendar" && aspect === "detail") target.exact = true;
    return target;
  });
  const calendar = record.entityType === "calendar" || record.entityType === "calendar_event";
  if (calendar && record.aspects.includes("detail"))
    targets.push({ queryKey: [...queryKeys.calendar(organizationId), "interaction-sources"] });
  const crmRecord = record.entityType === "company" || record.entityType === "deal";
  if (crmRecord && record.aspects.includes("related"))
    targets.push({ queryKey: [...queryKeys.crm(organizationId), "follow-ups", record.entityId] });
  if (crmRecord && (record.aspects.includes("activity") || record.aspects.includes("related")))
    targets.push({ queryKey: [...queryKeys.crm(organizationId), "timeline", record.entityId] });
  // A task's detail key is its project's, which leaves out the description that the task's
  // own read returns.
  if (record.entityType === "task" && record.aspects.includes("detail"))
    targets.push({ queryKey: queryKeys.task(organizationId, record.entityId) });
  if (record.entityType === "table" && record.aspects.includes("detail"))
    targets.push(...tableDataTargets(organizationId, record.entityId));
  // Row changes refresh the rows and open rows of the table, not its detail or where it is named.
  if (record.entityType === "table" && record.aspects.includes("rows"))
    targets.push(...tableDataTargets(organizationId, record.entityId, record.rowIds));
  if (record.aspects.includes("count"))
    targets.push({ queryKey: recordListKey(organizationId, record.entityType, record.location) });
  if (record.aspects.includes("detail")) {
    const list: QueryTarget = {
      queryKey: recordListKey(organizationId, record.entityType, record.location),
    };
    // A row's new title shows only on the pages that list it (or may, when filtered or sorted).
    if (record.entityType === "table_row") list.withRows = [record.entityId];
    targets.push(
      list,
      { queryKey: queryKeys.messagePages(organizationId), linksTo: [record.entityId] },
      // Table record cells show the record's title.
      ...referencingRowTargets(organizationId, [record.entityId]),
      // Calendar events name the contacts they met.
      { queryKey: [...queryKeys.calendar(organizationId), "event"], linksTo: [record.entityId] },
      // Deals name their company and contacts; contacts and companies name each other and deals.
      { queryKey: [...queryKeys.crm(organizationId), "deals"], linksTo: [record.entityId] },
      { queryKey: queryKeys.contacts(organizationId), linksTo: [record.entityId] },
      { queryKey: queryKeys.notificationGroupLists(organizationId) },
      { queryKey: queryKeys.notificationEvents(organizationId) },
      { queryKey: queryKeys.responsible(organizationId) },
      ...searchTargets(organizationId),
    );
  }
  return targets;
}
