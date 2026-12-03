import type { RecordDetail } from "@substrate/contracts/realtime";

import { queryKeys } from "../keys";
import { type QueryTarget, searchTargets, tableDataTargets } from "../targets";
import { recordAspectKey, recordListKey } from "./keys";

/** Only the named record's aspects; detail changes also stale its visible labels. */
export function recordTargets(organizationId: string, record: RecordDetail): QueryTarget[] {
  const targets: QueryTarget[] = record.aspects.map((aspect) => ({
    queryKey: recordAspectKey(
      organizationId,
      record.entityType,
      record.entityId,
      aspect,
      record.location,
    ),
  }));
  const crmRecord = record.entityType === "company" || record.entityType === "deal";
  if (crmRecord && record.aspects.includes("related"))
    targets.push({ queryKey: [...queryKeys.crm(organizationId), "follow-ups", record.entityId] });
  if (crmRecord && (record.aspects.includes("activity") || record.aspects.includes("related")))
    targets.push({ queryKey: [...queryKeys.crm(organizationId), "timeline", record.entityId] });
  if (record.entityType === "table" && record.aspects.includes("detail"))
    targets.push(...tableDataTargets(organizationId, record.entityId));
  if (record.aspects.includes("detail"))
    targets.push(
      { queryKey: recordListKey(organizationId, record.entityType, record.location) },
      { queryKey: queryKeys.messagePages(organizationId), linksTo: [record.entityId] },
      { queryKey: queryKeys.notificationGroupLists(organizationId) },
      { queryKey: queryKeys.notificationEvents(organizationId) },
      { queryKey: queryKeys.responsible(organizationId) },
      ...searchTargets(organizationId),
    );
  return targets;
}
